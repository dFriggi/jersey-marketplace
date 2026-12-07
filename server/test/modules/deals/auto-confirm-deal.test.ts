import { afterEach, describe, expect, it, vi } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { DomainEventModel } from "../../../src/core/events/domain-event.model";
import { reserveShirts } from "../../../src/modules/catalog";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { confirmOverdueReceipts, openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { AUTO_CONFIRM_MS, AUTO_CONFIRM_NOTE } from "../../../src/modules/deals/deals.rules";
import { openDispute, receiveDeal, shipDeal } from "../../../src/modules/deals/deals.service";
import { hold, moveToEscrow } from "../../../src/modules/wallet";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// RN-15, 30 dias depois do envio, a remessa que ninguém confirmou conta como recebida, e o negócio conclui

const origin = () => ({ type: "PROPOSAL" as const, refId: newUserId() });
const ship = (dealId: string, userId: string) => shipDeal({ dealId, userId, trackingCode: "BR123" });

const dealOf = (dealId: string) => DealModel.findById(dealId).lean();
const ownerOf = async (shirtId: string) => String((await ShirtModel.findById(shirtId).lean())?.ownerId);
const holdStatusOf = async (holdId: string) => (await HoldModel.findById(holdId).lean())?.status;
const completedEvents = () => DomainEventModel.countDocuments({ type: "DEAL_COMPLETED" });

describe("confirmação automática 30 dias depois do envio", () => {
  useTestDatabase();
  afterEach(() => vi.restoreAllMocks());

  function aClock() {
    const clock = fixedClock("2026-11-01T12:00:00Z");
    setClock(clock);
    return clock;
  }

  async function aShippedPurchase() {
    const seller = newUserId();
    const buyer = newUserId();
    const shirtId = await aShirt(seller, { openToTrade: false });
    await aSaleListing(shirtId, seller, 35000);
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
    return { seller, buyer, shirtId, holdId, dealId };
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

  describe("venda enviada há 30 dias sem confirmação", () => {
    it("o negócio é concluído, com a confirmação automática no histórico", async () => {
      const clock = aClock();
      const { dealId } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      expect(await confirmOverdueReceipts()).toBe(1);

      const deal = await dealOf(dealId);
      expect(deal).toMatchObject({ status: "COMPLETED", active: false, payment: { status: "SETTLED" } });
      expect(deal!.shipments[0]).toMatchObject({ status: "RECEIVED", receivedAt: clock.now() });
      expect(deal!.history.at(-1)).toEqual({ status: "COMPLETED", at: clock.now(), note: AUTO_CONFIRM_NOTE });
    });

    it("a vendedora recebe o valor e a camisa passa para o comprador", async () => {
      const clock = aClock();
      const { seller, buyer, shirtId, holdId } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      await confirmOverdueReceipts();

      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await holdStatusOf(holdId)).toBe("SETTLED");
      expect(await ownerOf(shirtId)).toBe(buyer);
    });

    it("conta para a reputação, como qualquer conclusão", async () => {
      const clock = aClock();
      await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      await confirmOverdueReceipts();

      expect(await completedEvents()).toBe(1);
    });
  });

  it("troca com as duas remessas enviadas há 30 dias, conclui e cada camisa muda de dono", async () => {
    const clock = aClock();
    const { ana, bia, anaShirt, biaShirt, dealId } = await aTrade();
    await ship(dealId, ana);
    await ship(dealId, bia);
    clock.advance(AUTO_CONFIRM_MS);

    expect(await confirmOverdueReceipts()).toBe(1);

    expect((await dealOf(dealId))?.status).toBe("COMPLETED");
    expect(await ownerOf(anaShirt)).toBe(bia);
    expect(await ownerOf(biaShirt)).toBe(ana);
  });

  it("troca em que a segunda remessa saiu depois, confirma a primeira agora e conclui quando a segunda vence", async () => {
    const clock = aClock();
    const { ana, bia, dealId } = await aTrade();
    await ship(dealId, ana);
    clock.advance(2 * 24 * 60 * 60 * 1000);
    await ship(dealId, bia);
    clock.advance(AUTO_CONFIRM_MS - 2 * 24 * 60 * 60 * 1000);

    expect(await confirmOverdueReceipts()).toBe(1);
    const halfway = await dealOf(dealId);
    expect(halfway?.status).toBe("IN_TRANSIT");
    expect(halfway?.shipments.map((shipment) => shipment.status)).toEqual(["RECEIVED", "SHIPPED"]);

    clock.advance(2 * 24 * 60 * 60 * 1000);
    expect(await confirmOverdueReceipts()).toBe(1);
    expect((await dealOf(dealId))?.status).toBe("COMPLETED");
  });

  describe("não confirma", () => {
    it("1 ms antes dos 30 dias", async () => {
      const clock = aClock();
      const { dealId, seller } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS - 1);

      expect(await confirmOverdueReceipts()).toBe(0);
      expect((await dealOf(dealId))?.status).toBe("IN_TRANSIT");
      expect(await balanceOf(seller)).toEqual({ availableCents: 0, heldCents: 0 });
    });

    it("negócio em disputa fica congelado para o mediador, com o dinheiro no escrow", async () => {
      const clock = aClock();
      const { buyer, holdId, dealId } = await aShippedPurchase();
      await openDispute({ dealId, userId: buyer, reason: "Chegou a camisa de outro time" });
      clock.advance(AUTO_CONFIRM_MS);

      expect(await confirmOverdueReceipts()).toBe(0);
      expect((await dealOf(dealId))?.status).toBe("DISPUTED");
      expect(await holdStatusOf(holdId)).toBe("IN_ESCROW");
    });

    it("negócio que o comprador já confirmou", async () => {
      const clock = aClock();
      const { buyer, dealId } = await aShippedPurchase();
      await receiveDeal({ dealId, userId: buyer });
      clock.advance(AUTO_CONFIRM_MS);

      expect(await confirmOverdueReceipts()).toBe(0);
      expect(await completedEvents()).toBe(1);
    });
  });

  it("rodar de novo não faz nada, a vendedora recebe uma vez só", async () => {
    const clock = aClock();
    const { seller } = await aShippedPurchase();
    clock.advance(AUTO_CONFIRM_MS);
    await confirmOverdueReceipts();

    expect(await confirmOverdueReceipts()).toBe(0);
    expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
  });

  it("confirma no máximo o limite por vez", async () => {
    const clock = aClock();
    await aShippedPurchase();
    await aShippedPurchase();
    await aShippedPurchase();
    clock.advance(AUTO_CONFIRM_MS);

    expect(await confirmOverdueReceipts(2)).toBe(2);
    expect(await confirmOverdueReceipts(2)).toBe(1);
  });

  describe("concorrência", () => {
    it("job e disputa ao mesmo tempo, só um vence e o dinheiro fica num lugar só", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const clock = aClock();
      const { seller, buyer, holdId, dealId } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      const [job, dispute] = await Promise.allSettled([
        confirmOverdueReceipts(),
        openDispute({ dealId, userId: buyer, reason: "Chegou a camisa de outro time" }),
      ]);

      const deal = await dealOf(dealId);
      if (dispute.status === "fulfilled") {
        expect(job).toEqual({ status: "fulfilled", value: 0 });
        expect(deal?.status).toBe("DISPUTED");
        expect(await holdStatusOf(holdId)).toBe("IN_ESCROW");
        expect(await balanceOf(seller)).toEqual({ availableCents: 0, heldCents: 0 });
      } else {
        expect(job).toEqual({ status: "fulfilled", value: 1 });
        expect(deal?.status).toBe("COMPLETED");
        expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      }
      expect(log).not.toHaveBeenCalled();
    });

    it("job e confirmação do comprador ao mesmo tempo", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const clock = aClock();
      const { seller, buyer, dealId } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      await Promise.allSettled([confirmOverdueReceipts(), receiveDeal({ dealId, userId: buyer })]);

      expect((await dealOf(dealId))?.status).toBe("COMPLETED");
      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await completedEvents()).toBe(1);
      expect(log).not.toHaveBeenCalled();
    });

    it("3 jobs ao mesmo tempo, a vendedora recebe uma vez só", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const clock = aClock();
      const { seller } = await aShippedPurchase();
      clock.advance(AUTO_CONFIRM_MS);

      const results = await Promise.allSettled([
        confirmOverdueReceipts(),
        confirmOverdueReceipts(),
        confirmOverdueReceipts(),
      ]);

      const changed = results.map((result) => (result.status === "fulfilled" ? result.value : 0));
      expect(changed.reduce((sum, count) => sum + count, 0)).toBe(1);
      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(log).not.toHaveBeenCalled();
    });
  });

  it("se um negócio falha, nada dele muda, o erro vai para o log e os outros são concluídos", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clock = aClock();
    const broken = await aShippedPurchase();
    const ok = await aShippedPurchase();
    await HoldModel.updateOne({ _id: broken.holdId }, { status: "RELEASED" });
    clock.advance(AUTO_CONFIRM_MS);

    expect(await confirmOverdueReceipts()).toBe(1);

    expect(log).toHaveBeenCalledOnce();
    expect(await dealOf(broken.dealId)).toMatchObject({ status: "IN_TRANSIT", active: true });
    expect((await dealOf(ok.dealId))?.status).toBe("COMPLETED");
  });
});
