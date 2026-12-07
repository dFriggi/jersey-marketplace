import { afterEach, describe, expect, it, vi } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { ProposalModel } from "../../../src/modules/trading/proposal.model";
import { PROPOSAL_TTL_MS } from "../../../src/modules/trading/proposal.rules";
import {
  cancelProposal,
  createPurchaseProposal,
  createTradeProposal,
  expireProposals,
} from "../../../src/modules/trading/proposal.service";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// job de expiração (RN-T11 e RN-T16): proposta parada não prende camisa nem dinheiro para sempre

const statusOf = async (proposalId: string) => (await ProposalModel.findById(proposalId).lean())?.status;

describe("expirar propostas", () => {
  useTestDatabase();
  afterEach(() => vi.restoreAllMocks());

  function startClock() {
    const clock = fixedClock("2026-12-02T12:00:00Z");
    setClock(clock);
    return clock;
  }

  async function aTrade() {
    const ana = newUserId();
    const mine = await aShirt(ana);
    const hers = await aShirt(newUserId());
    return createTradeProposal({ authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [hers] });
  }

  async function aPurchase() {
    const seller = newUserId();
    const buyer = newUserId();
    const shirtId = await aShirt(seller, { openToTrade: false });
    await aSaleListing(shirtId, seller, 35000);
    await aWallet(buyer, 50000);
    const proposal = await createPurchaseProposal({ buyerId: buyer, shirtId, amountCents: 35000 });
    return { buyer, proposal };
  }

  it("dada uma compra de 3 dias atrás, quando o job roda, então ela vira EXPIRED e o saldo volta", async () => {
    const clock = startClock();
    const { buyer, proposal } = await aPurchase();
    clock.advance(PROPOSAL_TTL_MS);

    await expect(expireProposals()).resolves.toBe(1);

    expect(await statusOf(proposal.id)).toBe("EXPIRED");
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    expect((await HoldModel.findById(proposal.holdId).lean())?.status).toBe("RELEASED");
  });

  it("troca vencida vira EXPIRED (sem saldo para devolver)", async () => {
    const clock = startClock();
    const proposal = await aTrade();
    clock.advance(PROPOSAL_TTL_MS);

    await expect(expireProposals()).resolves.toBe(1);
    expect(await statusOf(proposal.id)).toBe("EXPIRED");
  });

  it("1 ms antes do prazo nada muda", async () => {
    const clock = startClock();
    const { buyer, proposal } = await aPurchase();
    clock.advance(PROPOSAL_TTL_MS - 1);

    await expect(expireProposals()).resolves.toBe(0);
    expect(await statusOf(proposal.id)).toBe("PENDING");
    expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 35000 });
  });

  it("proposta já fechada não é tocada", async () => {
    const clock = startClock();
    const { buyer, proposal } = await aPurchase();
    await cancelProposal(proposal.id, buyer);
    clock.advance(PROPOSAL_TTL_MS);

    await expect(expireProposals()).resolves.toBe(0);
    expect(await statusOf(proposal.id)).toBe("CANCELLED");
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
  });

  it("rodar duas vezes não devolve o saldo duas vezes", async () => {
    const clock = startClock();
    const { buyer } = await aPurchase();
    clock.advance(PROPOSAL_TTL_MS);

    await expireProposals();
    await expect(expireProposals()).resolves.toBe(0);
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
  });

  it("respeita o limite por rodada e começa pelas mais antigas", async () => {
    const clock = startClock();
    const first = await aTrade();
    clock.advance(1000);
    const second = await aTrade();
    clock.advance(1000);
    const third = await aTrade();
    clock.advance(PROPOSAL_TTL_MS);

    await expect(expireProposals(2)).resolves.toBe(2);
    expect(await statusOf(first.id)).toBe("EXPIRED");
    expect(await statusOf(second.id)).toBe("EXPIRED");
    expect(await statusOf(third.id)).toBe("PENDING");

    await expect(expireProposals(2)).resolves.toBe(1);
  });

  it("job e cancelamento ao mesmo tempo: só um fecha e o saldo volta uma vez", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clock = startClock();
    const { buyer, proposal } = await aPurchase();
    clock.advance(PROPOSAL_TTL_MS);

    const [job, cancel] = await Promise.allSettled([expireProposals(), cancelProposal(proposal.id, buyer)]);

    const jobExpired = job.status === "fulfilled" && job.value === 1;
    expect(jobExpired).toBe(cancel.status === "rejected");
    expect(["EXPIRED", "CANCELLED"]).toContain(await statusOf(proposal.id));
    expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    // quem perde a corrida só pula a proposta, sem erro
    expect(log).not.toHaveBeenCalled();
  });

  it("se uma proposta falha, nada dela muda, o erro vai para o log e as outras expiram", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clock = startClock();
    const broken = await aPurchase();
    const ok = await aTrade();
    // a retenção da compra foi liberada por fora: devolver falha e a transação desfaz o EXPIRED
    await HoldModel.updateOne({ _id: broken.proposal.holdId }, { status: "RELEASED" });
    clock.advance(PROPOSAL_TTL_MS);

    await expect(expireProposals()).resolves.toBe(1);

    expect(log).toHaveBeenCalledOnce();
    expect(await statusOf(broken.proposal.id)).toBe("PENDING");
    expect(await statusOf(ok.id)).toBe("EXPIRED");
  });
});
