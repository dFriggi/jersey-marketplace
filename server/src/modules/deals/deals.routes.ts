import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import type { Deal } from "./deal.types";
import { getDeal, listDeals, receiveDeal, shipDeal } from "./deals.service";

const DealParamsSchema = z.object({ id: z.string() });

// a rota confere o formato, quem pode enviar e até quando fica na regra
const ShipBodySchema = z.object({
  trackingCode: z.string().trim().min(4).max(40),
});

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

// o que o cliente vê de um negócio
function toView(deal: Deal) {
  const { version: _version, active: _active, ...view } = deal;
  return view;
}

export const dealsRouter = Router();

// os negócios de quem está logado, como vendedor, comprador ou numa troca
dealsRouter.get("/deals", requireAuth, async (req, res) => {
  const query = validate(ListQuerySchema, req.query);

  const page = await listDeals(currentUser(req).id, query);

  res.json({ ...page, docs: page.docs.map(toView) });
});

// RN-11 só as partes veem o negócio
dealsRouter.get("/deals/:id", requireAuth, async (req, res) => {
  const { id } = validate(DealParamsSchema, req.params);

  const deal = await getDeal({ dealId: id, userId: currentUser(req).id });

  res.json(toView(deal));
});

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
