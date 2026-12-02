import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import { LedgerEntryModel, type LedgerEntryDoc } from "./ledger-entry.model";
import type { Journal, LedgerEntry, LedgerRefs } from "./wallet.types";

// o ledger é imutável: este repository só acrescenta linhas, não tem método para mudar ou apagar
export class LedgerRepository extends BaseRepository<LedgerEntryDoc, LedgerEntry> {
  constructor() {
    super(LedgerEntryModel);
  }

  protected toEntity(doc: DatabaseDoc<LedgerEntryDoc>): LedgerEntry {
    return {
      id: String(doc._id),
      journalId: String(doc.journalId),
      account: doc.account,
      amountCents: doc.amountCents,
      type: doc.type,
      refs: {
        holdId: doc.refs?.holdId ? String(doc.refs.holdId) : undefined,
        proposalId: doc.refs?.proposalId ? String(doc.refs.proposalId) : undefined,
        dealId: doc.refs?.dealId ? String(doc.refs.dealId) : undefined,
      },
      createdAt: doc.createdAt,
    };
  }

  // grava todas as linhas do lançamento com o mesmo journalId
  async append(journal: Journal, refs: LedgerRefs): Promise<void> {
    const journalId = new Types.ObjectId();
    const objectRefs = {
      holdId: toObjectId(refs.holdId),
      proposalId: toObjectId(refs.proposalId),
      dealId: toObjectId(refs.dealId),
    };

    for (const line of journal.lines) {
      await this.insert({
        journalId,
        account: line.account,
        amountCents: line.amountCents,
        type: journal.type,
        refs: objectRefs,
      });
    }
  }

  // linhas destas contas, mais novas primeiro; o _id desempata linhas gravadas no mesmo instante
  paginateByAccounts(accounts: string[], request: Omit<PageRequest, "sort">): Promise<Page<LedgerEntry>> {
    return this.paginate({ account: { $in: accounts } }, { ...request, sort: { createdAt: -1, _id: -1 } });
  }
}

function toObjectId(id: string | undefined): Types.ObjectId | undefined {
  return id === undefined ? undefined : new Types.ObjectId(id);
}
