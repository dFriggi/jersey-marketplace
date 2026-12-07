import type { ListingOutcome, ListingStatus, ListingType } from "./listing.model";
import type { OwnershipVia, ShirtEdition, ShirtKind, ShirtState } from "./shirt.model";

// a camisa como os outros módulos enxergam (contrato do plano de ação)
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

// o anúncio como o catalog enxerga
export interface Listing {
  id: string;
  shirtId: string;
  sellerId: string;
  type: ListingType;
  priceCents?: number;
  status: ListingStatus;
  open: boolean;
  // como a camisa estava quando foi anunciada
  snapshot: { condition: string; photos: string[] };
  outcome?: ListingOutcome;
  createdAt: Date;
  closedAt?: Date;
}

// o que a compra direta precisa saber do anúncio de venda
export interface ActiveSaleListing {
  id: string;
  sellerId: string;
  priceCents: number;
}

// filtros da vitrine; o que vier vazio não filtra
export interface ShowcaseQuery {
  team?: string;
  size?: string;
  page: number;
  pageSize: number;
}

// um item da vitrine: o anúncio de venda com o que o comprador precisa ver da camisa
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
  createdAt: Date;
}

// o que o dono informa ao cadastrar uma camisa
export interface NewShirtInput {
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

// a camisa pronta para ser gravada: o que o dono informou, o dono e a primeira entrada da procedência
export interface ShirtDraft extends NewShirtInput {
  ownerId: string;
  ownerHistory: { userId: string; acquiredAt: Date; via: "REGISTERED" }[];
}

// a camisa completa, com a procedência, para a página da camisa
export interface ShirtDetails extends ShirtSummary {
  country: string;
  league: string;
  kind: ShirtKind;
  edition: ShirtEdition;
  description?: string;
  ownerHistory: { userId: string; acquiredAt: Date; via: OwnershipVia; dealId?: string }[];
  createdAt: Date;
}

// o anúncio de venda pronto para ser gravado
export interface ListingDraft {
  shirtId: string;
  sellerId: string;
  type: "SALE";
  priceCents: number;
  snapshot: { condition: string; photos: string[]; description?: string };
}

// a página da camisa: a camisa completa e a procedência (donos e anúncios, com os preços praticados)
export interface ShirtPage extends ShirtDetails {
  listings: {
    id: string;
    priceCents?: number;
    status: ListingStatus;
    outcome?: ListingOutcome;
    createdAt: Date;
    closedAt?: Date;
  }[];
}
