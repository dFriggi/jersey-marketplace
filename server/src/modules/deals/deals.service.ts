import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { DomainError } from "../../core/errors";
import { getShirts } from "../catalog";
import { DealRepository } from "./deal.repository";
import type { Deal } from "./deal.types";
import { planDeal, planShipment, type OpenDealInput } from "./deals.rules";

const deals = new DealRepository();

// abre o negócio ao aceitar uma proposta
export async function openDeal(input: OpenDealInput): Promise<{ dealId: string }> {
  return runInTransaction(async () => {
    const shirts = await getShirts(input.transfers.map((transfer) => transfer.shirtId));
    const deal = await deals.create(planDeal(input, shirts, clock.now()));

    return { dealId: deal.id };
  });
}

// RN-08 quem envia informa o código de rastreio da própria remessa
export async function shipDeal(input: { dealId: string; userId: string; trackingCode: string }): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const update = planShipment(deal, input.userId, input.trackingCode, clock.now());

    // se a outra parte mexeu no negócio depois da leitura, a decisão ficou antiga
    const shipped = await deals.markShipped(deal.id, deal.version, update);
    if (!shipped) {
      throw new DomainError("conflict", "deal_changed", "O negócio mudou enquanto você enviava. Tente de novo");
    }

    return shipped;
  });
}
