import { DomainError, invalidTransition } from "../../core/errors";
import type {
  Deal,
  DealHistoryEntry,
  DealStatus,
  DisputeOutcome,
  DisputeResolution,
  NewDeal,
  Shipment,
  ShipmentItem,
} from "./deal.types";

// RN-07, quem deve enviar tem 5 dias a partir da abertura do negócio
export const SHIPPING_DEADLINE_MS = 5 * 24 * 60 * 60 * 1000;

// o que o aceite da proposta manda para abrir o negócio
export interface OpenDealInput {
  origin: { type: "PROPOSAL"; refId: string };
  transfers: { shirtId: string; fromUserId: string; toUserId: string }[];
  payment?: { payerId: string; payeeId: string; amountCents: number; holdId: string };
}

export interface ShirtCopyFacts {
  id: string;
  ownerId: string;
  team: string;
  season: string;
  size: string;
  condition: string;
}

const invalid = (code: string, message: string, details?: Record<string, unknown>) =>
  new DomainError("validation", code, message, details);

export function planDeal(input: OpenDealInput, shirts: readonly ShirtCopyFacts[], now: Date): NewDeal {
  const { origin, transfers, payment } = input;

  // RN-01. O negócio tem ao menos uma camisa
  if (transfers.length === 0) throw invalid("empty_transfers", "O negócio precisa de ao menos uma camisa");

  // RN-02. A mesma camisa não aparece duas vezes
  const shirtIds = transfers.map((transfer) => transfer.shirtId);
  if (new Set(shirtIds).size !== shirtIds.length) {
    throw invalid("duplicate_shirt", "A mesma camisa aparece mais de uma vez no negócio");
  }

  // RN-03. Ninguém envia para si mesmo
  const toSelf = transfers.find((transfer) => transfer.fromUserId === transfer.toUserId);
  if (toSelf) throw invalid("self_transfer", "Uma camisa não pode ir para o próprio dono", { shirtId: toSelf.shirtId });

  // RN-04. Um negócio tem exatamente duas partes
  const partyIds = [...new Set(transfers.flatMap((transfer) => [transfer.fromUserId, transfer.toUserId]))];
  if (partyIds.length !== 2) throw invalid("invalid_parties", "Um negócio tem exatamente duas partes");

  // RN-05. Cada camisa sai de quem é o dono dela
  const byId = new Map(shirts.map((shirt) => [shirt.id, shirt]));
  const items = new Map<string, ShipmentItem[]>();
  for (const transfer of transfers) {
    const shirt = byId.get(transfer.shirtId);
    if (!shirt) {
      throw new DomainError("not_found", "shirt_not_found", "Camisa não encontrada", { ids: [transfer.shirtId] });
    }
    if (shirt.ownerId !== transfer.fromUserId) {
      throw invalid("shirt_owner_mismatch", "A camisa não é de quem está enviando", { shirtId: shirt.id });
    }

    const direction = `${transfer.fromUserId}>${transfer.toUserId}`;
    const copy = {
      shirtId: shirt.id,
      team: shirt.team,
      season: shirt.season,
      size: shirt.size,
      condition: shirt.condition,
    };
    items.set(direction, [...(items.get(direction) ?? []), copy]);
  }

  // RN-06. o pagamento é de uma parte para a outra
  if (payment) {
    const { payerId, payeeId } = payment;
    if (payerId === payeeId || !partyIds.includes(payerId) || !partyIds.includes(payeeId)) {
      throw invalid("invalid_payment", "O pagamento precisa ser de uma parte do negócio para a outra");
    }
  }

  const shipments = [...items].map(([direction, shipmentItems]) => {
    const [fromUserId, toUserId] = direction.split(">") as [string, string];
    return { fromUserId, toUserId, items: shipmentItems };
  });

  return {
    origin,
    partyIds,
    shirtIds,
    shipments,
    payment,
    shipBy: new Date(now.getTime() + SHIPPING_DEADLINE_MS), // RN-07
    history: [{ status: "AWAITING_SHIPMENT", at: now }],
  };
}

// Enquanto não conclui nem cancela, o status do negócio sai das remessas
export function statusFromShipments(shipments: readonly Pick<Shipment, "status">[]): DealStatus {
  if (shipments.every((shipment) => shipment.status === "RECEIVED")) return "COMPLETED";
  if (shipments.every((shipment) => shipment.status !== "PENDING")) return "IN_TRANSIT";
  return "AWAITING_SHIPMENT";
}

export type DealFacts = Pick<Deal, "status" | "partyIds" | "shipments" | "shipBy" | "payment">;

// o que muda no negócio quando uma remessa sai
export interface ShipmentUpdate {
  index: number; //posição da remessa em deal.shipments
  trackingCode: string;
  shippedAt: Date;
  statusChange?: DealHistoryEntry;
}

const CLOSED_STATUSES: readonly DealStatus[] = ["COMPLETED", "CANCELLED"];

// negócio concluído, cancelado ou em disputa não aceita envio, recebimento nem nova disputa
function assertOpen(deal: Pick<Deal, "status">): void {
  if (CLOSED_STATUSES.includes(deal.status)) {
    throw new DomainError("conflict", "deal_closed", "O negócio já foi concluído ou cancelado");
  }

  if (deal.status === "DISPUTED") {
    throw new DomainError("conflict", "deal_disputed", "O negócio está em disputa e só o mediador pode mexer nele");
  }
}

function assertParty(deal: Pick<Deal, "partyIds">, userId: string): void {
  if (!deal.partyIds.includes(userId)) {
    throw new DomainError("forbidden", "not_deal_party", "Você não participa deste negócio");
  }
}

// RN-08. Quem envia marca a própria remessa como enviada, com o código de rastreio, até o fim do prazo
export function planShipment(deal: DealFacts, userId: string, trackingCode: string, now: Date): ShipmentUpdate {
  assertParty(deal, userId);
  assertOpen(deal);

  const shipment = deal.shipments.find((candidate) => candidate.fromUserId === userId);
  if (!shipment) {
    throw new DomainError("business_rule", "nothing_to_ship", "Você não tem camisas para enviar neste negócio");
  }
  const index = deal.shipments.indexOf(shipment);

  if (shipment.status !== "PENDING") throw invalidTransition("shipment", shipment.status, "SHIPPED");

  if (now.getTime() > deal.shipBy.getTime()) {
    throw new DomainError("business_rule", "shipping_deadline_passed", "O prazo de envio acabou", {
      shipBy: deal.shipBy,
    });
  }

  // o status novo é calculado com esta remessa já enviada
  const shipments = deal.shipments.map((other, i) => (i === index ? { status: "SHIPPED" as const } : other));
  const status = statusFromShipments(shipments);

  return {
    index,
    trackingCode,
    shippedAt: now,
    ...(status !== deal.status ? { statusChange: { status, at: now } } : {}),
  };
}

export type TransferVia = "PURCHASE" | "TRADE";

// liquida o pagamento, se tem, e passa cada camisa para quem a recebeu
export interface DealCompletion {
  settleHoldId?: string;
  transfers: { shirtId: string; toUserId: string; via: TransferVia }[];
}

export interface ReceiptUpdate {
  index: number; // posição da remessa em deal.shipments
  receivedAt: Date;
  statusChange?: DealHistoryEntry;
  completion?: DealCompletion;
}

// RN-09. Quem recebe confirma a chegada da própria remessa. Quando tudo chega, o negócio é concluído
export function planReceipt(deal: DealFacts, userId: string, now: Date): ReceiptUpdate {
  assertParty(deal, userId);
  assertOpen(deal);

  const shipment = deal.shipments.find((candidate) => candidate.toUserId === userId);
  if (!shipment) {
    throw new DomainError("business_rule", "nothing_to_receive", "Você não tem camisas para receber neste negócio");
  }
  const index = deal.shipments.indexOf(shipment);

  if (shipment.status !== "SHIPPED") throw invalidTransition("shipment", shipment.status, "RECEIVED");

  // receber não leva a IN_TRANSIT, o status só muda quando a última remessa chega
  const shipments = deal.shipments.map((other, i) => (i === index ? { status: "RECEIVED" as const } : other));
  if (statusFromShipments(shipments) !== "COMPLETED") return { index, receivedAt: now };

  return {
    index,
    receivedAt: now,
    statusChange: { status: "COMPLETED", at: now },
    completion: completionOf(deal),
  };
}

// RN-15. 30 dias depois do envio, a remessa que ninguém confirmou conta como recebida
export const AUTO_CONFIRM_MS = 30 * 24 * 60 * 60 * 1000;

export const AUTO_CONFIRM_NOTE = "Recebimento confirmado automaticamente 30 dias depois do envio";

// remessas enviadas até este instante já podem ser confirmadas pelo sistema
export function autoConfirmCutoff(now: Date): Date {
  return new Date(now.getTime() - AUTO_CONFIRM_MS);
}

// o que muda quando o sistema confirma as remessas vencidas
export interface AutoReceiptUpdate {
  indexes: number[]; // posições das remessas em deal.shipments
  receivedAt: Date;
  statusChange?: DealHistoryEntry;
  completion?: DealCompletion;
}

export type AutoReceiptFacts = Pick<Deal, "status" | "shipments" | "payment">;

// RN-15. O sistema confirma cada remessa enviada há 30 dias ou mais. Quando tudo chega, o negócio é concluído,
// como no RN-09. Negócio em disputa, concluído ou cancelado fica como está. null quando não há nada a confirmar
export function planAutoReceipt(deal: AutoReceiptFacts, now: Date): AutoReceiptUpdate | null {
  if (deal.status !== "AWAITING_SHIPMENT" && deal.status !== "IN_TRANSIT") return null;

  const cutoff = autoConfirmCutoff(now).getTime();
  const indexes = deal.shipments.flatMap((shipment, i) =>
    shipment.status === "SHIPPED" && shipment.shippedAt !== undefined && shipment.shippedAt.getTime() <= cutoff
      ? [i]
      : []
  );
  if (indexes.length === 0) return null;

  const shipments = deal.shipments.map((other, i) => (indexes.includes(i) ? { status: "RECEIVED" as const } : other));
  if (statusFromShipments(shipments) !== "COMPLETED") return { indexes, receivedAt: now };

  return {
    indexes,
    receivedAt: now,
    statusChange: { status: "COMPLETED", at: now, note: AUTO_CONFIRM_NOTE },
    completion: completionOf(deal),
  };
}

// RN-10. Ao concluir, cada camisa vai para quem a recebeu e o pagamento sai do escrow para quem vendeu
function completionOf(deal: Pick<Deal, "shipments" | "payment">): DealCompletion {
  const via: TransferVia = deal.shipments.length > 1 ? "TRADE" : "PURCHASE";
  const transfers = deal.shipments.flatMap((shipment) =>
    shipment.items.map((item) => ({ shirtId: item.shirtId, toUserId: shipment.toUserId, via }))
  );

  return deal.payment ? { settleHoldId: deal.payment.holdId, transfers } : { transfers };
}

// o que muda quando o negócio entra em disputa. ele congela até o mediador decidir
export interface DisputeOpening {
  openedById?: string;
  reason: string;
  openedAt: Date;
  statusChange: DealHistoryEntry;
}

// RN-13. Quem tem uma remessa a caminho, enviada e ainda não confirmada, pode relatar um problema.
// O negócio vai para DISPUTED e congela, ninguém envia nem confirma até o mediador decidir
export function planDispute(deal: DealFacts, userId: string, reason: string, now: Date): DisputeOpening {
  assertParty(deal, userId);
  assertOpen(deal);

  const inTransit = deal.shipments.some((shipment) => shipment.toUserId === userId && shipment.status === "SHIPPED");
  if (!inTransit) {
    throw new DomainError(
      "business_rule",
      "nothing_in_transit",
      "Só dá para relatar problema de uma remessa enviada a você e ainda não confirmada"
    );
  }

  return { openedById: userId, ...disputeOf(reason, now) };
}

function disputeOf(reason: string, now: Date): Omit<DisputeOpening, "openedById"> {
  return { reason, openedAt: now, statusChange: { status: "DISPUTED", at: now, note: reason } };
}

export type ExpiryFacts = Pick<Deal, "status" | "shipments" | "shipBy" | "payment" | "shirtIds">;

// o que muda quando o negócio é cancelado
export interface DealCancellation {
  statusChange: DealHistoryEntry;
  refundHoldId?: string; // escrow volta para quem pagou
  releaseShirtIds: string[]; // camisas voltam a ficar livres com quem já era dono
}

export const MISSED_DEADLINE_REASON = "O prazo de envio acabou e só uma das remessas da troca foi enviada";

export type ExpiryDecision =
  { type: "Keep" } | { type: "Cancel"; cancellation: DealCancellation } | { type: "Dispute"; dispute: DisputeOpening };

// RN-12. Passou o prazo de envio e ninguém enviou nada: o negócio é cancelado, o escrow volta para quem pagou e as
// camisas ficam livres. Se numa troca só uma das remessas saiu, o negócio vai para a disputa, sem quem a abriu
export function planExpiry(deal: ExpiryFacts, now: Date): ExpiryDecision {
  if (deal.status !== "AWAITING_SHIPMENT") return { type: "Keep" };

  // até o último instante do prazo ainda dá para enviar (RN-08)
  if (now.getTime() <= deal.shipBy.getTime()) return { type: "Keep" };

  if (deal.shipments.some((shipment) => shipment.status !== "PENDING")) {
    return { type: "Dispute", dispute: disputeOf(MISSED_DEADLINE_REASON, now) };
  }

  return { type: "Cancel", cancellation: cancellationOf(deal, { status: "CANCELLED", at: now }) };
}

function cancellationOf(deal: Pick<Deal, "payment" | "shirtIds">, statusChange: DealHistoryEntry): DealCancellation {
  const releaseShirtIds = [...deal.shirtIds];

  return deal.payment
    ? { statusChange, refundHoldId: deal.payment.holdId, releaseShirtIds }
    : { statusChange, releaseShirtIds };
}

export type ResolutionFacts = Pick<Deal, "status" | "partyIds" | "shipments" | "payment" | "shirtIds">;

// a decisão do mediador e o que ela executa: a conclusão ou o cancelamento
export interface ResolutionPlan {
  resolution: DisputeResolution;
  statusChange: DealHistoryEntry;
  completion?: DealCompletion;
  cancellation?: DealCancellation;
}

// RN-14. O mediador decide a disputa com uma justificativa, que fica no histórico.
// Concluir paga quem vendeu e passa as camisas, e só vale com todas as remessas enviadas.
// Cancelar devolve o escrow e libera as camisas com quem já era dono, a devolução física é combinada fora do site
export function planResolution(
  deal: ResolutionFacts,
  mediatorId: string,
  outcome: DisputeOutcome,
  justification: string,
  now: Date
): ResolutionPlan {
  if (deal.status !== "DISPUTED") {
    throw new DomainError("conflict", "deal_not_disputed", "Este negócio não está em disputa");
  }

  // quem participa do negócio não decide a própria disputa
  if (deal.partyIds.includes(mediatorId)) {
    throw new DomainError(
      "forbidden",
      "mediator_is_party",
      "Você participa deste negócio e não pode decidir a disputa"
    );
  }

  const resolution: DisputeResolution = { outcome, justification, mediatorId, resolvedAt: now };

  if (outcome === "CANCEL") {
    const statusChange: DealHistoryEntry = { status: "CANCELLED", at: now, note: justification };
    return { resolution, statusChange, cancellation: cancellationOf(deal, statusChange) };
  }

  if (deal.shipments.some((shipment) => shipment.status === "PENDING")) {
    throw new DomainError("business_rule", "shipment_pending", "Só dá para concluir com todas as remessas enviadas");
  }

  return {
    resolution,
    statusChange: { status: "COMPLETED", at: now, note: justification },
    completion: completionOf(deal),
  };
}

// RN-16. Quem envia vê o endereço de quem recebe a sua remessa, só enquanto o negócio não foi concluído nem cancelado.
// Devolve de quem é esse endereço, ou null quando quem vê não tem endereço para ver
export function addressShownTo(deal: Pick<Deal, "status" | "shipments">, viewerId: string): string | null {
  if (CLOSED_STATUSES.includes(deal.status)) return null;

  const own = deal.shipments.find((shipment) => shipment.fromUserId === viewerId);
  return own ? own.toUserId : null;
}

// RN-11. Só as partes veem o negócio, para quem é de fora, ele não existe
export function assertCanView(deal: Pick<Deal, "id" | "partyIds">, userId: string): void {
  if (!deal.partyIds.includes(userId)) {
    throw new DomainError("not_found", "deal_not_found", `Registro ${deal.id} não encontrado`);
  }
}
