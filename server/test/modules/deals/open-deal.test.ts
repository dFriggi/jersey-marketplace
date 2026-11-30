import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { runInTransaction } from "../../../src/core/database/transaction";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { openDeal, type OpenDealInput } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { useTestDatabase } from "../../helpers/database";

const newId = () => new Types.ObjectId().toHexString();
const ana = newId();
const bia = newId();

async function aShirt(ownerId: string, team = "São Paulo") {
  const shirt = await ShirtModel.create({
    ownerId: new Types.ObjectId(ownerId),
    team,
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

const purchaseOf = (shirtId: string, proposalId = newId()): OpenDealInput => ({
  origin: { type: "PROPOSAL", refId: proposalId },
  transfers: [{ shirtId, fromUserId: bia, toUserId: ana }],
  payment: { payerId: ana, payeeId: bia, amountCents: 35000, holdId: newId() },
});

describe("openDeal", () => {
  useTestDatabase();

  it("grava o negócio aguardando envio, com a cópia da camisa, o pagamento e o prazo", async () => {
    setClock(fixedClock("2026-11-29T12:00:00Z"));
    const shirtId = await aShirt(bia);

    const { dealId } = await openDeal(purchaseOf(shirtId));

    const stored = await DealModel.findById(dealId).lean();
    expect(stored).toMatchObject({
      status: "AWAITING_SHIPMENT",
      active: true,
      shipBy: new Date("2026-12-04T12:00:00Z"),
      payment: { amountCents: 35000, status: "IN_ESCROW" },
      history: [{ status: "AWAITING_SHIPMENT", at: new Date("2026-11-29T12:00:00Z") }],
    });
    expect(stored?.shipments).toHaveLength(1);
    expect(stored?.shipments.at(0)).toMatchObject({
      fromUserId: new Types.ObjectId(bia),
      toUserId: new Types.ObjectId(ana),
      status: "PENDING",
      items: [
        { shirtId: new Types.ObjectId(shirtId), team: "São Paulo", season: "2005", condition: "Nova com etiqueta" },
      ],
    });
  });

  it("troca, sem pagamento", async () => {
    const anaShirt = await aShirt(ana, "Santos");
    const biaShirt = await aShirt(bia, "Palmeiras");

    const { dealId } = await openDeal({
      origin: { type: "PROPOSAL", refId: newId() },
      transfers: [
        { shirtId: anaShirt, fromUserId: ana, toUserId: bia },
        { shirtId: biaShirt, fromUserId: bia, toUserId: ana },
      ],
    });

    const stored = await DealModel.findById(dealId).lean();
    expect(stored?.shipments.map((shipment) => shipment.items.at(0)?.team)).toEqual(["Santos", "Palmeiras"]);
    expect(stored?.payment).toBeUndefined();
  });

  it("camisa que não existe", async () => {
    await expect(openDeal(purchaseOf(newId()))).rejects.toMatchObject({ kind: "not_found", code: "shirt_not_found" });
    expect(await DealModel.countDocuments()).toBe(0);
  });

  it("entrada inválida, nenhum negócio é gravado", async () => {
    const shirtId = await aShirt(bia);

    await expect(
      openDeal({
        origin: { type: "PROPOSAL", refId: newId() },
        transfers: [{ shirtId, fromUserId: bia, toUserId: bia }],
      })
    ).rejects.toMatchObject({ code: "self_transfer" });
    expect(await DealModel.countDocuments()).toBe(0);
  });

  it("camisa que já está num negócio ativo", async () => {
    const shirtId = await aShirt(bia);
    await openDeal(purchaseOf(shirtId));

    await expect(openDeal(purchaseOf(shirtId))).rejects.toMatchObject({ kind: "conflict" });
    expect(await DealModel.countDocuments()).toBe(1);
  });

  it("a mesma proposta não abre dois negócios", async () => {
    const proposalId = newId();
    await openDeal(purchaseOf(await aShirt(bia), proposalId));

    await expect(openDeal(purchaseOf(await aShirt(bia), proposalId))).rejects.toMatchObject({ kind: "conflict" });
  });

  it("dentro da transação do aceite, se algo falha depois, o negócio é desfeito junto", async () => {
    const shirtId = await aShirt(bia);

    await expect(
      runInTransaction(async () => {
        await openDeal(purchaseOf(shirtId));
        throw new Error("o escrow falhou");
      })
    ).rejects.toThrow("o escrow falhou");

    expect(await DealModel.countDocuments()).toBe(0);
  });
});
