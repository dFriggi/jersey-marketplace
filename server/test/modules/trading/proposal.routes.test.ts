import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";
import { aSaleListing, aShirt, aWallet, balanceOf } from "../../helpers/marketplace";

const app = createApp();

// cadastra, faz login e devolve um agent que guarda o cookie, como um navegador
async function loggedIn(name: string) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address: anAddress };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

describe("rotas de proposta", () => {
  useTestDatabase();

  it.each([
    ["post", "/proposals"],
    ["get", "/proposals"],
    ["patch", "/proposals/6650a1b2c3d4e5f6a7b8c9d0/accept"],
    ["patch", "/proposals/6650a1b2c3d4e5f6a7b8c9d0/decline"],
    ["patch", "/proposals/6650a1b2c3d4e5f6a7b8c9d0/cancel"],
  ] as const)("%s %s sem login responde 401", async (method, path) => {
    await request(app)[method](path).expect(401);
  });

  describe("POST /proposals", () => {
    it("troca: responde 201 com a proposta PENDING para o dono das camisas pedidas", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const mine = await aShirt(ana.userId);
      const hers = await aShirt(bia.userId);

      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "TRADE", offeredShirtIds: [mine], requestedShirtIds: [hers] })
        .expect(201);

      expect(body).toMatchObject({
        type: "TRADE",
        status: "PENDING",
        authorId: ana.userId,
        recipientId: bia.userId,
        offeredShirtIds: [mine],
        requestedShirtIds: [hers],
      });
      expect(body).not.toHaveProperty("requestedKey");
      expect(body).not.toHaveProperty("version");
    });

    it("compra: responde 201 e retém o valor do comprador", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const shirtId = await aShirt(bia.userId);
      await aSaleListing(shirtId, bia.userId, 35000);
      await aWallet(ana.userId, 50000);

      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "PURCHASE", shirtId, amountCents: 35000 })
        .expect(201);

      expect(body).toMatchObject({ type: "PURCHASE", status: "PENDING", amountCents: 35000 });
      expect(await balanceOf(ana.userId)).toEqual({ availableCents: 15000, heldCents: 35000 });
    });

    it("compra sem saldo responde 422 insufficient_balance", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const shirtId = await aShirt(bia.userId);
      await aSaleListing(shirtId, bia.userId, 35000);

      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "PURCHASE", shirtId, amountCents: 35000 })
        .expect(422);

      expect(body.error.code).toBe("insufficient_balance");
    });

    it("regra violada responde com o code da regra (403 not_shirt_owner)", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const hers = await aShirt(bia.userId);
      const alsoHers = await aShirt(bia.userId);

      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "TRADE", offeredShirtIds: [alsoHers], requestedShirtIds: [hers] })
        .expect(403);

      expect(body.error.code).toBe("not_shirt_owner");
    });

    it.each([
      ["sem tipo", { offeredShirtIds: ["a"], requestedShirtIds: ["b"] }],
      ["tipo desconhecido", { type: "AUCTION" }],
      ["troca sem camisas pedidas", { type: "TRADE", offeredShirtIds: ["a"], requestedShirtIds: [] }],
      ["compra com valor quebrado", { type: "PURCHASE", shirtId: "s", amountCents: 10.5 }],
      ["compra com valor em texto", { type: "PURCHASE", shirtId: "s", amountCents: "35000" }],
    ])("%s responde 400 invalid_input", async (_case, payload) => {
      const ana = await loggedIn("Ana");

      const { body } = await ana.agent.post("/proposals").send(payload).expect(400);

      expect(body.error.code).toBe("invalid_input");
    });
  });

  describe("GET /proposals", () => {
    async function aTrade() {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const mine = await aShirt(ana.userId);
      const hers = await aShirt(bia.userId);
      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "TRADE", offeredShirtIds: [mine], requestedShirtIds: [hers] })
        .expect(201);
      return { ana, bia, proposalId: body.id as string };
    }

    it("por padrão mostra as recebidas", async () => {
      const { bia, proposalId } = await aTrade();

      const { body } = await bia.agent.get("/proposals").expect(200);

      expect(body).toMatchObject({ total: 1, page: 1, size: 20 });
      expect(body.docs.map((p: { id: string }) => p.id)).toEqual([proposalId]);
    });

    it("?box=sent mostra as enviadas, e cada um só vê as suas", async () => {
      const { ana, bia, proposalId } = await aTrade();

      const sent = await ana.agent.get("/proposals?box=sent").expect(200);
      const received = await ana.agent.get("/proposals?box=received").expect(200);
      const biaSent = await bia.agent.get("/proposals?box=sent").expect(200);

      expect(sent.body.docs.map((p: { id: string }) => p.id)).toEqual([proposalId]);
      expect(received.body.total).toBe(0);
      expect(biaSent.body.total).toBe(0);
    });

    it.each(["?box=all", "?page=0", "?pageSize=51"])("recusa %s com 400", async (query) => {
      const ana = await loggedIn("Ana");

      await ana.agent.get(`/proposals${query}`).expect(400);
    });
  });

  describe("PATCH /proposals/:id/accept", () => {
    it("troca: a Bia aceita, responde 200 ACCEPTED com o dealId", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const mine = await aShirt(ana.userId);
      const hers = await aShirt(bia.userId);
      const { body: created } = await ana.agent
        .post("/proposals")
        .send({ type: "TRADE", offeredShirtIds: [mine], requestedShirtIds: [hers] })
        .expect(201);

      const { body } = await bia.agent.patch(`/proposals/${created.id}/accept`).expect(200);

      expect(body).toMatchObject({ id: created.id, status: "ACCEPTED", dealId: expect.any(String) });
      expect(body).not.toHaveProperty("version");
    });

    it("compra: a vendedora aceita e o valor do comprador sai do retido (vai para o escrow)", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const shirtId = await aShirt(bia.userId);
      await aSaleListing(shirtId, bia.userId, 35000);
      await aWallet(ana.userId, 50000);
      const { body: created } = await ana.agent
        .post("/proposals")
        .send({ type: "PURCHASE", shirtId, amountCents: 35000 })
        .expect(201);

      await bia.agent.patch(`/proposals/${created.id}/accept`).expect(200);

      expect(await balanceOf(ana.userId)).toEqual({ availableCents: 15000, heldCents: 0 });
    });

    it("quem fez a proposta aceitando responde 403 not_recipient", async () => {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const mine = await aShirt(ana.userId);
      const hers = await aShirt(bia.userId);
      const { body: created } = await ana.agent
        .post("/proposals")
        .send({ type: "TRADE", offeredShirtIds: [mine], requestedShirtIds: [hers] })
        .expect(201);

      const { body } = await ana.agent.patch(`/proposals/${created.id}/accept`).expect(403);

      expect(body.error.code).toBe("not_recipient");
    });
  });

  describe("PATCH /proposals/:id/decline e /cancel", () => {
    async function aPurchase() {
      const ana = await loggedIn("Ana");
      const bia = await loggedIn("Bia");
      const shirtId = await aShirt(bia.userId);
      await aSaleListing(shirtId, bia.userId, 35000);
      await aWallet(ana.userId, 50000);
      const { body } = await ana.agent
        .post("/proposals")
        .send({ type: "PURCHASE", shirtId, amountCents: 35000 })
        .expect(201);
      return { ana, bia, proposalId: body.id as string };
    }

    it("a vendedora recusa: 200 DECLINED e o saldo do comprador volta", async () => {
      const { ana, bia, proposalId } = await aPurchase();

      const { body } = await bia.agent.patch(`/proposals/${proposalId}/decline`).expect(200);

      expect(body).toMatchObject({ id: proposalId, status: "DECLINED" });
      expect(await balanceOf(ana.userId)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it("o comprador cancela: 200 CANCELLED e o saldo volta", async () => {
      const { ana, proposalId } = await aPurchase();

      const { body } = await ana.agent.patch(`/proposals/${proposalId}/cancel`).expect(200);

      expect(body.status).toBe("CANCELLED");
      expect(await balanceOf(ana.userId)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it.each([
      ["o comprador recusando", "decline", "ana", "not_recipient"],
      ["a vendedora cancelando", "cancel", "bia", "not_author"],
    ] as const)("%s responde 403 %s", async (_case, action, who, code) => {
      const users = await aPurchase();

      const { body } = await users[who].agent.patch(`/proposals/${users.proposalId}/${action}`).expect(403);

      expect(body.error.code).toBe(code);
    });

    it("fechar duas vezes: a segunda responde 409 proposal_not_pending", async () => {
      const { ana, proposalId } = await aPurchase();
      await ana.agent.patch(`/proposals/${proposalId}/cancel`).expect(200);

      const { body } = await ana.agent.patch(`/proposals/${proposalId}/cancel`).expect(409);

      expect(body.error.code).toBe("proposal_not_pending");
    });

    it.each(["6650a1b2c3d4e5f6a7b8c9d0", "abc"])("proposta inexistente %s responde 404", async (id) => {
      const ana = await loggedIn("Ana");

      await ana.agent.patch(`/proposals/${id}/cancel`).expect(404);
    });
  });
});
