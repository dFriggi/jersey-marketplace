import { describe, expect, it } from "vitest";
import { DomainEventModel } from "../../../src/core/events/domain-event.model";
import { reserveShirts } from "../../../src/modules/catalog";
import { ListingModel } from "../../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { receiveDeal, shipDeal } from "../../../src/modules/deals/deals.service";
import { hold, moveToEscrow } from "../../../src/modules/wallet";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

const origin = () => ({ type: "PROPOSAL" as const, refId: newUserId() });
const receive = (dealId: string, userId: string) => receiveDeal({ dealId, userId });
const ship = (dealId: string, userId: string) => shipDeal({ dealId, userId, trackingCode: "BR123" });

const shirtOf = (shirtId: string) => ShirtModel.findById(shirtId).lean();
const dealOf = (dealId: string) => DealModel.findById(dealId).lean();
const completedEvents = () => DomainEventModel.find({ type: "DEAL_COMPLETED" }).lean();

// venda já enviada, como o aceite deixa: camisa e anúncio reservados e o valor do comprador no escrow
async function aShippedPurchase({ escrow = true } = {}) {
  const seller = newUserId();
  const buyer = newUserId();
  const shirtId = await aShirt(seller, { openToTrade: false });
  const listingId = await aSaleListing(shirtId, seller, 35000);
  await aWallet(buyer, 50000);
  const { holdId } = await hold({ userId: buyer, amountCents: 35000, reason: origin() });
  await reserveShirts([{ shirtId, ownerId: seller }]);
  const { dealId } = await openDeal({
    origin: origin(),
    transfers: [{ shirtId, fromUserId: seller, toUserId: buyer }],
    payment: { payerId: buyer, payeeId: seller, amountCents: 35000, holdId },
  });
  if (escrow) await moveToEscrow({ holdId, dealId, beneficiaryId: seller });
  await ship(dealId, seller);
  return { seller, buyer, shirtId, listingId, holdId, dealId };
}

// troca com as duas remessas enviadas
async function aShippedTrade() {
  const ana = newUserId();
  const bia = newUserId();
  const anaShirt = await aShirt(ana);
  const biaShirt = await aShirt(bia);
  await reserveShirts([
    { shirtId: anaShirt, ownerId: ana },
    { shirtId: biaShirt, ownerId: bia },
  ]);
  const { dealId } = await openDeal({
    origin: origin(),
    transfers: [
      { shirtId: anaShirt, fromUserId: ana, toUserId: bia },
      { shirtId: biaShirt, fromUserId: bia, toUserId: ana },
    ],
  });
  await ship(dealId, ana);
  await ship(dealId, bia);
  return { ana, bia, anaShirt, biaShirt, dealId };
}

describe("receiveDeal", () => {
  useTestDatabase();

  describe("venda", () => {
    it("o comprador confirma e o negócio conclui: o dinheiro vai para a vendedora e a camisa para o comprador", async () => {
      const { seller, buyer, shirtId, listingId, holdId, dealId } = await aShippedPurchase();

      const deal = await receive(dealId, buyer);

      expect(deal).toMatchObject({ status: "COMPLETED", active: false, payment: { status: "SETTLED" } });
      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
      expect((await HoldModel.findById(holdId).lean())?.status).toBe("SETTLED");

      const shirt = await shirtOf(shirtId);
      expect(String(shirt?.ownerId)).toBe(buyer);
      expect(shirt?.state).toBe("FREE");
      expect(shirt?.ownerHistory.at(-1)).toMatchObject({ via: "PURCHASE" });
      expect(String(shirt?.ownerHistory.at(-1)?.dealId)).toBe(dealId);
      expect(await ListingModel.findById(listingId).lean()).toMatchObject({ status: "CLOSED", outcome: "SOLD" });
    });

    it("publica o DEAL_COMPLETED com as duas partes, para a reputação", async () => {
      const { seller, buyer, dealId } = await aShippedPurchase();

      await receive(dealId, buyer);

      const events = await completedEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: "PENDING", payload: { dealId, partyIds: [seller, buyer] } });
    });

    it("o mesmo comprador confirmando duas vezes ao mesmo tempo: conclui uma vez só", async () => {
      const { seller, buyer, dealId } = await aShippedPurchase();

      const results = await Promise.allSettled([receive(dealId, buyer), receive(dealId, buyer)]);

      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await completedEvents()).toHaveLength(1);
    });

    it("se a conclusão falhar, nada é gravado: nem o recebimento, nem a camisa, nem o evento", async () => {
      // sem o escrow, o settle recusa: a falha acontece depois de o recebimento já ter sido gravado
      const { seller, buyer, shirtId, dealId } = await aShippedPurchase({ escrow: false });
      const before = await dealOf(dealId);

      await expect(receive(dealId, buyer)).rejects.toMatchObject({ code: "invalid_transition" });

      expect(await dealOf(dealId)).toEqual(before);
      expect(String((await shirtOf(shirtId))?.ownerId)).toBe(seller);
      expect(await completedEvents()).toHaveLength(0);
    });

    it("a vendedora não confirma o recebimento (nothing_to_receive) e nada muda", async () => {
      const { seller, dealId } = await aShippedPurchase();
      const before = await dealOf(dealId);

      await expect(receive(dealId, seller)).rejects.toMatchObject({ code: "nothing_to_receive" });
      expect(await dealOf(dealId)).toEqual(before);
    });
  });

  describe("troca", () => {
    it("a primeira confirmação não conclui: as camisas continuam reservadas e não há evento", async () => {
      const { bia, anaShirt, dealId } = await aShippedTrade();

      const deal = await receive(dealId, bia);

      expect(deal).toMatchObject({ status: "IN_TRANSIT", active: true });
      expect((await shirtOf(anaShirt))?.state).toBe("RESERVED");
      expect(await completedEvents()).toHaveLength(0);
    });

    it("a segunda confirmação conclui: cada camisa vai para quem recebeu, com via TRADE", async () => {
      const { ana, bia, anaShirt, biaShirt, dealId } = await aShippedTrade();
      await receive(dealId, bia);

      const deal = await receive(dealId, ana);

      expect(deal).toMatchObject({ status: "COMPLETED", active: false });
      expect(deal.payment).toBeUndefined();
      expect(String((await shirtOf(anaShirt))?.ownerId)).toBe(bia);
      expect(String((await shirtOf(biaShirt))?.ownerId)).toBe(ana);
      expect((await shirtOf(anaShirt))?.ownerHistory.at(-1)?.via).toBe("TRADE");
      expect(await completedEvents()).toHaveLength(1);
    });

    it("as duas partes confirmando ao mesmo tempo: as duas gravam e o negócio conclui uma vez", async () => {
      const { ana, bia, anaShirt, dealId } = await aShippedTrade();

      const results = await Promise.allSettled([receive(dealId, ana), receive(dealId, bia)]);

      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await dealOf(dealId)).toMatchObject({ status: "COMPLETED", active: false });
      expect((await shirtOf(anaShirt))?.ownerHistory).toHaveLength(2);
      expect(await completedEvents()).toHaveLength(1);
    });
  });

  it.each([newUserId(), "abc"])("negócio inexistente (%s) responde deal_not_found", async (dealId) => {
    await expect(receive(dealId, newUserId())).rejects.toMatchObject({ kind: "not_found", code: "deal_not_found" });
  });
});
