import { Types } from "mongoose";
import { ListingModel } from "../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../src/modules/catalog/shirt.model";
import { AccountModel } from "../../src/modules/wallet/account.model";

// dados de exemplo para testes que cruzam catalog, wallet, trading e deals

export function newUserId(): string {
  return new Types.ObjectId().toString();
}

export async function aShirt(ownerId: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const shirt = await ShirtModel.create({
    ownerId,
    team: "Corinthians",
    country: "Brasil",
    league: "Brasileirão",
    season: "2012",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Usada, sem defeitos",
    openToTrade: true,
    ownerHistory: [{ userId: ownerId, acquiredAt: new Date("2020-01-01"), via: "REGISTERED" }],
    ...overrides,
  });

  return String(shirt._id);
}

export async function aSaleListing(shirtId: string, sellerId: string, priceCents: number): Promise<string> {
  const listing = await ListingModel.create({
    shirtId,
    sellerId,
    type: "SALE",
    priceCents,
    snapshot: { condition: "Usada, sem defeitos", photos: [] },
  });
  await ShirtModel.updateOne({ _id: shirtId }, { activeListingId: listing._id });

  return String(listing._id);
}

export async function aWallet(userId: string, availableCents: number): Promise<void> {
  await AccountModel.create({ userId, availableCents });
}

export async function balanceOf(userId: string): Promise<{ availableCents: number; heldCents: number }> {
  const account = await AccountModel.findOne({ userId }).lean();

  return { availableCents: account?.availableCents ?? 0, heldCents: account?.heldCents ?? 0 };
}
