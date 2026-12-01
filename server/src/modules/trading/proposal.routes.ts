import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import { createPurchaseProposal, createTradeProposal, listProposals } from "./proposal.service";
import { PROPOSAL_BOXES, type Proposal } from "./proposal.types";

// a rota confere o formato; quem pode propor e o que pode ser pedido fica nas regras
const shirtIds = z.array(z.string().min(1)).min(1).max(10);

const CreateProposalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("TRADE"), offeredShirtIds: shirtIds, requestedShirtIds: shirtIds }),
  z.object({ type: z.literal("PURCHASE"), shirtId: z.string().min(1), amountCents: z.number().int().positive() }),
]);

const ListQuerySchema = z.object({
  box: z.enum(PROPOSAL_BOXES).default("received"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

// o que o cliente vê de uma proposta: sem a chave interna nem a versão
function toView(proposal: Proposal) {
  const { requestedKey: _key, version: _version, ...view } = proposal;
  return view;
}

export const proposalsRouter = Router();

proposalsRouter.post("/proposals", requireAuth, async (req, res) => {
  const input = validate(CreateProposalSchema, req.body);
  const userId = currentUser(req).id;

  const proposal =
    input.type === "TRADE"
      ? await createTradeProposal({
          authorId: userId,
          offeredShirtIds: input.offeredShirtIds,
          requestedShirtIds: input.requestedShirtIds,
        })
      : await createPurchaseProposal({ buyerId: userId, shirtId: input.shirtId, amountCents: input.amountCents });

  res.status(201).json(toView(proposal));
});

proposalsRouter.get("/proposals", requireAuth, async (req, res) => {
  const query = validate(ListQuerySchema, req.query);
  const page = await listProposals(currentUser(req).id, query);

  res.json({ ...page, docs: page.docs.map(toView) });
});
