import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { ShirtModel } from "../../../src/modules/catalog/shirt.model";
import { useTestDatabase } from "../../helpers/database";

const app = createApp();
const ownerId = new Types.ObjectId();

async function openToTrade(overrides: Record<string, unknown> = {}) {
  return ShirtModel.create({
    ownerId,
    team: "São Paulo",
    country: "Brasil",
    league: "Brasileirão",
    season: "2005",
    kind: "HOME",
    edition: "FAN",
    size: "M",
    condition: "Nova com etiqueta",
    photos: ["https://exemplo.com/foto.jpg"],
    openToTrade: true,
    ...overrides,
  });
}

const tradeShowcase = (query = "") => request(app).get(`/shirts${query}`);
const ids = (body: { docs: { id: string }[] }) => body.docs.map((shirt) => shirt.id);

describe("GET /shirts (vitrine de troca)", () => {
  useTestDatabase();

  it("responde 200 sem login, com os dados da camisa", async () => {
    const shirt = await openToTrade();

    const response = await tradeShowcase();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      docs: [
        {
          id: String(shirt._id),
          ownerId: String(ownerId),
          team: "São Paulo",
          season: "2005",
          size: "M",
          condition: "Nova com etiqueta",
          photos: ["https://exemplo.com/foto.jpg"],
          openToTrade: true,
          state: "FREE",
        },
      ],
      total: 1,
      page: 1,
      size: 20,
    });
  });

  it("mostra só as camisas abertas para troca e livres", async () => {
    const shown = await openToTrade();
    await openToTrade({ openToTrade: false });
    await openToTrade({ state: "RESERVED" });
    await openToTrade({ state: "IN_AUCTION" });

    const { body } = await tradeShowcase();

    expect(ids(body)).toEqual([String(shown._id)]);
    expect(body.total).toBe(1);
  });

  it("mostra as mais novas primeiro", async () => {
    const older = await openToTrade({ createdAt: new Date("2026-12-01T10:00:00Z") });
    const newer = await openToTrade({ createdAt: new Date("2026-12-02T10:00:00Z") });

    const { body } = await tradeShowcase();

    expect(ids(body)).toEqual([String(newer._id), String(older._id)]);
  });

  it("filtra por time sem diferenciar maiúsculas e por tamanho", async () => {
    const wanted = await openToTrade({ team: "São Paulo", size: "G" });
    await openToTrade({ team: "São Paulo", size: "M" });
    await openToTrade({ team: "Flamengo", size: "G" });

    const { body } = await tradeShowcase(`?team=${encodeURIComponent("são paulo")}&size=g`);

    expect(ids(body)).toEqual([String(wanted._id)]);
  });

  it("time é comparado por inteiro: 'São' não encontra 'São Paulo'", async () => {
    await openToTrade({ team: "São Paulo" });

    const { body } = await tradeShowcase(`?team=${encodeURIComponent("São")}`);

    expect(body.docs).toEqual([]);
  });

  it("filtro vazio conta como sem filtro, e aceita ?openToTrade=true", async () => {
    const shirt = await openToTrade();

    const { body } = await tradeShowcase("?team=&size=%20&openToTrade=true");

    expect(ids(body)).toEqual([String(shirt._id)]);
  });

  it("pagina os resultados", async () => {
    const older = await openToTrade({ createdAt: new Date("2026-12-01T10:00:00Z") });
    await openToTrade({ createdAt: new Date("2026-12-02T10:00:00Z") });

    const { body } = await tradeShowcase("?page=2&pageSize=1");

    expect(body).toMatchObject({ total: 2, page: 2, size: 1 });
    expect(ids(body)).toEqual([String(older._id)]);
  });

  it.each(["?page=0", "?pageSize=51", "?page=abc"])("recusa %s com 400", async (query) => {
    const response = await tradeShowcase(query);

    expect(response.status).toBe(400);
  });
});
