import { describe, expect, it } from "vitest";
import type { Shipment, ShipmentStatus } from "./deal.types";
import {
  assertCanView,
  planDeal,
  planExpiry,
  planReceipt,
  planShipment,
  statusFromShipments,
  type DealFacts,
  type ExpiryFacts,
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
      statusChange: { status: "CANCELLED", at: ONE_MS_LATE },
      refundHoldId: "hold-1",
      releaseShirtIds: ["c1"],
    });
  });

  it("troca sem envio cancela e libera todas as camisas, sem dinheiro para devolver", () => {
    const cancellation = planExpiry(trade(), ONE_MS_LATE);

    expect(cancellation).toEqual({
      statusChange: { status: "CANCELLED", at: ONE_MS_LATE },
      releaseShirtIds: ["c1", "c2", "c3"],
    });
    expect(cancellation).not.toHaveProperty("refundHoldId");
  });

  it.each<[string, ExpiryFacts, Date]>([
    ["antes do prazo", sale(), NOW],
    ["no último instante do prazo, quando ainda dá para enviar", sale(), FIVE_DAYS_LATER],
    ["troca em que a Ana já enviou", trade("SHIPPED"), ONE_MS_LATE],
    ["troca em que a remessa da Ana já chegou", trade("RECEIVED"), ONE_MS_LATE],
    [
      "venda já em trânsito",
      sale({ status: "IN_TRANSIT", shipments: [remessa(bia, ana, ["c1"], "SHIPPED")] }),
      ONE_MS_LATE,
    ],
    ["negócio concluído", sale({ status: "COMPLETED" }), ONE_MS_LATE],
    ["negócio já cancelado", sale({ status: "CANCELLED" }), ONE_MS_LATE],
  ])("não cancela: %s", (_case, deal, now) => {
    expect(planExpiry(deal, now)).toBeNull();
  });
});
