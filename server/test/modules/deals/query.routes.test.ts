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

type User = Awaited<ReturnType<typeof loggedIn>>;

async function loggedIn(name: string) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

async function aPurchase(seller: User, buyer: User) {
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
  return dealId;
}

const ids = (body: { docs: { id: string }[] }) => body.docs.map((deal) => deal.id);

describe("GET /deals", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).get("/deals").expect(401);
  });

  it("lista só os negócios de quem está logado, vendendo ou comprando", async () => {
    const [ana, bia, caio] = [await loggedIn("Ana"), await loggedIn("Bia"), await loggedIn("Caio")];
    const biaToAna = await aPurchase(bia, ana);
    const caioToAna = await aPurchase(caio, ana);
    const biaToCaio = await aPurchase(bia, caio);

    const { body: ofAna } = await ana.agent.get("/deals").expect(200);
    const { body: ofBia } = await bia.agent.get("/deals").expect(200);

    expect(ids(ofAna)).toEqual([caioToAna, biaToAna]);
    expect(ofAna).toMatchObject({ total: 2, page: 1, size: 20 });
    expect(ids(ofBia)).toEqual([biaToCaio, biaToAna]);
  });

  it("mostra o negócio sem version e active", async () => {
    const [ana, bia] = [await loggedIn("Ana"), await loggedIn("Bia")];
    const dealId = await aPurchase(bia, ana);

    const { body } = await ana.agent.get("/deals").expect(200);

    expect(body.docs[0]).toMatchObject({ id: dealId, status: "AWAITING_SHIPMENT", partyIds: [bia.userId, ana.userId] });
    expect(body.docs[0]).not.toHaveProperty("version");
    expect(body.docs[0]).not.toHaveProperty("active");
  });

  it("pagina com page e pageSize", async () => {
    const [ana, bia] = [await loggedIn("Ana"), await loggedIn("Bia")];
    const older = await aPurchase(bia, ana);
    await aPurchase(bia, ana);

    const { body } = await ana.agent.get("/deals?page=2&pageSize=1").expect(200);

    expect(body).toMatchObject({ total: 2, page: 2, size: 1 });
    expect(ids(body)).toEqual([older]);
  });

  it("quem não tem negócios recebe a lista vazia", async () => {
    const { agent } = await loggedIn("Ana");

    const { body } = await agent.get("/deals").expect(200);

    expect(body).toEqual({ docs: [], total: 0, page: 1, size: 20 });
  });

  it.each(["page=0", "page=abc", "pageSize=0", "pageSize=51"])("recusa %s com 400 invalid_input", async (query) => {
    const { agent } = await loggedIn("Ana");

    const { body } = await agent.get(`/deals?${query}`).expect(400);

    expect(body.error.code).toBe("invalid_input");
  });
});

describe("GET /deals/:id", () => {
  useTestDatabase();

  it("sem login responde 401", async () => {
    await request(app).get(`/deals/${newId()}`).expect(401);
  });

  it("as duas partes veem o negócio, sem version e active", async () => {
    const [ana, bia] = [await loggedIn("Ana"), await loggedIn("Bia")];
    const dealId = await aPurchase(bia, ana);

    for (const party of [ana, bia]) {
      const { body } = await party.agent.get(`/deals/${dealId}`).expect(200);

      expect(body).toMatchObject({ id: dealId, shipments: [{ fromUserId: bia.userId, toUserId: ana.userId }] });
      expect(body).not.toHaveProperty("version");
      expect(body).not.toHaveProperty("active");
    }
  });

  it("RN-11 para quem é de fora, responde 404 como se o negócio não existisse", async () => {
    const [ana, bia, caio] = [await loggedIn("Ana"), await loggedIn("Bia"), await loggedIn("Caio")];
    const dealId = await aPurchase(bia, ana);

    const { body } = await caio.agent.get(`/deals/${dealId}`).expect(404);

    expect(body.error).toMatchObject({ code: "deal_not_found", message: `Registro ${dealId} não encontrado` });
  });

  it.each([newId(), "abc"])("responde 404 deal_not_found para o negócio inexistente %s", async (id) => {
    const { agent } = await loggedIn("Ana");

    const { body } = await agent.get(`/deals/${id}`).expect(404);

    expect(body.error).toMatchObject({ code: "deal_not_found", message: `Registro ${id} não encontrado` });
  });
});
