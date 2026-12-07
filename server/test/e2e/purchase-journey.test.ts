import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { clearSubscriptions, dispatchPendingEvents } from "../../src/core/events/dispatcher";
import { registerEventHandlers } from "../../src/handlers";
import { useTestDatabase } from "../helpers/database";
import { anAddress } from "../helpers/users";

const app = createApp();

async function loggedIn(name: string) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

const aShirt = (openToTrade: boolean) => ({
  team: "São Paulo",
  country: "Brasil",
  league: "Brasileirão",
  season: "2005",
  kind: "HOME",
  edition: "FAN",
  size: "M",
  condition: "Nova com etiqueta",
  openToTrade,
});

describe("jornada pela API", () => {
  useTestDatabase();
  beforeEach(() => registerEventHandlers());
  afterEach(() => clearSubscriptions());

  it("ciclo de compra é depositar, anunciar, comprar, aceitar, enviar, receber e a reputação subir", async () => {
    const bia = await loggedIn("Bia");
    const ana = await loggedIn("Ana");

    // depósito e anuncio
    await ana.agent.post("/wallet/deposits").send({ amountCents: 50000 }).expect(201);
    const shirt = await bia.agent.post("/shirts").send(aShirt(false)).expect(201);
    const shirtId = shirt.body.id as string;
    await bia.agent.post("/listings").send({ shirtId, priceCents: 35000 }).expect(201);

    const showcase = await request(app).get("/listings").expect(200);
    expect(showcase.body.docs.map((item: { shirtId: string }) => item.shirtId)).toEqual([shirtId]);

    // compra
    const proposal = await ana.agent
      .post("/proposals")
      .send({ type: "PURCHASE", shirtId, amountCents: 35000 })
      .expect(201);
    expect((await ana.agent.get("/wallet").expect(200)).body).toEqual({ availableCents: 15000, heldCents: 35000 });

    // aceite
    const accepted = await bia.agent.patch(`/proposals/${proposal.body.id}/accept`).expect(200);
    const dealId = accepted.body.dealId as string;
    expect((await ana.agent.get("/wallet").expect(200)).body).toEqual({ availableCents: 15000, heldCents: 0 });
    expect((await request(app).get("/listings").expect(200)).body.total).toBe(0);

    // envio e recebimento
    await bia.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123456789" }).expect(200);
    const received = await ana.agent.patch(`/deals/${dealId}/receive`).expect(200);
    expect(received.body.status).toBe("COMPLETED");

    // dinheiro
    expect((await bia.agent.get("/wallet").expect(200)).body).toEqual({ availableCents: 35000, heldCents: 0 });
    expect((await ana.agent.get("/wallet").expect(200)).body).toEqual({ availableCents: 15000, heldCents: 0 });

    // troca de owner
    await ana.agent.post("/listings").send({ shirtId, priceCents: 40000 }).expect(201);
    await bia.agent.post("/listings").send({ shirtId, priceCents: 40000 }).expect(403);

    // reputação
    expect(await dispatchPendingEvents()).toEqual({ processed: 1, failed: 0 });
    expect((await ana.agent.get("/users/me").expect(200)).body.reputationScore).toBe(105);
    expect((await bia.agent.get("/users/me").expect(200)).body.reputationScore).toBe(105);
  });

  it("ciclo de troca é propor, aceitar, as duas enviam, as duas recebem e as camisas trocam de dono", async () => {
    const ana = await loggedIn("Ana");
    const bia = await loggedIn("Bia");
    const anaShirt = (await ana.agent.post("/shirts").send(aShirt(true)).expect(201)).body.id as string;
    const biaShirt = (await bia.agent.post("/shirts").send(aShirt(true)).expect(201)).body.id as string;

    // oferta
    const proposal = await ana.agent
      .post("/proposals")
      .send({ type: "TRADE", offeredShirtIds: [anaShirt], requestedShirtIds: [biaShirt] })
      .expect(201);
    // aceite
    const dealId = (await bia.agent.patch(`/proposals/${proposal.body.id}/accept`).expect(200)).body.dealId;

    // envio e recebimento
    await ana.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR111111111" }).expect(200);
    await bia.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR222222222" }).expect(200);
    await bia.agent.patch(`/deals/${dealId}/receive`).expect(200);
    const received = await ana.agent.patch(`/deals/${dealId}/receive`).expect(200);
    expect(received.body.status).toBe("COMPLETED");

    // troca de owner
    await bia.agent.post("/listings").send({ shirtId: anaShirt, priceCents: 30000 }).expect(201);
    await ana.agent.post("/listings").send({ shirtId: biaShirt, priceCents: 30000 }).expect(201);
    await ana.agent.post("/listings").send({ shirtId: anaShirt, priceCents: 30000 }).expect(403);

    expect(await dispatchPendingEvents()).toEqual({ processed: 1, failed: 0 });
    expect((await ana.agent.get("/users/me").expect(200)).body.reputationScore).toBe(105);
  });
});
