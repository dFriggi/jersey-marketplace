import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import type { Deal } from "./deal.types";
import { receiveDeal, shipDeal } from "./deals.service";

const DealParamsSchema = z.object({ id: z.string() });

// a rota confere o formato, quem pode enviar e até quando fica na regra
const ShipBodySchema = z.object({
  trackingCode: z.string().trim().min(4).max(40),
});

// o que o cliente vê de um negócio
function toView(deal: Deal) {
  const { version: _version, active: _active, ...view } = deal;
  return view;
}

export const dealsRouter = Router();

// RN-08, quem envia informa o código de rastreio da própria remessa
dealsRouter.patch("/deals/:id/ship", requireAuth, async (req, res) => {
  const { id } = validate(DealParamsSchema, req.params);
  const { trackingCode } = validate(ShipBodySchema, req.body);

  const deal = await shipDeal({ dealId: id, userId: currentUser(req).id, trackingCode });

  res.json(toView(deal));
});

// RN-09 quem recebe confirma a chegada da própria remessa. A última confirmação conclui o negócio
dealsRouter.patch("/deals/:id/receive", requireAuth, async (req, res) => {
  const { id } = validate(DealParamsSchema, req.params);

  const deal = await receiveDeal({ dealId: id, userId: currentUser(req).id });

  res.json(toView(deal));
});
