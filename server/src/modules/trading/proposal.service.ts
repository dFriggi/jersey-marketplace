import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { DomainError, invalidTransition } from "../../core/errors";
import type { Page } from "../../core/repository/base.repository";
import * as catalog from "../catalog";
import * as deals from "../deals";
import * as wallet from "../wallet";
import { proposalError } from "./proposal.errors";
import { ProposalRepository } from "./proposal.repository";
import {
  decideAccept,
  decideCancel,
  decideCreatePurchase,
  decideCreateTrade,
  decideDecline,
  decideExpire,
  decideSupersede,
  type CloseDecision,
  type NewProposal,
} from "./proposal.rules";
import type { Proposal, ProposalBox } from "./proposal.types";

// Shell de trading: busca os dados, pede a decisão às regras puras e executa o que ela descreve.
// Cada escrita roda numa transação: ou tudo acontece, ou nada.

const proposals = new ProposalRepository();

// troca de camisas por camisas: só grava a proposta, não mexe em saldo nem em camisa
export async function createTradeProposal(input: {
  authorId: string;
  offeredShirtIds: string[];
  requestedShirtIds: string[];
}): Promise<Proposal> {
  return runInTransaction(async () => {
    const offered = await catalog.getShirts(input.offeredShirtIds);
    const requested = await catalog.getShirts(input.requestedShirtIds);

    const { proposal } = decideCreateTrade({ authorId: input.authorId, offered, requested, now: clock.now() });

    return insertProposal(proposal);
  });
}

// compra direta: grava a proposta PENDING e retém o valor do comprador, na mesma transação
export async function createPurchaseProposal(input: {
  buyerId: string;
  shirtId: string;
  amountCents: number;
}): Promise<Proposal> {
  return runInTransaction(async () => {
    const [shirt] = await catalog.getShirts([input.shirtId]);
    const listing = await catalog.getActiveSaleListing(input.shirtId);

    const { proposal } = decideCreatePurchase({
      buyerId: input.buyerId,
      shirt: shirt!,
      listing,
      amountCents: input.amountCents,
      now: clock.now(),
    });

    // sem saldo, o hold lança insufficient_balance e a transação desfaz a proposta
    const created = await insertProposal(proposal);
    const { holdId } = await wallet.hold({
      userId: input.buyerId,
      amountCents: input.amountCents,
      reason: { type: "PROPOSAL", refId: created.id },
    });

    const withHold = await proposals.attachHold(created.id, holdId);
    if (!withHold) throw invalidTransition("proposal", created.status, "PENDING");

    return withHold;
  });
}

// quem recebeu aceita: reserva as camisas, abre o negócio e, na compra, leva o valor para o escrow
export function acceptProposal(proposalId: string, actorId: string): Promise<Proposal> {
  return runInTransaction(async () => {
    const proposal = await proposals.findByIdOrFail(proposalId);
    return acceptLoaded(proposal, actorId);
  });
}

// quem recebeu recusa; na compra, o valor retido volta para o comprador
export function declineProposal(proposalId: string, actorId: string): Promise<Proposal> {
  return closeProposal(proposalId, (proposal) => decideDecline(proposal, actorId));
}

// quem fez cancela; na compra, o valor retido volta para ele
export function cancelProposal(proposalId: string, actorId: string): Promise<Proposal> {
  return closeProposal(proposalId, (proposal) => decideCancel(proposal, actorId));
}

// job: vence as propostas PENDING com prazo passado (RN-T11) e devolve o saldo retido (RN-T16).
// Uma transação por proposta: se uma falhar, ela fica registrada no log e as outras seguem. Devolve quantas expirou.
export async function expireProposals(limit = 100): Promise<number> {
  const now = clock.now();
  const due = await proposals.findExpired(now, limit);
  let expired = 0;

  for (const proposal of due) {
    const decision = decideExpire(proposal, now);
    if (decision.type === "Keep") continue;

    try {
      const closed = await runInTransaction(async () => {
        // compare-and-set: se um aceite ou cancelamento chegou antes, esta proposta só é pulada
        const done = await proposals.close(proposal, decision.status, now);
        if (done && decision.releaseHoldId) await wallet.release(decision.releaseHoldId);
        return done !== null;
      });

      if (closed) expired++;
    } catch (error) {
      console.error(`Falha ao expirar a proposta ${proposal.id}:`, error);
    }
  }

  return expired;
}

export function listProposals(
  userId: string,
  query: { box: ProposalBox; page: number; pageSize: number }
): Promise<Page<Proposal>> {
  return proposals.paginateFor(userId, query.box, { page: query.page, size: query.pageSize });
}

// RN-T18: o índice único parcial (autor + camisas pedidas, PENDING) vira um erro com nome de trading
async function insertProposal(proposal: NewProposal): Promise<Proposal> {
  try {
    return await proposals.create(proposal);
  } catch (error) {
    if (error instanceof DomainError && error.code === "duplicate_authorId") {
      throw proposalError("proposal_already_pending", { requestedShirtIds: proposal.requestedShirtIds });
    }
    throw error;
  }
}

// executa a decisão de aceite; precisa rodar dentro de uma transação
async function acceptLoaded(proposal: Proposal, actorId: string): Promise<Proposal> {
  const decision = decideAccept(proposal, actorId, clock.now());

  // compare-and-set em cada camisa: se outra pessoa reservou antes, lança shirt_unavailable e nada fica
  await catalog.reserveShirts(decision.reservations);

  const { dealId } = await deals.openDeal({
    origin: { type: "PROPOSAL", refId: proposal.id },
    transfers: decision.transfers,
    payment: decision.payment,
  });

  if (decision.payment) {
    await wallet.moveToEscrow({ holdId: decision.payment.holdId, dealId, beneficiaryId: decision.payment.payeeId });
  }

  const accepted = await proposals.accept(proposal, dealId, clock.now());
  if (!accepted) throw proposalError("proposal_not_pending", { proposalId: proposal.id });

  await closeCompeting(
    proposal.id,
    decision.reservations.map((reservation) => reservation.shirtId)
  );

  return accepted;
}

// RN-T19: encerra as outras propostas pendentes com as camisas que acabaram de ser reservadas e devolve o saldo
// retido delas. Roda na transação do aceite, ou o aceite e os encerramentos acontecem juntos, ou nada acontece
async function closeCompeting(acceptedId: string, shirtIds: string[]): Promise<void> {
  const competing = await proposals.findPendingInvolving(shirtIds, acceptedId);

  for (const other of competing) {
    const decision = decideSupersede(other);

    const closed = await proposals.close(other, decision.status, clock.now());
    if (closed && decision.releaseHoldId) await wallet.release(decision.releaseHoldId);
  }
}

// fecha a proposta e devolve o saldo retido, na mesma transação
async function closeProposal(proposalId: string, decide: (proposal: Proposal) => CloseDecision): Promise<Proposal> {
  return runInTransaction(async () => {
    const proposal = await proposals.findByIdOrFail(proposalId);
    const decision = decide(proposal);

    // compare-and-set: se outra ação fechou ou aceitou a proposta depois da leitura, esta perde
    const closed = await proposals.close(proposal, decision.status, clock.now());
    if (!closed) throw proposalError("proposal_not_pending", { proposalId });

    if (decision.releaseHoldId) await wallet.release(decision.releaseHoldId);

    return closed;
  });
}
