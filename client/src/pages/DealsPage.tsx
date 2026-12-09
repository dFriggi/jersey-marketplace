import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, errorMessage } from "../api/client";
import type { Deal, DealStatus, Page } from "../api/types";
import { useMe } from "../auth/useMe";
import { Button, ErrorBox } from "../components/ui";
import { UserName } from "../components/UserName";
import { formatCents } from "../lib/money";

const PAGE_SIZE = 20;

const DEAL_STATUS: Record<DealStatus, { text: string; tone: string }> = {
  AWAITING_SHIPMENT: { text: "Aguardando envio", tone: "bg-amber-100 text-amber-800" },
  IN_TRANSIT: { text: "A caminho", tone: "bg-brand-soft text-brand-dark" },
  DISPUTED: { text: "Em disputa", tone: "bg-danger-soft text-danger" },
  COMPLETED: { text: "Concluído", tone: "bg-success-soft text-success" },
  CANCELLED: { text: "Cancelado", tone: "bg-surface text-muted" },
};

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });

// o que o negócio está esperando de quem está vendo, se algo
function nextStep(deal: Deal, userId: string): string | null {
  if (deal.status === "DISPUTED") return "Esperando a decisão da mediação";
  if (deal.status !== "AWAITING_SHIPMENT" && deal.status !== "IN_TRANSIT") return null;

  const toSend = deal.shipments.find((shipment) => shipment.fromUserId === userId && shipment.status === "PENDING");
  if (toSend) return `Envie até ${dateFormat.format(new Date(deal.shipBy))}`;

  const toReceive = deal.shipments.find((shipment) => shipment.toUserId === userId && shipment.status === "SHIPPED");
  if (toReceive) return "Confirme quando a camisa chegar";

  return null;
}

// meus negócios: compras, vendas e trocas abertas e encerradas
export function DealsPage() {
  const me = useMe();
  const userId = me.data?.id ?? "";
  const [page, setPage] = useState(1);

  const deals = useQuery({
    queryKey: ["deals", page],
    queryFn: () => api<Page<Deal>>(`/deals?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });

  const totalPages = deals.data ? Math.max(1, Math.ceil(deals.data.total / PAGE_SIZE)) : 1;

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight text-graphite">Negócios</h1>
        <p className="mt-1 text-lg text-muted">Suas compras, vendas e trocas, do aceite até a camisa chegar.</p>
      </div>

      {deals.isError && <ErrorBox>{errorMessage(deals.error)}</ErrorBox>}
      {deals.isPending && <p className="text-muted">Carregando…</p>}

      {deals.data && deals.data.docs.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
          Nenhum negócio ainda. Eles aparecem aqui quando uma proposta é aceita.
        </p>
      )}

      <ul className="flex flex-col gap-4">
        {deals.data?.docs.map((deal) => {
          const otherId = deal.partyIds.find((id) => id !== userId) ?? deal.partyIds[0]!;
          const isPurchase = deal.payment !== undefined;
          const iBuy = deal.payment?.payerId === userId;
          const step = nextStep(deal, userId);
          const status = DEAL_STATUS[deal.status];
          const items = deal.shipments.flatMap((shipment) => shipment.items);

          return (
            <li key={deal.id}>
              <Link
                to={`/negocios/${deal.id}`}
                className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-card p-5 shadow-sm transition-all hover:border-brand/40 hover:shadow-md"
              >
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white ${
                    isPurchase ? "bg-brand" : "bg-graphite"
                  }`}
                >
                  {isPurchase ? (iBuy ? "Compra" : "Venda") : "⇄ Troca"}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-semibold text-graphite">
                    {items.map((item) => `${item.team} ${item.season}`).join(" ⇄ ")}
                  </p>
                  <p className="text-sm text-muted">
                    com <UserName userId={otherId} link={false} /> · aberto em{" "}
                    {dateFormat.format(new Date(deal.createdAt))}
                    {deal.payment && ` · ${formatCents(deal.payment.amountCents)}`}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-1">
                  <span className={`rounded-full px-3 py-1 text-sm font-medium ${status.tone}`}>{status.text}</span>
                  {step && <span className="text-sm font-medium text-brand">{step} →</span>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>

      {deals.data && totalPages > 1 && (
        <div className="flex items-center justify-center gap-4">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          <span className="text-sm text-muted">
            Página {page} de {totalPages}
          </span>
          <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
    </section>
  );
}
