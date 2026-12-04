import { describe, expect, it } from "vitest";
import { decideListing, decideOpenToTrade, decideTransfer, decideWithdraw, newShirt } from "./catalog.rules";
import type { ShirtDetails } from "./catalog.types";

const NOW = new Date("2026-11-20T15:00:00Z");
const OWNER = "6650a1b2c3d4e5f6a7b8c9d2";
const STRANGER = "6650a1b2c3d4e5f6a7b8c9d3";

const shirt = (overrides: Partial<ShirtDetails> = {}): ShirtDetails => ({
  id: "6650a1b2c3d4e5f6a7b8c9d4",
  ownerId: OWNER,
  team: "São Paulo",
  country: "Brasil",
  league: "Brasileirão",
  season: "2005",
  kind: "HOME",
  edition: "FAN",
  size: "M",
  condition: "Nova com etiqueta",
  description: "Campeã mundial",
  photos: ["https://exemplo.com/foto.jpg"],
  openToTrade: false,
  state: "FREE",
  ownerHistory: [],
  createdAt: NOW,
  ...overrides,
});

const input = { toUserId: "6650a1b2c3d4e5f6a7b8c9d0", via: "PURCHASE" as const, dealId: "6650a1b2c3d4e5f6a7b8c9d1" };

describe("regras do catalog", () => {
  describe("RN-C04: transferência de dono", () => {
    it("camisa RESERVED ganha uma entrada na procedência com o novo dono, a via, o negócio e a data", () => {
      expect(decideTransfer({ state: "RESERVED" }, input, NOW)).toEqual({
        userId: input.toUserId,
        acquiredAt: NOW,
        via: "PURCHASE",
        dealId: input.dealId,
      });
    });

    it.each(["FREE", "IN_AUCTION"] as const)("recusa transferir camisa %s com invalid_transition", (state) => {
      expect(() => decideTransfer({ state }, input, NOW)).toThrow(
        expect.objectContaining({ kind: "conflict", code: "invalid_transition" })
      );
    });
  });

  describe("RN-C05: cadastro", () => {
    it("a camisa nasce do dono, com a procedência começando nele (REGISTERED)", () => {
      const { ownerId, ownerHistory, team } = newShirt(OWNER, shirt(), NOW);

      expect({ ownerId, ownerHistory, team }).toEqual({
        ownerId: OWNER,
        ownerHistory: [{ userId: OWNER, acquiredAt: NOW, via: "REGISTERED" }],
        team: "São Paulo",
      });
    });
  });

  describe("RN-C06: anúncio de venda", () => {
    it("o dono anuncia a camisa FREE, e o anúncio guarda como ela estava", () => {
      expect(decideListing({ shirt: shirt(), openListing: null, actorId: OWNER, priceCents: 35000 })).toEqual({
        shirtId: "6650a1b2c3d4e5f6a7b8c9d4",
        sellerId: OWNER,
        type: "SALE",
        priceCents: 35000,
        snapshot: {
          condition: "Nova com etiqueta",
          photos: ["https://exemplo.com/foto.jpg"],
          description: "Campeã mundial",
        },
      });
    });

    it.each([
      ["outra pessoa anuncia", { actorId: STRANGER }, "not_shirt_owner"],
      ["camisa reservada", { shirt: shirt({ state: "RESERVED" }) }, "shirt_unavailable"],
      ["camisa em leilão", { shirt: shirt({ state: "IN_AUCTION" }) }, "shirt_unavailable"],
    ])("recusa quando %s (%s)", (_case, overrides, code) => {
      const attempt = { shirt: shirt(), openListing: null, actorId: OWNER, priceCents: 35000, ...overrides };

      expect(() => decideListing(attempt)).toThrow(expect.objectContaining({ code }));
    });

    it("recusa quando a camisa já tem anúncio aberto", () => {
      const openListing = {
        id: "6650a1b2c3d4e5f6a7b8c9d5",
        shirtId: "6650a1b2c3d4e5f6a7b8c9d4",
        sellerId: OWNER,
        type: "SALE" as const,
        priceCents: 30000,
        status: "ACTIVE" as const,
        open: true,
        snapshot: { condition: "Nova", photos: [] },
        createdAt: NOW,
      };

      expect(() => decideListing({ shirt: shirt(), openListing, actorId: OWNER, priceCents: 35000 })).toThrow(
        expect.objectContaining({ kind: "conflict", code: "listing_already_open" })
      );
    });
  });

  describe("RN-C07: retirada do anúncio", () => {
    const listing = { id: "6650a1b2c3d4e5f6a7b8c9d5", sellerId: OWNER, status: "ACTIVE" as const };

    it("o vendedor retira o anúncio ACTIVE", () => {
      expect(() => decideWithdraw(listing, OWNER)).not.toThrow();
    });

    it("recusa quando não é o vendedor", () => {
      expect(() => decideWithdraw(listing, STRANGER)).toThrow(
        expect.objectContaining({ kind: "forbidden", code: "not_listing_seller" })
      );
    });

    it.each(["RESERVED", "CLOSED", "WITHDRAWN"] as const)("recusa retirar anúncio %s", (status) => {
      expect(() => decideWithdraw({ ...listing, status }, OWNER)).toThrow(
        expect.objectContaining({ code: "invalid_transition" })
      );
    });
  });

  describe("RN-C08: abrir ou fechar para troca", () => {
    it("o dono pode", () => {
      expect(() => decideOpenToTrade(shirt(), OWNER)).not.toThrow();
    });

    it("outra pessoa recebe not_shirt_owner", () => {
      expect(() => decideOpenToTrade(shirt(), STRANGER)).toThrow(
        expect.objectContaining({ kind: "forbidden", code: "not_shirt_owner" })
      );
    });
  });
});
