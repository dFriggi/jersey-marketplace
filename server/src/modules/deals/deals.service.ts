import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { getShirts } from "../catalog";
import { DealRepository } from "./deal.repository";
import { planDeal, type OpenDealInput } from "./deals.rules";

const deals = new DealRepository();

// abre o negócio ao aceitar uma proposta
export async function openDeal(input: OpenDealInput): Promise<{ dealId: string }> {
  return runInTransaction(async () => {
    const shirts = await getShirts(input.transfers.map((transfer) => transfer.shirtId));
    const deal = await deals.create(planDeal(input, shirts, clock.now()));

    return { dealId: deal.id };
  });
}
