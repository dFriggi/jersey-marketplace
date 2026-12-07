import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import "../../../src/modules/users/user.model";
import { hold } from "../../../src/modules/wallet";
import { AccountModel } from "../../../src/modules/wallet/account.model";
import { LedgerEntryModel } from "../../../src/modules/wallet/ledger-entry.model";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

const app = createApp();
const ana = { name: "Ana", email: "ana@email.com", password: "senha-forte-123", address: anAddress };
const bia = { name: "Bia", email: "bia@email.com", password: "senha-forte-456", address: anAddress };

// cadastra, faz login e devolve um agent que guarda o cookie, como um navegador
async function loggedIn(user = ana) {
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

type StatementRow = { type: string; balance: string; amountCents: number; holdId?: string };
const rowOf = (entry: StatementRow) => [entry.type, entry.balance, entry.amountCents, entry.holdId];

const proposalReason = () => ({ type: "PROPOSAL" as const, refId: new Types.ObjectId().toHexString() });

describe("rotas da carteira", () => {
  useTestDatabase();

  it.each([
    ["post", "/wallet/deposits"],
    ["get", "/wallet"],
    ["get", "/wallet/entries"],
  ] as const)("%s %s sem login responde 401", async (method, path) => {
    const response = await request(app)[method](path);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("not_authenticated");
  });

  describe("POST /wallet/deposits", () => {
    it("responde 201 com o saldo e cria a carteira no primeiro depósito", async () => {
      const { agent, userId } = await loggedIn();

      const response = await agent.post("/wallet/deposits").send({ amountCents: 50000 });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({ availableCents: 50000, heldCents: 0 });
      expect(await AccountModel.countDocuments({ userId })).toBe(1);
    });

    it("soma os depósitos seguintes na mesma carteira", async () => {
      const { agent, userId } = await loggedIn();
      await agent.post("/wallet/deposits").send({ amountCents: 50000 });

      const response = await agent.post("/wallet/deposits").send({ amountCents: 2500 });

      expect(response.body).toEqual({ availableCents: 52500, heldCents: 0 });
      expect(await AccountModel.countDocuments({ userId })).toBe(1);
    });

    it("grava o lançamento DEPOSIT: sai da conta externa e entra no disponível", async () => {
      const { agent, userId } = await loggedIn();

      await agent.post("/wallet/deposits").send({ amountCents: 50000 });

      const lines = await LedgerEntryModel.find({ type: "DEPOSIT" }).sort({ amountCents: 1 }).lean();
      expect(lines.map((line) => [line.account, line.amountCents])).toEqual([
        ["external", -50000],
        [`user:${userId}:available`, 50000],
      ]);
    });

    it.each([{ amountCents: 0 }, { amountCents: -100 }, { amountCents: 10.5 }, { amountCents: "100" }, {}])(
      "recusa %o com 400 invalid_input, sem criar carteira",
      async (body) => {
        const { agent } = await loggedIn();

        const response = await agent.post("/wallet/deposits").send(body);

        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe("invalid_input");
        expect(await AccountModel.countDocuments()).toBe(0);
      }
    );

    it("recusa acima de R$ 100.000,00 com 422 deposit_limit_exceeded", async () => {
      const { agent } = await loggedIn();

      const response = await agent.post("/wallet/deposits").send({ amountCents: 10_000_001 });

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("deposit_limit_exceeded");
    });
  });

  describe("GET /wallet", () => {
    it("quem nunca depositou tem saldo zero", async () => {
      const { agent } = await loggedIn();

      const response = await agent.get("/wallet");

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ availableCents: 0, heldCents: 0 });
    });

    it("mostra o disponível e o retido depois de uma proposta", async () => {
      const { agent, userId } = await loggedIn();
      await agent.post("/wallet/deposits").send({ amountCents: 50000 });
      await hold({ userId, amountCents: 35000, reason: proposalReason() });

      const response = await agent.get("/wallet");

      expect(response.body).toEqual({ availableCents: 15000, heldCents: 35000 });
    });
  });

  describe("GET /wallet/entries", () => {
    it("lista as linhas do usuário, mais novas primeiro, com a parte do saldo de cada uma", async () => {
      const { agent, userId } = await loggedIn();
      await agent.post("/wallet/deposits").send({ amountCents: 50000 });
      const { holdId } = await hold({ userId, amountCents: 35000, reason: proposalReason() });

      const response = await agent.get("/wallet/entries");

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ total: 3, page: 1, size: 20 });
      expect(response.body.docs.map(rowOf)).toEqual([
        ["HOLD", "held", 35000, holdId],
        ["HOLD", "available", -35000, holdId],
        ["DEPOSIT", "available", 50000, undefined],
      ]);
    });

    it("não mostra as linhas de outro usuário", async () => {
      const { agent } = await loggedIn(ana);
      const other = await loggedIn(bia);
      await other.agent.post("/wallet/deposits").send({ amountCents: 9999 });

      const response = await agent.get("/wallet/entries");

      expect(response.body).toMatchObject({ docs: [], total: 0 });
    });

    it("pagina o extrato", async () => {
      const { agent } = await loggedIn();
      for (const amountCents of [100, 200, 300]) {
        await agent.post("/wallet/deposits").send({ amountCents });
      }

      const response = await agent.get("/wallet/entries?page=2&pageSize=2");

      expect(response.body).toMatchObject({ total: 3, page: 2, size: 2 });
      expect(response.body.docs.map((entry: { amountCents: number }) => entry.amountCents)).toEqual([100]);
    });

    it.each(["?page=0", "?pageSize=51"])("recusa %s com 400", async (query) => {
      const { agent } = await loggedIn();

      const response = await agent.get(`/wallet/entries${query}`);

      expect(response.status).toBe(400);
    });
  });
});
