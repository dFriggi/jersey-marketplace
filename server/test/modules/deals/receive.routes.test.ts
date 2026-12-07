import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";
import { newUserId } from "../../helpers/marketplace";

const app = createApp();

async function loggedIn(name: string) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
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
  return { ana, bia, dealId, shirtId: shirt.body.id as string };
}

describe("PATCH /deals/:id/receive", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).patch(`/deals/${newUserId()}/receive`).expect(401);
  });

  it("o comprador confirma: 200 com o negócio COMPLETED e o pagamento liquidado", async () => {
    const { ana, dealId } = await aShippedPurchase();

    const { body } = await ana.agent.patch(`/deals/${dealId}/receive`).expect(200);

    expect(body).toMatchObject({
      id: dealId,
      status: "COMPLETED",
      payment: { status: "SETTLED" },
      shipments: [{ toUserId: ana.userId, status: "RECEIVED" }],
    });
    expect(body.shipments[0].receivedAt).toEqual(expect.any(String));
    expect(body).not.toHaveProperty("version");
    expect(body).not.toHaveProperty("active");
  });

  it("quem não participa responde 403 not_deal_party", async () => {
    const { dealId } = await aShippedPurchase();
    const carla = await loggedIn("Carla");

    const { body } = await carla.agent.patch(`/deals/${dealId}/receive`).expect(403);

    expect(body.error.code).toBe("not_deal_party");
  });

  it("a vendedora sem nada para receber, responde 422 nothing_to_receive", async () => {
    const { bia, dealId } = await aShippedPurchase();

    const { body } = await bia.agent.patch(`/deals/${dealId}/receive`).expect(422);

    expect(body.error.code).toBe("nothing_to_receive");
  });

  it("confirmar de novo responde 409 deal_closed", async () => {
    const { ana, dealId } = await aShippedPurchase();
    await ana.agent.patch(`/deals/${dealId}/receive`).expect(200);

    const { body } = await ana.agent.patch(`/deals/${dealId}/receive`).expect(409);

    expect(body.error.code).toBe("deal_closed");
  });

  it.each([newUserId(), "abc"])("negócio inexistente (%s) responde 404 deal_not_found", async (dealId) => {
    const ana = await loggedIn("Ana");

    const { body } = await ana.agent.patch(`/deals/${dealId}/receive`).expect(404);

    expect(body.error.code).toBe("deal_not_found");
  });
});
