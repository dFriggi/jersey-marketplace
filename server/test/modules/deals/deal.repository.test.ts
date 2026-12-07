import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { DealRepository } from "../../../src/modules/deals/deal.repository";
import type { DealHistoryEntry, NewDeal } from "../../../src/modules/deals/deal.types";
import type {
  AutoReceiptUpdate,
  DealCancellation,
  DisputeOpening,
  ReceiptUpdate,
  ResolutionPlan,
  ShipmentUpdate,
} from "../../../src/modules/deals/deals.rules";
import { useTestDatabase } from "../../helpers/database";

const repository = new DealRepository();
const newId = () => new Types.ObjectId().toHexString();

const buyer = newId();
const seller = newId();
const SHIP_BY = new Date("2026-12-01T12:00:00Z");
const OPENED_AT = new Date("2026-11-26T12:00:00Z");
const SHIPPED_AT = new Date("2026-11-27T12:00:00Z");
const RECEIVED_AT = new Date("2026-11-30T12:00:00Z");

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

  describe("markReceived", () => {
    const completed: DealHistoryEntry = { status: "COMPLETED", at: RECEIVED_AT };
    const shippedUpdate = (index: number): ShipmentUpdate => ({
      index,
      trackingCode: `BR${index}`,
      shippedAt: SHIPPED_AT,
    });

    const received = (index: number, completion?: ReceiptUpdate["completion"]): ReceiptUpdate => ({
      index,
      receivedAt: RECEIVED_AT,
      ...(completion ? { statusChange: completed, completion } : {}),
    });

    async function aShippedPurchase() {
      const deal = await repository.create(aPurchase());
      return (await repository.markShipped(deal.id, 0, {
        ...shippedUpdate(0),
        statusChange: { status: "IN_TRANSIT", at: SHIPPED_AT },
      }))!;
    }

    async function aShippedTrade() {
      const sellerShirt = newId();
      const buyerShirt = newId();
      const deal = await repository.create(
        aPurchase({
          shirtIds: [sellerShirt, buyerShirt],
          shipments: [
            { fromUserId: seller, toUserId: buyer, items: [shirtItem(sellerShirt)] },
            { fromUserId: buyer, toUserId: seller, items: [shirtItem(buyerShirt)] },
          ],
          payment: undefined,
        })
      );
      await repository.markShipped(deal.id, 0, shippedUpdate(0));
      return (await repository.markShipped(deal.id, 1, {
        ...shippedUpdate(1),
        statusChange: { status: "IN_TRANSIT", at: SHIPPED_AT },
      }))!;
    }

    it("na venda, a remessa chega, o negócio conclui, sai dos ativos e o pagamento fica liquidado", async () => {
      const deal = await aShippedPurchase();

      const updated = await repository.markReceived(
        deal.id,
        deal.version,
        received(0, { settleHoldId: deal.payment!.holdId, transfers: [] })
      );

      expect(updated).toEqual({
        ...deal,
        shipments: [{ ...deal.shipments[0], status: "RECEIVED", receivedAt: RECEIVED_AT }],
        status: "COMPLETED",
        active: false,
        payment: { ...deal.payment, status: "SETTLED" },
        history: [...deal.history, completed],
        version: 2,
      });
    });

    it("a primeira remessa chega e só ela muda", async () => {
      const deal = await aShippedTrade();

      const updated = await repository.markReceived(deal.id, deal.version, received(0));

      expect(updated?.shipments.map((shipment) => shipment.status)).toEqual(["RECEIVED", "SHIPPED"]);
      expect(updated).toMatchObject({ status: "IN_TRANSIT", active: true, history: deal.history, version: 3 });
    });

    it("na conclusão da troca, sai dos ativos, mas sem pagamento não há o que liquidar", async () => {
      const deal = await aShippedTrade();
      const first = await repository.markReceived(deal.id, deal.version, received(0));

      const updated = await repository.markReceived(deal.id, first!.version, received(1, { transfers: [] }));

      expect(updated).toMatchObject({ status: "COMPLETED", active: false, history: [...deal.history, completed] });
      expect(updated?.payment).toBeUndefined();
      expect((await DealModel.findById(deal.id).lean())?.payment).toBeUndefined();
    });

    it("concluir libera as camisas", async () => {
      const deal = await aShippedPurchase();
      await repository.markReceived(deal.id, deal.version, received(0, { settleHoldId: "x", transfers: [] }));

      await expect(
        repository.create(aPurchase({ shirtIds: deal.shirtIds, origin: { type: "PROPOSAL", refId: newId() } }))
      ).resolves.toMatchObject({ status: "AWAITING_SHIPMENT" });
    });

    it("com a versão desatualizada, devolve null e não grava nada", async () => {
      const deal = await aShippedPurchase();

      expect(await repository.markReceived(deal.id, deal.version - 1, received(0, { transfers: [] }))).toBeNull();

      expect(await repository.findById(deal.id)).toEqual(deal);
    });

    it("negócio inexistente devolve null", async () => {
      expect(await repository.markReceived(newId(), 0, received(0))).toBeNull();
    });

    it("as duas partes confirmando ao mesmo tempo, com a mesma versão", async () => {
      const deal = await aShippedTrade();

      const results = await Promise.allSettled([
        repository.markReceived(deal.id, deal.version, received(0)),
        repository.markReceived(deal.id, deal.version, received(1)),
      ]);

      const written = results.filter((result) => result.status === "fulfilled" && result.value !== null);
      expect(written).toHaveLength(1);
      const stored = await repository.findById(deal.id);
      expect(stored?.shipments.filter((shipment) => shipment.status === "RECEIVED")).toHaveLength(1);
    });
  });
  describe("markCancelled", () => {
    const CANCELLED_AT = new Date("2026-12-01T12:00:01Z");
    const cancellation = (refundHoldId?: string): DealCancellation => ({
      statusChange: { status: "CANCELLED", at: CANCELLED_AT },
      releaseShirtIds: [],
      ...(refundHoldId ? { refundHoldId } : {}),
    });

    it("cancela, tira dos ativos, marca o pagamento como devolvido, registra no histórico e sobe a versão", async () => {
      const deal = await repository.create(aPurchase());

      const updated = await repository.markCancelled(deal.id, 0, cancellation(deal.payment!.holdId));

      expect(updated).toMatchObject({
        status: "CANCELLED",
        active: false,
        payment: { status: "REFUNDED" },
        version: 1,
      });
      expect(updated!.history).toEqual([...deal.history, { status: "CANCELLED", at: CANCELLED_AT }]);
    });

    it("troca, sem pagamento, continua sem pagamento", async () => {
      const deal = await repository.create(aPurchase({ payment: undefined }));

      const updated = await repository.markCancelled(deal.id, 0, cancellation());

      expect(updated).toMatchObject({ status: "CANCELLED", active: false });
      expect(updated!.payment).toBeUndefined();
    });

    it("com a versão desatualizada, devolve null e não grava nada", async () => {
      const deal = await repository.create(aPurchase());
      await repository.markCancelled(deal.id, 0, cancellation(deal.payment!.holdId));
      const cancelled = await repository.findById(deal.id);

      expect(await repository.markCancelled(deal.id, 0, cancellation(deal.payment!.holdId))).toBeNull();

      expect(await repository.findById(deal.id)).toEqual(cancelled);
    });
  });
  describe("disputa", () => {
    const OPENED_AT_DISPUTE = new Date("2026-11-28T12:00:00Z");
    const RESOLVED_AT = new Date("2026-11-29T12:00:00Z");
    const mediator = newId();
    const opening = (openedById?: string): DisputeOpening => ({
      ...(openedById ? { openedById } : {}),
      reason: "Chegou a camisa errada",
      openedAt: OPENED_AT_DISPUTE,
      statusChange: { status: "DISPUTED", at: OPENED_AT_DISPUTE, note: "Chegou a camisa errada" },
    });
    const cancelPlan = (holdId: string): ResolutionPlan => ({
      resolution: {
        outcome: "CANCEL",
        justification: "Vendedora não comprovou",
        mediatorId: mediator,
        resolvedAt: RESOLVED_AT,
      },
      statusChange: { status: "CANCELLED", at: RESOLVED_AT, note: "Vendedora não comprovou" },
      cancellation: {
        statusChange: { status: "CANCELLED", at: RESOLVED_AT, note: "Vendedora não comprovou" },
        refundHoldId: holdId,
        releaseShirtIds: [],
      },
    });

    it("markDisputed congela em DISPUTED, guarda quem abriu e o motivo, e o negócio continua ativo", async () => {
      const deal = await repository.create(aPurchase());

      const updated = await repository.markDisputed(deal.id, 0, opening(buyer));

      expect(updated).toMatchObject({
        status: "DISPUTED",
        active: true,
        version: 1,
        dispute: { openedById: buyer, reason: "Chegou a camisa errada", openedAt: OPENED_AT_DISPUTE },
      });
      expect(updated!.history.at(-1)).toEqual({
        status: "DISPUTED",
        at: OPENED_AT_DISPUTE,
        note: "Chegou a camisa errada",
      });
    });

    it("markDisputed sem quem abriu, como faz o job, não grava openedById", async () => {
      const deal = await repository.create(aPurchase());

      const updated = await repository.markDisputed(deal.id, 0, opening());

      expect(updated!.dispute).not.toHaveProperty("openedById");
    });

    it("markDisputed com a versão desatualizada devolve null e não grava nada", async () => {
      const deal = await repository.create(aPurchase());

      expect(await repository.markDisputed(deal.id, 1, opening(buyer))).toBeNull();
      expect(await repository.findById(deal.id)).toEqual(deal);
    });

    it("markResolved cancela, tira dos ativos, devolve o pagamento e guarda a decisão", async () => {
      const deal = await repository.create(aPurchase());
      await repository.markDisputed(deal.id, 0, opening(buyer));

      const updated = await repository.markResolved(deal.id, 1, cancelPlan(deal.payment!.holdId));

      expect(updated).toMatchObject({
        status: "CANCELLED",
        active: false,
        payment: { status: "REFUNDED" },
        version: 2,
      });
      expect(updated!.dispute!.resolution).toEqual({
        outcome: "CANCEL",
        justification: "Vendedora não comprovou",
        mediatorId: mediator,
        resolvedAt: RESOLVED_AT,
      });
      expect(updated!.history.at(-1)).toEqual({
        status: "CANCELLED",
        at: RESOLVED_AT,
        note: "Vendedora não comprovou",
      });
    });

    it("markResolved concluindo liquida o pagamento", async () => {
      const deal = await repository.create(aPurchase());
      await repository.markDisputed(deal.id, 0, opening(buyer));

      const updated = await repository.markResolved(deal.id, 1, {
        resolution: {
          outcome: "COMPLETE",
          justification: "Camisa certa",
          mediatorId: mediator,
          resolvedAt: RESOLVED_AT,
        },
        statusChange: { status: "COMPLETED", at: RESOLVED_AT, note: "Camisa certa" },
        completion: { settleHoldId: deal.payment!.holdId, transfers: [] },
      });

      expect(updated).toMatchObject({ status: "COMPLETED", active: false, payment: { status: "SETTLED" } });
    });

    it("markResolved com a versão desatualizada devolve null e não grava nada", async () => {
      const deal = await repository.create(aPurchase());
      const disputed = await repository.markDisputed(deal.id, 0, opening(buyer));

      expect(await repository.markResolved(deal.id, 0, cancelPlan(deal.payment!.holdId))).toBeNull();
      expect(await repository.findById(deal.id)).toEqual(disputed);
    });

    it("paginateDisputed traz só as disputas, as mais antigas primeiro", async () => {
      const older = await repository.create(aPurchase());
      const newer = await repository.create(aPurchase());
      await repository.create(aPurchase());
      await repository.markDisputed(newer.id, 0, { ...opening(buyer), openedAt: RESOLVED_AT });
      await repository.markDisputed(older.id, 0, opening(buyer));

      const page = await repository.paginateDisputed({ page: 1, size: 10 });

      expect(page.total).toBe(2);
      expect(page.docs.map((deal) => deal.id)).toEqual([older.id, newer.id]);
    });
  });
  describe("confirmação automática", () => {
    const CUTOFF = new Date("2026-11-27T12:00:00Z");
    const AUTO_AT = new Date("2026-12-27T12:00:00Z");

    function aTwoWayTrade(): NewDeal {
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

    const shipAt = (dealId: string, version: number, index: number, shippedAt: Date) =>
      repository.markShipped(dealId, version, { index, trackingCode: "BR1", shippedAt });

    it("findAutoConfirmable traz só os negócios abertos com remessa enviada até o corte", async () => {
      const due = await repository.create(aPurchase());
      await shipAt(due.id, 0, 0, CUTOFF);
      const recent = await repository.create(aPurchase());
      await shipAt(recent.id, 0, 0, new Date(CUTOFF.getTime() + 1));
      await repository.create(aPurchase());
      const disputed = await repository.create(aPurchase());
      await shipAt(disputed.id, 0, 0, CUTOFF);
      await repository.markDisputed(disputed.id, 1, {
        reason: "Chegou errada",
        openedAt: CUTOFF,
        statusChange: { status: "DISPUTED", at: CUTOFF },
      });

      const found = await repository.findAutoConfirmable(CUTOFF, 10);

      expect(found.map((deal) => deal.id)).toEqual([due.id]);
    });

    it("findAutoConfirmable respeita o limite", async () => {
      for (let i = 0; i < 3; i++) {
        const deal = await repository.create(aPurchase());
        await shipAt(deal.id, 0, 0, CUTOFF);
      }

      expect(await repository.findAutoConfirmable(CUTOFF, 2)).toHaveLength(2);
    });

    it("markAutoReceived confirma várias remessas de uma vez, conclui e sai dos ativos", async () => {
      const deal = await repository.create(aTwoWayTrade());
      await shipAt(deal.id, 0, 0, CUTOFF);
      await shipAt(deal.id, 1, 1, CUTOFF);
      const update: AutoReceiptUpdate = {
        indexes: [0, 1],
        receivedAt: AUTO_AT,
        statusChange: { status: "COMPLETED", at: AUTO_AT, note: "automática" },
        completion: { transfers: [] },
      };

      const updated = await repository.markAutoReceived(deal.id, 2, update);

      expect(updated).toMatchObject({ status: "COMPLETED", active: false, version: 3 });
      expect(updated!.shipments.map((shipment) => [shipment.status, shipment.receivedAt])).toEqual([
        ["RECEIVED", AUTO_AT],
        ["RECEIVED", AUTO_AT],
      ]);
      expect(updated!.history.at(-1)).toEqual({ status: "COMPLETED", at: AUTO_AT, note: "automática" });
    });

    it("markAutoReceived da venda marca o pagamento como liquidado", async () => {
      const deal = await repository.create(aPurchase());
      await shipAt(deal.id, 0, 0, CUTOFF);

      const updated = await repository.markAutoReceived(deal.id, 1, {
        indexes: [0],
        receivedAt: AUTO_AT,
        statusChange: { status: "COMPLETED", at: AUTO_AT },
        completion: { settleHoldId: deal.payment!.holdId, transfers: [] },
      });

      expect(updated?.payment?.status).toBe("SETTLED");
    });

    it("markAutoReceived sem conclusão só confirma a remessa e o negócio segue ativo", async () => {
      const deal = await repository.create(aTwoWayTrade());
      await shipAt(deal.id, 0, 0, CUTOFF);

      const updated = await repository.markAutoReceived(deal.id, 1, { indexes: [0], receivedAt: AUTO_AT });

      expect(updated).toMatchObject({ status: "AWAITING_SHIPMENT", active: true });
      expect(updated!.shipments.map((shipment) => shipment.status)).toEqual(["RECEIVED", "PENDING"]);
      expect(updated!.history).toHaveLength(1);
    });

    it("markAutoReceived com a versão desatualizada devolve null e não grava nada", async () => {
      const deal = await repository.create(aPurchase());
      const shipped = await shipAt(deal.id, 0, 0, CUTOFF);

      expect(await repository.markAutoReceived(deal.id, 0, { indexes: [0], receivedAt: AUTO_AT })).toBeNull();
      expect(await repository.findById(deal.id)).toEqual(shipped);
    });
  });
});
