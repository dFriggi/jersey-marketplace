import { describe, expect, it } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { ProposalModel } from "../../../src/modules/trading/proposal.model";
import {
  cancelProposal,
  createPurchaseProposal,
  createTradeProposal,
  declineProposal,
  listProposals,
} from "../../../src/modules/trading/proposal.service";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// shell de trading com o banco em memória: cenários Dado / Quando / Então

describe("proposal.service", () => {
  useTestDatabase();

  async function aPurchase() {
    const seller = newUserId();
    const buyer = newUserId();
    const shirtId = await aShirt(seller, { openToTrade: false });
    await aSaleListing(shirtId, seller, 35000);
    await aWallet(buyer, 50000);

    const proposal = await createPurchaseProposal({ buyerId: buyer, shirtId, amountCents: 35000 });
    return { seller, buyer, shirtId, proposal };
  }

  describe("criar troca", () => {
    it("dado camisas livres e abertas, quando a Ana propõe, então a troca fica PENDING para a Bia", async () => {
      const ana = newUserId();
      const bia = newUserId();
      const mine = await aShirt(ana);
      const hers = await aShirt(bia);

      const proposal = await createTradeProposal({ authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [hers] });

      expect(proposal).toMatchObject({ type: "TRADE", status: "PENDING", authorId: ana, recipientId: bia });
      expect(await ProposalModel.countDocuments()).toBe(1);
    });

    it("RN-T18: a mesma troca pendente duas vezes é recusada com proposal_already_pending (409)", async () => {
      const ana = newUserId();
      const mine = await aShirt(ana);
      const hers = await aShirt(newUserId());
      const input = { authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [hers] };
      await createTradeProposal(input);

      await expect(createTradeProposal(input)).rejects.toMatchObject({
        kind: "conflict",
        code: "proposal_already_pending",
      });
    });

    it("camisa pedida inexistente vira 404 do catalog", async () => {
      const ana = newUserId();
      const mine = await aShirt(ana);

      await expect(
        createTradeProposal({ authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [newUserId()] })
      ).rejects.toMatchObject({ code: "shirt_not_found" });
    });

    it("regra violada vira DomainError com o code da regra e nada é gravado", async () => {
      const ana = newUserId();
      const notMine = await aShirt(newUserId());
      const hers = await aShirt(newUserId());

      await expect(
        createTradeProposal({ authorId: ana, offeredShirtIds: [notMine], requestedShirtIds: [hers] })
      ).rejects.toMatchObject({ kind: "forbidden", code: "not_shirt_owner" });
      expect(await ProposalModel.countDocuments()).toBe(0);
    });
  });

  describe("criar compra direta (checkpoint do dia 2)", () => {
    it("dado R$ 500 de saldo, quando compra por R$ 350, então R$ 350 ficam retidos e a proposta guarda o holdId", async () => {
      const { buyer, proposal } = await aPurchase();

      expect(proposal).toMatchObject({ type: "PURCHASE", status: "PENDING", amountCents: 35000 });
      expect(proposal.holdId).toBeDefined();
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 35000 });
    });

    it("sem saldo suficiente, nada é gravado (a transação desfaz a proposta)", async () => {
      const seller = newUserId();
      const buyer = newUserId();
      const shirtId = await aShirt(seller);
      await aSaleListing(shirtId, seller, 35000);
      await aWallet(buyer, 1000);

      await expect(createPurchaseProposal({ buyerId: buyer, shirtId, amountCents: 35000 })).rejects.toMatchObject({
        code: "insufficient_balance",
      });
      expect(await ProposalModel.countDocuments()).toBe(0);
      expect(await balanceOf(buyer)).toEqual({ availableCents: 1000, heldCents: 0 });
    });

    it("valor diferente do preço é recusado antes de mexer no saldo", async () => {
      const seller = newUserId();
      const buyer = newUserId();
      const shirtId = await aShirt(seller);
      await aSaleListing(shirtId, seller, 35000);
      await aWallet(buyer, 50000);

      await expect(createPurchaseProposal({ buyerId: buyer, shirtId, amountCents: 100 })).rejects.toMatchObject({
        code: "price_mismatch",
      });
      expect(await HoldModel.countDocuments()).toBe(0);
    });
  });

  describe("recusar e cancelar", () => {
    it("quando a vendedora recusa, a proposta fica DECLINED e o saldo do comprador volta", async () => {
      const { seller, buyer, proposal } = await aPurchase();

      const declined = await declineProposal(proposal.id, seller);

      expect(declined).toMatchObject({ status: "DECLINED" });
      expect(declined.closedAt).toBeInstanceOf(Date);
      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it("quando o comprador cancela, a proposta fica CANCELLED e o saldo volta", async () => {
      const { buyer, proposal } = await aPurchase();

      await expect(cancelProposal(proposal.id, buyer)).resolves.toMatchObject({ status: "CANCELLED" });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it("o comprador não pode recusar a própria proposta (403) e nada muda", async () => {
      const { buyer, proposal } = await aPurchase();

      await expect(declineProposal(proposal.id, buyer)).rejects.toMatchObject({ kind: "forbidden" });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 35000 });
    });

    it("cancelar duas vezes: a segunda é recusada (409)", async () => {
      const { buyer, proposal } = await aPurchase();
      await cancelProposal(proposal.id, buyer);

      await expect(cancelProposal(proposal.id, buyer)).rejects.toMatchObject({ code: "proposal_not_pending" });
    });

    it("proposta inexistente vira 404", async () => {
      await expect(cancelProposal(newUserId(), newUserId())).rejects.toMatchObject({ code: "proposal_not_found" });
    });

    it("recusa e cancelamento ao mesmo tempo: só um fecha e o saldo volta uma vez", async () => {
      const { seller, buyer, proposal } = await aPurchase();

      const results = await Promise.allSettled([
        declineProposal(proposal.id, seller),
        cancelProposal(proposal.id, buyer),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
    });

    it("na troca, recusar só fecha a proposta (não há saldo retido)", async () => {
      const ana = newUserId();
      const bia = newUserId();
      const proposal = await createTradeProposal({
        authorId: ana,
        offeredShirtIds: [await aShirt(ana)],
        requestedShirtIds: [await aShirt(bia)],
      });

      await expect(declineProposal(proposal.id, bia)).resolves.toMatchObject({ status: "DECLINED" });
      expect(await HoldModel.countDocuments()).toBe(0);
    });
  });

  describe("listar", () => {
    it("a vendedora vê a proposta em recebidas e o comprador em enviadas", async () => {
      const { seller, buyer, proposal } = await aPurchase();
      const query = { page: 1, pageSize: 20 };

      expect((await listProposals(seller, { box: "received", ...query })).docs.map((p) => p.id)).toEqual([proposal.id]);
      expect((await listProposals(buyer, { box: "sent", ...query })).docs.map((p) => p.id)).toEqual([proposal.id]);
      expect(await listProposals(seller, { box: "sent", ...query })).toMatchObject({ docs: [], total: 0 });
    });

    it("mais novas primeiro e paginado", async () => {
      const clock = fixedClock("2026-11-30T12:00:00Z");
      setClock(clock);
      const ana = newUserId();
      const mine = await aShirt(ana);
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const hers = await aShirt(newUserId());
        ids.push((await createTradeProposal({ authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [hers] })).id);
        clock.advance(1000);
      }

      const page = await listProposals(ana, { box: "sent", page: 1, pageSize: 2 });

      expect(page).toMatchObject({ total: 3, page: 1, size: 2 });
      expect(page.docs.map((p) => p.id)).toEqual([ids[2], ids[1]]);
    });
  });
});
