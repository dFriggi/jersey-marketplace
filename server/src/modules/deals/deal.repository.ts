import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc } from "../../core/repository/base.repository";
import { DealModel, type DealDoc } from "./deal.model";
import type { Deal, NewDeal } from "./deal.types";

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
}
