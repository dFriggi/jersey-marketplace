// formatos que a API devolve; datas chegam como texto (ISO)

export const BRAZILIAN_STATES = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;
export type BrazilianState = (typeof BRAZILIAN_STATES)[number];

// endereço de entrega; o CEP vai com os 8 dígitos
export interface Address {
  zipCode: string;
  street: string;
  number: string;
  complement?: string;
  district: string;
  city: string;
  state: BrazilianState;
}

export type UserRole = "USER" | "MEDIATOR";

// quem está logado (GET /users/me)
export interface User {
  id: string;
  name: string;
  email: string;
  reputationScore: number;
  roles: UserRole[];
  address: Address;
}

export interface Page<T> {
  docs: T[];
  total: number;
  page: number;
  size: number;
}

export interface ShowcaseItem {
  id: string;
  shirtId: string;
  sellerId: string;
  priceCents: number;
  team: string;
  season: string;
  size: string;
  condition: string;
  photos: string[];
  createdAt: string;
}

// perfil público de outra pessoa (GET /users/:id)
export interface PublicUser {
  id: string;
  name: string;
  reputationScore: number;
}

// ---------- camisas e anúncios ----------

export type ShirtKind = "HOME" | "AWAY" | "THIRD" | "GOALKEEPER" | "TRAINING";
export type ShirtEdition = "PLAYER" | "FAN";
export type ShirtState = "FREE" | "RESERVED" | "IN_AUCTION";

// a camisa resumida (vitrine de troca, acervo)
export interface ShirtSummary {
  id: string;
  ownerId: string;
  team: string;
  season: string;
  size: string;
  condition: string;
  photos: string[];
  openToTrade: boolean;
  state: ShirtState;
}

export type ListingStatus = "ACTIVE" | "RESERVED" | "CLOSED" | "WITHDRAWN";

// a página da camisa (GET /shirts/:id): a camisa, os donos e os anúncios que ela já teve
export interface ShirtPage extends ShirtSummary {
  country: string;
  league: string;
  kind: ShirtKind;
  edition: ShirtEdition;
  description?: string;
  ownerHistory: { userId: string; acquiredAt: string; via: "REGISTERED" | "PURCHASE" | "TRADE" | "AUCTION" }[];
  createdAt: string;
  listings: {
    id: string;
    priceCents?: number;
    status: ListingStatus;
    outcome?: "SOLD" | "AUCTIONED";
    createdAt: string;
    closedAt?: string;
  }[];
}

// o que o dono informa ao cadastrar uma camisa (POST /shirts)
export interface NewShirt {
  team: string;
  country: string;
  league: string;
  season: string;
  kind: ShirtKind;
  edition: ShirtEdition;
  size: string;
  condition: string;
  description?: string;
  photos: string[];
  openToTrade: boolean;
}

// ---------- carteira ----------

export interface WalletBalance {
  availableCents: number;
  heldCents: number;
}

export type LedgerEntryType = "DEPOSIT" | "HOLD" | "RELEASE" | "TO_ESCROW" | "SETTLE" | "REFUND";

// uma linha do extrato (GET /wallet/entries)
export interface StatementEntry {
  id: string;
  type: LedgerEntryType;
  balance: "available" | "held";
  amountCents: number;
  holdId?: string;
  proposalId?: string;
  dealId?: string;
  createdAt: string;
}

// ---------- propostas ----------

export type ProposalStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED" | "EXPIRED" | "SUPERSEDED";

export interface Proposal {
  id: string;
  type: "TRADE" | "PURCHASE";
  authorId: string;
  recipientId: string;
  offeredShirtIds: string[]; // do autor para quem recebe (troca)
  requestedShirtIds: string[]; // de quem recebe para o autor
  listingId?: string;
  amountCents?: number;
  status: ProposalStatus;
  expiresAt: string;
  dealId?: string;
  closedAt?: string;
  createdAt: string;
}

// ---------- negócios ----------

export type DealStatus = "AWAITING_SHIPMENT" | "IN_TRANSIT" | "DISPUTED" | "COMPLETED" | "CANCELLED";

export interface Shipment {
  fromUserId: string;
  toUserId: string;
  items: { shirtId: string; team: string; season: string; size: string; condition: string }[];
  status: "PENDING" | "SHIPPED" | "RECEIVED";
  trackingCode?: string;
  shippedAt?: string;
  receivedAt?: string;
  toAddress?: Address; // só no detalhe, para quem envia
}

export interface Deal {
  id: string;
  origin: { type: "PROPOSAL"; refId: string };
  partyIds: string[];
  shirtIds: string[];
  shipments: Shipment[];
  payment?: {
    payerId: string;
    payeeId: string;
    amountCents: number;
    status: "IN_ESCROW" | "SETTLED" | "REFUNDED";
  };
  status: DealStatus;
  dispute?: {
    openedById?: string;
    reason: string;
    openedAt: string;
    resolution?: { outcome: "COMPLETE" | "CANCEL"; justification: string; mediatorId: string; resolvedAt: string };
  };
  shipBy: string;
  history: { status: DealStatus; at: string; note?: string }[];
  createdAt: string;
}
