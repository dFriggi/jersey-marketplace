import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { openDeal } from "../../../src/modules/deals";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

const app = createApp();
const newId = () => new Types.ObjectId().toHexString();

async function loggedIn(name: string) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

async function aPurchase() {
  const seller = await loggedIn("Bia");
  const buyer = await loggedIn("Ana");
  const shirt = await ShirtModel.create({
    ownerId: new Types.ObjectId(seller.userId),
    team: "São Paulo",
    country: "Brasil",
    league: "Brasileirão",
    season: "2005",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Nova com etiqueta",
    openToTrade: false,
  });
  const { dealId } = await openDeal({
    origin: { type: "PROPOSAL", refId: newId() },
    transfers: [{ shirtId: String(shirt._id), fromUserId: seller.userId, toUserId: buyer.userId }],
    payment: { payerId: buyer.userId, payeeId: seller.userId, amountCents: 35000, holdId: newId() },
  });
  return { seller, buyer, dealId };
}

describe("PATCH /deals/:id/ship", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).patch(`/deals/${newId()}/ship`).send({ trackingCode: "BR123456789" }).expect(401);
  });

  it("a vendedora envia, resulta em 200 com a remessa SHIPPED e o negócio IN_TRANSIT", async () => {
    const { seller, dealId } = await aPurchase();

    const { body } = await seller.agent
      .patch(`/deals/${dealId}/ship`)
      .send({ trackingCode: "  BR123456789  " })
      .expect(200);

    expect(body).toMatchObject({
      id: dealId,
      status: "IN_TRANSIT",
      shipments: [{ fromUserId: seller.userId, status: "SHIPPED", trackingCode: "BR123456789" }],
    });
    expect(body.shipments[0].shippedAt).toEqual(expect.any(String));
    expect(body).not.toHaveProperty("version");
    expect(body).not.toHaveProperty("active");
  });

  it.each([
    ["sem código", {}],
    ["código com 3 caracteres", { trackingCode: "BR1" }],
    ["código com 41 caracteres", { trackingCode: "B".repeat(41) }],
    ["código só com espaços", { trackingCode: "      " }],
    ["código numérico", { trackingCode: 123456789 }],
  ])("%s responde 400 invalid_input", async (_case, payload) => {
    const { seller, dealId } = await aPurchase();

    const { body } = await seller.agent.patch(`/deals/${dealId}/ship`).send(payload).expect(400);

    expect(body.error.code).toBe("invalid_input");
  });

  it("quem não participa responde 403 not_deal_party", async () => {
    const { dealId } = await aPurchase();
    const stranger = await loggedIn("Carla");

    const { body } = await stranger.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123" }).expect(403);

    expect(body.error.code).toBe("not_deal_party");
  });

  it("o comprador, sem nada para enviar, responde 422 nothing_to_ship", async () => {
    const { buyer, dealId } = await aPurchase();

    const { body } = await buyer.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123" }).expect(422);

    expect(body.error.code).toBe("nothing_to_ship");
  });

  it("enviar de novo responde 409 invalid_transition", async () => {
    const { seller, dealId } = await aPurchase();
    await seller.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123" }).expect(200);

    const { body } = await seller.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR456" }).expect(409);

    expect(body.error.code).toBe("invalid_transition");
  });

  it.each([newId(), "abc"])("negócio inexistente (%s) responde 404 deal_not_found", async (dealId) => {
    const ana = await loggedIn("Ana");

    const { body } = await ana.agent.patch(`/deals/${dealId}/ship`).send({ trackingCode: "BR123" }).expect(404);

    expect(body.error.code).toBe("deal_not_found");
  });
});
