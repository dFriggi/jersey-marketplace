import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import "../src/models";
import { listDeals } from "../src/modules/deals/deals.service";
import { ProposalModel } from "../src/modules/trading/proposal.model";
import { getBalance } from "../src/modules/wallet/wallet.service";
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from "../src/seed";
import { useTestDatabase } from "./helpers/database";

const app = createApp();

async function loginAs(email: string) {
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

describe("seed de demonstração", () => {
  useTestDatabase();

  it("todos os usuários entram com a senha do README", async () => {
    await seedDemo();

    for (const user of Object.values(DEMO_USERS)) await loginAs(user.email);
  });

  it("o mediador vê a disputa aberta e quem não é mediador não vê", async () => {
    const { disputedDealId } = await seedDemo();

    const mediator = await loginAs(DEMO_USERS.mediator.email);
    const { body } = await mediator.get("/admin/disputes").expect(200);
    expect(body.docs.map((deal: { id: string }) => deal.id)).toEqual([disputedDealId]);

    const joao = await loginAs(DEMO_USERS.joao.email);
    await joao.get("/admin/disputes").expect(403);
  });

  it("deixa um negócio em trânsito, uma disputa e duas propostas esperando resposta", async () => {
    const { userIds, inTransitDealId, disputedDealId } = await seedDemo();

    const davi = await listDeals(userIds.davi, { page: 1, pageSize: 10 });
    const statusById = Object.fromEntries(davi.docs.map((deal) => [deal.id, deal.status]));
    expect(statusById).toEqual({ [inTransitDealId]: "IN_TRANSIT", [disputedDealId]: "DISPUTED" });

    const pending = await ProposalModel.find({ status: "PENDING" }).lean();
    expect(pending.map((proposal) => proposal.type).sort()).toEqual(["PURCHASE", "TRADE"]);
  });

  it("os saldos batem com os depósitos menos o que ficou preso nas compras", async () => {
    const { userIds } = await seedDemo();

    expect(await getBalance(userIds.joao)).toEqual({ availableCents: 65_000, heldCents: 0 });
    expect(await getBalance(userIds.kaio)).toEqual({ availableCents: 18_000, heldCents: 0 });
    expect(await getBalance(userIds.henrique)).toEqual({ availableCents: 12_000, heldCents: 28_000 });
  });
});
