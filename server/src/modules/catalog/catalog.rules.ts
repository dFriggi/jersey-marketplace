import { DomainError, invalidTransition } from "../../core/errors";
import type { Listing, ListingDraft, NewShirtInput, ShirtDetails, ShirtDraft, ShirtSummary } from "./catalog.types";

// regras puras do catalog: decidem sem tocar no banco nem no relógio

export interface TransferInput {
  toUserId: string;
  via: "PURCHASE" | "TRADE";
  dealId: string;
}

// a entrada nova da procedência da camisa
export interface OwnerEntry {
  userId: string;
  acquiredAt: Date;
  via: "PURCHASE" | "TRADE";
  dealId: string;
}

// RN-C04: só camisa RESERVED muda de dono; ganha uma entrada na procedência com a data do negócio
export function decideTransfer(shirt: Pick<ShirtSummary, "state">, input: TransferInput, now: Date): OwnerEntry {
  if (shirt.state !== "RESERVED") throw invalidTransition("shirt", shirt.state, "FREE");

  return { userId: input.toUserId, acquiredAt: now, via: input.via, dealId: input.dealId };
}

// RN-C05: a camisa nasce do dono que cadastrou, com a procedência começando nele (REGISTERED)
export function newShirt(ownerId: string, input: NewShirtInput, now: Date): ShirtDraft {
  return { ...input, ownerId, ownerHistory: [{ userId: ownerId, acquiredAt: now, via: "REGISTERED" }] };
}

// RN-C06: só o dono anuncia; a camisa precisa estar FREE e sem outro anúncio aberto
// o anúncio guarda como a camisa estava no momento (snapshot)
export function decideListing(input: {
  shirt: ShirtDetails;
  openListing: Listing | null;
  actorId: string;
  priceCents: number;
}): ListingDraft {
  const { shirt, openListing, actorId, priceCents } = input;

  if (shirt.ownerId !== actorId) {
    throw new DomainError("forbidden", "not_shirt_owner", "Só o dono pode anunciar esta camisa", {
      shirtId: shirt.id,
    });
  }

  if (shirt.state !== "FREE") {
    throw new DomainError("conflict", "shirt_unavailable", "Esta camisa está em negociação", { shirtId: shirt.id });
  }

  if (openListing) {
    throw new DomainError("conflict", "listing_already_open", "Esta camisa já tem um anúncio aberto", {
      listingId: openListing.id,
    });
  }

  return {
    shirtId: shirt.id,
    sellerId: actorId,
    type: "SALE",
    priceCents,
    snapshot: { condition: shirt.condition, photos: shirt.photos, description: shirt.description },
  };
}

// RN-C07: só o vendedor retira o anúncio, e só enquanto ele está ACTIVE (reservado não sai)
export function decideWithdraw(listing: Pick<Listing, "id" | "sellerId" | "status">, actorId: string): void {
  if (listing.sellerId !== actorId) {
    throw new DomainError("forbidden", "not_listing_seller", "Só quem anunciou pode retirar o anúncio", {
      listingId: listing.id,
    });
  }

  if (listing.status !== "ACTIVE") throw invalidTransition("listing", listing.status, "WITHDRAWN");
}

// RN-C08: só o dono abre ou fecha a camisa para troca
export function decideOpenToTrade(shirt: Pick<ShirtSummary, "id" | "ownerId">, actorId: string): void {
  if (shirt.ownerId !== actorId) {
    throw new DomainError("forbidden", "not_shirt_owner", "Só o dono pode mudar esta camisa", { shirtId: shirt.id });
  }
}
