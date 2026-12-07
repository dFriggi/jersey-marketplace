import { describe, expect, it } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { DomainEventModel } from "../../../src/core/events/domain-event.model";
import { reserveShirts } from "../../../src/modules/catalog";
import { ListingModel } from "../../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { enforceShippingDeadlines, openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { SHIPPING_DEADLINE_MS } from "../../../src/modules/deals/deals.rules";
import {
  listDisputes,
  openDispute,
  receiveDeal,
  resolveDispute,
  shipDeal,
} from "../../../src/modules/deals/deals.service";
import { hold, moveToEscrow } from "../../../src/modules/wallet";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// RN-13 e RN-14, quem tem uma remessa a caminho relata um problema, o negócio congela e o mediador decide

const REASON = "Chegou a camisa de outro time";
const WHY = "A vendedora não mandou foto da postagem";

const origin = () => ({ type: "PROPOSAL" as const, refId: newUserId() });
const ship = (dealId: string, userId: string) => shipDeal({ dealId, userId, trackingCode: "BR123" });
const dispute = (dealId: string, userId: string) => openDispute({ dealId, userId, reason: REASON });
const resolve = (dealId: string, mediatorId: string, outcome: "COMPLETE" | "CANCEL") =>
  resolveDispute({ dealId, mediatorId, outcome, justification: WHY });

const dealOf = (dealId: string) => DealModel.findById(dealId).lean();
const shirtOf = (shirtId: string) => ShirtModel.findById(shirtId).lean();
const holdStatusOf = async (holdId: string) => (await HoldModel.findById(holdId).lean())?.status;
const listingStatusOf = async (listingId: string) => (await ListingModel.findById(listingId).lean())?.status;

describe("disputa e mediação", () => {
  useTestDatabase();

  const mediator = newUserId();

  async function aShippedPurchase() {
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
    await moveToEscrow({ holdId, dealId, beneficiaryId: seller });
    await ship(dealId, seller);
    return { seller, buyer, shirtId, listingId, holdId, dealId };
  }

  async function aTrade() {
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
    return { ana, bia, anaShirt, biaShirt, dealId };
  }

  async function aDisputedPurchase() {
    const purchase = await aShippedPurchase();
    await dispute(purchase.dealId, purchase.buyer);
    return purchase;
  }

  describe("abrir a disputa", () => {
    it("o comprador, com a camisa a caminho, abre a disputa e o negócio congela em DISPUTED", async () => {
      setClock(fixedClock("2026-12-03T12:00:00Z"));
      const { buyer, dealId } = await aShippedPurchase();

      const disputed = await dispute(dealId, buyer);

      expect(disputed).toMatchObject({
        status: "DISPUTED",
        active: true,
        dispute: { openedById: buyer, reason: REASON, openedAt: new Date("2026-12-03T12:00:00Z") },
      });
      expect(disputed.history.at(-1)).toEqual({
        status: "DISPUTED",
        at: new Date("2026-12-03T12:00:00Z"),
        note: REASON,
      });
    });

    it("o dinheiro continua no escrow e a camisa continua reservada", async () => {
      const { holdId, shirtId, buyer } = await aDisputedPurchase();

      expect(await holdStatusOf(holdId)).toBe("IN_ESCROW");
      expect((await shirtOf(shirtId))?.state).toBe("RESERVED");
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
    });

    it("congelado, o comprador não consegue mais confirmar o recebimento", async () => {
      const { buyer, dealId } = await aDisputedPurchase();

      await expect(receiveDeal({ dealId, userId: buyer })).rejects.toMatchObject({
        kind: "conflict",
        code: "deal_disputed",
      });
    });

    it("congelada, a troca não aceita o envio da outra remessa", async () => {
      const { ana, bia, dealId } = await aTrade();
      await ship(dealId, ana);
      await dispute(dealId, bia);

      await expect(ship(dealId, bia)).rejects.toMatchObject({ kind: "conflict", code: "deal_disputed" });
    });

    it("a vendedora, que não tem nada a caminho, não abre disputa", async () => {
      const { seller, dealId } = await aShippedPurchase();

      await expect(dispute(dealId, seller)).rejects.toMatchObject({ code: "nothing_in_transit" });
      expect((await dealOf(dealId))?.status).toBe("IN_TRANSIT");
    });

    it("quem não participa recebe 403", async () => {
      const { dealId } = await aShippedPurchase();

      await expect(dispute(dealId, newUserId())).rejects.toMatchObject({ kind: "forbidden", code: "not_deal_party" });
    });

    it("negócio inexistente responde deal_not_found", async () => {
      await expect(dispute(newUserId(), newUserId())).rejects.toMatchObject({ code: "deal_not_found" });
    });

    it("disputa e recebimento ao mesmo tempo, só um vence e o dinheiro fica num lugar só", async () => {
      const { buyer, seller, holdId, dealId } = await aShippedPurchase();

      const [disputed, received] = await Promise.allSettled([
        dispute(dealId, buyer),
        receiveDeal({ dealId, userId: buyer }),
      ]);

      expect([disputed.status, received.status].sort()).toEqual(["fulfilled", "rejected"]);
      if (disputed.status === "fulfilled") {
        expect((await dealOf(dealId))?.status).toBe("DISPUTED");
        expect(await holdStatusOf(holdId)).toBe("IN_ESCROW");
      } else {
        expect((await dealOf(dealId))?.status).toBe("COMPLETED");
        expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      }
    });
  });

  describe("o mediador conclui", () => {
    it("a vendedora recebe o valor e a camisa passa para o comprador, com a justificativa no histórico", async () => {
      const { seller, buyer, shirtId, holdId, dealId } = await aDisputedPurchase();

      const resolved = await resolve(dealId, mediator, "COMPLETE");

      expect(resolved).toMatchObject({
        status: "COMPLETED",
        active: false,
        payment: { status: "SETTLED" },
        dispute: { resolution: { outcome: "COMPLETE", justification: WHY, mediatorId: mediator } },
      });
      expect(resolved.history.at(-1)).toMatchObject({ status: "COMPLETED", note: WHY });
      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await holdStatusOf(holdId)).toBe("SETTLED");
      expect(String((await shirtOf(shirtId))?.ownerId)).toBe(buyer);
    });

    it("o negócio concluído pela mediação conta para a reputação, como qualquer conclusão", async () => {
      const { dealId } = await aDisputedPurchase();

      await resolve(dealId, mediator, "COMPLETE");

      expect(await DomainEventModel.countDocuments({ type: "DEAL_COMPLETED" })).toBe(1);
    });

    it("não conclui a troca em que uma remessa nem saiu, e nada muda", async () => {
      const { ana, bia, dealId } = await aTrade();
      await ship(dealId, ana);
      await dispute(dealId, bia);

      await expect(resolve(dealId, mediator, "COMPLETE")).rejects.toMatchObject({ code: "shipment_pending" });
      expect((await dealOf(dealId))?.status).toBe("DISPUTED");
    });
  });

  describe("o mediador cancela", () => {
    it("o comprador recebe o valor de volta e a camisa fica livre com a vendedora, de volta à vitrine", async () => {
      const { seller, buyer, shirtId, listingId, holdId, dealId } = await aDisputedPurchase();

      const resolved = await resolve(dealId, mediator, "CANCEL");

      expect(resolved).toMatchObject({
        status: "CANCELLED",
        active: false,
        payment: { status: "REFUNDED" },
        dispute: { resolution: { outcome: "CANCEL", justification: WHY } },
      });
      expect(resolved.history.at(-1)).toMatchObject({ status: "CANCELLED", note: WHY });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
      expect(await holdStatusOf(holdId)).toBe("RELEASED");
      const shirt = await shirtOf(shirtId);
      expect(shirt?.state).toBe("FREE");
      expect(String(shirt?.ownerId)).toBe(seller);
      expect(await listingStatusOf(listingId)).toBe("ACTIVE");
    });

    it("a troca que o job levou para a disputa é cancelada e as duas camisas ficam livres com os donos", async () => {
      const clock = fixedClock("2026-12-01T12:00:00Z");
      setClock(clock);
      const { ana, bia, anaShirt, biaShirt, dealId } = await aTrade();
      await ship(dealId, ana);
      clock.advance(SHIPPING_DEADLINE_MS + 1);
      await enforceShippingDeadlines();

      await resolve(dealId, mediator, "CANCEL");

      expect((await dealOf(dealId))?.status).toBe("CANCELLED");
      expect(await shirtOf(anaShirt)).toMatchObject({ state: "FREE" });
      expect(String((await shirtOf(anaShirt))?.ownerId)).toBe(ana);
      expect(String((await shirtOf(biaShirt))?.ownerId)).toBe(bia);
      expect((await shirtOf(biaShirt))?.state).toBe("FREE");
    });
  });

  describe("recusas da mediação", () => {
    it("quem participa do negócio não decide a própria disputa", async () => {
      const { buyer, dealId } = await aDisputedPurchase();

      await expect(resolve(dealId, buyer, "CANCEL")).rejects.toMatchObject({
        kind: "forbidden",
        code: "mediator_is_party",
      });
      expect((await dealOf(dealId))?.status).toBe("DISPUTED");
    });

    it("negócio que não está em disputa", async () => {
      const { dealId } = await aShippedPurchase();

      await expect(resolve(dealId, mediator, "CANCEL")).rejects.toMatchObject({ code: "deal_not_disputed" });
    });

    it("decidir duas vezes, a segunda é recusada e o dinheiro volta uma vez só", async () => {
      const { buyer, dealId } = await aDisputedPurchase();
      await resolve(dealId, mediator, "CANCEL");

      await expect(resolve(dealId, mediator, "CANCEL")).rejects.toMatchObject({ code: "deal_not_disputed" });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it("dois mediadores ao mesmo tempo, um concluindo e outro cancelando, só uma decisão vale", async () => {
      const { seller, buyer, dealId } = await aDisputedPurchase();

      const results = await Promise.allSettled([
        resolve(dealId, mediator, "COMPLETE"),
        resolve(dealId, newUserId(), "CANCEL"),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const deal = await dealOf(dealId);
      if (deal?.status === "COMPLETED") {
        expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
        expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
      } else {
        expect(deal?.status).toBe("CANCELLED");
        expect(await balanceOf(seller)).toEqual({ availableCents: 0, heldCents: 0 });
        expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
      }
    });
  });

  it("a lista de disputas traz só os negócios em disputa, as mais antigas primeiro", async () => {
    const clock = fixedClock("2026-12-01T12:00:00Z");
    setClock(clock);
    const first = await aDisputedPurchase();
    clock.advance(1000);
    const second = await aDisputedPurchase();
    await aShippedPurchase();

    const page = await listDisputes({ page: 1, pageSize: 20 });

    expect(page.total).toBe(2);
    expect(page.docs.map((deal) => deal.id)).toEqual([first.dealId, second.dealId]);
  });
});
