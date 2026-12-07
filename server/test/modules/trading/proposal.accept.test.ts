import { describe, expect, it } from "vitest";
import { fixedClock, setClock } from "../../../src/core/clock";
import { ListingModel } from "../../../src/modules/catalog/listing.model";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { ProposalModel } from "../../../src/modules/trading/proposal.model";
import { PROPOSAL_TTL_MS } from "../../../src/modules/trading/proposal.rules";
import {
  acceptProposal,
  cancelProposal,
  createPurchaseProposal,
  createTradeProposal,
} from "../../../src/modules/trading/proposal.service";
import { release, settle } from "../../../src/modules/wallet";
import { HoldModel } from "../../../src/modules/wallet/hold.model";
import { useTestDatabase } from "../../helpers/database";
import { aSaleListing, aShirt, aWallet, balanceOf, newUserId } from "../../helpers/marketplace";

// aceite de proposta (dia 4, caminho crítico): reserva as camisas, abre o negócio e leva o valor para o escrow

const stateOf = async (shirtId: string) => (await ShirtModel.findById(shirtId).lean())?.state;
const holdStatusOf = async (holdId: string) => (await HoldModel.findById(holdId).lean())?.status;
const proposalStatusOf = async (proposalId: string) => (await ProposalModel.findById(proposalId).lean())?.status;

describe("aceitar proposta", () => {
  useTestDatabase();

  async function aTrade() {
    const ana = newUserId();
    const bia = newUserId();
    const mine = await aShirt(ana);
    const hers = await aShirt(bia);
    const proposal = await createTradeProposal({ authorId: ana, offeredShirtIds: [mine], requestedShirtIds: [hers] });
    return { ana, bia, mine, hers, proposal };
  }

  async function aShirtForSale(seller = newUserId()) {
    const shirtId = await aShirt(seller, { openToTrade: false });
    const listingId = await aSaleListing(shirtId, seller, 35000);
    return { seller, shirtId, listingId };
  }

  async function aPurchaseOf(shirtId: string) {
    const buyer = newUserId();
    await aWallet(buyer, 50000);
    const proposal = await createPurchaseProposal({ buyerId: buyer, shirtId, amountCents: 35000 });
    return { buyer, proposal };
  }

  describe("troca", () => {
    it("dada uma troca pendente, quando a Bia aceita, então as duas camisas ficam reservadas e o negócio abre", async () => {
      const { ana, bia, mine, hers, proposal } = await aTrade();

      const accepted = await acceptProposal(proposal.id, bia);

      expect(accepted).toMatchObject({ status: "ACCEPTED", dealId: expect.any(String) });
      expect(accepted.closedAt).toBeInstanceOf(Date);
      expect(await stateOf(mine)).toBe("RESERVED");
      expect(await stateOf(hers)).toBe("RESERVED");

      const deal = await DealModel.findById(accepted.dealId).lean();
      expect(deal).toMatchObject({ status: "AWAITING_SHIPMENT", origin: { type: "PROPOSAL" } });
      expect(String(deal!.origin.refId)).toBe(proposal.id);
      expect(deal!.partyIds.map(String).sort()).toEqual([ana, bia].sort());
      expect(deal!.shipments).toHaveLength(2);
      expect(deal!.payment).toBeUndefined();
    });

    it("RN-T12: quem fez a proposta não pode aceitar (403) e nada muda", async () => {
      const { ana, mine, proposal } = await aTrade();

      await expect(acceptProposal(proposal.id, ana)).rejects.toMatchObject({
        kind: "forbidden",
        code: "not_recipient",
      });
      expect(await stateOf(mine)).toBe("FREE");
      expect(await DealModel.countDocuments()).toBe(0);
    });

    it("RN-T14: proposta vencida não pode ser aceita", async () => {
      const clock = fixedClock("2026-12-01T12:00:00Z");
      setClock(clock);
      const { bia, proposal } = await aTrade();
      clock.advance(PROPOSAL_TTL_MS);

      await expect(acceptProposal(proposal.id, bia)).rejects.toMatchObject({ code: "proposal_expired" });
      expect(await DealModel.countDocuments()).toBe(0);
    });

    it("RN-T13: proposta cancelada não pode ser aceita", async () => {
      const { ana, bia, proposal } = await aTrade();
      await cancelProposal(proposal.id, ana);

      await expect(acceptProposal(proposal.id, bia)).rejects.toMatchObject({ code: "proposal_not_pending" });
      expect(await DealModel.countDocuments()).toBe(0);
    });

    it("aceitar duas vezes: a segunda é recusada e só existe um negócio", async () => {
      const { bia, proposal } = await aTrade();
      await acceptProposal(proposal.id, bia);

      await expect(acceptProposal(proposal.id, bia)).rejects.toMatchObject({ code: "proposal_not_pending" });
      expect(await DealModel.countDocuments()).toBe(1);
    });

    it("RN-T19: se a camisa oferecida foi negociada em outra proposta aceita, esta já foi encerrada e não pode ser aceita", async () => {
      const { ana, bia, mine, hers, proposal } = await aTrade();
      // outra troca pela camisa da Ana, aceita antes
      const carla = newUserId();
      const carlasShirt = await aShirt(carla);
      const other = await createTradeProposal({
        authorId: carla,
        offeredShirtIds: [carlasShirt],
        requestedShirtIds: [mine],
      });
      await acceptProposal(other.id, ana);

      expect(await proposalStatusOf(proposal.id)).toBe("SUPERSEDED");
      await expect(acceptProposal(proposal.id, bia)).rejects.toMatchObject({
        kind: "conflict",
        code: "proposal_not_pending",
      });
      expect(await stateOf(hers)).toBe("FREE");
      expect(await DealModel.countDocuments()).toBe(1);
    });
  });

  describe("compra", () => {
    it("dada uma compra pendente, quando a vendedora aceita, então o valor vai para o escrow e o negócio abre", async () => {
      const { seller, shirtId, listingId } = await aShirtForSale();
      const { buyer, proposal } = await aPurchaseOf(shirtId);

      const accepted = await acceptProposal(proposal.id, seller);

      expect(accepted.status).toBe("ACCEPTED");
      // o valor sai do "retido" do comprador e fica no escrow do negócio
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
      expect(await holdStatusOf(proposal.holdId!)).toBe("IN_ESCROW");
      expect(await stateOf(shirtId)).toBe("RESERVED");
      expect((await ListingModel.findById(listingId).lean())?.status).toBe("RESERVED");

      const deal = await DealModel.findById(accepted.dealId).lean();
      expect(deal!.payment).toMatchObject({ amountCents: 35000, status: "IN_ESCROW" });
      expect(String(deal!.payment!.payerId)).toBe(buyer);
      expect(String(deal!.payment!.payeeId)).toBe(seller);
      expect(deal!.shipments).toHaveLength(1);
    });

    it("quando o escrow da compra aceita é liberado, então quem recebe é a vendedora, não o comprador", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const { buyer, proposal } = await aPurchaseOf(shirtId);
      await acceptProposal(proposal.id, seller);

      await settle(proposal.holdId!);

      expect(await balanceOf(seller)).toEqual({ availableCents: 35000, heldCents: 0 });
      expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
    });

    it("10 compras pendentes da mesma camisa aceitas ao mesmo tempo: só 1 vira negócio e os outros 9 recebem o dinheiro de volta", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const purchases = [];
      for (let i = 0; i < 10; i++) purchases.push(await aPurchaseOf(shirtId));

      const results = await Promise.allSettled(purchases.map(({ proposal }) => acceptProposal(proposal.id, seller)));

      const won = results.flatMap((result, i) => (result.status === "fulfilled" ? [purchases[i]!] : []));
      const refused = results.filter((result) => result.status === "rejected");
      expect(won).toHaveLength(1);
      expect(refused).toHaveLength(9);
      for (const result of refused) {
        expect(["shirt_unavailable", "proposal_not_pending"]).toContain((result.reason as { code: string }).code);
      }

      expect(await DealModel.countDocuments()).toBe(1);
      expect(await stateOf(shirtId)).toBe("RESERVED");
      expect(await balanceOf(won[0]!.buyer)).toEqual({ availableCents: 15000, heldCents: 0 });

      // RN-T19 as outras 9 foram encerradas no aceite do vencedor, com o valor retido devolvido
      for (const { buyer, proposal } of purchases.filter((purchase) => purchase !== won[0])) {
        expect(await proposalStatusOf(proposal.id)).toBe("SUPERSEDED");
        expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
        expect(await holdStatusOf(proposal.holdId!)).toBe("RELEASED");
      }
    });

    it("aceite e cancelamento ao mesmo tempo: só um vence e o dinheiro fica num lugar só", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const { buyer, proposal } = await aPurchaseOf(shirtId);

      const [accept, cancel] = await Promise.allSettled([
        acceptProposal(proposal.id, seller),
        cancelProposal(proposal.id, buyer),
      ]);

      expect([accept.status, cancel.status].sort()).toEqual(["fulfilled", "rejected"]);
      if (accept.status === "fulfilled") {
        expect(await DealModel.countDocuments()).toBe(1);
        expect(await holdStatusOf(proposal.holdId!)).toBe("IN_ESCROW");
        expect(await balanceOf(buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
      } else {
        expect(await DealModel.countDocuments()).toBe(0);
        expect(await holdStatusOf(proposal.holdId!)).toBe("RELEASED");
        expect(await balanceOf(buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
        expect(await stateOf(shirtId)).toBe("FREE");
      }
    });
  });

  describe("RN-T19. O aceite encerra as propostas concorrentes", () => {
    it("as outras compras da mesma camisa ficam SUPERSEDED e o dinheiro retido volta", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const bia = await aPurchaseOf(shirtId);
      const caio = await aPurchaseOf(shirtId);

      await acceptProposal(bia.proposal.id, seller);

      expect(await proposalStatusOf(caio.proposal.id)).toBe("SUPERSEDED");
      expect(await balanceOf(caio.buyer)).toEqual({ availableCents: 50000, heldCents: 0 });
      expect(await holdStatusOf(caio.proposal.holdId!)).toBe("RELEASED");
      expect(await balanceOf(bia.buyer)).toEqual({ availableCents: 15000, heldCents: 0 });
    });

    it("uma troca que pedia a camisa vendida também fica SUPERSEDED", async () => {
      const seller = newUserId();
      const shirtId = await aShirt(seller);
      await aSaleListing(shirtId, seller, 35000);
      const caio = newUserId();
      const trade = await createTradeProposal({
        authorId: caio,
        offeredShirtIds: [await aShirt(caio)],
        requestedShirtIds: [shirtId],
      });
      const bia = await aPurchaseOf(shirtId);

      await acceptProposal(bia.proposal.id, seller);

      expect(await proposalStatusOf(trade.id)).toBe("SUPERSEDED");
    });

    it("propostas por outras camisas continuam pendentes", async () => {
      const seller = newUserId();
      const sold = await aShirtForSale(seller);
      const other = await aShirtForSale(seller);
      const bia = await aPurchaseOf(sold.shirtId);
      const caio = await aPurchaseOf(other.shirtId);

      await acceptProposal(bia.proposal.id, seller);

      expect(await proposalStatusOf(caio.proposal.id)).toBe("PENDING");
      expect(await balanceOf(caio.buyer)).toEqual({ availableCents: 15000, heldCents: 35000 });
    });

    it("uma proposta já encerrada pela mesma camisa não atrapalha o aceite e continua como estava", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const caio = await aPurchaseOf(shirtId);
      await cancelProposal(caio.proposal.id, caio.buyer);
      const bia = await aPurchaseOf(shirtId);

      await acceptProposal(bia.proposal.id, seller);

      expect(await proposalStatusOf(bia.proposal.id)).toBe("ACCEPTED");
      expect(await proposalStatusOf(caio.proposal.id)).toBe("CANCELLED");
    });

    it("se devolver o dinheiro de uma concorrente falha, o aceite inteiro é desfeito", async () => {
      const { seller, shirtId } = await aShirtForSale();
      const bia = await aPurchaseOf(shirtId);
      const caio = await aPurchaseOf(shirtId);
      await release(caio.proposal.holdId!);

      await expect(acceptProposal(bia.proposal.id, seller)).rejects.toMatchObject({ code: "invalid_transition" });

      expect(await proposalStatusOf(bia.proposal.id)).toBe("PENDING");
      expect(await proposalStatusOf(caio.proposal.id)).toBe("PENDING");
      expect(await stateOf(shirtId)).toBe("FREE");
      expect(await DealModel.countDocuments()).toBe(0);
      expect(await holdStatusOf(bia.proposal.holdId!)).toBe("ACTIVE");
    });
  });
});
