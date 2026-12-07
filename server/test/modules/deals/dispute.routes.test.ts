import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { UserModel } from "../../../src/modules/users/user.model";
import { useTestDatabase } from "../../helpers/database";
import { newUserId } from "../../helpers/marketplace";
import { anAddress } from "../../helpers/users";

const app = createApp();
const REASON = "Chegou a camisa de outro time";
const WHY = "A vendedora não mandou foto da postagem";

async function loggedIn(name: string, { mediator = false } = {}) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  if (mediator) await UserModel.updateOne({ _id: body.id }, { roles: ["USER", "MEDIATOR"] });
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

const aShirt = {
  team: "São Paulo",
  country: "Brasil",
  league: "Brasileirão",
  season: "2005",
  kind: "HOME",
  edition: "FAN",
  size: "M",
  condition: "Nova com etiqueta",
  openToTrade: false,
};

async function aShippedPurchase() {
  const bia = await loggedIn("Bia");
  const ana = await loggedIn("Ana");
  await ana.agent.post("/wallet/deposits").send({ amountCents: 50000 }).expect(201);
  const shirt = await bia.agent.post("/shirts").send(aShirt).expect(201);
  await bia.agent.post("/listings").send({ shirtId: shirt.body.id, priceCents: 35000 }).expect(201);
  const proposal = await ana.agent
    .post("/proposals")
    .send({ type: "PURCHASE", shirtId: shirt.body.id, amountCents: 35000 })
    .expect(201);
  const accepted = await bia.agent.patch(`/proposals/${proposal.body.id}/accept`).expect(200);
  const dealId = accepted.body.dealId as string;
  await bia.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123456789" }).expect(200);
  return { ana, bia, dealId };
}

async function aDisputedPurchase() {
  const purchase = await aShippedPurchase();
  await purchase.ana.agent.patch(`/deals/${purchase.dealId}/dispute`).send({ reason: REASON }).expect(200);
  return purchase;
}

describe("PATCH /deals/:id/dispute", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).patch(`/deals/${newUserId()}/dispute`).send({ reason: REASON }).expect(401);
  });

  it("o comprador abre a disputa, 200 com o negócio DISPUTED e o motivo", async () => {
    const { ana, dealId } = await aShippedPurchase();

    const { body } = await ana.agent
      .patch(`/deals/${dealId}/dispute`)
      .send({ reason: `  ${REASON}  ` })
      .expect(200);

    expect(body).toMatchObject({ id: dealId, status: "DISPUTED", dispute: { openedById: ana.userId, reason: REASON } });
    expect(body).not.toHaveProperty("version");
    expect(body).not.toHaveProperty("active");
  });

  it.each([
    ["sem motivo", {}],
    ["motivo com menos de 10 letras", { reason: "errada" }],
    ["motivo com mais de 500 letras", { reason: "a".repeat(501) }],
  ])("%s responde 400 apontando o motivo", async (_case, body) => {
    const { ana, dealId } = await aShippedPurchase();

    const response = await ana.agent.patch(`/deals/${dealId}/dispute`).send(body).expect(400);

    expect(response.body.error.details.issues.map((issue: { path: string }) => issue.path)).toEqual(["reason"]);
  });

  it("quem não participa responde 403", async () => {
    const { dealId } = await aShippedPurchase();
    const carla = await loggedIn("Carla");

    const { body } = await carla.agent.patch(`/deals/${dealId}/dispute`).send({ reason: REASON }).expect(403);

    expect(body.error.code).toBe("not_deal_party");
  });

  it("abrir de novo responde 409 deal_disputed", async () => {
    const { ana, dealId } = await aDisputedPurchase();

    const { body } = await ana.agent.patch(`/deals/${dealId}/dispute`).send({ reason: REASON }).expect(409);

    expect(body.error.code).toBe("deal_disputed");
  });
});

describe("GET /admin/disputes", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).get("/admin/disputes").expect(401);
  });

  it("quem não é mediador responde 403 missing_role", async () => {
    const { ana } = await aDisputedPurchase();

    const { body } = await ana.agent.get("/admin/disputes").expect(403);

    expect(body.error.code).toBe("missing_role");
  });

  it("o mediador vê as disputas abertas, paginadas", async () => {
    const { dealId } = await aDisputedPurchase();
    const mia = await loggedIn("Mia", { mediator: true });

    const { body } = await mia.agent.get("/admin/disputes").expect(200);

    expect(body).toMatchObject({ total: 1, page: 1, size: 20 });
    expect(body.docs).toHaveLength(1);
    expect(body.docs[0]).toMatchObject({ id: dealId, status: "DISPUTED", dispute: { reason: REASON } });
    expect(body.docs[0]).not.toHaveProperty("version");
  });
});

describe("PATCH /admin/deals/:id/resolve", () => {
  useTestDatabase();

  it("quem não é mediador responde 403 missing_role e nada muda", async () => {
    const { dealId } = await aDisputedPurchase();
    const carla = await loggedIn("Carla");

    const { body } = await carla.agent
      .patch(`/admin/deals/${dealId}/resolve`)
      .send({ outcome: "CANCEL", justification: WHY })
      .expect(403);

    expect(body.error.code).toBe("missing_role");
  });

  it("o mediador cancela, 200, e o comprador tem o valor de volta na carteira", async () => {
    const { ana, dealId } = await aDisputedPurchase();
    const mia = await loggedIn("Mia", { mediator: true });

    const { body } = await mia.agent
      .patch(`/admin/deals/${dealId}/resolve`)
      .send({ outcome: "CANCEL", justification: WHY })
      .expect(200);

    expect(body).toMatchObject({
      status: "CANCELLED",
      payment: { status: "REFUNDED" },
      dispute: { resolution: { outcome: "CANCEL", justification: WHY, mediatorId: mia.userId } },
    });
    const wallet = await ana.agent.get("/wallet").expect(200);
    expect(wallet.body).toMatchObject({ availableCents: 50000, heldCents: 0 });
  });

  it("o mediador conclui, 200, e a vendedora recebe", async () => {
    const { bia, dealId } = await aDisputedPurchase();
    const mia = await loggedIn("Mia", { mediator: true });

    await mia.agent
      .patch(`/admin/deals/${dealId}/resolve`)
      .send({ outcome: "COMPLETE", justification: WHY })
      .expect(200);

    const wallet = await bia.agent.get("/wallet").expect(200);
    expect(wallet.body).toMatchObject({ availableCents: 35000 });
  });

  it.each([
    ["decisão fora da lista", { outcome: "REFUND", justification: WHY }, "outcome"],
    ["sem justificativa", { outcome: "CANCEL" }, "justification"],
    ["justificativa curta", { outcome: "CANCEL", justification: "não" }, "justification"],
  ])("%s responde 400 apontando o campo", async (_case, body, path) => {
    const { dealId } = await aDisputedPurchase();
    const mia = await loggedIn("Mia", { mediator: true });

    const response = await mia.agent.patch(`/admin/deals/${dealId}/resolve`).send(body).expect(400);

    expect(response.body.error.details.issues.map((issue: { path: string }) => issue.path)).toEqual([path]);
  });

  it("negócio que não está em disputa responde 409 deal_not_disputed", async () => {
    const { dealId } = await aShippedPurchase();
    const mia = await loggedIn("Mia", { mediator: true });

    const { body } = await mia.agent
      .patch(`/admin/deals/${dealId}/resolve`)
      .send({ outcome: "CANCEL", justification: WHY })
      .expect(409);

    expect(body.error.code).toBe("deal_not_disputed");
  });
});
