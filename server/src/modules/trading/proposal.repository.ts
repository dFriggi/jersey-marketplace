import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import { ProposalModel, type ProposalDoc } from "./proposal.model";
import type { ClosedStatus, NewProposal } from "./proposal.rules";
import type { Proposal, ProposalBox } from "./proposal.types";

const toObjectId = (id: string) => new Types.ObjectId(id);

export class ProposalRepository extends BaseRepository<ProposalDoc, Proposal> {
  constructor() {
    super(ProposalModel);
  }

  protected toEntity(doc: DatabaseDoc<ProposalDoc>): Proposal {
    return {
      id: String(doc._id),
      type: doc.type,
      authorId: String(doc.authorId),
      recipientId: String(doc.recipientId),
      offeredShirtIds: doc.offeredShirtIds.map(String),
      requestedShirtIds: doc.requestedShirtIds.map(String),
      requestedKey: doc.requestedKey,
      listingId: doc.listingId ? String(doc.listingId) : undefined,
      amountCents: doc.amountCents,
      holdId: doc.holdId ? String(doc.holdId) : undefined,
      status: doc.status,
      expiresAt: doc.expiresAt,
      dealId: doc.dealId ? String(doc.dealId) : undefined,
      closedAt: doc.closedAt,
      version: doc.version,
      createdAt: doc.createdAt,
    };
  }

  create(proposal: NewProposal): Promise<Proposal> {
    return this.insert({
      ...proposal,
      authorId: toObjectId(proposal.authorId),
      recipientId: toObjectId(proposal.recipientId),
      offeredShirtIds: proposal.offeredShirtIds.map(toObjectId),
      requestedShirtIds: proposal.requestedShirtIds.map(toObjectId),
      listingId: proposal.listingId ? toObjectId(proposal.listingId) : undefined,
    });
  }

  attachHold(proposalId: string, holdId: string): Promise<Proposal | null> {
    return this.compareAndSet(
      { _id: toObjectId(proposalId), status: "PENDING" },
      { $set: { holdId: toObjectId(holdId) }, $inc: { version: 1 } }
    );
  }

  // compare-and-set: só fecha se a proposta ainda estiver PENDING na versão lida; null quando perdeu a corrida
  close(proposal: Proposal, status: ClosedStatus, closedAt: Date): Promise<Proposal | null> {
    return this.compareAndSet(
      { _id: toObjectId(proposal.id), status: "PENDING", version: proposal.version },
      { $set: { status, closedAt }, $inc: { version: 1 } }
    );
  }

  // compare-and-set: PENDING -> ACCEPTED com o negócio aberto; null quando outra ação chegou antes
  accept(proposal: Proposal, dealId: string, closedAt: Date): Promise<Proposal | null> {
    return this.compareAndSet(
      { _id: toObjectId(proposal.id), status: "PENDING", version: proposal.version },
      { $set: { status: "ACCEPTED", dealId: toObjectId(dealId), closedAt }, $inc: { version: 1 } }
    );
  }

  // RN-T19. As outras propostas pendentes que pedem ou oferecem alguma destas camisas
  findPendingInvolving(shirtIds: readonly string[], exceptProposalId: string): Promise<Proposal[]> {
    const ids = shirtIds.map(toObjectId);

    return this.list({
      _id: { $ne: toObjectId(exceptProposalId) },
      status: "PENDING",
      $or: [{ offeredShirtIds: { $in: ids } }, { requestedShirtIds: { $in: ids } }],
    });
  }

  // propostas PENDING já vencidas, as mais antigas primeiro (usa o índice status + expiresAt)
  findExpired(now: Date, limit: number): Promise<Proposal[]> {
    return this.list({ status: "PENDING", expiresAt: { $lte: now } }, { sort: { expiresAt: 1, _id: 1 }, limit });
  }

  // propostas recebidas ou enviadas pelo usuário, mais novas primeiro; o _id desempata
  paginateFor(userId: string, box: ProposalBox, request: Omit<PageRequest, "sort">): Promise<Page<Proposal>> {
    if (!Types.ObjectId.isValid(userId)) return Promise.resolve({ docs: [], total: 0, ...request });

    const field = box === "received" ? "recipientId" : "authorId";
    return this.paginate({ [field]: toObjectId(userId) }, { ...request, sort: { createdAt: -1, _id: -1 } });
  }
}
