import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { DealRepository } from "../../../src/modules/deals/deal.repository";
import type { NewDeal } from "../../../src/modules/deals/deal.types";
import { useTestDatabase } from "../../helpers/database";

const repository = new DealRepository();
const newId = () => new Types.ObjectId().toHexString();

const buyer = newId();
const seller = newId();
const SHIP_BY = new Date("2026-12-01T12:00:00Z");
const OPENED_AT = new Date("2026-11-26T12:00:00Z");

const shirtItem = (shirtId: string) => ({ shirtId, team: "São Paulo", season: "2005", size: "M", condition: "Nova" });

function aPurchase(overrides: Partial<NewDeal> = {}): NewDeal {
  const shirtId = newId();
  return {
    origin: { type: "PROPOSAL", refId: newId() },
    partyIds: [seller, buyer],
    shirtIds: [shirtId],
    shipments: [{ fromUserId: seller, toUserId: buyer, items: [shirtItem(shirtId)] }],
    payment: { payerId: buyer, payeeId: seller, amountCents: 35000, holdId: newId() },
    shipBy: SHIP_BY,
    history: [{ status: "AWAITING_SHIPMENT", at: OPENED_AT }],
    ...overrides,
  };
}

describe("DealRepository", () => {
  useTestDatabase();

  it("create devolve o negócio com todos os ids em texto, inclusive os de dentro", async () => {
    const input = aPurchase();

    const deal = await repository.create(input);

    expect(deal).toEqual({
      id: expect.any(String),
      origin: input.origin,
      partyIds: [seller, buyer],
      shirtIds: input.shirtIds,
      shipments: [{ ...input.shipments[0], status: "PENDING" }],
      payment: { ...input.payment, status: "IN_ESCROW" },
      status: "AWAITING_SHIPMENT",
      active: true,
      shipBy: SHIP_BY,
      history: [{ status: "AWAITING_SHIPMENT", at: OPENED_AT }],
      version: 0,
      createdAt: expect.any(Date),
    });
  });

  it("no banco os ids viram ObjectId", async () => {
    const deal = await repository.create(aPurchase());

    const stored = await DealModel.findById(deal.id).lean();

    expect(stored?.partyIds.at(0)).toBeInstanceOf(Types.ObjectId);
    expect(stored?.shipments.at(0)?.items.at(0)?.shirtId).toBeInstanceOf(Types.ObjectId);
    expect(stored?.payment?.holdId).toBeInstanceOf(Types.ObjectId);
  });

  it("findById devolve o mesmo negócio", async () => {
    const created = await repository.create(aPurchase());

    expect(await repository.findById(created.id)).toEqual(created);
  });

  it("uma troca não tem pagamento", async () => {
    const deal = await repository.create(aPurchase({ payment: undefined }));

    expect(deal.payment).toBeUndefined();
  });

  it("camisa que já está num negócio ativo é recusada com 409", async () => {
    const first = await repository.create(aPurchase());

    await expect(
      repository.create(aPurchase({ shirtIds: first.shirtIds, origin: { type: "PROPOSAL", refId: newId() } }))
    ).rejects.toMatchObject({ kind: "conflict", code: "duplicate_shirtIds" });
  });

  it("a mesma proposta não abre dois negócios", async () => {
    const first = await repository.create(aPurchase());

    await expect(repository.create(aPurchase({ origin: first.origin }))).rejects.toMatchObject({
      kind: "conflict",
    });
  });
});
