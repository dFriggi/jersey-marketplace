import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import type { Listing, ListingDraft } from "./catalog.types";
import { ListingModel, type ListingDoc } from "./listing.model";

export class ListingRepository extends BaseRepository<ListingDoc, Listing> {
  constructor() {
    super(ListingModel);
  }

  protected toEntity(doc: DatabaseDoc<ListingDoc>): Listing {
    return {
      id: String(doc._id),
      shirtId: String(doc.shirtId),
      sellerId: String(doc.sellerId),
      type: doc.type,
      priceCents: doc.priceCents,
      status: doc.status,
      open: doc.open,
      snapshot: { condition: doc.snapshot.condition, photos: doc.snapshot.photos },
      outcome: doc.outcome,
      createdAt: doc.createdAt,
      closedAt: doc.closedAt,
    };
  }

  // todos os anúncios que a camisa já teve, mais novos primeiro (a procedência de preços)
  async listByShirt(shirtId: string): Promise<Listing[]> {
    if (!Types.ObjectId.isValid(shirtId)) return [];

    return this.list({ shirtId: new Types.ObjectId(shirtId) }, { sort: { createdAt: -1, _id: -1 } });
  }

  // grava o anúncio novo; ele nasce ACTIVE e aberto (padrões da model)
  create(draft: ListingDraft): Promise<Listing> {
    return this.insert({
      ...draft,
      shirtId: new Types.ObjectId(draft.shirtId),
      sellerId: new Types.ObjectId(draft.sellerId),
    });
  }

  // o anúncio aberto (ACTIVE ou RESERVED) da camisa, de qualquer tipo; null quando não há
  async findOpenByShirt(shirtId: string): Promise<Listing | null> {
    if (!Types.ObjectId.isValid(shirtId)) return null;

    const [listing] = await this.list({ shirtId: new Types.ObjectId(shirtId), open: true }, { limit: 1 });
    return listing ?? null;
  }

  // ACTIVE -> WITHDRAWN, fechando o anúncio; null quando ele não está mais ACTIVE
  withdrawIfActive(id: string, closedAt: Date): Promise<Listing | null> {
    return this.compareAndSet(
      { _id: new Types.ObjectId(id), status: "ACTIVE" },
      { $set: { status: "WITHDRAWN", open: false, closedAt }, $inc: { version: 1 } }
    );
  }

  // anúncio de venda ACTIVE da camisa; id inválido é tratado como "não existe"
  async findActiveSale(shirtId: string): Promise<Listing | null> {
    if (!Types.ObjectId.isValid(shirtId)) return null;

    const [listing] = await this.list(
      { shirtId: new Types.ObjectId(shirtId), type: "SALE", status: "ACTIVE" },
      { limit: 1 }
    );

    return listing ?? null;
  }

  // ACTIVE -> RESERVED no anúncio da camisa, se houver; null quando não há anúncio ativo
  reserveActive(shirtId: string): Promise<Listing | null> {
    return this.compareAndSet(
      { shirtId: new Types.ObjectId(shirtId), status: "ACTIVE" },
      { $set: { status: "RESERVED" }, $inc: { version: 1 } }
    );
  }

  // RESERVED -> CLOSED (vendido) no anúncio da camisa, se houver; null quando não há anúncio reservado
  closeReservedAsSold(shirtId: string, dealId: string, closedAt: Date): Promise<Listing | null> {
    return this.compareAndSet(
      { shirtId: new Types.ObjectId(shirtId), status: "RESERVED" },
      {
        $set: {
          status: "CLOSED",
          open: false,
          outcome: "SOLD",
          closedByDealId: new Types.ObjectId(dealId),
          closedAt,
        },
        $inc: { version: 1 },
      }
    );
  }

  // RESERVED -> ACTIVE no anúncio da camisa, se houver; null quando não há anúncio reservado
  reactivateReserved(shirtId: string): Promise<Listing | null> {
    return this.compareAndSet(
      { shirtId: new Types.ObjectId(shirtId), status: "RESERVED" },
      { $set: { status: "ACTIVE" }, $inc: { version: 1 } }
    );
  }

  // anúncios de venda ACTIVE, mais novos primeiro; shirtIds restringe a essas camisas
  paginateActiveSales(shirtIds: string[] | undefined, request: Omit<PageRequest, "sort">): Promise<Page<Listing>> {
    const onlyShirts = shirtIds ? { shirtId: { $in: shirtIds.map((id) => new Types.ObjectId(id)) } } : {};

    // o _id desempata anúncios criados no mesmo instante, para a paginação não repetir nem pular nenhum
    const sort = { createdAt: -1, _id: -1 } as const;

    return this.paginate({ type: "SALE", status: "ACTIVE", ...onlyShirts }, { ...request, sort });
  }
}
