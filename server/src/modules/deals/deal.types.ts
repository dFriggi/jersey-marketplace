import type { Address } from "../users";

// AWAITING_SHIPMENT -> IN_TRANSIT -> COMPLETED; CANCELLED se o prazo de envio vencer.
// DISPUTED congela o negócio até o mediador concluir ou cancelar.
// Enquanto não conclui, cancela nem entra em disputa, o status é calculado pelas remessas
export const DEAL_STATUSES = ["AWAITING_SHIPMENT", "IN_TRANSIT", "DISPUTED", "COMPLETED", "CANCELLED"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

export const SHIPMENT_STATUSES = ["PENDING", "SHIPPED", "RECEIVED"] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const DEAL_ORIGIN_TYPES = ["PROPOSAL"] as const;
export type DealOriginType = (typeof DEAL_ORIGIN_TYPES)[number];

export const PAYMENT_STATUSES = ["IN_ESCROW", "SETTLED", "REFUNDED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

// cópia da camisa no momento do negócio
export interface ShipmentItem {
  shirtId: string;
  team: string;
  season: string;
  size: string;
  condition: string;
}

// uma remessa por direção: tudo que sai de um usuário para o outro
export interface Shipment {
  fromUserId: string;
  toUserId: string;
  items: ShipmentItem[];
  status: ShipmentStatus;
  // o endereço não é gravado aqui: o detalhe do negócio busca o atual no users (RN-16)
  trackingCode?: string;
  shippedAt?: Date;
  receivedAt?: Date;
}

export interface DealPayment {
  payerId: string;
  payeeId: string;
  amountCents: number;
  holdId: string;
  status: PaymentStatus;
}

export interface DealHistoryEntry {
  status: DealStatus;
  at: Date;
  note?: string; // o motivo da disputa ou a justificativa do mediador
}

export const DISPUTE_OUTCOMES = ["COMPLETE", "CANCEL"] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

// a decisão do mediador
export interface DisputeResolution {
  outcome: DisputeOutcome;
  justification: string;
  mediatorId: string;
  resolvedAt: Date;
}

export interface DealDispute {
  openedById?: string; // sem quem abriu, foi o job do prazo de envio
  reason: string;
  openedAt: Date;
  resolution?: DisputeResolution;
}

// o negócio como o resto do sistema enxerga
export interface Deal {
  id: string;
  origin: { type: DealOriginType; refId: string };
  partyIds: string[];
  shirtIds: string[];
  shipments: Shipment[];
  payment?: DealPayment;
  status: DealStatus;
  dispute?: DealDispute;
  active: boolean;
  shipBy: Date;
  history: DealHistoryEntry[];
  version: number;
  createdAt: Date;
}

// o negócio como uma das partes vê no detalhe: quem envia vê o endereço de entrega na própria remessa (RN-16)
export interface DealDetail extends Omit<Deal, "shipments"> {
  shipments: (Shipment & { toAddress?: Address })[];
}

// o negócio antes de ser gravado
//status, active, version e os status das remessas e do pagamento vem dos valores padrão
export interface NewDeal {
  origin: { type: DealOriginType; refId: string };
  partyIds: string[];
  shirtIds: string[];
  shipments: { fromUserId: string; toUserId: string; items: ShipmentItem[] }[];
  payment?: { payerId: string; payeeId: string; amountCents: number; holdId: string };
  shipBy: Date;
  history: DealHistoryEntry[];
}
