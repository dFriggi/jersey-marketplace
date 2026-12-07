import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { DomainError } from "../../core/errors";
import type { Page } from "../../core/repository/base.repository";
import { publish } from "../../core/events/publisher";
import { getShirts, releaseShirts, transferShirt } from "../catalog";
import { getShippingAddress } from "../users";
import { release, settle } from "../wallet";
import { DealRepository } from "./deal.repository";
import type { Deal, DealDetail, DisputeOutcome } from "./deal.types";
import {
  addressShownTo,
  assertCanView,
  autoConfirmCutoff,
  planAutoReceipt,
  planDeal,
  planDispute,
  planExpiry,
  planReceipt,
  planResolution,
  planShipment,
  type DealCancellation,
  type DealCompletion,
  type OpenDealInput,
} from "./deals.rules";

const deals = new DealRepository();

const dealChanged = () =>
  new DomainError("conflict", "deal_changed", "O negócio mudou enquanto você mexia nele. Tente de novo");

// abre o negócio ao aceitar uma proposta
export async function openDeal(input: OpenDealInput): Promise<{ dealId: string }> {
  return runInTransaction(async () => {
    const shirts = await getShirts(input.transfers.map((transfer) => transfer.shirtId));
    const deal = await deals.create(planDeal(input, shirts, clock.now()));

    return { dealId: deal.id };
  });
}

// RN-08 quem envia informa o código de rastreio da própria remessa
export async function shipDeal(input: { dealId: string; userId: string; trackingCode: string }): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const update = planShipment(deal, input.userId, input.trackingCode, clock.now());

    // se a outra parte mexeu no negócio depois da leitura, a decisão ficou antiga
    const shipped = await deals.markShipped(deal.id, deal.version, update);
    if (!shipped) throw dealChanged();

    return shipped;
  });
}

// RN-09 quem recebe confirma a chegada da própria remessa; quando tudo chega, o negócio é concluído
// na mesma transação: ou o recebimento, o dinheiro, as camisas e o evento acontecem juntos, ou nada acontece
export async function receiveDeal(input: { dealId: string; userId: string }): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const update = planReceipt(deal, input.userId, clock.now());

    const received = await deals.markReceived(deal.id, deal.version, update);
    if (!received) throw dealChanged();

    if (update.completion) await complete(received, update.completion);

    return received;
  });
}

// RN-10 executa a conclusão decidida pela regra
async function complete(deal: Deal, completion: DealCompletion): Promise<void> {
  // o escrow vai para quem vendeu
  if (completion.settleHoldId) await settle(completion.settleHoldId);

  // cada camisa passa para quem a recebeu, com a entrada nova na procedência
  for (const transfer of completion.transfers) {
    await transferShirt({ ...transfer, dealId: deal.id });
  }

  // a reputação das duas partes sobe pelo handler do users, fora desta transação
  await publish([{ type: "DEAL_COMPLETED", payload: { dealId: deal.id, partyIds: deal.partyIds } }]);
}

// job do RN-12: com o prazo de envio vencido, cancela o negócio em que ninguém enviou nada e leva para a disputa
// a troca em que só um lado enviou. Devolve quantos negócios mudaram.
// Uma transação por negócio: se um falhar, ele fica registrado no log e os outros seguem
export async function enforceShippingDeadlines(limit = 100): Promise<number> {
  const now = clock.now();
  const due = await deals.findOverdue(now, limit);
  let changed = 0;

  for (const deal of due) {
    const decision = planExpiry(deal, now);
    if (decision.type === "Keep") continue;

    try {
      const done = await runInTransaction(async () => {
        // compare-and-set: se o negócio mudou depois da leitura, ele só é pulado neste ciclo
        if (decision.type === "Dispute")
          return (await deals.markDisputed(deal.id, deal.version, decision.dispute)) !== null;

        const updated = await deals.markCancelled(deal.id, deal.version, decision.cancellation);
        if (updated) await cancel(decision.cancellation);
        return updated !== null;
      });

      if (done) changed++;
    } catch (error) {
      console.error(`Falha ao aplicar o prazo de envio ao negócio ${deal.id}:`, error);
    }
  }

  return changed;
}

// job do RN-15 confirma as remessas enviadas há 30 dias que ninguém confirmou e conclui o negócio quando tudo
// chegou. Negócio em disputa fica de fora. Devolve quantos negócios mudaram.
// Uma transação por negócio. Se um falhar, ele fica registrado no log e os outros seguem
export async function confirmOverdueReceipts(limit = 100): Promise<number> {
  const now = clock.now();
  const due = await deals.findAutoConfirmable(autoConfirmCutoff(now), limit);
  let changed = 0;

  for (const deal of due) {
    const update = planAutoReceipt(deal, now);
    if (!update) continue;

    try {
      const done = await runInTransaction(async () => {
        // se alguém confirmou ou abriu disputa depois da leitura, o negócio só é pulado neste ciclo
        const received = await deals.markAutoReceived(deal.id, deal.version, update);
        if (received && update.completion) await complete(received, update.completion);
        return received !== null;
      });

      if (done) changed++;
    } catch (error) {
      console.error(`Falha ao confirmar automaticamente o negócio ${deal.id}:`, error);
    }
  }

  return changed;
}

// o escrow volta para quem pagou e as camisas ficam livres
async function cancel(cancellation: DealCancellation): Promise<void> {
  if (cancellation.refundHoldId) await release(cancellation.refundHoldId);

  await releaseShirts(cancellation.releaseShirtIds);
}

// RN-13 quem tem uma remessa a caminho relata um problema, e o negócio congela em disputa
export async function openDispute(input: { dealId: string; userId: string; reason: string }): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const opening = planDispute(deal, input.userId, input.reason, clock.now());

    // se a outra parte confirmou ou enviou depois da leitura, a decisão ficou antiga
    const disputed = await deals.markDisputed(deal.id, deal.version, opening);
    if (!disputed) throw dealChanged();

    return disputed;
  });
}

// RN-14 o mediador conclui ou cancela a disputa. A decisão, o dinheiro e as camisas mudam juntos, ou nada muda
export async function resolveDispute(input: {
  dealId: string;
  mediatorId: string;
  outcome: DisputeOutcome;
  justification: string;
}): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const plan = planResolution(deal, input.mediatorId, input.outcome, input.justification, clock.now());

    const resolved = await deals.markResolved(deal.id, deal.version, plan);
    if (!resolved) throw dealChanged();

    if (plan.completion) await complete(resolved, plan.completion);
    if (plan.cancellation) await cancel(plan.cancellation);

    return resolved;
  });
}

// as disputas abertas, as mais antigas primeiro
export async function listDisputes(query: { page: number; pageSize: number }): Promise<Page<Deal>> {
  return deals.paginateDisputed({ page: query.page, size: query.pageSize });
}

// os negócios de quem pediu, mais novos primeiro
export async function listDeals(userId: string, query: { page: number; pageSize: number }): Promise<Page<Deal>> {
  return deals.paginateFor(userId, { page: query.page, size: query.pageSize });
}

// RN-11 um negócio, só para quem participa dele. RN-16 quem envia vê o endereço de quem recebe
export async function getDeal(input: { dealId: string; userId: string }): Promise<DealDetail> {
  const deal = await deals.findByIdOrFail(input.dealId);
  assertCanView(deal, input.userId);

  const recipientId = addressShownTo(deal, input.userId);
  if (!recipientId) return deal;

  const toAddress = await getShippingAddress(recipientId);
  return {
    ...deal,
    shipments: deal.shipments.map((shipment) =>
      shipment.fromUserId === input.userId ? { ...shipment, toAddress } : shipment
    ),
  };
}
