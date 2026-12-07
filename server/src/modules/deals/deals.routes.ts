import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth, requireRole } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import { DISPUTE_OUTCOMES, type Deal } from "./deal.types";
import { getDeal, listDeals, listDisputes, openDispute, receiveDeal, resolveDispute, shipDeal } from "./deals.service";

const DealParamsSchema = z.object({ id: z.string() });

// a rota confere o formato, quem pode enviar e até quando fica na regra
const ShipBodySchema = z.object({
  trackingCode: z.string().trim().min(4).max(40),
});

// o motivo e a justificativa ficam no histórico
const explanation = () => z.string().trim().min(10).max(500);

const DisputeBodySchema = z.object({ reason: explanation() });

const ResolveBodySchema = z.object({
  outcome: z.enum(DISPUTE_OUTCOMES),
  justification: explanation(),
});

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

// o que o cliente vê de um negócio
function toView<T extends Pick<Deal, "version" | "active">>(deal: T) {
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

// RN-13 quem tem uma remessa a caminho relata um problema e o negócio congela
dealsRouter.patch("/deals/:id/dispute", requireAuth, async (req, res) => {
  const { id } = validate(DealParamsSchema, req.params);
  const { reason } = validate(DisputeBodySchema, req.body);

  const deal = await openDispute({ dealId: id, userId: currentUser(req).id, reason });

  res.json(toView(deal));
});

// só o mediador. As disputas abertas, as mais antigas primeiro
dealsRouter.get("/admin/disputes", requireAuth, requireRole("MEDIATOR"), async (req, res) => {
  const query = validate(ListQuerySchema, req.query);

  const page = await listDisputes(query);

  res.json({ ...page, docs: page.docs.map(toView) });
});

// RN-14 o mediador conclui ou cancela a disputa, com a justificativa no histórico
dealsRouter.patch("/admin/deals/:id/resolve", requireAuth, requireRole("MEDIATOR"), async (req, res) => {
  const { id } = validate(DealParamsSchema, req.params);
  const { outcome, justification } = validate(ResolveBodySchema, req.body);

  const deal = await resolveDispute({ dealId: id, mediatorId: currentUser(req).id, outcome, justification });

  res.json(toView(deal));
});
