import { afterEach, describe, expect, it, vi } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { reserveShirts } from "../../../src/modules/catalog";
import { ListingModel } from "../../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { enforceShippingDeadlines, openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { MISSED_DEADLINE_REASON, SHIPPING_DEADLINE_MS } from "../../../src/modules/deals/deals.rules";
import { shipDeal } from "../../../src/modules/deals/deals.service";
import { hold, moveToEscrow } from "../../../src/modules/wallet";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// RN-12. Passou o prazo de envio e ninguém enviou, o job cancela, devolve o escrow e libera as camisas

const origin = () => ({ type: "PROPOSAL" as const, refId: newUserId() });
const ship = (dealId: string, userId: string) => shipDeal({ dealId, userId, trackingCode: "BR123" });

const dealOf = (dealId: string) => DealModel.findById(dealId).lean();
const stateOf = async (shirtId: string) => (await ShirtModel.findById(shirtId).lean())?.state;
const listingStatusOf = async (listingId: string) => (await ListingModel.findById(listingId).lean())?.status;
const holdStatusOf = async (holdId: string) => (await HoldModel.findById(holdId).lean())?.status;

describe("prazo de envio vencido", () => {
  useTestDatabase();
  afterEach(() => vi.restoreAllMocks());

  function aClock() {
    const clock = fixedClock("2026-12-01T12:00:00Z");
    setClock(clock);
    return clock;
  }

  const pastDeadline = (clock: ReturnType<typeof fixedClock>) => clock.advance(SHIPPING_DEADLINE_MS + 1);

  async function aPurchase() {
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

  describe("venda sem envio depois do prazo", () => {
    it("o negócio é cancelado e sai dos ativos, com o cancelamento no histórico", async () => {
      const clock = aClock();
      const { dealId } = await aPurchase();
      pastDeadline(clock);

      expect(await enforceShippingDeadlines()).toBe(1);

      const deal = await dealOf(dealId);
      expect(deal).toMatchObject({ status: "CANCELLED", active: false, payment: { status: "REFUNDED" } });
      expect(deal!.history.at(-1)).toEqual({ status: "CANCELLED", at: clock.now() });
    });

    it("o comprador recebe de volta o valor do escrow", async () => {
      const clock = aClock();
      const { buyer, seller, holdId } = await aPurchase();
      pastDeadline(clock);

      await enforceShippingDeadlines();

      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
      expect(await balanceOf(seller)).toEqual({ availableCents: 0, heldCents: 0 });
      expect(await holdStatusOf(holdId)).toBe("RELEASED");
    });

    it("a camisa volta a ficar livre com a vendedora e o anúncio volta para a vitrine", async () => {
      const clock = aClock();
      const { seller, shirtId, listingId } = await aPurchase();
      pastDeadline(clock);

      await enforceShippingDeadlines();

      const shirt = await ShirtModel.findById(shirtId).lean();
      expect(shirt?.state).toBe("FREE");
      expect(String(shirt?.ownerId)).toBe(seller);
      expect(await listingStatusOf(listingId)).toBe("ACTIVE");
    });

    it("depois do cancelamento, a vendedora não consegue mais enviar", async () => {
      const clock = aClock();
      const { seller, dealId } = await aPurchase();
      pastDeadline(clock);
      await enforceShippingDeadlines();

      await expect(ship(dealId, seller)).rejects.toMatchObject({ kind: "conflict", code: "deal_closed" });
    });

    it("a camisa liberada pode entrar num negócio novo", async () => {
      const clock = aClock();
      const { seller, shirtId } = await aPurchase();
      pastDeadline(clock);
      await enforceShippingDeadlines();

      await reserveShirts([{ shirtId, ownerId: seller }]);
      const { dealId } = await openDeal({
        origin: origin(),
        transfers: [{ shirtId, fromUserId: seller, toUserId: newUserId() }],
      });

      expect((await dealOf(dealId))?.status).toBe("AWAITING_SHIPMENT");
    });
  });

  it("troca sem envio depois do prazo é cancelada e as duas camisas ficam livres com os donos", async () => {
    const clock = aClock();
    const { anaShirt, biaShirt, dealId } = await aTrade();
    pastDeadline(clock);

    expect(await enforceShippingDeadlines()).toBe(1);

    const deal = await dealOf(dealId);
    expect(deal).toMatchObject({ status: "CANCELLED", active: false });
    expect(deal!.payment).toBeUndefined();
    expect(await stateOf(anaShirt)).toBe("FREE");
    expect(await stateOf(biaShirt)).toBe("FREE");
  });

  describe("não cancela", () => {
    it("no último instante do prazo, quando ainda dá para enviar", async () => {
      const clock = aClock();
      const { dealId, shirtId } = await aPurchase();
      clock.advance(SHIPPING_DEADLINE_MS);

      expect(await enforceShippingDeadlines()).toBe(0);
      expect((await dealOf(dealId))?.status).toBe("AWAITING_SHIPMENT");
      expect(await stateOf(shirtId)).toBe("RESERVED");
    });

    it("venda já enviada, mesmo depois do prazo", async () => {
      const clock = aClock();
      const { seller, buyer, dealId } = await aPurchase();
      await ship(dealId, seller);
      pastDeadline(clock);

      expect(await enforceShippingDeadlines()).toBe(0);
      expect((await dealOf(dealId))?.status).toBe("IN_TRANSIT");
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
    });
  });

  describe("troca em que só um lado enviou", () => {
    it("vai para a disputa sem quem a abriu, com o motivo no histórico, e as camisas continuam presas", async () => {
      const clock = aClock();
      const { ana, anaShirt, biaShirt, dealId } = await aTrade();
      await ship(dealId, ana);
      pastDeadline(clock);

      expect(await enforceShippingDeadlines()).toBe(1);

      const deal = await dealOf(dealId);
      expect(deal).toMatchObject({ status: "DISPUTED", active: true, dispute: { reason: MISSED_DEADLINE_REASON } });
      expect(deal!.dispute!.openedById).toBeUndefined();
      expect(deal!.history.at(-1)).toEqual({ status: "DISPUTED", at: clock.now(), note: MISSED_DEADLINE_REASON });
      expect(await stateOf(anaShirt)).toBe("RESERVED");
      expect(await stateOf(biaShirt)).toBe("RESERVED");
    });

    it("rodar de novo não abre outra disputa", async () => {
      const clock = aClock();
      const { ana, dealId } = await aTrade();
      await ship(dealId, ana);
      pastDeadline(clock);
      await enforceShippingDeadlines();

      expect(await enforceShippingDeadlines()).toBe(0);
      expect((await dealOf(dealId))?.history.filter((entry) => entry.status === "DISPUTED")).toHaveLength(1);
    });
  });

  it("rodar de novo não faz nada, o negócio já cancelado não devolve o dinheiro duas vezes", async () => {
    const clock = aClock();
    const { buyer } = await aPurchase();
    pastDeadline(clock);
    await enforceShippingDeadlines();

    expect(await enforceShippingDeadlines()).toBe(0);
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
  });

  it("cancela no máximo o limite por vez, os de prazo mais antigo primeiro", async () => {
    const clock = aClock();
    const first = await aTrade();
    clock.advance(1000);
    const second = await aTrade();
    clock.advance(1000);
    const third = await aTrade();
    pastDeadline(clock);

    expect(await enforceShippingDeadlines(2)).toBe(2);
    expect((await dealOf(first.dealId))?.status).toBe("CANCELLED");
    expect((await dealOf(second.dealId))?.status).toBe("CANCELLED");
    expect((await dealOf(third.dealId))?.status).toBe("AWAITING_SHIPMENT");

    expect(await enforceShippingDeadlines(2)).toBe(1);
  });

  it("3 jobs ao mesmo tempo. Negócio é cancelado uma vez só e o dinheiro volta uma vez só", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clock = aClock();
    const { buyer, dealId } = await aPurchase();
    pastDeadline(clock);

    const results = await Promise.allSettled([
      enforceShippingDeadlines(),
      enforceShippingDeadlines(),
      enforceShippingDeadlines(),
    ]);

    const cancelled = results.map((result) => (result.status === "fulfilled" ? result.value : 0));
    expect(cancelled.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect((await dealOf(dealId))?.history.filter((entry) => entry.status === "CANCELLED")).toHaveLength(1);
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    expect(log).not.toHaveBeenCalled();
  });

  it("se um negócio falha, nada dele muda, o erro vai para o log e os outros são cancelados", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clock = aClock();
    const broken = await aPurchase();
    const ok = await aTrade();
    // a camisa da venda saiu da reserva por fora: liberar falha e a transação do negócio desfaz tudo
    await ShirtModel.updateOne({ _id: broken.shirtId }, { state: "FREE" });
    pastDeadline(clock);

    expect(await enforceShippingDeadlines()).toBe(1);

    expect(log).toHaveBeenCalledOnce();
    expect(await dealOf(broken.dealId)).toMatchObject({ status: "AWAITING_SHIPMENT", active: true });
    expect(await holdStatusOf(broken.holdId)).toBe("IN_ESCROW");
    expect(await balanceOf(broken.buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
    expect((await dealOf(ok.dealId))?.status).toBe("CANCELLED");
  });
});
