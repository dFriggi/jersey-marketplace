import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { DomainError, invalidTransition } from "../../core/errors";
import type { Page } from "../../core/repository/base.repository";
import {
  decideListing,
  decideOpenToTrade,
  decideTransfer,
  decideWithdraw,
  newShirt,
  type TransferInput,
} from "./catalog.rules";
import type {
  ActiveSaleListing,
  Listing,
  NewShirtInput,
  ShirtDetails,
  ShirtPage,
  ShirtSummary,
  ShowcaseItem,
  ShowcaseQuery,
} from "./catalog.types";
import { ListingRepository } from "./listing.repository";
import { ShirtRepository } from "./shirt.repository";

const shirts = new ShirtRepository();
const listings = new ListingRepository();

// devolve as camisas na ordem pedida; se faltar alguma, não devolve nenhuma
export async function getShirts(shirtIds: string[]): Promise<ShirtSummary[]> {
  const found = await shirts.findByIds(shirtIds);
  const byId = new Map(found.map((shirt) => [shirt.id, shirt]));
  const missing = [...new Set(shirtIds)].filter((id) => !byId.has(id));

  if (missing.length > 0) {
    throw new DomainError("not_found", "shirt_not_found", "Camisa não encontrada", { ids: missing });
  }

  return shirtIds.flatMap((id) => byId.get(id) ?? []);
}

// anúncio de venda ativo da camisa, ou null
export async function getActiveSaleListing(shirtId: string): Promise<ActiveSaleListing | null> {
  const listing = await listings.findActiveSale(shirtId);
  if (!listing) return null;

  // a criação do anúncio de venda exige preço; chegar aqui sem ele é dado corrompido
  if (listing.priceCents === undefined) throw new Error(`Anúncio de venda ${listing.id} sem preço`);

  return { id: listing.id, sellerId: listing.sellerId, priceCents: listing.priceCents };
}

// RN-C01: reserva cada camisa só se ela estiver FREE e ainda for do dono informado (compare-and-set)
// RN-C02: a reserva é tudo ou nada; se uma camisa falha, nenhuma fica reservada
// o anúncio ACTIVE da camisa, se houver, vai junto para RESERVED
export async function reserveShirts(items: { shirtId: string; ownerId: string }[]): Promise<void> {
  await runInTransaction(async () => {
    for (const { shirtId, ownerId } of items) {
      const reserved = await shirts.reserveIfFree(shirtId, ownerId);

      if (!reserved) {
        throw new DomainError("conflict", "shirt_unavailable", "Esta camisa não está mais disponível", { shirtId });
      }

      await listings.reserveActive(shirtId);
    }
  });
}

// RN-C04: a camisa RESERVED passa para o novo dono, volta a FREE e fica fechada para troca
// o anúncio RESERVED dela, se houver, fecha como vendido (CLOSED, SOLD) com o negócio e a data
export async function transferShirt(input: { shirtId: string } & TransferInput): Promise<void> {
  await runInTransaction(async () => {
    const current = await shirts.findById(input.shirtId);

    if (!current) {
      throw new DomainError("not_found", "shirt_not_found", "Camisa não encontrada", { ids: [input.shirtId] });
    }

    const entry = decideTransfer(current, input, clock.now());

    // compare-and-set: se outra chamada mexeu na camisa depois da leitura, esta perde
    const transferred = await shirts.transferIfReserved(current.id, entry);
    if (!transferred) throw invalidTransition("shirt", current.state, "FREE");

    await listings.closeReservedAsSold(current.id, input.dealId, entry.acquiredAt);
  });
}

// RN-C03: só camisa RESERVED volta a FREE; o anúncio RESERVED dela volta a ACTIVE
export async function releaseShirts(shirtIds: string[]): Promise<void> {
  await runInTransaction(async () => {
    for (const shirtId of shirtIds) {
      const released = await shirts.releaseIfReserved(shirtId);

      if (!released) {
        const current = await shirts.findById(shirtId);
        if (!current) {
          throw new DomainError("not_found", "shirt_not_found", "Camisa não encontrada", { ids: [shirtId] });
        }

        throw invalidTransition("shirt", current.state, "FREE");
      }

      await listings.reactivateReserved(shirtId);
    }
  });
}

// vitrine: anúncios de venda ativos, mais novos primeiro, com os dados da camisa
export async function listShowcase(query: ShowcaseQuery): Promise<Page<ShowcaseItem>> {
  const filtersShirts = query.team !== undefined || query.size !== undefined;
  const shirtIds = filtersShirts ? await shirts.findIdsMatching(query) : undefined;

  const page = await listings.paginateActiveSales(shirtIds, { page: query.page, size: query.pageSize });
  const pageShirts = await shirts.findByIds(page.docs.map((listing) => listing.shirtId));
  const shirtsById = new Map(pageShirts.map((shirt) => [shirt.id, shirt]));

  const docs = page.docs.flatMap((listing) => {
    const shirt = shirtsById.get(listing.shirtId);
    // anúncio sem camisa ou sem preço é dado corrompido: sai da página, mas o total continua contando ele
    if (!shirt || listing.priceCents === undefined) return [];

    return [
      {
        id: listing.id,
        shirtId: listing.shirtId,
        sellerId: listing.sellerId,
        priceCents: listing.priceCents,
        team: shirt.team,
        season: shirt.season,
        size: shirt.size,
        condition: listing.snapshot.condition,
        photos: listing.snapshot.photos,
        createdAt: listing.createdAt,
      },
    ];
  });

  return { ...page, docs };
}

// cadastro de camisa no acervo de quem está logado
export async function registerShirt(ownerId: string, input: NewShirtInput): Promise<ShirtDetails> {
  const created = await shirts.create(newShirt(ownerId, input, clock.now()));

  return findShirtOrFail(created.id);
}

// anúncio de venda de uma camisa do próprio usuário
export async function createListing(
  sellerId: string,
  input: { shirtId: string; priceCents: number }
): Promise<Listing> {
  return runInTransaction(async () => {
    const shirt = await findShirtOrFail(input.shirtId);
    const openListing = await listings.findOpenByShirt(shirt.id);

    // o índice único parcial em shirtId (open: true) segura dois anúncios criados ao mesmo tempo
    return listings.create(decideListing({ shirt, openListing, actorId: sellerId, priceCents: input.priceCents }));
  });
}

// retirada do anúncio pelo próprio vendedor
export async function withdrawListing(sellerId: string, listingId: string): Promise<Listing> {
  return runInTransaction(async () => {
    const listing = await listings.findById(listingId);

    if (!listing) {
      throw new DomainError("not_found", "listing_not_found", "Anúncio não encontrado", { listingId });
    }

    decideWithdraw(listing, sellerId);

    // compare-and-set: se o anúncio foi reservado depois da leitura, a retirada perde
    const withdrawn = await listings.withdrawIfActive(listing.id, clock.now());
    if (!withdrawn) throw invalidTransition("listing", listing.status, "WITHDRAWN");

    return withdrawn;
  });
}

async function findShirtOrFail(shirtId: string): Promise<ShirtDetails> {
  const shirt = await shirts.findDetails(shirtId);
  if (!shirt) throw new DomainError("not_found", "shirt_not_found", "Camisa não encontrada", { ids: [shirtId] });

  return shirt;
}

// a página da camisa: a camisa, a procedência de donos e os anúncios que ela já teve (pública)
export async function getShirtPage(shirtId: string): Promise<ShirtPage> {
  const shirt = await findShirtOrFail(shirtId);
  const history = await listings.listByShirt(shirt.id);

  return {
    ...shirt,
    listings: history.map(({ id, priceCents, status, outcome, createdAt, closedAt }) => ({
      id,
      priceCents,
      status,
      outcome,
      createdAt,
      closedAt,
    })),
  };
}

// o acervo de um usuário (público): todas as camisas dele, em qualquer estado
export async function listUserShirts(userId: string): Promise<ShirtSummary[]> {
  return shirts.listByOwner(userId);
}

// abre ou fecha a camisa para troca
export async function setOpenToTrade(actorId: string, shirtId: string, openToTrade: boolean): Promise<ShirtDetails> {
  return runInTransaction(async () => {
    const shirt = await findShirtOrFail(shirtId);
    decideOpenToTrade(shirt, actorId);

    // compare-and-set no dono: se a camisa mudou de dono depois da leitura, quem pediu não manda mais nela
    const updated = await shirts.setOpenToTradeIfOwner(shirt.id, actorId, openToTrade);
    if (!updated) {
      throw new DomainError("forbidden", "not_shirt_owner", "Só o dono pode mudar esta camisa", { shirtId: shirt.id });
    }

    return findShirtOrFail(shirt.id);
  });
}

// vitrine de troca ,publica, as camisas livres que o dono abriu para troca, com os filtros
export async function listTradeShowcase(query: ShowcaseQuery): Promise<Page<ShirtSummary>> {
  return shirts.paginateOpenToTrade(query, { page: query.page, size: query.pageSize });
}
