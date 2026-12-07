import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc, type Page, type PageRequest } from "../../core/repository/base.repository";
import { DealModel, type DealDoc } from "./deal.model";
import type { Deal, NewDeal } from "./deal.types";
import type { DealCancellation, ReceiptUpdate, ShipmentUpdate } from "./deals.rules";

const objectId = (id: string) => new Types.ObjectId(id);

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
      active: doc.active,
      shipBy: doc.shipBy,
      history: doc.history.map((entry) => ({ status: entry.status, at: entry.at })),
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

  // negócios com o prazo de envio vencido e nenhuma remessa enviada
  // a troca com uma remessa já enviada fica de fora para não voltar em todo ciclo do job
  findOverdue(now: Date, limit: number): Promise<Deal[]> {
    return this.list(
      { status: "AWAITING_SHIPMENT", shipBy: { $lt: now }, "shipments.status": { $nin: ["SHIPPED", "RECEIVED"] } },
      { sort: { shipBy: 1, _id: 1 }, limit }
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
}
