import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { reserveShirts, transferShirt } from "../../../src/modules/catalog";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { ShirtRepository } from "../../../src/modules/catalog/shirt.repository";
import { useTestDatabase } from "../../helpers/database";

const shirts = new ShirtRepository();
const newId = () => new Types.ObjectId().toHexString();

async function aShirtOf(ownerId: string, overrides: Record<string, unknown> = {}) {
  const owner = new Types.ObjectId(ownerId);
  const shirt = await ShirtModel.create({
    ownerId: owner,
    team: "São Paulo",
    country: "Brasil",
    league: "Brasileirão",
    season: "2005",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Nova com etiqueta",
    openToTrade: false,
    ownerHistory: [{ userId: owner, acquiredAt: new Date("2026-01-01T00:00:00Z"), via: "REGISTERED" }],
    ...overrides,
  });
  return shirt._id.toHexString();
}

describe("repository de camisas: setOpenToTradeIfOwner", () => {
  useTestDatabase();

  it("abre a camisa para troca quando quem pede é o dono", async () => {
    const owner = newId();
    const shirtId = await aShirtOf(owner);

    const updated = await shirts.setOpenToTradeIfOwner(shirtId, owner, true);

    expect(updated).toMatchObject({ id: shirtId, ownerId: owner, openToTrade: true });
  });

  it("depois que a camisa muda de dono, devolve null para o dono antigo e não mexe no openToTrade", async () => {
    const oldOwner = newId();
    const newOwner = newId();
    const shirtId = await aShirtOf(oldOwner);
    await reserveShirts([{ shirtId, ownerId: oldOwner }]);
    await transferShirt({ shirtId, toUserId: newOwner, via: "PURCHASE", dealId: newId() });
    const before = await ShirtModel.findById(shirtId).lean();

    const updated = await shirts.setOpenToTradeIfOwner(shirtId, oldOwner, true);

    expect(updated).toBeNull();
    const after = await ShirtModel.findById(shirtId).lean();
    expect(after?.ownerId.toHexString()).toBe(newOwner);
    expect(after?.openToTrade).toBe(false);
    expect(after?.version).toBe(before?.version);
  });
});
