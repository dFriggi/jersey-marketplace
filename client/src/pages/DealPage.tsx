import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { api, errorMessage } from "../api/client";
import type { Deal, DealStatus, ShirtPage, Shipment } from "../api/types";
import { useMe } from "../auth/useMe";
import { ShirtImage } from "../components/ShirtImage";
import { Button, Card, ErrorBox, TextField } from "../components/ui";
import { UserName } from "../components/UserName";
import { formatCents } from "../lib/money";

const AUTO_CONFIRM_DAYS = 30;

const DEAL_STATUS: Record<DealStatus, { text: string; tone: string }> = {
  AWAITING_SHIPMENT: { text: "Aguardando envio", tone: "bg-amber-100 text-amber-800" },
  IN_TRANSIT: { text: "A caminho", tone: "bg-brand-soft text-brand-dark" },
  DISPUTED: { text: "Em disputa", tone: "bg-danger-soft text-danger" },
  COMPLETED: { text: "Concluído", tone: "bg-success-soft text-success" },
  CANCELLED: { text: "Cancelado", tone: "bg-surface text-muted" },
};

const HISTORY_TEXT: Record<DealStatus, string> = {
  AWAITING_SHIPMENT: "Negócio aberto: proposta aceita",
  IN_TRANSIT: "Camisa enviada",
  DISPUTED: "Problema relatado: negócio congelado",
  COMPLETED: "Negócio concluído",
  CANCELLED: "Negócio cancelado",
};

const PAYMENT_TEXT = {
  IN_ESCROW: "Guardado pela Jersey até a entrega",
  SETTLED: "Pago ao vendedor",
  REFUNDED: "Devolvido ao comprador",
};

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const formatDate = (iso: string) => dateFormat.format(new Date(iso));
const addDays = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * 86_400_000).toISOString();

// o andamento de um negócio: remessas, dinheiro, prazos, disputa e linha do tempo
export function DealPage() {
  const { id = "" } = useParams();
  const me = useMe();
  const deal = useQuery({ queryKey: ["deal", id], queryFn: () => api<Deal>(`/deals/${id}`) });

  if (deal.isPending) return <p className="text-muted">Carregando…</p>;
  if (deal.isError) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorBox>{errorMessage(deal.error)}</ErrorBox>
        <Link to="/negocios" className="font-medium text-brand">
          Voltar para os negócios
        </Link>
      </div>
    );
  }

  return <DealView deal={deal.data} userId={me.data?.id ?? ""} />;
}

function DealView({ deal, userId }: { deal: Deal; userId: string }) {
  const otherId = deal.partyIds.find((id) => id !== userId) ?? deal.partyIds[0]!;
  const isPurchase = deal.payment !== undefined;
  const iBuy = deal.payment?.payerId === userId;
  const open = deal.status === "AWAITING_SHIPMENT" || deal.status === "IN_TRANSIT";
  const status = DEAL_STATUS[deal.status];
  // a remessa que eu envio vem primeiro
  const shipments = [...deal.shipments].sort(
    (a, b) => Number(b.fromUserId === userId) - Number(a.fromUserId === userId)
  );

  return (
    <div className="flex flex-col gap-6">
      <nav className="text-sm text-muted">
        <Link to="/negocios" className="hover:text-brand">
          Negócios
        </Link>{" "}
        / {isPurchase ? (iBuy ? "Compra" : "Venda") : "Troca"}
      </nav>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-graphite">
            {isPurchase ? (iBuy ? "Sua compra" : "Sua venda") : "Sua troca"}
          </h1>
          <p className="mt-1 text-lg text-muted">
            com <UserName userId={otherId} /> · aberto em {formatDate(deal.createdAt)}
          </p>
        </div>
        <span className={`rounded-full px-4 py-1.5 text-base font-medium ${status.tone}`}>{status.text}</span>
      </div>

      {deal.status === "AWAITING_SHIPMENT" && (
        <Banner tone="warning">
          Prazo de envio: <strong>{formatDate(deal.shipBy)}</strong>.{" "}
          {isPurchase
            ? "Se o vendedor não enviar até lá, o negócio é cancelado e o dinheiro volta para o comprador."
            : "Se ninguém enviar até lá, a troca é cancelada. Se só um lado enviar, o caso vai para a mediação."}
        </Banner>
      )}

      {deal.dispute && <DisputeBox deal={deal} />}

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="flex flex-col gap-6">
          {shipments.map((shipment) => (
            <ShipmentCard key={shipment.fromUserId} deal={deal} shipment={shipment} userId={userId} open={open} />
          ))}
        </div>

        <div className="flex flex-col gap-6">
          {deal.payment && (
            <Card>
              <p className="text-sm font-semibold uppercase tracking-widest text-muted">Valor</p>
              <p className="mt-2 text-4xl font-semibold text-brand">{formatCents(deal.payment.amountCents)}</p>
              <p className="mt-2 flex items-center gap-2 text-base text-ink">
                <span aria-hidden>{deal.payment.status === "IN_ESCROW" ? "🔒" : "✓"}</span>
                {PAYMENT_TEXT[deal.payment.status]}
              </p>
            </Card>
          )}

          <Card>
            <h2 className="mb-4 text-xl font-semibold text-graphite">Linha do tempo</h2>
            <ol className="flex flex-col gap-4 border-l-2 border-brand-soft pl-5">
              {deal.history.map((entry, index) => (
                <li key={`${entry.status}-${entry.at}-${index}`} className="relative">
                  <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2 border-card bg-brand" />
                  <p className="font-medium text-graphite">{HISTORY_TEXT[entry.status]}</p>
                  <p className="text-sm text-muted">{dateTimeFormat.format(new Date(entry.at))}</p>
                  {entry.note && <p className="mt-1 text-sm text-ink">“{entry.note}”</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

// uma direção do negócio: quem envia, para quem, as camisas e o que cada lado pode fazer agora
function ShipmentCard({
  deal,
  shipment,
  userId,
  open,
}: {
  deal: Deal;
  shipment: Shipment;
  userId: string;
  open: boolean;
}) {
  const iSend = shipment.fromUserId === userId;
  const iReceive = shipment.toUserId === userId;
  const steps = ["PENDING", "SHIPPED", "RECEIVED"] as const;
  const reached = steps.indexOf(shipment.status);

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-graphite">
          {iSend ? (
            <>
              Você envia para <UserName userId={shipment.toUserId} />
            </>
          ) : (
            <>
              <UserName userId={shipment.fromUserId} /> envia para você
            </>
          )}
        </h2>
      </div>

      <div className="flex flex-wrap gap-3">
        {shipment.items.map((item) => (
          <ItemChip key={item.shirtId} shirtId={item.shirtId} team={item.team} season={item.season} size={item.size} />
        ))}
      </div>

      {/* etapas da remessa */}
      <ol className="grid grid-cols-3 gap-2">
        {["Aguardando envio", "Enviada", "Recebida"].map((text, index) => (
          <li key={text} className="flex flex-col gap-2">
            <span className={`h-1.5 rounded-full ${index <= reached ? "bg-brand" : "bg-line"}`} />
            <span className={`text-sm ${index <= reached ? "font-medium text-graphite" : "text-muted"}`}>{text}</span>
          </li>
        ))}
      </ol>

      {shipment.trackingCode && (
        <p className="text-base text-ink">
          Rastreio: <span className="font-mono font-semibold">{shipment.trackingCode}</span>
          {shipment.shippedAt && <span className="text-muted"> · enviada em {formatDate(shipment.shippedAt)}</span>}
        </p>
      )}

      {open && iSend && shipment.status === "PENDING" && <ShipForm deal={deal} shipment={shipment} />}

      {open && iReceive && shipment.status === "SHIPPED" && <ReceiveActions deal={deal} shipment={shipment} />}

      {open && !iSend && shipment.status === "PENDING" && (
        <p className="text-sm text-muted">Esperando o envio até {formatDate(deal.shipBy)}.</p>
      )}
      {open && iSend && shipment.status === "SHIPPED" && shipment.shippedAt && (
        <p className="text-sm text-muted">
          Se ninguém confirmar nem relatar problema, o recebimento é confirmado sozinho em{" "}
          {formatDate(addDays(shipment.shippedAt, AUTO_CONFIRM_DAYS))}.
        </p>
      )}
    </Card>
  );
}

function ItemChip({ shirtId, team, season, size }: { shirtId: string; team: string; season: string; size: string }) {
  // a foto vem da página da camisa; o nome e o tamanho, da cópia guardada no negócio
  const shirt = useQuery({ queryKey: ["shirt", shirtId], queryFn: () => api<ShirtPage>(`/shirts/${shirtId}`) });

  return (
    <Link
      to={`/camisas/${shirtId}`}
      className="flex items-center gap-3 rounded-xl border border-line bg-card p-2 pr-4 hover:border-brand"
    >
      <ShirtImage photos={shirt.data?.photos ?? []} team={team} season={season} className="h-16 w-16 rounded-lg" />
      <div className="leading-tight">
        <p className="font-medium text-graphite">
          {team} {season}
        </p>
        <p className="text-sm text-muted">Tam. {size}</p>
      </div>
    </Link>
  );
}

function useDealAction(dealId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["deal", dealId] });
    void queryClient.invalidateQueries({ queryKey: ["deals"] });
    void queryClient.invalidateQueries({ queryKey: ["wallet"] });
  };
}

// quem envia vê o endereço e informa o rastreio
function ShipForm({ deal, shipment }: { deal: Deal; shipment: Shipment }) {
  const refresh = useDealAction(deal.id);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const address = shipment.toAddress;

  const ship = useMutation({
    mutationFn: () => api(`/deals/${deal.id}/ship`, { method: "PATCH", body: { trackingCode: code.trim() } }),
    onSuccess: refresh,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code.trim().length < 4) {
      setError("Informe o código de rastreio dos Correios");
      return;
    }
    setError(undefined);
    ship.mutate();
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-brand-mist p-5">
      {address && (
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-muted">Enviar para</p>
          <p className="mt-1 text-base text-ink">
            {address.street}, {address.number}
            {address.complement && ` – ${address.complement}`}
            <br />
            {address.district} · {address.city}/{address.state}
            <br />
            CEP {address.zipCode.replace(/^(\d{5})(\d{3})$/, "$1-$2")}
          </p>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex-1">
          <TextField
            label="Código de rastreio"
            placeholder="Ex.: BR123456789BR"
            value={code}
            error={error}
            maxLength={40}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <Button type="submit" className="sm:mt-7" disabled={ship.isPending}>
          {ship.isPending ? "Enviando…" : "Marcar como enviado"}
        </Button>
      </form>
      {ship.isError && <ErrorBox>{errorMessage(ship.error)}</ErrorBox>}
    </div>
  );
}

// quem recebe confirma a chegada ou relata um problema
function ReceiveActions({ deal, shipment }: { deal: Deal; shipment: Shipment }) {
  const refresh = useDealAction(deal.id);
  const [mode, setMode] = useState<"idle" | "confirm" | "dispute">("idle");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();

  const receive = useMutation({
    mutationFn: () => api(`/deals/${deal.id}/receive`, { method: "PATCH" }),
    onSuccess: refresh,
  });
  const dispute = useMutation({
    mutationFn: () => api(`/deals/${deal.id}/dispute`, { method: "PATCH", body: { reason: reason.trim() } }),
    onSuccess: refresh,
  });

  function submitDispute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reason.trim().length < 10) {
      setError("Conte o que aconteceu em pelo menos 10 caracteres");
      return;
    }
    setError(undefined);
    dispute.mutate();
  }

  const autoConfirm = shipment.shippedAt ? formatDate(addDays(shipment.shippedAt, AUTO_CONFIRM_DAYS)) : null;

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-brand-mist p-5">
      {mode === "idle" && (
        <>
          <p className="text-base text-ink">
            A camisa chegou? Confirme para concluir.{" "}
            {autoConfirm && (
              <span className="text-muted">Sem resposta, a confirmação é automática em {autoConfirm}.</span>
            )}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setMode("confirm")}>Confirmar recebimento</Button>
            <Button variant="secondary" onClick={() => setMode("dispute")}>
              Relatar problema
            </Button>
          </div>
        </>
      )}

      {mode === "confirm" && (
        <>
          <p className="text-base text-ink">
            {deal.payment
              ? "Confirmar que a camisa chegou como anunciada? O dinheiro é liberado para o vendedor e não há volta."
              : "Confirmar que a camisa chegou como combinada? Não há volta."}
          </p>
          <div className="flex gap-3">
            <Button onClick={() => receive.mutate()} disabled={receive.isPending}>
              {receive.isPending ? "Confirmando…" : "Sim, chegou"}
            </Button>
            <Button variant="secondary" onClick={() => setMode("idle")} disabled={receive.isPending}>
              Voltar
            </Button>
          </div>
          {receive.isError && <ErrorBox>{errorMessage(receive.error)}</ErrorBox>}
        </>
      )}

      {mode === "dispute" && (
        <form onSubmit={submitDispute} className="flex flex-col gap-3">
          <p className="text-base text-ink">
            {deal.payment
              ? "O negócio fica congelado, e a mediação da Jersey decide se o dinheiro volta para você ou vai para o vendedor."
              : "O negócio fica congelado, e a mediação da Jersey decide se a troca é concluída ou cancelada."}
          </p>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium text-graphite">O que aconteceu?</span>
            <textarea
              className={`min-h-28 rounded-xl border bg-card px-4 py-3 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft ${
                error ? "border-danger" : "border-line"
              }`}
              placeholder="Ex.: a camisa chegou com a gola descosturada"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {error && <span className="text-sm text-danger">{error}</span>}
          </label>
          <div className="flex gap-3">
            <Button type="submit" disabled={dispute.isPending}>
              {dispute.isPending ? "Enviando…" : "Relatar problema"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMode("idle")} disabled={dispute.isPending}>
              Voltar
            </Button>
          </div>
          {dispute.isError && <ErrorBox>{errorMessage(dispute.error)}</ErrorBox>}
        </form>
      )}
    </div>
  );
}

// a disputa: o motivo e, se já houver, a decisão da mediação
function DisputeBox({ deal }: { deal: Deal }) {
  const dispute = deal.dispute!;
  const resolution = dispute.resolution;

  return (
    <Banner tone={resolution ? "neutral" : "danger"}>
      <p className="font-semibold">
        {resolution ? "Disputa decidida pela mediação" : "Em disputa: esperando a decisão da mediação"}
      </p>
      <p className="mt-1">
        {dispute.openedById ? (
          <>
            <UserName userId={dispute.openedById} /> relatou
          </>
        ) : (
          "O prazo de envio venceu com só um lado enviado"
        )}{" "}
        em {formatDate(dispute.openedAt)}: “{dispute.reason}”
      </p>
      {resolution && (
        <p className="mt-2">
          Decisão: <strong>{resolution.outcome === "COMPLETE" ? "negócio concluído" : "negócio cancelado"}</strong> em{" "}
          {formatDate(resolution.resolvedAt)}. “{resolution.justification}”
        </p>
      )}
    </Banner>
  );
}

function Banner({ tone, children }: { tone: "warning" | "danger" | "neutral"; children: ReactNode }) {
  const tones = {
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    danger: "border-danger/30 bg-danger-soft text-danger",
    neutral: "border-line bg-card text-ink",
  };
  return <div className={`rounded-2xl border px-6 py-4 text-base ${tones[tone]}`}>{children}</div>;
}
