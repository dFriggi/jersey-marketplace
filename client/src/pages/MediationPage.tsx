import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../api/client";
import type { Deal, Page } from "../api/types";
import { Button, Card, ErrorBox } from "../components/ui";
import { UserName } from "../components/UserName";
import { formatCents } from "../lib/money";

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso));

const SHIPMENT_TEXT = { PENDING: "não enviou", SHIPPED: "enviou", RECEIVED: "enviou e foi recebida" };

// mediação: as disputas abertas, mais antigas primeiro, e a decisão de cada uma
export function MediationPage() {
  const disputes = useQuery({
    queryKey: ["disputes"],
    queryFn: () => api<Page<Deal>>("/admin/disputes?pageSize=50"),
  });

  return (
    <section className="flex flex-col gap-6">
      <div className="rounded-3xl bg-gradient-to-br from-graphite to-[#2d3a52] px-8 py-8 text-white shadow-lg">
        <p className="text-sm font-semibold uppercase tracking-widest text-white/70">Mediação</p>
        <h1 className="mt-2 text-4xl font-semibold tracking-tight">Disputas esperando decisão</h1>
        <p className="mt-2 text-lg text-white/85">
          Concluir libera o dinheiro e as camisas como numa entrega normal. Cancelar devolve o dinheiro e as camisas aos
          donos. Toda decisão fica no histórico do negócio.
        </p>
      </div>

      {disputes.isError && <ErrorBox>{errorMessage(disputes.error)}</ErrorBox>}
      {disputes.isPending && <p className="text-muted">Carregando…</p>}

      {disputes.data && disputes.data.docs.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
          Nenhuma disputa aberta. Tudo em ordem.
        </p>
      )}

      <ul className="flex flex-col gap-6">
        {disputes.data?.docs.map((deal) => (
          <li key={deal.id}>
            <DisputeCard deal={deal} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DisputeCard({ deal }: { deal: Deal }) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<"COMPLETE" | "CANCEL" | null>(null);
  const [justification, setJustification] = useState("");
  const [error, setError] = useState<string>();
  const dispute = deal.dispute;
  const allShipped = deal.shipments.every((shipment) => shipment.status !== "PENDING");

  const resolve = useMutation({
    mutationFn: () =>
      api(`/admin/deals/${deal.id}/resolve`, {
        method: "PATCH",
        body: { outcome, justification: justification.trim() },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["disputes"] });
      void queryClient.invalidateQueries({ queryKey: ["deal", deal.id] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (justification.trim().length < 10) {
      setError("Explique a decisão em pelo menos 10 caracteres");
      return;
    }
    setError(undefined);
    resolve.mutate();
  }

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-muted">
            {deal.payment ? "Compra" : "Troca"} ·{" "}
            {dispute ? `aberta em ${formatDateTime(dispute.openedAt)}` : "em disputa"}
          </p>
          <h2 className="mt-1 text-2xl font-semibold text-graphite">
            {deal.shipments
              .flatMap((shipment) => shipment.items)
              .map((item) => `${item.team} ${item.season}`)
              .join(" ⇄ ")}
          </h2>
        </div>
        {deal.payment && (
          <div className="text-right">
            <p className="text-sm text-muted">Valor guardado</p>
            <p className="text-2xl font-semibold text-brand">{formatCents(deal.payment.amountCents)}</p>
          </div>
        )}
      </div>

      {dispute && (
        <div className="rounded-xl border border-danger/20 bg-danger-soft px-5 py-4 text-base text-danger">
          {dispute.openedById ? (
            <>
              <UserName userId={dispute.openedById} className="text-danger!" /> relatou:
            </>
          ) : (
            "Aberta pelo sistema: o prazo de envio venceu com só um lado enviado."
          )}{" "}
          “{dispute.reason}”
        </div>
      )}

      <ul className="grid gap-3 sm:grid-cols-2">
        {deal.shipments.map((shipment) => (
          <li key={shipment.fromUserId} className="rounded-xl border border-line px-4 py-3 text-base">
            <UserName userId={shipment.fromUserId} /> {SHIPMENT_TEXT[shipment.status]} para{" "}
            <UserName userId={shipment.toUserId} />
            <p className="text-sm text-muted">
              {shipment.items.map((item) => `${item.team} ${item.season}`).join(", ")}
              {shipment.trackingCode && ` · rastreio ${shipment.trackingCode}`}
            </p>
          </li>
        ))}
      </ul>

      {outcome === null ? (
        <div className="flex flex-wrap gap-3 border-t border-line pt-5">
          <Button onClick={() => setOutcome("COMPLETE")} disabled={!allShipped}>
            Concluir
          </Button>
          <Button variant="secondary" onClick={() => setOutcome("CANCEL")}>
            Cancelar negócio
          </Button>
          {!allShipped && (
            <p className="self-center text-sm text-muted">Concluir só é possível com todas as remessas enviadas.</p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl bg-brand-mist p-5">
          <p className="text-base text-ink">
            {outcome === "COMPLETE"
              ? deal.payment
                ? "Concluir: o dinheiro vai para o vendedor e a camisa passa para o comprador."
                : "Concluir: as camisas trocam de dono."
              : deal.payment
                ? "Cancelar: o dinheiro volta para o comprador e as camisas voltam aos donos."
                : "Cancelar: as camisas voltam aos donos."}
          </p>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium text-graphite">Justificativa (fica no histórico do negócio)</span>
            <textarea
              className={`min-h-24 rounded-xl border bg-card px-4 py-3 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft ${
                error ? "border-danger" : "border-line"
              }`}
              maxLength={500}
              value={justification}
              onChange={(event) => setJustification(event.target.value)}
            />
            {error && <span className="text-sm text-danger">{error}</span>}
          </label>
          <div className="flex gap-3">
            <Button type="submit" disabled={resolve.isPending}>
              {resolve.isPending ? "Registrando…" : "Registrar decisão"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setOutcome(null)} disabled={resolve.isPending}>
              Voltar
            </Button>
          </div>
          {resolve.isError && <ErrorBox>{errorMessage(resolve.error)}</ErrorBox>}
        </form>
      )}
    </Card>
  );
}
