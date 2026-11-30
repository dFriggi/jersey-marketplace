import { DomainError } from "../../core/errors";
import type { NewDeal, ShipmentItem } from "./deal.types";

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
