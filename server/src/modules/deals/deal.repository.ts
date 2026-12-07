import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import { DealModel, type DealDisputeDoc, type DealDoc } from "./deal.model";
import type { Deal, DealDispute, NewDeal } from "./deal.types";
import type {
  AutoReceiptUpdate,
  DealCancellation,
  DisputeOpening,
  ReceiptUpdate,
  ResolutionPlan,
  ShipmentUpdate,
} from "./deals.rules";

const objectId = (id: string) => new Types.ObjectId(id);

function toDispute(dispute: DealDisputeDoc): DealDispute {
  const { resolution } = dispute;

  return {
    ...(dispute.openedById ? { openedById: String(dispute.openedById) } : {}),
    reason: dispute.reason,
    openedAt: dispute.openedAt,
    ...(resolution
      ? {
          resolution: {
            outcome: resolution.outcome,
            justification: resolution.justification,
            mediatorId: String(resolution.mediatorId),
            resolvedAt: resolution.resolvedAt,
          },
        }
      : {}),
  };
}

export class DealRepository extends BaseRepository<DealDoc, Deal> {
  constructor() {
    super(DealModel);
  }

  protected toEntity(doc: DatabaseDoc<DealDoc>): Deal {
    return {
      id: String(doc._id),
      origin: { type: doc.origin.type, refId: String(doc.origin.refId) },
      partyIds: doc.partyIds.map(String),
      shirtIds: doc.shirtIds.map(String),
      shipments: doc.shipments.map((shipment) => ({
        fromUserId: String(shipment.fromUserId),
        toUserId: String(shipment.toUserId),
        items: shipment.items.map((item) => ({
          shirtId: String(item.shirtId),
          team: item.team,
          season: item.season,
          size: item.size,
          condition: item.condition,
        })),
        status: shipment.status,
        trackingCode: shipment.trackingCode,
        shippedAt: shipment.shippedAt,
        receivedAt: shipment.receivedAt,
      })),
      payment: doc.payment && {
        payerId: String(doc.payment.payerId),
        payeeId: String(doc.payment.payeeId),
        amountCents: doc.payment.amountCents,
        holdId: String(doc.payment.holdId),
        status: doc.payment.status,
      },
      status: doc.status,
      ...(doc.dispute ? { dispute: toDispute(doc.dispute) } : {}),
      active: doc.active,
      shipBy: doc.shipBy,
      history: doc.history.map((entry) => ({
        status: entry.status,
        at: entry.at,
        ...(entry.note ? { note: entry.note } : {}),
      })),
      version: doc.version,
      createdAt: doc.createdAt,
    };
  }

  create(deal: NewDeal): Promise<Deal> {
    return this.insert({
      origin: { type: deal.origin.type, refId: objectId(deal.origin.refId) },
      partyIds: deal.partyIds.map(objectId),
      shirtIds: deal.shirtIds.map(objectId),
      shipments: deal.shipments.map((shipment) => ({
        fromUserId: objectId(shipment.fromUserId),
        toUserId: objectId(shipment.toUserId),
        items: shipment.items.map((item) => ({ ...item, shirtId: objectId(item.shirtId) })),
        status: "PENDING",
      })),
      payment: deal.payment && {
        payerId: objectId(deal.payment.payerId),
        payeeId: objectId(deal.payment.payeeId),
        amountCents: deal.payment.amountCents,
        holdId: objectId(deal.payment.holdId),
        status: "IN_ESCROW",
      },
      shipBy: deal.shipBy,
      history: deal.history,
    });
  }

  // os negócios de quem participa, mais novos primeiro (índice partyIds + createdAt)
  paginateFor(userId: string, request: Omit<PageRequest, "sort">): Promise<Page<Deal>> {
    return this.paginate({ partyIds: objectId(userId) }, { ...request, sort: { createdAt: -1, _id: -1 } });
  }

  // negócios esperando envio com o prazo vencido, os mais antigos primeiro (índice status + shipBy)
  findOverdue(now: Date, limit: number): Promise<Deal[]> {
    return this.list({ status: "AWAITING_SHIPMENT", shipBy: { $lt: now } }, { sort: { shipBy: 1, _id: 1 }, limit });
  }

  // as disputas abertas, as mais antigas primeiro, para o mediador
  paginateDisputed(request: Omit<PageRequest, "sort">): Promise<Page<Deal>> {
    return this.paginate({ status: "DISPUTED" }, { ...request, sort: { "dispute.openedAt": 1, _id: 1 } });
  }

  // -> DISPUTED decidido pela regra, null quando o negócio mudou desde a leitura
  // o negócio continua ativo, as camisas seguem presas até o mediador decidir
  markDisputed(dealId: string, expectedVersion: number, opening: DisputeOpening): Promise<Deal | null> {
    const { openedById, reason, openedAt, statusChange } = opening;

    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          status: statusChange.status,
          dispute: { ...(openedById ? { openedById: objectId(openedById) } : {}), reason, openedAt },
        },
        $push: { history: statusChange },
        $inc: { version: 1 },
      }
    );
  }

  // DISPUTED -> COMPLETED ou CANCELLED decidido pelo mediador, null quando o negócio mudou desde a leitura
  // o negócio sai dos ativos e o pagamento fica liquidado ou devolvido
  markResolved(dealId: string, expectedVersion: number, plan: ResolutionPlan): Promise<Deal | null> {
    const { resolution, statusChange, completion, cancellation } = plan;

    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          status: statusChange.status,
          active: false,
          "dispute.resolution": { ...resolution, mediatorId: objectId(resolution.mediatorId) },
          ...(completion?.settleHoldId ? { "payment.status": "SETTLED" } : {}),
          ...(cancellation?.refundHoldId ? { "payment.status": "REFUNDED" } : {}),
        },
        $push: { history: statusChange },
        $inc: { version: 1 },
      }
    );
  }

  // AWAITING_SHIPMENT -> CANCELLED decidido pela regra, null quando o negócio mudou desde a leitura
  // o negócio sai dos ativos, liberando as camisas no índice parcial, e o pagamento fica devolvido
  markCancelled(dealId: string, expectedVersion: number, cancellation: DealCancellation): Promise<Deal | null> {
    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          status: cancellation.statusChange.status,
          active: false,
          ...(cancellation.refundHoldId ? { "payment.status": "REFUNDED" } : {}),
        },
        $push: { history: cancellation.statusChange },
        $inc: { version: 1 },
      }
    );
  }

  // PENDING -> SHIPPED decidido pela regra, null quando o negocio mudou desde a leitura
  // a versão vai no filtro porque o status novo foi calculado olhando todas as remessas,
  // se a outra parte enviar no meio, esta decisão fica velha e não pode ser gravada
  markShipped(dealId: string, expectedVersion: number, update: ShipmentUpdate): Promise<Deal | null> {
    const shipment = `shipments.${update.index}`;
    const { statusChange } = update;

    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          [`${shipment}.status`]: "SHIPPED",
          [`${shipment}.trackingCode`]: update.trackingCode,
          [`${shipment}.shippedAt`]: update.shippedAt,
          ...(statusChange ? { status: statusChange.status } : {}),
        },
        ...(statusChange ? { $push: { history: statusChange } } : {}),
        $inc: { version: 1 },
      }
    );
  }

  // SHIPPED -> RECEIVED decidido pela regra, null quando o negócio mudou desde a leitura
  // na conclusão, o negócio sai dos ativos, liberando as camisas no índice parcial, e o pagamento fica liquidado
  markReceived(dealId: string, expectedVersion: number, update: ReceiptUpdate): Promise<Deal | null> {
    const shipment = `shipments.${update.index}`;
    const { statusChange, completion } = update;

    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          [`${shipment}.status`]: "RECEIVED",
          [`${shipment}.receivedAt`]: update.receivedAt,
          ...(statusChange ? { status: statusChange.status } : {}),
          ...(completion ? { active: false } : {}),
          ...(completion?.settleHoldId ? { "payment.status": "SETTLED" } : {}),
        },
        ...(statusChange ? { $push: { history: statusChange } } : {}),
        $inc: { version: 1 },
      }
    );
  }

  // negócios abertos, fora de disputa, com alguma remessa enviada até o corte e não confirmada
  // (índice shipments.status + shipments.shippedAt)
  findAutoConfirmable(shippedUntil: Date, limit: number): Promise<Deal[]> {
    return this.list(
      {
        status: { $in: ["AWAITING_SHIPMENT", "IN_TRANSIT"] },
        shipments: { $elemMatch: { status: "SHIPPED", shippedAt: { $lte: shippedUntil } } },
      },
      { sort: { _id: 1 }, limit }
    );
  }

  // SHIPPED -> RECEIVED de cada remessa vencida, decidido pela regra, null quando o negócio mudou desde a leitura
  // a versão no filtro é o que impede confirmar um negócio que entrou em disputa depois da leitura
  markAutoReceived(dealId: string, expectedVersion: number, update: AutoReceiptUpdate): Promise<Deal | null> {
    const { statusChange, completion } = update;
    const received = Object.fromEntries(
      update.indexes.flatMap((index) => [
        [`shipments.${index}.status`, "RECEIVED"],
        [`shipments.${index}.receivedAt`, update.receivedAt],
      ])
    );

    return this.compareAndSet(
      { _id: objectId(dealId), version: expectedVersion },
      {
        $set: {
          ...received,
          ...(statusChange ? { status: statusChange.status } : {}),
          ...(completion ? { active: false } : {}),
          ...(completion?.settleHoldId ? { "payment.status": "SETTLED" } : {}),
        },
        ...(statusChange ? { $push: { history: statusChange } } : {}),
        $inc: { version: 1 },
      }
    );
  }
}
