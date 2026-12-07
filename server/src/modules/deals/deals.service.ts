import { clock } from "../../core/clock";
import { runInTransaction } from "../../core/database/transaction";
import { DomainError } from "../../core/errors";
import type { Page } from "../../core/repository/base.repository";
import { publish } from "../../core/events/publisher";
import { getShirts, releaseShirts, transferShirt } from "../catalog";
import { release, settle } from "../wallet";
import { DealRepository } from "./deal.repository";
import type { Deal } from "./deal.types";
import {
  assertCanView,
  planDeal,
  planExpiry,
  planReceipt,
  planShipment,
  type DealCancellation,
  type DealCompletion,
  type OpenDealInput,
} from "./deals.rules";

const deals = new DealRepository();

const dealChanged = () =>
  new DomainError("conflict", "deal_changed", "O negócio mudou enquanto você mexia nele. Tente de novo");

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
    if (!shipped) throw dealChanged();

    return shipped;
  });
}

// RN-09 quem recebe confirma a chegada da própria remessa; quando tudo chega, o negócio é concluído
// na mesma transação: ou o recebimento, o dinheiro, as camisas e o evento acontecem juntos, ou nada acontece
export async function receiveDeal(input: { dealId: string; userId: string }): Promise<Deal> {
  return runInTransaction(async () => {
    const deal = await deals.findByIdOrFail(input.dealId);
    const update = planReceipt(deal, input.userId, clock.now());

    const received = await deals.markReceived(deal.id, deal.version, update);
    if (!received) throw dealChanged();

    if (update.completion) await complete(received, update.completion);

    return received;
  });
}

// RN-10 executa a conclusão decidida pela regra
async function complete(deal: Deal, completion: DealCompletion): Promise<void> {
  // o escrow vai para quem vendeu
  if (completion.settleHoldId) await settle(completion.settleHoldId);

  // cada camisa passa para quem a recebeu, com a entrada nova na procedência
  for (const transfer of completion.transfers) {
    await transferShirt({ ...transfer, dealId: deal.id });
  }

  // a reputação das duas partes sobe pelo handler do users, fora desta transação
  await publish([{ type: "DEAL_COMPLETED", payload: { dealId: deal.id, partyIds: deal.partyIds } }]);
}

// job do RN-12 cancela os negócios com o prazo de envio vencido em que ninguém enviou nada. Devolve quantos cancelou.
export async function cancelOverdueDeals(limit = 100): Promise<number> {
  const now = clock.now();
  const due = await deals.findOverdue(now, limit);
  let cancelled = 0;

  for (const deal of due) {
    const cancellation = planExpiry(deal, now);
    if (!cancellation) continue;

    try {
      const done = await runInTransaction(async () => {
        // se o negócio mudou depois da leitura, ele só é pulado neste ciclo
        const updated = await deals.markCancelled(deal.id, deal.version, cancellation);
        if (updated) await cancel(cancellation);
        return updated !== null;
      });

      if (done) cancelled++;
    } catch (error) {
      console.error(`Falha ao cancelar o negócio ${deal.id} pelo prazo de envio:`, error);
    }
  }

  return cancelled;
}

// o escrow volta para quem pagou e as camisas ficam livres
async function cancel(cancellation: DealCancellation): Promise<void> {
  if (cancellation.refundHoldId) await release(cancellation.refundHoldId);

  await releaseShirts(cancellation.releaseShirtIds);
}

// os negócios de quem pediu, mais novos primeiro
export async function listDeals(userId: string, query: { page: number; pageSize: number }): Promise<Page<Deal>> {
  return deals.paginateFor(userId, { page: query.page, size: query.pageSize });
}

// RN-11 um negócio, só para quem participa dele
export async function getDeal(input: { dealId: string; userId: string }): Promise<Deal> {
  const deal = await deals.findByIdOrFail(input.dealId);
  assertCanView(deal, input.userId);

  return deal;
}
