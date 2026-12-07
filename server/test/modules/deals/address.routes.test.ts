import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { openDeal } from "../../../src/modules/deals";
import { DealModel } from "../../../src/modules/deals/deal.model";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

// RN-16, no detalhe do negócio, quem envia vê o endereço de quem recebe, só enquanto o negócio está aberto

const app = createApp();
const newId = () => new Types.ObjectId().toHexString();

const anasAddress = { ...anAddress, street: "Rua da Ana", number: "10", complement: "Apto 1" };
const biasAddress = { ...anAddress, zipCode: "20040020", street: "Rua da Bia", city: "Rio de Janeiro", state: "RJ" };

type User = Awaited<ReturnType<typeof loggedIn>>;

async function loggedIn(name: string, address: typeof anAddress) {
  const user = { name, email: `${name.toLowerCase()}@email.com`, password: "senha-forte-123", address };
  const { body } = await request(app).post("/auth/register").send(user).expect(201);
  const agent = request.agent(app);
  await agent.post("/auth/login").send({ email: user.email, password: user.password }).expect(200);
  return { agent, userId: body.id as string };
}

async function aShirtOf(owner: User) {
  const shirt = await ShirtModel.create({
    ownerId: new Types.ObjectId(owner.userId),
    team: "São Paulo",
    country: "Brasil",
    league: "Brasileirão",
    season: "2005",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Nova com etiqueta",
    openToTrade: true,
  });
  return String(shirt._id);
}

async function aPurchase() {
  const ana = await loggedIn("Ana", anasAddress);
  const bia = await loggedIn("Bia", biasAddress);
  const shirtId = await aShirtOf(bia);
  const { dealId } = await openDeal({
    origin: { type: "PROPOSAL", refId: newId() },
    transfers: [{ shirtId, fromUserId: bia.userId, toUserId: ana.userId }],
    payment: { payerId: ana.userId, payeeId: bia.userId, amountCents: 35000, holdId: newId() },
  });
  return { ana, bia, dealId };
}

async function aTrade() {
  const ana = await loggedIn("Ana", anasAddress);
  const bia = await loggedIn("Bia", biasAddress);
  const { dealId } = await openDeal({
    origin: { type: "PROPOSAL", refId: newId() },
    transfers: [
      { shirtId: await aShirtOf(ana), fromUserId: ana.userId, toUserId: bia.userId },
      { shirtId: await aShirtOf(bia), fromUserId: bia.userId, toUserId: ana.userId },
    ],
  });
  return { ana, bia, dealId };
}

const addressesIn = (body: { shipments: { toAddress?: unknown }[] }) =>
  body.shipments.map((shipment) => shipment.toAddress);

describe("GET /deals/:id, endereço de entrega", () => {
  useTestDatabase();

  it("a vendedora vê o endereço completo do comprador na remessa que ela envia", async () => {
    const { bia, dealId } = await aPurchase();

    const { body } = await bia.agent.get(`/deals/${dealId}`).expect(200);

    expect(body.shipments[0].toAddress).toEqual(anasAddress);
  });

  it("o comprador, que não envia nada, não vê endereço nenhum", async () => {
    const { ana, dealId } = await aPurchase();

    const { body } = await ana.agent.get(`/deals/${dealId}`).expect(200);

    expect(addressesIn(body)).toEqual([undefined]);
  });

  it("na troca, cada uma vê só o endereço da outra, na própria remessa", async () => {
    const { ana, bia, dealId } = await aTrade();

    const { body: ofAna } = await ana.agent.get(`/deals/${dealId}`).expect(200);
    const { body: ofBia } = await bia.agent.get(`/deals/${dealId}`).expect(200);

    expect(addressesIn(ofAna)).toEqual([biasAddress, undefined]);
    expect(addressesIn(ofBia)).toEqual([undefined, anasAddress]);
  });

  it.each(["COMPLETED", "CANCELLED"])("com o negócio %s, o endereço some", async (status) => {
    const { bia, dealId } = await aPurchase();
    await DealModel.updateOne({ _id: dealId }, { status, active: false });

    const { body } = await bia.agent.get(`/deals/${dealId}`).expect(200);

    expect(addressesIn(body)).toEqual([undefined]);
  });

  it("a lista de negócios não traz endereço, só o detalhe", async () => {
    const { bia } = await aPurchase();

    const { body } = await bia.agent.get("/deals").expect(200);

    expect(addressesIn(body.docs[0])).toEqual([undefined]);
  });

  it("quem é de fora continua sem ver o negócio", async () => {
    const { dealId } = await aPurchase();
    const caio = await loggedIn("Caio", anAddress);

    await caio.agent.get(`/deals/${dealId}`).expect(404);
  });
});
