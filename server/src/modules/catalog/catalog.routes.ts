import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../../core/http/auth";
import { validate } from "../../core/http/validate";
import {
  createListing,
  getShirtPage,
  listShowcase,
  listTradeShowcase,
  listUserShirts,
  registerShirt,
  setOpenToTrade,
  withdrawListing,
} from "./catalog.service";
import { SHIRT_EDITIONS, SHIRT_KINDS } from "./shirt.model";

// filtro vazio (?team= ou só espaços) conta como "sem filtro"
function optionalText(max: number) {
  const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
  return z.preprocess(blankToUndefined, z.string().trim().max(max).optional());
}

const ShowcaseQuerySchema = z.object({
  team: optionalText(60),
  size: optionalText(10),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

// texto obrigatório, sem espaços nas pontas
const requiredText = (max: number) => z.string().trim().min(1).max(max);

const RegisterShirtSchema = z.object({
  team: requiredText(60),
  country: requiredText(60),
  league: requiredText(60),
  season: requiredText(20),
  kind: z.enum(SHIRT_KINDS),
  edition: z.enum(SHIRT_EDITIONS),
  size: requiredText(10),
  condition: requiredText(60),
  description: z.string().trim().max(500).optional(),
  photos: z.array(z.url()).max(5).default([]),
  openToTrade: z.boolean(),
});

// a rota confere o formato; quem pode anunciar e em que estado fica nas regras
const CreateListingSchema = z.object({
  shirtId: z.string().min(1),
  priceCents: z.number().int().positive(),
});

// no Express 5 o tipo de req.params aceita lista; o Zod garante que o id chegou como texto
const IdParamSchema = z.object({
  id: z.string().min(1),
});

const OpenToTradeSchema = z.object({
  openToTrade: z.boolean(),
});

export const catalogRouter = Router();

// vitrine pública: não precisa de login
catalogRouter.get("/listings", async (req, res) => {
  const query = validate(ShowcaseQuerySchema, req.query);

  res.json(await listShowcase(query));
});

catalogRouter.post("/shirts", requireAuth, async (req, res) => {
  const input = validate(RegisterShirtSchema, req.body);

  res.status(201).json(await registerShirt(currentUser(req).id, input));
});

catalogRouter.post("/listings", requireAuth, async (req, res) => {
  const input = validate(CreateListingSchema, req.body);

  res.status(201).json(await createListing(currentUser(req).id, input));
});

catalogRouter.patch("/listings/:id/withdraw", requireAuth, async (req, res) => {
  const { id } = validate(IdParamSchema, req.params);

  res.json(await withdrawListing(currentUser(req).id, id));
});

// vitrine de troca, publica, as camisas livres que o dono abriu para troca
catalogRouter.get("/shirts", async (req, res) => {
  const query = validate(ShowcaseQuerySchema, req.query);

  res.json(await listTradeShowcase(query));
});

// página da camisa, pública: a camisa, a procedência de donos e os anúncios que ela já teve
catalogRouter.get("/shirts/:id", async (req, res) => {
  const { id } = validate(IdParamSchema, req.params);

  res.json(await getShirtPage(id));
});

catalogRouter.patch("/shirts/:id/open-to-trade", requireAuth, async (req, res) => {
  const { id } = validate(IdParamSchema, req.params);
  const { openToTrade } = validate(OpenToTradeSchema, req.body);

  res.json(await setOpenToTrade(currentUser(req).id, id, openToTrade));
});

// acervo público de um usuário; o front usa o id de quem está logado para "meu acervo"
catalogRouter.get("/users/:id/shirts", async (req, res) => {
  const { id } = validate(IdParamSchema, req.params);

  res.json(await listUserShirts(id));
});
