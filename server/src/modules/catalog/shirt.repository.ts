import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import type { OwnerEntry } from "./catalog.rules";
import type { ShirtDetails, ShirtDraft, ShirtSummary } from "./catalog.types";
import { ShirtModel, type ShirtDoc } from "./shirt.model";

export class ShirtRepository extends BaseRepository<ShirtDoc, ShirtSummary> {
  constructor() {
    super(ShirtModel);
  }

  protected toEntity(doc: DatabaseDoc<ShirtDoc>): ShirtSummary {
    return {
      id: String(doc._id),
      ownerId: String(doc.ownerId),
      team: doc.team,
      season: doc.season,
      size: doc.size,
      condition: doc.condition,
      photos: doc.photos,
      openToTrade: doc.openToTrade,
      state: doc.state,
    };
  }

  // grava a camisa nova; ela nasce FREE e na versão 0 (padrões da model)
  create(draft: ShirtDraft): Promise<ShirtSummary> {
    return this.insert({
      ...draft,
      ownerId: new Types.ObjectId(draft.ownerId),
      ownerHistory: draft.ownerHistory.map((entry) => ({ ...entry, userId: new Types.ObjectId(entry.userId) })),
    });
  }

  // a camisa completa, com a procedência; null quando não existe
  async findDetails(id: string): Promise<ShirtDetails | null> {
    if (!Types.ObjectId.isValid(id)) return null;

    const doc = await this.model.findById(id).session(this.session).lean<DatabaseDoc<ShirtDoc>>();
    if (!doc) return null;

    return {
      ...this.toEntity(doc),
      country: doc.country,
      league: doc.league,
      kind: doc.kind,
      edition: doc.edition,
      description: doc.description,
      ownerHistory: doc.ownerHistory.map((entry) => ({
        userId: String(entry.userId),
        acquiredAt: entry.acquiredAt,
        via: entry.via,
        dealId: entry.dealId ? String(entry.dealId) : undefined,
      })),
      createdAt: doc.createdAt,
    };
  }

  // o acervo de um usuário, mais novas primeiro
  async listByOwner(ownerId: string): Promise<ShirtSummary[]> {
    if (!Types.ObjectId.isValid(ownerId)) return [];

    return this.list({ ownerId: new Types.ObjectId(ownerId) }, { sort: { createdAt: -1, _id: -1 } });
  }

  // vitrine de troca, camisas livres que o dono abriu para troca
  paginateOpenToTrade(
    criteria: { team?: string; size?: string },
    request: Omit<PageRequest, "sort">
  ): Promise<Page<ShirtSummary>> {
    const filter = {
      openToTrade: true,
      state: "FREE" as const,
      ...(criteria.team ? { team: exactIgnoringCase(criteria.team) } : {}),
      ...(criteria.size ? { size: exactIgnoringCase(criteria.size) } : {}),
    };

    return this.paginate(filter, { ...request, sort: { createdAt: -1, _id: -1 } });
  }

  // abre ou fecha a camisa para troca, só se ela ainda for de quem pediu; null quando não é mais
  setOpenToTradeIfOwner(shirtId: string, ownerId: string, openToTrade: boolean): Promise<ShirtSummary | null> {
    return this.compareAndSet(
      { _id: new Types.ObjectId(shirtId), ownerId: new Types.ObjectId(ownerId) },
      { $set: { openToTrade }, $inc: { version: 1 } }
    );
  }

  // FREE -> RESERVED só se a camisa ainda estiver livre e com o dono esperado; null quando não está
  async reserveIfFree(shirtId: string, ownerId: string): Promise<ShirtSummary | null> {
    if (!Types.ObjectId.isValid(shirtId) || !Types.ObjectId.isValid(ownerId)) return null;

    return this.compareAndSet(
      { _id: new Types.ObjectId(shirtId), ownerId: new Types.ObjectId(ownerId), state: "FREE" },
      { $set: { state: "RESERVED" }, $inc: { version: 1 } }
    );
  }

  // RESERVED -> FREE com o novo dono, fechada para troca e com a entrada nova na procedência
  // null quando a camisa não está mais reservada
  transferIfReserved(shirtId: string, entry: OwnerEntry): Promise<ShirtSummary | null> {
    return this.compareAndSet(
      { _id: new Types.ObjectId(shirtId), state: "RESERVED" },
      {
        $set: { ownerId: new Types.ObjectId(entry.userId), state: "FREE", openToTrade: false },
        $push: {
          ownerHistory: {
            userId: new Types.ObjectId(entry.userId),
            acquiredAt: entry.acquiredAt,
            via: entry.via,
            dealId: new Types.ObjectId(entry.dealId),
          },
        },
        $inc: { version: 1 },
      }
    );
  }

  // RESERVED -> FREE; null quando a camisa não está reservada (ou não existe)
  async releaseIfReserved(shirtId: string): Promise<ShirtSummary | null> {
    if (!Types.ObjectId.isValid(shirtId)) return null;

    return this.compareAndSet(
      { _id: new Types.ObjectId(shirtId), state: "RESERVED" },
      { $set: { state: "FREE" }, $inc: { version: 1 } }
    );
  }

  // ids das camisas com o time e o tamanho pedidos, sem diferenciar maiúsculas de minúsculas
  async findIdsMatching(criteria: { team?: string; size?: string }): Promise<string[]> {
    const found = await this.list({
      ...(criteria.team ? { team: exactIgnoringCase(criteria.team) } : {}),
      ...(criteria.size ? { size: exactIgnoringCase(criteria.size) } : {}),
    });

    return found.map((shirt) => shirt.id);
  }
}

// "são paulo" encontra "São Paulo", mas não "São Paulo B"; os caracteres especiais do texto valem literalmente
function exactIgnoringCase(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}$`, "i");
}
