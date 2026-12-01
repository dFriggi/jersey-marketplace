import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { DealRepository } from "../../../src/modules/deals/deal.repository";
import type { DealHistoryEntry, NewDeal } from "../../../src/modules/deals/deal.types";
import type { ShipmentUpdate } from "../../../src/modules/deals/deals.rules";
import { useTestDatabase } from "../../helpers/database";

const repository = new DealRepository();
const newId = () => new Types.ObjectId().toHexString();

const buyer = newId();
const seller = newId();
const SHIP_BY = new Date("2026-12-01T12:00:00Z");
const OPENED_AT = new Date("2026-11-26T12:00:00Z");
const SHIPPED_AT = new Date("2026-11-27T12:00:00Z");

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

  describe("markShipped", () => {
    function aTrade(): NewDeal {
      const sellerShirt = newId();
      const buyerShirt = newId();
      return aPurchase({
        shirtIds: [sellerShirt, buyerShirt],
        shipments: [
          { fromUserId: seller, toUserId: buyer, items: [shirtItem(sellerShirt)] },
          { fromUserId: buyer, toUserId: seller, items: [shirtItem(buyerShirt)] },
        ],
        payment: undefined,
      });
    }

    const inTransit: DealHistoryEntry = { status: "IN_TRANSIT", at: SHIPPED_AT };
    const shipped = (index: number, statusChange?: DealHistoryEntry): ShipmentUpdate => ({
      index,
      trackingCode: `BR${index}`,
      shippedAt: SHIPPED_AT,
      ...(statusChange ? { statusChange } : {}),
    });

    it("marca a remessa como enviada, muda o status, registra no histórico e sobe a versão", async () => {
      const deal = await repository.create(aPurchase());

      const updated = await repository.markShipped(deal.id, 0, shipped(0, inTransit));

      expect(updated).toEqual({
        ...deal,
        shipments: [{ ...deal.shipments[0], status: "SHIPPED", trackingCode: "BR0", shippedAt: SHIPPED_AT }],
        status: "IN_TRANSIT",
        history: [...deal.history, inTransit],
        version: 1,
      });
    });

    it("sem statusChange, só a remessa muda. O status e o histórico ficam como estavam", async () => {
      const deal = await repository.create(aTrade());

      const updated = await repository.markShipped(deal.id, 0, shipped(1));

      expect(updated?.shipments.map((shipment) => shipment.status)).toEqual(["PENDING", "SHIPPED"]);
      expect(updated).toMatchObject({ status: "AWAITING_SHIPMENT", history: deal.history, version: 1 });
    });

    it("com a versão desatualizada, devolve null e não grava nada", async () => {
      const deal = await repository.create(aTrade());
      await repository.markShipped(deal.id, 0, shipped(0));

      expect(await repository.markShipped(deal.id, 0, shipped(1, inTransit))).toBeNull();

      const stored = await repository.findById(deal.id);
      expect(stored?.shipments.map((shipment) => shipment.status)).toEqual(["SHIPPED", "PENDING"]);
      expect(stored).toMatchObject({ status: "AWAITING_SHIPMENT", history: deal.history, version: 1 });
    });

    it("negócio inexistente devolve null", async () => {
      expect(await repository.markShipped(newId(), 0, shipped(0, inTransit))).toBeNull();
    });

    it("as duas partes enviando ao mesmo tempo, com a mesma versão, só uma grava", async () => {
      const deal = await repository.create(aTrade());

      const results = await Promise.allSettled([
        repository.markShipped(deal.id, 0, shipped(0)),
        repository.markShipped(deal.id, 0, shipped(1)),
      ]);

      const written = results.filter((result) => result.status === "fulfilled" && result.value !== null);
      expect(written).toHaveLength(1);
      const stored = await repository.findById(deal.id);
      expect(stored?.shipments.filter((shipment) => shipment.status === "SHIPPED")).toHaveLength(1);
      expect(stored?.version).toBe(1);
    });
  });
});
