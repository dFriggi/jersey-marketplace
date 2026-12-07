import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { reserveShirts, transferShirt } from "../../../src/modules/catalog";
import "../../../src/modules/users/user.model";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

const app = createApp();
const ana = { name: "Ana", email: "ana@email.com", password: "senha-forte-123", address: anAddress };
const bia = { name: "Bia", email: "bia@email.com", password: "senha-forte-456", address: anAddress };

const saoPaulo2005 = {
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

// cadastra, faz login e devolve um agent que guarda o cookie, como um navegador
async function loggedIn(user = ana) {
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

async function aShirtOf(owner: Awaited<ReturnType<typeof loggedIn>>, overrides: Record<string, unknown> = {}) {
  const { body } = await owner.agent
    .post("/shirts")
    .send({ ...saoPaulo2005, ...overrides })
    .expect(201);
  return body.id as string;
}

type ListingRow = { priceCents: number; status: string };

describe("rotas de consulta da camisa e do acervo", () => {
  useTestDatabase();

  describe("GET /shirts/:id", () => {
    it("é pública e traz a camisa com a procedência de donos", async () => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);

      const response = await request(app).get(`/shirts/${shirtId}`);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: shirtId,
        ownerId: owner.userId,
        team: "São Paulo",
        ownerHistory: [{ userId: owner.userId, via: "REGISTERED" }],
        listings: [],
      });
    });

    it("traz os anúncios que a camisa já teve, com os preços, mais novos primeiro", async () => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);
      const { body: first } = await owner.agent.post("/listings").send({ shirtId, priceCents: 40000 });
      await owner.agent.patch(`/listings/${first.id}/withdraw`).expect(200);
      await owner.agent.post("/listings").send({ shirtId, priceCents: 35000 }).expect(201);

      const response = await request(app).get(`/shirts/${shirtId}`);

      const listings: ListingRow[] = response.body.listings;
      expect(listings.map((listing) => listing.status)).toEqual(["ACTIVE", "WITHDRAWN"]);
      expect(listings.map((listing) => listing.priceCents)).toEqual([35000, 40000]);
    });

    it("depois de uma venda, mostra o novo dono e o anúncio fechado como vendido", async () => {
      const owner = await loggedIn();
      const buyer = new Types.ObjectId().toHexString();
      const shirtId = await aShirtOf(owner);
      await owner.agent.post("/listings").send({ shirtId, priceCents: 35000 }).expect(201);
      await reserveShirts([{ shirtId, ownerId: owner.userId }]);
      await transferShirt({ shirtId, toUserId: buyer, via: "PURCHASE", dealId: new Types.ObjectId().toHexString() });

      const { body } = await request(app).get(`/shirts/${shirtId}`);

      expect(body.ownerId).toBe(buyer);
      expect(body.ownerHistory.map((entry: { via: string }) => entry.via)).toEqual(["REGISTERED", "PURCHASE"]);
      expect(body.listings).toMatchObject([
        { status: "CLOSED", outcome: "SOLD", priceCents: 35000, closedAt: expect.any(String) },
      ]);
    });

    it.each([new Types.ObjectId().toHexString(), "abc"])("responde 404 para a camisa inexistente %s", async (id) => {
      const response = await request(app).get(`/shirts/${id}`);

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("shirt_not_found");
    });
  });

  describe("GET /users/:id/shirts", () => {
    it("é pública e lista o acervo do usuário, mais novas primeiro", async () => {
      const owner = await loggedIn(ana);
      const other = await loggedIn(bia);
      await aShirtOf(owner, { season: "2005" });
      await aShirtOf(owner, { season: "2006" });
      await aShirtOf(other, { season: "1992" });

      const response = await request(app).get(`/users/${owner.userId}/shirts`);

      expect(response.status).toBe(200);
      expect(response.body.map((shirt: { season: string }) => shirt.season)).toEqual(["2006", "2005"]);
    });

    it("mostra também as camisas em negociação", async () => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);
      await reserveShirts([{ shirtId, ownerId: owner.userId }]);

      const { body } = await request(app).get(`/users/${owner.userId}/shirts`);

      expect(body).toMatchObject([{ id: shirtId, state: "RESERVED" }]);
    });

    it.each([new Types.ObjectId().toHexString(), "abc"])("sem camisas ou id inválido (%s): vazio", async (id) => {
      const response = await request(app).get(`/users/${id}/shirts`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual([]);
    });
  });

  describe("PATCH /shirts/:id/open-to-trade", () => {
    it("RN-C08: o dono abre a camisa para troca e depois fecha", async () => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);

      const opened = await owner.agent.patch(`/shirts/${shirtId}/open-to-trade`).send({ openToTrade: true });
      const closed = await owner.agent.patch(`/shirts/${shirtId}/open-to-trade`).send({ openToTrade: false });

      expect(opened.status).toBe(200);
      expect(opened.body).toMatchObject({ id: shirtId, openToTrade: true });
      expect(closed.body).toMatchObject({ id: shirtId, openToTrade: false });
    });

    it("sem login responde 401", async () => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);

      const response = await request(app).patch(`/shirts/${shirtId}/open-to-trade`).send({ openToTrade: true });

      expect(response.status).toBe(401);
    });

    it("RN-C08: outra pessoa recebe 403 not_shirt_owner", async () => {
      const shirtId = await aShirtOf(await loggedIn(ana));
      const stranger = await loggedIn(bia);

      const response = await stranger.agent.patch(`/shirts/${shirtId}/open-to-trade`).send({ openToTrade: true });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("not_shirt_owner");
    });

    it.each([{}, { openToTrade: "sim" }])("recusa o corpo %o com 400", async (body) => {
      const owner = await loggedIn();
      const shirtId = await aShirtOf(owner);

      const response = await owner.agent.patch(`/shirts/${shirtId}/open-to-trade`).send(body);

      expect(response.status).toBe(400);
    });

    it("responde 404 para a camisa inexistente", async () => {
      const { agent } = await loggedIn();

      const response = await agent.patch(`/shirts/${new Types.ObjectId()}/open-to-trade`).send({ openToTrade: true });

      expect(response.status).toBe(404);
    });
  });
});
