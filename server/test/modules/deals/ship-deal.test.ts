import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { shipDeal } from "../../../src/modules/deals/deals.service";
import { useTestDatabase } from "../../helpers/database";

const OPENED_AT = "2026-11-29T12:00:00.000Z";
const newId = () => new Types.ObjectId().toHexString();
const ana = newId();
const bia = newId();

async function aShirt(ownerId: string) {
  const shirt = await ShirtModel.create({
    ownerId: new Types.ObjectId(ownerId),
    team: "São Paulo",
    country: "Brasil",
    league: "Brasileirão",
    season: "2005",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Nova com etiqueta",
    openToTrade: true,
  });
  return shirt._id.toHexString();
}

async function aPurchase() {
  const shirtId = await aShirt(bia);
  const { dealId } = await openDeal({
    origin: { type: "PROPOSAL", refId: newId() },
    transfers: [{ shirtId, fromUserId: bia, toUserId: ana }],
    payment: { payerId: ana, payeeId: bia, amountCents: 35000, holdId: newId() },
  });
  return dealId;
}

async function aTrade() {
  const anaShirt = await aShirt(ana);
  const biaShirt = await aShirt(bia);
  const { dealId } = await openDeal({
    origin: { type: "PROPOSAL", refId: newId() },
    transfers: [
      { shirtId: anaShirt, fromUserId: ana, toUserId: bia },
      { shirtId: biaShirt, fromUserId: bia, toUserId: ana },
    ],
  });
  return dealId;
}

const ship = (dealId: string, userId: string) => shipDeal({ dealId, userId, trackingCode: "BR123" });
const statusesOf = async (dealId: string) =>
  (await DealModel.findById(dealId).lean())?.shipments.map((shipment) => shipment.status);

describe("shipDeal", () => {
  useTestDatabase();

  it("o vendedor envia, a remessa sai com o rastreio e o negócio vira IN_TRANSIT", async () => {
    const clock = fixedClock(OPENED_AT);
    setClock(clock);
    const dealId = await aPurchase();
    clock.advance(60_000);
    const shippedAt = new Date(Date.parse(OPENED_AT) + 60_000);

    const deal = await ship(dealId, bia);

    expect(deal).toMatchObject({
      status: "IN_TRANSIT",
      shipments: [{ status: "SHIPPED", trackingCode: "BR123", shippedAt }],
      history: [
        { status: "AWAITING_SHIPMENT", at: new Date(OPENED_AT) },
        { status: "IN_TRANSIT", at: shippedAt },
      ],
      version: 1,
    });
    expect(await DealModel.findById(dealId).lean()).toMatchObject({ status: "IN_TRANSIT", version: 1 });
  });

  it("a primeira remessa não muda o status, a segunda muda", async () => {
    const dealId = await aTrade();

    expect((await ship(dealId, ana)).status).toBe("AWAITING_SHIPMENT");
    expect((await ship(dealId, bia)).status).toBe("IN_TRANSIT");
    expect(await statusesOf(dealId)).toEqual(["SHIPPED", "SHIPPED"]);
  });

  it("as duas partes enviando ao mesmo tempo, as duas gravam e o negócio vira IN_TRANSIT", async () => {
    const dealId = await aTrade();

    const results = await Promise.allSettled([ship(dealId, ana), ship(dealId, bia)]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await DealModel.findById(dealId).lean()).toMatchObject({ status: "IN_TRANSIT", version: 2 });
    expect(await statusesOf(dealId)).toEqual(["SHIPPED", "SHIPPED"]);
  });

  it("o mesmo vendedor enviando duas vezes ao mesmo tempo, só uma vence", async () => {
    const dealId = await aPurchase();

    const results = await Promise.allSettled([ship(dealId, bia), ship(dealId, bia)]);

    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: "invalid_transition" });
    expect((await DealModel.findById(dealId).lean())?.history).toHaveLength(2);
  });

  it("recusa da regra vira o erro dela e nada é gravado", async () => {
    const dealId = await aPurchase();

    await expect(ship(dealId, ana)).rejects.toMatchObject({ kind: "business_rule", code: "nothing_to_ship" });
    expect(await DealModel.findById(dealId).lean()).toMatchObject({ status: "AWAITING_SHIPMENT", version: 0 });
  });

  it("depois do prazo, recusa com shipping_deadline_passed", async () => {
    const clock = fixedClock(OPENED_AT);
    setClock(clock);
    const dealId = await aPurchase();
    clock.advance(5 * 24 * 60 * 60 * 1000 + 1);

    await expect(ship(dealId, bia)).rejects.toMatchObject({ code: "shipping_deadline_passed" });
  });

  it.each([newId(), "abc"])("negócio inexistente (%s) responde deal_not_found", async (dealId) => {
    await expect(ship(dealId, bia)).rejects.toMatchObject({ kind: "not_found", code: "deal_not_found" });
  });
});
