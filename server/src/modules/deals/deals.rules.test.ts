import { describe, expect, it } from "vitest";
import type { DealStatus, Shipment, ShipmentStatus } from "./deal.types";
import {
  addressShownTo,
  AUTO_CONFIRM_NOTE,
  assertCanView,
  autoConfirmCutoff,
  planDeal,
  MISSED_DEADLINE_REASON,
  planAutoReceipt,
  planDispute,
  planExpiry,
  planReceipt,
  planResolution,
  planShipment,
  statusFromShipments,
  type AutoReceiptFacts,
  type DealFacts,
  type ExpiryFacts,
  type ResolutionFacts,
  type OpenDealInput,
  type ShirtCopyFacts,
} from "./deals.rules";

const NOW = new Date("2026-11-29T12:00:00Z");
const FIVE_DAYS_LATER = new Date("2026-12-04T12:00:00Z");

const ana = "ana";
const bia = "bia";
const origin = { type: "PROPOSAL" as const, refId: "proposta-1" };

const shirt = (id: string, ownerId: string): ShirtCopyFacts => ({
  id,
  ownerId,
  team: `Time ${id}`,
  season: "2005",
  size: "M",
  condition: "Nova",
});
const copyOf = (id: string) => ({ shirtId: id, team: `Time ${id}`, season: "2005", size: "M", condition: "Nova" });

const purchase: OpenDealInput = {
  origin,
  transfers: [{ shirtId: "c1", fromUserId: bia, toUserId: ana }],
  payment: { payerId: ana, payeeId: bia, amountCents: 35000, holdId: "hold-1" },
};

const expectRejected = (input: OpenDealInput, shirts: ShirtCopyFacts[], code: string) =>
  expect(() => planDeal(input, shirts, NOW)).toThrow(expect.objectContaining({ code }));

describe("planDeal: abertura do negócio", () => {
  it("deal do vendedor para o comprador, com o pagamento", () => {
    expect(planDeal(purchase, [shirt("c1", bia)], NOW)).toEqual({
      origin,
      partyIds: [bia, ana],
      shirtIds: ["c1"],
      shipments: [{ fromUserId: bia, toUserId: ana, items: [copyOf("c1")] }],
      payment: purchase.payment,
      shipBy: FIVE_DAYS_LATER,
      history: [{ status: "AWAITING_SHIPMENT", at: NOW }],
    });
  });

  it("troca 1 por 1, sem pagamento", () => {
    const trade: OpenDealInput = {
      origin,
      transfers: [
        { shirtId: "c1", fromUserId: ana, toUserId: bia },
        { shirtId: "c2", fromUserId: bia, toUserId: ana },
      ],
    };

    const deal = planDeal(trade, [shirt("c1", ana), shirt("c2", bia)], NOW);

    expect(deal.shipments).toEqual([
      { fromUserId: ana, toUserId: bia, items: [copyOf("c1")] },
      { fromUserId: bia, toUserId: ana, items: [copyOf("c2")] },
    ]);
    expect(deal.payment).toBeUndefined();
  });

  it("troca 2 por 1, juntas na mesma remessa", () => {
    const trade: OpenDealInput = {
      origin,
      transfers: [
        { shirtId: "c1", fromUserId: ana, toUserId: bia },
        { shirtId: "c2", fromUserId: ana, toUserId: bia },
        { shirtId: "c3", fromUserId: bia, toUserId: ana },
      ],
    };

    const deal = planDeal(trade, [shirt("c1", ana), shirt("c2", ana), shirt("c3", bia)], NOW);

    expect(deal.shipments).toHaveLength(2);
    expect(deal.shipments[0]).toEqual({ fromUserId: ana, toUserId: bia, items: [copyOf("c1"), copyOf("c2")] });
    expect(deal.shirtIds).toEqual(["c1", "c2", "c3"]);
    expect(deal.partyIds).toEqual([ana, bia]);
  });

  it("o prazo de envio é exatamente 5 dias depois da abertura", () => {
    expect(planDeal(purchase, [shirt("c1", bia)], NOW).shipBy).toEqual(FIVE_DAYS_LATER);
  });

  it("a cópia da camisa não leva o dono atual", () => {
    const [item] = planDeal(purchase, [shirt("c1", bia)], NOW).shipments[0]!.items;

    expect(item).not.toHaveProperty("ownerId");
  });

  it.each<[string, OpenDealInput, ShirtCopyFacts[], string]>([
    ["sem camisas", { origin, transfers: [] }, [], "empty_transfers"],
    [
      "camisa repetida",
      {
        origin,
        transfers: [
          { shirtId: "c1", fromUserId: bia, toUserId: ana },
          { shirtId: "c1", fromUserId: bia, toUserId: ana },
        ],
      },
      [shirt("c1", bia)],
      "duplicate_shirt",
    ],
    [
      "enviar para si mesmo",
      { origin, transfers: [{ shirtId: "c1", fromUserId: bia, toUserId: bia }] },
      [shirt("c1", bia)],
      "self_transfer",
    ],
    [
      "três pessoas",
      {
        origin,
        transfers: [
          { shirtId: "c1", fromUserId: bia, toUserId: ana },
          { shirtId: "c2", fromUserId: "carla", toUserId: ana },
        ],
      },
      [shirt("c1", bia), shirt("c2", "carla")],
      "invalid_parties",
    ],
    ["camisa que não veio do catalog", purchase, [], "shirt_not_found"],
    ["camisa que não é de quem envia", purchase, [shirt("c1", "carla")], "shirt_owner_mismatch"],
    [
      "pagamento para si mesmo",
      { ...purchase, payment: { payerId: ana, payeeId: ana, amountCents: 35000, holdId: "hold-1" } },
      [shirt("c1", bia)],
      "invalid_payment",
    ],
    [
      "pagamento de quem não é parte",
      { ...purchase, payment: { payerId: "carla", payeeId: bia, amountCents: 35000, holdId: "hold-1" } },
      [shirt("c1", bia)],
      "invalid_payment",
    ],
  ])("recusa %s", (_case, input, shirts, code) => {
    expectRejected(input, shirts, code);
  });
});

describe("statusFromShipments, status do negócio pelas remessas", () => {
  it.each<[ShipmentStatus[], string]>([
    [["PENDING"], "AWAITING_SHIPMENT"],
    [["SHIPPED"], "IN_TRANSIT"],
    [["RECEIVED"], "COMPLETED"],
    [["PENDING", "PENDING"], "AWAITING_SHIPMENT"],
    [["SHIPPED", "PENDING"], "AWAITING_SHIPMENT"],
    [["RECEIVED", "PENDING"], "AWAITING_SHIPMENT"],
    [["SHIPPED", "SHIPPED"], "IN_TRANSIT"],
    [["RECEIVED", "SHIPPED"], "IN_TRANSIT"],
    [["RECEIVED", "RECEIVED"], "COMPLETED"],
  ])("remessas %j: %s", (statuses, expected) => {
    expect(statusFromShipments(statuses.map((status) => ({ status })))).toBe(expected);
  });
});

describe("planShipment, envio de uma remessa (RN-08)", () => {
  const remessa = (fromUserId: string, toUserId: string, status: ShipmentStatus = "PENDING"): Shipment => ({
    fromUserId,
    toUserId,
    items: [],
    status,
  });

  const sale = (overrides: Partial<DealFacts> = {}): DealFacts => ({
    status: "AWAITING_SHIPMENT",
    partyIds: [bia, ana],
    shipments: [remessa(bia, ana)],
    shipBy: FIVE_DAYS_LATER,
    ...overrides,
  });

  const trade = (anaSends: ShipmentStatus = "PENDING", biaSends: ShipmentStatus = "PENDING"): DealFacts =>
    sale({ partyIds: [ana, bia], shipments: [remessa(ana, bia, anaSends), remessa(bia, ana, biaSends)] });

  it("o vendedor envia com o código de rastreio e o negócio vira IN_TRANSIT", () => {
    expect(planShipment(sale(), bia, "BR123", NOW)).toEqual({
      index: 0,
      trackingCode: "BR123",
      shippedAt: NOW,
      statusChange: { status: "IN_TRANSIT", at: NOW },
    });
  });

  it("a primeira remessa sai e o negócio continua esperando a outra", () => {
    const update = planShipment(trade(), bia, "BR123", NOW);

    expect(update).toEqual({ index: 1, trackingCode: "BR123", shippedAt: NOW });
    expect(update).not.toHaveProperty("statusChange");
  });

  it.each<ShipmentStatus>(["SHIPPED", "RECEIVED"])(
    "com a outra remessa %s, a segunda sai e o negócio vira IN_TRANSIT",
    (anaSends) => {
      expect(planShipment(trade(anaSends), bia, "BR123", NOW).statusChange).toEqual({ status: "IN_TRANSIT", at: NOW });
    }
  );

  it("ainda pode enviar no último instante do prazo", () => {
    expect(planShipment(sale(), bia, "BR123", FIVE_DAYS_LATER).shippedAt).toEqual(FIVE_DAYS_LATER);
  });

  const ONE_MS_LATE = new Date(FIVE_DAYS_LATER.getTime() + 1);

  it.each<[string, DealFacts, string, Date, string, string]>([
    ["quem não participa", sale(), "carla", NOW, "forbidden", "not_deal_party"],
    [
      "quem não participa, mesmo com o negócio cancelado",
      sale({ status: "CANCELLED" }),
      "carla",
      NOW,
      "forbidden",
      "not_deal_party",
    ],
    ["o comprador, que não tem o que enviar", sale(), ana, NOW, "business_rule", "nothing_to_ship"],
    ["negócio cancelado", sale({ status: "CANCELLED" }), bia, NOW, "conflict", "deal_closed"],
    ["negócio em disputa", sale({ status: "DISPUTED" }), bia, NOW, "conflict", "deal_disputed"],
    ["negócio concluído", sale({ status: "COMPLETED" }), bia, NOW, "conflict", "deal_closed"],
    [
      "remessa já enviada",
      sale({ shipments: [remessa(bia, ana, "SHIPPED")] }),
      bia,
      NOW,
      "conflict",
      "invalid_transition",
    ],
    ["remessa já recebida", trade("RECEIVED"), ana, NOW, "conflict", "invalid_transition"],
    [
      "remessa já enviada, mesmo depois do prazo",
      sale({ shipments: [remessa(bia, ana, "SHIPPED")] }),
      bia,
      ONE_MS_LATE,
      "conflict",
      "invalid_transition",
    ],
    ["1 ms depois do prazo", sale(), bia, ONE_MS_LATE, "business_rule", "shipping_deadline_passed"],
  ])("recusa %s", (_case, deal, userId, now, kind, code) => {
    expect(() => planShipment(deal, userId, "BR123", now)).toThrow(expect.objectContaining({ kind, code }));
  });
});

describe("planReceipt. Recebimento e conclusão , RN-09 e RN-10", () => {
  const remessa = (fromUserId: string, toUserId: string, shirtIds: string[], status: ShipmentStatus): Shipment => ({
    fromUserId,
    toUserId,
    items: shirtIds.map(copyOf),
    status,
  });
  const payment = { payerId: ana, payeeId: bia, amountCents: 35000, holdId: "hold-1", status: "IN_ESCROW" as const };

  const sale = (overrides: Partial<DealFacts> = {}): DealFacts => ({
    status: "IN_TRANSIT",
    partyIds: [bia, ana],
    shipments: [remessa(bia, ana, ["c1"], "SHIPPED")],
    shipBy: FIVE_DAYS_LATER,
    payment,
    ...overrides,
  });

  const trade = (status: DealFacts["status"], anaSends: ShipmentStatus, biaSends: ShipmentStatus): DealFacts => ({
    status,
    partyIds: [ana, bia],
    shipments: [remessa(ana, bia, ["c1"], anaSends), remessa(bia, ana, ["c2", "c3"], biaSends)],
    shipBy: FIVE_DAYS_LATER,
  });

  it("o comprador confirma e o negócio conclui, liquidando o pagamento e passando a camisa", () => {
    expect(planReceipt(sale(), ana, NOW)).toEqual({
      index: 0,
      receivedAt: NOW,
      statusChange: { status: "COMPLETED", at: NOW },
      completion: { settleHoldId: "hold-1", transfers: [{ shirtId: "c1", toUserId: ana, via: "PURCHASE" }] },
    });
  });

  it("a primeira remessa chega e o negócio continua, sem conclusão", () => {
    const update = planReceipt(trade("IN_TRANSIT", "SHIPPED", "SHIPPED"), bia, NOW);

    expect(update).toEqual({ index: 0, receivedAt: NOW });
    expect(update).not.toHaveProperty("statusChange");
    expect(update).not.toHaveProperty("completion");
  });

  it("dá para receber antes de enviar a própria remessa", () => {
    expect(planReceipt(trade("AWAITING_SHIPMENT", "SHIPPED", "PENDING"), bia, NOW)).toEqual({
      index: 0,
      receivedAt: NOW,
    });
  });

  it("a última remessa conclui, cada camisa vai para quem recebeu e não há pagamento", () => {
    const update = planReceipt(trade("IN_TRANSIT", "RECEIVED", "SHIPPED"), ana, NOW);

    expect(update).toEqual({
      index: 1,
      receivedAt: NOW,
      statusChange: { status: "COMPLETED", at: NOW },
      completion: {
        transfers: [
          { shirtId: "c1", toUserId: bia, via: "TRADE" },
          { shirtId: "c2", toUserId: ana, via: "TRADE" },
          { shirtId: "c3", toUserId: ana, via: "TRADE" },
        ],
      },
    });
    expect(update.completion).not.toHaveProperty("settleHoldId");
  });

  it.each<[string, DealFacts, string, string, string]>([
    ["quem não participa", sale(), "carla", "forbidden", "not_deal_party"],
    [
      "quem não participa, mesmo com o negócio concluído",
      sale({ status: "COMPLETED" }),
      "carla",
      "forbidden",
      "not_deal_party",
    ],
    ["a vendedora, que não tem o que receber", sale(), bia, "business_rule", "nothing_to_receive"],
    ["negócio cancelado", sale({ status: "CANCELLED" }), ana, "conflict", "deal_closed"],
    ["negócio em disputa", sale({ status: "DISPUTED" }), ana, "conflict", "deal_disputed"],
    ["negócio concluído", sale({ status: "COMPLETED" }), ana, "conflict", "deal_closed"],
    [
      "remessa que ainda não foi enviada",
      sale({ status: "AWAITING_SHIPMENT", shipments: [remessa(bia, ana, ["c1"], "PENDING")] }),
      ana,
      "conflict",
      "invalid_transition",
    ],
    ["remessa já recebida", trade("IN_TRANSIT", "RECEIVED", "SHIPPED"), bia, "conflict", "invalid_transition"],
  ])("recusa %s", (_case, deal, userId, kind, code) => {
    expect(() => planReceipt(deal, userId, NOW)).toThrow(expect.objectContaining({ kind, code }));
  });
});

describe("assertCanView, quem vê o negócio (RN-11)", () => {
  const deal = { id: "negocio-1", partyIds: [ana, bia] };

  it.each([ana, bia])("%s, que é parte, vê", (userId) => {
    expect(() => assertCanView(deal, userId)).not.toThrow();
  });

  it("para quem é de fora, o negócio não existe", () => {
    expect(() => assertCanView(deal, "caio")).toThrow(
      expect.objectContaining({
        kind: "not_found",
        code: "deal_not_found",
        message: "Registro negocio-1 não encontrado",
      })
    );
  });
});

describe("planExpiry, prazo de envio vencido (RN-12)", () => {
  const ONE_MS_LATE = new Date(FIVE_DAYS_LATER.getTime() + 1);
  const remessa = (fromUserId: string, toUserId: string, shirtIds: string[], status: ShipmentStatus): Shipment => ({
    fromUserId,
    toUserId,
    items: shirtIds.map(copyOf),
    status,
  });
  const payment = { payerId: ana, payeeId: bia, amountCents: 35000, holdId: "hold-1", status: "IN_ESCROW" as const };

  const sale = (overrides: Partial<ExpiryFacts> = {}): ExpiryFacts => ({
    status: "AWAITING_SHIPMENT",
    shipments: [remessa(bia, ana, ["c1"], "PENDING")],
    shipBy: FIVE_DAYS_LATER,
    payment,
    shirtIds: ["c1"],
    ...overrides,
  });

  const trade = (anaSends: ShipmentStatus = "PENDING", biaSends: ShipmentStatus = "PENDING"): ExpiryFacts => ({
    status: "AWAITING_SHIPMENT",
    shipments: [remessa(ana, bia, ["c1"], anaSends), remessa(bia, ana, ["c2", "c3"], biaSends)],
    shipBy: FIVE_DAYS_LATER,
    shirtIds: ["c1", "c2", "c3"],
  });

  it("venda sem envio, 1 ms depois do prazo, cancela, devolve o escrow e libera a camisa", () => {
    expect(planExpiry(sale(), ONE_MS_LATE)).toEqual({
      type: "Cancel",
      cancellation: {
        statusChange: { status: "CANCELLED", at: ONE_MS_LATE },
        refundHoldId: "hold-1",
        releaseShirtIds: ["c1"],
      },
    });
  });

  it("troca sem envio cancela e libera todas as camisas, sem dinheiro para devolver", () => {
    const decision = planExpiry(trade(), ONE_MS_LATE);

    expect(decision).toEqual({
      type: "Cancel",
      cancellation: { statusChange: { status: "CANCELLED", at: ONE_MS_LATE }, releaseShirtIds: ["c1", "c2", "c3"] },
    });
    expect(decision.type === "Cancel" && decision.cancellation).not.toHaveProperty("refundHoldId");
  });

  it.each<[string, ShipmentStatus]>([
    ["a Ana já enviou", "SHIPPED"],
    ["a remessa da Ana já chegou", "RECEIVED"],
  ])("troca em que %s e a Bia não enviou vai para a disputa, sem quem a abriu", (_case, anaSends) => {
    const decision = planExpiry(trade(anaSends), ONE_MS_LATE);

    expect(decision).toEqual({
      type: "Dispute",
      dispute: {
        reason: MISSED_DEADLINE_REASON,
        openedAt: ONE_MS_LATE,
        statusChange: { status: "DISPUTED", at: ONE_MS_LATE, note: MISSED_DEADLINE_REASON },
      },
    });
    expect(decision.type === "Dispute" && decision.dispute).not.toHaveProperty("openedById");
  });

  it.each<[string, ExpiryFacts, Date]>([
    ["antes do prazo", sale(), NOW],
    ["no último instante do prazo, quando ainda dá para enviar", sale(), FIVE_DAYS_LATER],
    [
      "venda já em trânsito",
      sale({ status: "IN_TRANSIT", shipments: [remessa(bia, ana, ["c1"], "SHIPPED")] }),
      ONE_MS_LATE,
    ],
    ["negócio concluído", sale({ status: "COMPLETED" }), ONE_MS_LATE],
    ["negócio já cancelado", sale({ status: "CANCELLED" }), ONE_MS_LATE],
    ["negócio já em disputa", sale({ status: "DISPUTED" }), ONE_MS_LATE],
  ])("não muda nada: %s", (_case, deal, now) => {
    expect(planExpiry(deal, now)).toEqual({ type: "Keep" });
  });
});

describe("planDispute, relatar problema (RN-13)", () => {
  const REASON = "Chegou a camisa de outro time";
  const remessa = (fromUserId: string, toUserId: string, status: ShipmentStatus): Shipment => ({
    fromUserId,
    toUserId,
    items: [copyOf("c1")],
    status,
  });

  const sale = (status: ShipmentStatus = "SHIPPED", overrides: Partial<DealFacts> = {}): DealFacts => ({
    status: status === "PENDING" ? "AWAITING_SHIPMENT" : "IN_TRANSIT",
    partyIds: [bia, ana],
    shipments: [remessa(bia, ana, status)],
    shipBy: FIVE_DAYS_LATER,
    ...overrides,
  });

  const trade = (anaSends: ShipmentStatus, biaSends: ShipmentStatus): DealFacts => ({
    status: "AWAITING_SHIPMENT",
    partyIds: [ana, bia],
    shipments: [remessa(ana, bia, anaSends), remessa(bia, ana, biaSends)],
    shipBy: FIVE_DAYS_LATER,
  });

  it("o comprador, com a camisa a caminho, abre a disputa e o motivo vai para o histórico", () => {
    expect(planDispute(sale(), ana, REASON, NOW)).toEqual({
      openedById: ana,
      reason: REASON,
      openedAt: NOW,
      statusChange: { status: "DISPUTED", at: NOW, note: REASON },
    });
  });

  it("na troca, quem já recebeu a remessa enviada pode abrir mesmo sem ter enviado a sua", () => {
    expect(planDispute(trade("SHIPPED", "PENDING"), bia, REASON, NOW).openedById).toBe(bia);
  });

  it.each<[string, DealFacts, string, string, string]>([
    ["quem não participa", sale(), "carla", "forbidden", "not_deal_party"],
    ["a vendedora, que não tem nada a caminho", sale(), bia, "business_rule", "nothing_in_transit"],
    ["antes do envio", sale("PENDING"), ana, "business_rule", "nothing_in_transit"],
    ["depois de confirmar o recebimento", trade("RECEIVED", "SHIPPED"), bia, "business_rule", "nothing_in_transit"],
    ["negócio concluído", sale("RECEIVED", { status: "COMPLETED" }), ana, "conflict", "deal_closed"],
    ["negócio cancelado", sale("SHIPPED", { status: "CANCELLED" }), ana, "conflict", "deal_closed"],
    ["negócio já em disputa", sale("SHIPPED", { status: "DISPUTED" }), ana, "conflict", "deal_disputed"],
  ])("recusa %s", (_case, deal, userId, kind, code) => {
    expect(() => planDispute(deal, userId, REASON, NOW)).toThrow(expect.objectContaining({ kind, code }));
  });
});

describe("planResolution, decisão do mediador (RN-14)", () => {
  const WHY = "As fotos mostram a camisa certa";
  const mediator = "mediador";
  const remessa = (fromUserId: string, toUserId: string, shirtIds: string[], status: ShipmentStatus): Shipment => ({
    fromUserId,
    toUserId,
    items: shirtIds.map(copyOf),
    status,
  });
  const payment = { payerId: ana, payeeId: bia, amountCents: 35000, holdId: "hold-1", status: "IN_ESCROW" as const };

  const sale = (overrides: Partial<ResolutionFacts> = {}): ResolutionFacts => ({
    status: "DISPUTED",
    partyIds: [bia, ana],
    shipments: [remessa(bia, ana, ["c1"], "SHIPPED")],
    payment,
    shirtIds: ["c1"],
    ...overrides,
  });

  const trade = (anaSends: ShipmentStatus, biaSends: ShipmentStatus): ResolutionFacts => ({
    status: "DISPUTED",
    partyIds: [ana, bia],
    shipments: [remessa(ana, bia, ["c1"], anaSends), remessa(bia, ana, ["c2"], biaSends)],
    shirtIds: ["c1", "c2"],
  });

  const resolution = (outcome: "COMPLETE" | "CANCEL") => ({
    outcome,
    justification: WHY,
    mediatorId: mediator,
    resolvedAt: NOW,
  });

  it("concluir a venda paga a vendedora e passa a camisa, com a justificativa no histórico", () => {
    expect(planResolution(sale(), mediator, "COMPLETE", WHY, NOW)).toEqual({
      resolution: resolution("COMPLETE"),
      statusChange: { status: "COMPLETED", at: NOW, note: WHY },
      completion: { settleHoldId: "hold-1", transfers: [{ shirtId: "c1", toUserId: ana, via: "PURCHASE" }] },
    });
  });

  it("concluir a troca com uma remessa já recebida passa as duas camisas", () => {
    expect(planResolution(trade("RECEIVED", "SHIPPED"), mediator, "COMPLETE", WHY, NOW).completion).toEqual({
      transfers: [
        { shirtId: "c1", toUserId: bia, via: "TRADE" },
        { shirtId: "c2", toUserId: ana, via: "TRADE" },
      ],
    });
  });

  it("cancelar a venda devolve o escrow e libera a camisa, com a justificativa no histórico", () => {
    expect(planResolution(sale(), mediator, "CANCEL", WHY, NOW)).toEqual({
      resolution: resolution("CANCEL"),
      statusChange: { status: "CANCELLED", at: NOW, note: WHY },
      cancellation: {
        statusChange: { status: "CANCELLED", at: NOW, note: WHY },
        refundHoldId: "hold-1",
        releaseShirtIds: ["c1"],
      },
    });
  });

  it("cancelar a troca em que só um lado enviou libera as duas camisas com os donos", () => {
    const plan = planResolution(trade("SHIPPED", "PENDING"), mediator, "CANCEL", WHY, NOW);

    expect(plan.cancellation).toEqual({
      statusChange: { status: "CANCELLED", at: NOW, note: WHY },
      releaseShirtIds: ["c1", "c2"],
    });
    expect(plan).not.toHaveProperty("completion");
  });

  it.each<[string, ResolutionFacts, string, "COMPLETE" | "CANCEL", string, string]>([
    [
      "negócio que não está em disputa",
      sale({ status: "IN_TRANSIT" }),
      mediator,
      "CANCEL",
      "conflict",
      "deal_not_disputed",
    ],
    ["negócio já concluído", sale({ status: "COMPLETED" }), mediator, "COMPLETE", "conflict", "deal_not_disputed"],
    ["mediador que participa do negócio", sale(), ana, "CANCEL", "forbidden", "mediator_is_party"],
    [
      "concluir com uma remessa sem envio",
      trade("SHIPPED", "PENDING"),
      mediator,
      "COMPLETE",
      "business_rule",
      "shipment_pending",
    ],
  ])("recusa %s", (_case, deal, mediatorId, outcome, kind, code) => {
    expect(() => planResolution(deal, mediatorId, outcome, WHY, NOW)).toThrow(expect.objectContaining({ kind, code }));
  });
});

describe("addressShownTo, endereço de entrega para quem envia (RN-16)", () => {
  const remessa = (fromUserId: string, toUserId: string): Shipment => ({
    fromUserId,
    toUserId,
    items: [copyOf("c1")],
    status: "PENDING",
  });
  const sale = (status: DealStatus = "AWAITING_SHIPMENT") => ({ status, shipments: [remessa(bia, ana)] });
  const trade = { status: "AWAITING_SHIPMENT" as const, shipments: [remessa(ana, bia), remessa(bia, ana)] };

  it("a vendedora vê o endereço do comprador", () => {
    expect(addressShownTo(sale(), bia)).toBe(ana);
  });

  it("o comprador, que não envia nada, não vê endereço", () => {
    expect(addressShownTo(sale(), ana)).toBeNull();
  });

  it.each([
    [ana, bia],
    [bia, ana],
  ])("na troca, %s vê o endereço de %s", (viewer, recipient) => {
    expect(addressShownTo(trade, viewer)).toBe(recipient);
  });

  it.each<DealStatus>(["AWAITING_SHIPMENT", "IN_TRANSIT", "DISPUTED"])("com o negócio %s, continua vendo", (status) => {
    expect(addressShownTo(sale(status), bia)).toBe(ana);
  });

  it.each<DealStatus>(["COMPLETED", "CANCELLED"])("com o negócio %s, ninguém vê mais", (status) => {
    expect(addressShownTo(sale(status), bia)).toBeNull();
  });
});

describe("planAutoReceipt, confirmação automática 30 dias depois do envio (RN-15)", () => {
  const SHIPPED_AT = new Date("2026-11-01T12:00:00Z");
  const THIRTY_DAYS_LATER = new Date("2026-12-01T12:00:00Z");
  const ONE_MS_EARLY = new Date(THIRTY_DAYS_LATER.getTime() - 1);
  const TEN_DAYS_AGO = new Date("2026-11-21T12:00:00Z");

  const remessa = (
    fromUserId: string,
    toUserId: string,
    shirtIds: string[],
    status: ShipmentStatus,
    shippedAt?: Date
  ): Shipment => ({ fromUserId, toUserId, items: shirtIds.map(copyOf), status, ...(shippedAt ? { shippedAt } : {}) });
  const payment = { payerId: ana, payeeId: bia, amountCents: 35000, holdId: "hold-1", status: "IN_ESCROW" as const };

  const sale = (overrides: Partial<AutoReceiptFacts> = {}): AutoReceiptFacts => ({
    status: "IN_TRANSIT",
    shipments: [remessa(bia, ana, ["c1"], "SHIPPED", SHIPPED_AT)],
    payment,
    ...overrides,
  });

  const trade = (anaSends: Shipment, biaSends: Shipment): AutoReceiptFacts => ({
    status: "IN_TRANSIT",
    shipments: [anaSends, biaSends],
  });

  it("o corte é exatamente 30 dias antes de agora", () => {
    expect(autoConfirmCutoff(THIRTY_DAYS_LATER)).toEqual(SHIPPED_AT);
  });

  it("venda enviada há exatamente 30 dias, confirma, conclui, paga a vendedora e passa a camisa", () => {
    expect(planAutoReceipt(sale(), THIRTY_DAYS_LATER)).toEqual({
      indexes: [0],
      receivedAt: THIRTY_DAYS_LATER,
      statusChange: { status: "COMPLETED", at: THIRTY_DAYS_LATER, note: AUTO_CONFIRM_NOTE },
      completion: { settleHoldId: "hold-1", transfers: [{ shirtId: "c1", toUserId: ana, via: "PURCHASE" }] },
    });
  });

  it("troca com as duas remessas vencidas confirma as duas de uma vez e conclui", () => {
    const update = planAutoReceipt(
      trade(remessa(ana, bia, ["c1"], "SHIPPED", SHIPPED_AT), remessa(bia, ana, ["c2"], "SHIPPED", SHIPPED_AT)),
      THIRTY_DAYS_LATER
    );

    expect(update?.indexes).toEqual([0, 1]);
    expect(update?.completion).toEqual({
      transfers: [
        { shirtId: "c1", toUserId: bia, via: "TRADE" },
        { shirtId: "c2", toUserId: ana, via: "TRADE" },
      ],
    });
  });

  it("troca com uma remessa já recebida e a outra vencida, confirma a vencida e conclui", () => {
    const update = planAutoReceipt(
      trade(remessa(ana, bia, ["c1"], "RECEIVED", SHIPPED_AT), remessa(bia, ana, ["c2"], "SHIPPED", SHIPPED_AT)),
      THIRTY_DAYS_LATER
    );

    expect(update).toMatchObject({ indexes: [1], statusChange: { status: "COMPLETED" } });
  });

  it("troca em que só uma remessa venceu, confirma essa e o negócio continua, sem conclusão", () => {
    const update = planAutoReceipt(
      trade(remessa(ana, bia, ["c1"], "SHIPPED", SHIPPED_AT), remessa(bia, ana, ["c2"], "SHIPPED", TEN_DAYS_AGO)),
      THIRTY_DAYS_LATER
    );

    expect(update).toEqual({ indexes: [0], receivedAt: THIRTY_DAYS_LATER });
  });

  it.each<[string, AutoReceiptFacts, Date]>([
    ["1 ms antes dos 30 dias", sale(), ONE_MS_EARLY],
    [
      "remessa ainda não enviada",
      sale({ status: "AWAITING_SHIPMENT", shipments: [remessa(bia, ana, ["c1"], "PENDING")] }),
      THIRTY_DAYS_LATER,
    ],
    ["negócio em disputa", sale({ status: "DISPUTED" }), THIRTY_DAYS_LATER],
    ["negócio concluído", sale({ status: "COMPLETED" }), THIRTY_DAYS_LATER],
    ["negócio cancelado", sale({ status: "CANCELLED" }), THIRTY_DAYS_LATER],
  ])("não confirma nada: %s", (_case, deal, now) => {
    expect(planAutoReceipt(deal, now)).toBeNull();
  });
});
