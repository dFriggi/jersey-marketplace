import { proposalError } from "./proposal.errors";
import type { Proposal, ProposalType } from "./proposal.types";

// Regras puras de proposta: recebem valores e devolvem uma decisão, ou lançam
// DomainError quando a ação é inválida (mesmo padrão das regras de catalog e deals).
// Não acessam o banco nem o relógio; quem chama (o service) busca os dados,
// passa a hora atual e executa o que a decisão descreve.

export const PROPOSAL_TTL_MS = 3 * 24 * 60 * 60 * 1000;

// o que as regras precisam saber de uma camisa (mesmos nomes do ShirtSummary do catalog)
export interface ShirtFacts {
  id: string;
  ownerId: string;
  openToTrade: boolean;
  state: "FREE" | "RESERVED" | "IN_AUCTION";
}

// o anúncio de venda ativo, como catalog.getActiveSaleListing devolve
export interface SaleListingFacts {
  id: string;
  sellerId: string;
  priceCents: number;
}

export interface NewProposal {
  type: ProposalType;
  authorId: string;
  recipientId: string;
  offeredShirtIds: string[];
  requestedShirtIds: string[];
  requestedKey: string;
  listingId?: string;
  amountCents?: number;
  expiresAt: Date;
}

export interface CreateDecision {
  type: "Create";
  proposal: NewProposal;
}

export interface AcceptDecision {
  type: "Accept";
  // argumentos de catalog.reserveShirts
  reservations: { shirtId: string; ownerId: string }[];
  // argumentos de deals.openDeal (transfers e payment, como no OpenDealInput)
  transfers: { shirtId: string; fromUserId: string; toUserId: string }[];
  payment?: { payerId: string; payeeId: string; amountCents: number; holdId: string };
}

export type ClosedStatus = "DECLINED" | "CANCELLED" | "EXPIRED" | "SUPERSEDED";

export interface CloseDecision {
  type: "Close";
  status: ClosedStatus;
  releaseHoldId?: string;
}

export type ExpireDecision = CloseDecision | { type: "Keep" };

function expiresAt(now: Date): Date {
  return new Date(now.getTime() + PROPOSAL_TTL_MS);
}

// ids pedidos, sem repetição, ordenados e concatenados: a mesma escolha de camisas gera a mesma chave
export function buildRequestedKey(shirtIds: readonly string[]): string {
  return [...new Set(shirtIds)].sort().join(",");
}

export function decideCreateTrade(input: {
  authorId: string;
  offered: readonly ShirtFacts[];
  requested: readonly ShirtFacts[];
  now: Date;
}): CreateDecision {
  const { authorId, offered, requested, now } = input;

  // RN-T01
  if (offered.length === 0 || requested.length === 0) throw proposalError("empty_shirt_list");

  // RN-T02
  const allIds = [...offered, ...requested].map((shirt) => shirt.id);
  if (new Set(allIds).size !== allIds.length) throw proposalError("duplicate_shirt");

  // RN-T03
  const notOwned = offered.find((shirt) => shirt.ownerId !== authorId);
  if (notOwned) throw proposalError("not_shirt_owner", { shirtId: notOwned.id });

  // RN-T04
  const owners = new Set(requested.map((shirt) => shirt.ownerId));
  if (owners.size > 1) throw proposalError("multiple_recipients");
  const recipientId = requested[0]!.ownerId;

  // RN-T05
  if (recipientId === authorId) throw proposalError("self_proposal");

  // RN-T06
  const closed = requested.find((shirt) => shirt.state !== "FREE" || !shirt.openToTrade);
  if (closed) throw proposalError("shirt_not_open_to_trade", { shirtId: closed.id });

  // RN-T07
  const busy = offered.find((shirt) => shirt.state !== "FREE");
  if (busy) throw proposalError("shirt_unavailable", { shirtId: busy.id });

  const requestedShirtIds = requested.map((shirt) => shirt.id);

  return {
    type: "Create",
    proposal: {
      type: "TRADE",
      authorId,
      recipientId,
      offeredShirtIds: offered.map((shirt) => shirt.id),
      requestedShirtIds,
      requestedKey: buildRequestedKey(requestedShirtIds),
      expiresAt: expiresAt(now), // RN-T11
    },
  };
}

export function decideCreatePurchase(input: {
  buyerId: string;
  shirt: ShirtFacts;
  listing: SaleListingFacts | null;
  amountCents: number;
  now: Date;
}): CreateDecision {
  const { buyerId, shirt, listing, amountCents, now } = input;

  // RN-T08
  if (!listing) throw proposalError("listing_not_active", { shirtId: shirt.id });

  // RN-T05
  if (listing.sellerId === buyerId) throw proposalError("self_proposal");

  // RN-T09
  if (amountCents !== listing.priceCents) throw proposalError("price_mismatch", { priceCents: listing.priceCents });

  // RN-T10
  if (shirt.state !== "FREE" || shirt.ownerId !== listing.sellerId) {
    throw proposalError("shirt_unavailable", { shirtId: shirt.id });
  }

  return {
    type: "Create",
    proposal: {
      type: "PURCHASE",
      authorId: buyerId,
      recipientId: listing.sellerId,
      offeredShirtIds: [],
      requestedShirtIds: [shirt.id],
      requestedKey: buildRequestedKey([shirt.id]),
      listingId: listing.id,
      amountCents,
      expiresAt: expiresAt(now), // RN-T11
    },
  };
}

// RN-T13: só uma proposta PENDING muda de status
function assertPending(proposal: Proposal): void {
  if (proposal.status !== "PENDING") throw proposalError("proposal_not_pending", { status: proposal.status });
}

export function decideAccept(proposal: Proposal, actorId: string, now: Date): AcceptDecision {
  // RN-T12
  if (actorId !== proposal.recipientId) throw proposalError("not_recipient");

  assertPending(proposal);

  // RN-T14
  if (now >= proposal.expiresAt) throw proposalError("proposal_expired");

  const { authorId, recipientId } = proposal;
  const reservations = [
    ...proposal.offeredShirtIds.map((shirtId) => ({ shirtId, ownerId: authorId })),
    ...proposal.requestedShirtIds.map((shirtId) => ({ shirtId, ownerId: recipientId })),
  ];
  const transfers = reservations.map(({ shirtId, ownerId }) => ({
    shirtId,
    fromUserId: ownerId,
    toUserId: ownerId === authorId ? recipientId : authorId,
  }));

  if (proposal.type === "PURCHASE") {
    // RN-T17: compra só é aceita com o saldo do comprador já retido
    if (!proposal.holdId || proposal.amountCents === undefined) {
      throw proposalError("purchase_without_hold", { proposalId: proposal.id });
    }

    return {
      type: "Accept",
      reservations,
      transfers,
      payment: { payerId: authorId, payeeId: recipientId, amountCents: proposal.amountCents, holdId: proposal.holdId },
    };
  }

  return { type: "Accept", reservations, transfers };
}

// RN-T16: encerrar uma proposta devolve o saldo retido, se houver
function close(status: ClosedStatus, proposal: Proposal) {
  return proposal.holdId
    ? { type: "Close" as const, status, releaseHoldId: proposal.holdId }
    : { type: "Close" as const, status };
}

export function decideDecline(proposal: Proposal, actorId: string): CloseDecision {
  // RN-T12
  if (actorId !== proposal.recipientId) throw proposalError("not_recipient");

  assertPending(proposal);
  return close("DECLINED", proposal);
}

export function decideCancel(proposal: Proposal, actorId: string): CloseDecision {
  // RN-T15
  if (actorId !== proposal.authorId) throw proposalError("not_author");

  assertPending(proposal);
  return close("CANCELLED", proposal);
}

export function decideExpire(proposal: Proposal, now: Date): ExpireDecision {
  if (proposal.status !== "PENDING" || now < proposal.expiresAt) return { type: "Keep" };

  return close("EXPIRED", proposal);
}

// RN-T19: quando uma proposta é aceita, as outras pendentes com alguma das mesmas camisas, pedida ou oferecida,
// não podem mais acontecer. Elas são encerradas como SUPERSEDED e o saldo retido volta (RN-T16)
export function decideSupersede(proposal: Proposal): CloseDecision {
  assertPending(proposal);
  return close("SUPERSEDED", proposal);
}
