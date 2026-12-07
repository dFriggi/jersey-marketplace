import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import { deposit, getBalance, listStatement } from "./wallet.service";

// a rota confere o formato; o teto do depósito é regra de negócio e fica no ledger.rules
const DepositSchema = z.object({
  amountCents: z.number().int().positive(),
});

const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const walletRouter = Router();

// todas as rotas da carteira são do usuário logado
walletRouter.post("/wallet/deposits", requireAuth, async (req, res) => {
  const { amountCents } = validate(DepositSchema, req.body);

  res.status(201).json(await deposit(currentUser(req).id, amountCents));
});

walletRouter.get("/wallet", requireAuth, async (req, res) => {
  res.json(await getBalance(currentUser(req).id));
});

walletRouter.get("/wallet/entries", requireAuth, async (req, res) => {
  const query = validate(PageQuerySchema, req.query);

  res.json(await listStatement(currentUser(req).id, query));
});
