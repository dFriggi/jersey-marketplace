import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { fixedClock, setClock } from "../../../src/core/clock";
import { reserveShirts } from "../../../src/modules/catalog";
import { ListingModel } from "../../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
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
  description: "Campeã mundial",
  photos: ["https://exemplo.com/sao-paulo-2005.jpg"],
  openToTrade: true,
};

// cadastra, faz login e devolve um agent que guarda o cookie, como um navegador
async function loggedIn(user = ana) {
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

// usuário logado com uma camisa cadastrada
async function ownerWithShirt(user = ana) {
  const owner = await loggedIn(user);
  const { body: shirt } = await owner.agent.post("/shirts").send(saoPaulo2005).expect(201);
  return { ...owner, shirtId: shirt.id as string };
}

describe("rotas de camisa e anúncio", () => {
  useTestDatabase();

  it.each([
    ["post", "/shirts"],
    ["post", "/listings"],
    ["patch", "/listings/6650a1b2c3d4e5f6a7b8c9d0/withdraw"],
  ] as const)("%s %s sem login responde 401", async (method, path) => {
    const response = await request(app)[method](path);

    expect(response.status).toBe(401);
  });

  describe("POST /shirts", () => {
    it("RN-C05: cadastra no acervo de quem está logado, FREE e com a procedência REGISTERED", async () => {
      setClock(fixedClock("2026-11-30T12:00:00Z"));
      const { agent, userId } = await loggedIn();

      const response = await agent.post("/shirts").send(saoPaulo2005);

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        ...saoPaulo2005,
        id: expect.any(String),
        ownerId: userId,
        state: "FREE",
        ownerHistory: [{ userId, acquiredAt: "2026-11-30T12:00:00.000Z", via: "REGISTERED" }],
      });
      expect(await ShirtModel.countDocuments({ ownerId: userId })).toBe(1);
    });

    it("descrição e fotos são opcionais", async () => {
      const { agent } = await loggedIn();
      const { description: _description, photos: _photos, ...minimal } = saoPaulo2005;

      const response = await agent.post("/shirts").send(minimal);

      expect(response.status).toBe(201);
      expect(response.body.photos).toEqual([]);
    });

    it.each([
      ["sem time", { team: undefined }],
      ["time em branco", { team: "   " }],
      ["tipo fora da lista", { kind: "RETRO" }],
      ["edição fora da lista", { edition: "REPLICA" }],
      ["foto que não é URL", { photos: ["foto.jpg"] }],
      ["mais de 5 fotos", { photos: Array.from({ length: 6 }, (_, i) => `https://exemplo.com/${i}.jpg`) }],
      ["sem openToTrade", { openToTrade: undefined }],
    ])("recusa %s com 400", async (_case, overrides) => {
      const { agent } = await loggedIn();

      const response = await agent.post("/shirts").send({ ...saoPaulo2005, ...overrides });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("invalid_input");
    });
  });

  describe("POST /listings", () => {
    it("RN-C06: o dono anuncia a camisa, e o anúncio aparece na vitrine", async () => {
      const { agent, userId, shirtId } = await ownerWithShirt();

      const response = await agent.post("/listings").send({ shirtId, priceCents: 35000 });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        shirtId,
        sellerId: userId,
        type: "SALE",
        priceCents: 35000,
        status: "ACTIVE",
        open: true,
        snapshot: { condition: "Nova com etiqueta", photos: ["https://exemplo.com/sao-paulo-2005.jpg"] },
      });
      const showcase = await request(app).get("/listings");
      expect(showcase.body.docs.map((item: { shirtId: string }) => item.shirtId)).toEqual([shirtId]);
    });

    it("RN-C06: recusa quem não é o dono com 403 not_shirt_owner", async () => {
      const { shirtId } = await ownerWithShirt(ana);
      const stranger = await loggedIn(bia);

      const response = await stranger.agent.post("/listings").send({ shirtId, priceCents: 35000 });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("not_shirt_owner");
    });

    it("RN-C06: recusa camisa em negociação com 409 shirt_unavailable", async () => {
      const { agent, userId, shirtId } = await ownerWithShirt();
      await reserveShirts([{ shirtId, ownerId: userId }]);

      const response = await agent.post("/listings").send({ shirtId, priceCents: 35000 });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("shirt_unavailable");
    });

    it("RN-C06: recusa um segundo anúncio aberto com 409 listing_already_open", async () => {
      const { agent, shirtId } = await ownerWithShirt();
      await agent.post("/listings").send({ shirtId, priceCents: 35000 }).expect(201);

      const response = await agent.post("/listings").send({ shirtId, priceCents: 40000 });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("listing_already_open");
    });

    it("recusa camisa que não existe com 404 shirt_not_found", async () => {
      const { agent } = await loggedIn();

      const response = await agent.post("/listings").send({ shirtId: "6650a1b2c3d4e5f6a7b8c9d0", priceCents: 35000 });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("shirt_not_found");
    });

    it.each([0, -100, 10.5, "35000"])("recusa o preço %s com 400", async (priceCents) => {
      const { agent, shirtId } = await ownerWithShirt();

      const response = await agent.post("/listings").send({ shirtId, priceCents });

      expect(response.status).toBe(400);
    });
  });

  describe("PATCH /listings/:id/withdraw", () => {
    async function listedShirt() {
      const owner = await ownerWithShirt();
      const { body } = await owner.agent.post("/listings").send({ shirtId: owner.shirtId, priceCents: 35000 });
      return { ...owner, listingId: body.id as string };
    }

    it("RN-C07: o vendedor retira o anúncio, que sai da vitrine", async () => {
      const { agent, listingId } = await listedShirt();

      const response = await agent.patch(`/listings/${listingId}/withdraw`);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: listingId, status: "WITHDRAWN", open: false });
      expect((await request(app).get("/listings")).body.total).toBe(0);
    });

    it("depois de retirar, a camisa pode ser anunciada de novo", async () => {
      const { agent, shirtId, listingId } = await listedShirt();
      await agent.patch(`/listings/${listingId}/withdraw`).expect(200);

      const response = await agent.post("/listings").send({ shirtId, priceCents: 30000 });

      expect(response.status).toBe(201);
      expect(await ListingModel.countDocuments({ shirtId })).toBe(2);
    });

    it("RN-C07: recusa quem não é o vendedor com 403 not_listing_seller", async () => {
      const { listingId } = await listedShirt();
      const stranger = await loggedIn(bia);

      const response = await stranger.agent.patch(`/listings/${listingId}/withdraw`);

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("not_listing_seller");
    });

    it("RN-C07: recusa anúncio reservado (camisa em negociação) com 409 invalid_transition", async () => {
      const { agent, userId, shirtId, listingId } = await listedShirt();
      await reserveShirts([{ shirtId, ownerId: userId }]);

      const response = await agent.patch(`/listings/${listingId}/withdraw`);

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("invalid_transition");
    });

    it("retirar duas vezes: a segunda responde 409", async () => {
      const { agent, listingId } = await listedShirt();
      await agent.patch(`/listings/${listingId}/withdraw`).expect(200);

      const response = await agent.patch(`/listings/${listingId}/withdraw`);

      expect(response.status).toBe(409);
    });

    it.each(["6650a1b2c3d4e5f6a7b8c9d0", "abc"])("recusa o anúncio inexistente %s com 404", async (listingId) => {
      const { agent } = await loggedIn();

      const response = await agent.patch(`/listings/${listingId}/withdraw`);

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("listing_not_found");
    });
  });
});
