import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage } from "../api/client";
import type { Page, Proposal, ProposalStatus, ShirtPage, ShirtSummary } from "../api/types";
import { useMe } from "../auth/useMe";
import { ShirtImage } from "../components/ShirtImage";
import { Button, Card, ErrorBox } from "../components/ui";
import { UserName } from "../components/UserName";
import { formatCents } from "../lib/money";

const PAGE_SIZE = 20;

type Box = "received" | "sent";

const STATUS: Record<ProposalStatus, { text: string; tone: string }> = {
  PENDING: { text: "Esperando resposta", tone: "bg-amber-100 text-amber-800" },
  ACCEPTED: { text: "Aceita", tone: "bg-success-soft text-success" },
  DECLINED: { text: "Recusada", tone: "bg-danger-soft text-danger" },
  CANCELLED: { text: "Cancelada", tone: "bg-surface text-muted" },
  EXPIRED: { text: "Expirou sem resposta", tone: "bg-surface text-muted" },
  SUPERSEDED: { text: "Encerrada: a camisa foi negociada em outra proposta", tone: "bg-surface text-muted" },
};

const FILTERS: { value: "ALL" | "PENDING" | "CLOSED"; text: string }[] = [
  { value: "PENDING", text: "Esperando resposta" },
  { value: "CLOSED", text: "Encerradas" },
  { value: "ALL", text: "Todas" },
];

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });

// quanto falta para a proposta expirar, em palavras
function expiresIn(iso: string): string {
  const hours = Math.round((new Date(iso).getTime() - Date.now()) / 3_600_000);
  if (hours <= 0) return "expira a qualquer momento";
  if (hours < 24) return `expira em ${hours} h`;
  const days = Math.round(hours / 24);
  return `expira em ${days} dia${days === 1 ? "" : "s"}`;
}

// propostas recebidas e enviadas; com ?trocar=<camisa>, abre a montagem de uma troca
export function ProposalsPage() {
  const [params, setParams] = useSearchParams();
  const box: Box = params.get("caixa") === "enviadas" ? "sent" : "received";
  const tradeFor = params.get("trocar");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("PENDING");
  const [page, setPage] = useState(1);

  const proposals = useQuery({
    queryKey: ["proposals", box, page],
    queryFn: () => api<Page<Proposal>>(`/proposals?box=${box}&page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });

  function selectBox(next: Box) {
    setPage(1);
    setParams(next === "sent" ? { caixa: "enviadas" } : {});
  }

  const visible =
    proposals.data?.docs.filter((proposal) =>
      filter === "ALL" ? true : filter === "PENDING" ? proposal.status === "PENDING" : proposal.status !== "PENDING"
    ) ?? [];
  const totalPages = proposals.data ? Math.max(1, Math.ceil(proposals.data.total / PAGE_SIZE)) : 1;

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight text-graphite">Propostas</h1>
        <p className="mt-1 text-lg text-muted">Compras e trocas que você recebeu e enviou.</p>
      </div>

      {tradeFor && <NewTrade shirtId={tradeFor} onDone={() => setParams({ caixa: "enviadas" })} />}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex rounded-xl border border-line bg-card p-1 shadow-sm">
          {(["received", "sent"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => selectBox(option)}
              className={`rounded-lg px-5 py-2 text-base font-medium transition-colors ${
                box === option ? "bg-brand text-white" : "text-graphite hover:text-brand"
              }`}
            >
              {option === "received" ? "Recebidas" : "Enviadas"}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setFilter(option.value)}
              className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                filter === option.value
                  ? "border-brand bg-brand-soft text-brand-dark"
                  : "border-line bg-card text-graphite hover:border-brand"
              }`}
            >
              {option.text}
            </button>
          ))}
        </div>
      </div>

      {proposals.isError && <ErrorBox>{errorMessage(proposals.error)}</ErrorBox>}
      {proposals.isPending && <p className="text-muted">Carregando…</p>}

      {proposals.data && visible.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
          {box === "received" ? "Nenhuma proposta recebida" : "Nenhuma proposta enviada"} com esse filtro.
        </p>
      )}

      <ul className="flex flex-col gap-4">
        {visible.map((proposal) => (
          <li key={proposal.id}>
            <ProposalCard proposal={proposal} box={box} />
          </li>
        ))}
      </ul>

      {proposals.data && totalPages > 1 && (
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

function ProposalCard({ proposal, box }: { proposal: Proposal; box: Box }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<"accept" | "decline" | "cancel" | null>(null);
  const otherId = box === "received" ? proposal.authorId : proposal.recipientId;
  const isPurchase = proposal.type === "PURCHASE";
  // do ponto de vista de quem está vendo: o que recebe e o que entrega
  const youGet = box === "received" ? proposal.offeredShirtIds : proposal.requestedShirtIds;
  const youGive = box === "received" ? proposal.requestedShirtIds : proposal.offeredShirtIds;

  const act = useMutation({
    mutationFn: (action: "accept" | "decline" | "cancel") =>
      api<Proposal>(`/proposals/${proposal.id}/${action}`, { method: "PATCH" }),
    onSuccess: () => {
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: ["proposals"] });
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      for (const id of [...proposal.offeredShirtIds, ...proposal.requestedShirtIds]) {
        void queryClient.invalidateQueries({ queryKey: ["shirt", id] });
      }
    },
  });

  const status = STATUS[proposal.status];
  const confirmText = {
    accept: isPurchase
      ? "Aceitar a compra? O valor fica guardado pela Jersey até a camisa chegar, e você tem 5 dias para enviar."
      : "Aceitar a troca? As camisas ficam reservadas, e cada um tem 5 dias para enviar a sua.",
    decline: "Recusar esta proposta?",
    cancel: isPurchase ? "Cancelar a proposta? O valor reservado volta para o seu saldo." : "Cancelar esta proposta?",
  };

  return (
    <Card className="flex flex-col gap-5 p-6!">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider ${
              isPurchase ? "bg-brand text-white" : "bg-graphite text-white"
            }`}
          >
            {isPurchase ? "Compra" : "⇄ Troca"}
          </span>
          <p className="text-base text-ink">
            {box === "received" ? "de " : "para "}
            <UserName userId={otherId} />
            <span className="text-muted"> · {dateFormat.format(new Date(proposal.createdAt))}</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          {proposal.status === "PENDING" && <span className="text-sm text-muted">{expiresIn(proposal.expiresAt)}</span>}
          <span className={`rounded-full px-3 py-1 text-sm font-medium ${status.tone}`}>{status.text}</span>
        </div>
      </div>

      {isPurchase ? (
        <div className="flex flex-wrap items-center gap-6">
          <ShirtList ids={proposal.requestedShirtIds} />
          <div>
            <p className="text-sm text-muted">{box === "received" ? "Oferece" : "Você oferece"}</p>
            <p className="text-2xl font-semibold text-brand">{formatCents(proposal.amountCents ?? 0)}</p>
          </div>
        </div>
      ) : (
        <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
          <div>
            <p className="mb-2 text-sm font-medium text-muted">Você recebe</p>
            <ShirtList ids={youGet} />
          </div>
          <span aria-hidden className="text-center text-3xl text-brand">
            ⇄
          </span>
          <div>
            <p className="mb-2 text-sm font-medium text-muted">Você entrega</p>
            <ShirtList ids={youGive} />
          </div>
        </div>
      )}

      {proposal.status === "ACCEPTED" && proposal.dealId && (
        <Link to={`/negocios/${proposal.dealId}`} className="font-medium text-brand">
          Acompanhar o negócio →
        </Link>
      )}

      {proposal.status === "PENDING" && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          {confirming ? (
            <div className="flex flex-col gap-3 rounded-xl bg-brand-mist p-4 sm:flex-row sm:items-center">
              <p className="flex-1 text-base text-ink">{confirmText[confirming]}</p>
              <div className="flex gap-2">
                <Button onClick={() => act.mutate(confirming)} disabled={act.isPending}>
                  {act.isPending ? "Enviando…" : "Confirmar"}
                </Button>
                <Button variant="secondary" onClick={() => setConfirming(null)} disabled={act.isPending}>
                  Voltar
                </Button>
              </div>
            </div>
          ) : box === "received" ? (
            <div className="flex gap-3">
              <Button onClick={() => setConfirming("accept")}>Aceitar</Button>
              <Button variant="secondary" onClick={() => setConfirming("decline")}>
                Recusar
              </Button>
            </div>
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setConfirming("cancel")}>
                Cancelar proposta
              </Button>
            </div>
          )}
          {act.isError && <ErrorBox>{errorMessage(act.error)}</ErrorBox>}
        </div>
      )}
    </Card>
  );
}

// as camisas de uma proposta, cada uma buscada pela página dela (fica em cache)
function ShirtList({ ids }: { ids: string[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {ids.map((id) => (
        <ShirtChip key={id} id={id} />
      ))}
    </div>
  );
}

function ShirtChip({ id }: { id: string }) {
  const shirt = useQuery({ queryKey: ["shirt", id], queryFn: () => api<ShirtPage>(`/shirts/${id}`) });

  return (
    <Link
      to={`/camisas/${id}`}
      className="flex items-center gap-3 rounded-xl border border-line bg-card p-2 pr-4 hover:border-brand"
    >
      {shirt.data ? (
        <ShirtImage
          photos={shirt.data.photos}
          team={shirt.data.team}
          season={shirt.data.season}
          className="h-14 w-14 rounded-lg"
        />
      ) : (
        <div className="h-14 w-14 rounded-lg bg-surface" />
      )}
      <div className="leading-tight">
        <p className="font-medium text-graphite">{shirt.data ? `${shirt.data.team} ${shirt.data.season}` : "…"}</p>
        {shirt.data && <p className="text-sm text-muted">Tam. {shirt.data.size}</p>}
      </div>
    </Link>
  );
}

// monta uma troca: as camisas do outro (abertas para troca) e as minhas que entram em troca
function NewTrade({ shirtId, onDone }: { shirtId: string; onDone: () => void }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const myId = me.data?.id ?? "";

  const target = useQuery({ queryKey: ["shirt", shirtId], queryFn: () => api<ShirtPage>(`/shirts/${shirtId}`) });
  const ownerId = target.data?.ownerId ?? "";
  const theirs = useQuery({
    queryKey: ["user-shirts", ownerId],
    queryFn: () => api<ShirtSummary[]>(`/users/${ownerId}/shirts`),
    enabled: ownerId !== "",
  });
  const mine = useQuery({
    queryKey: ["collection", myId],
    queryFn: () => api<ShirtSummary[]>(`/users/${myId}/shirts`),
    enabled: myId !== "",
  });

  const [requested, setRequested] = useState<string[]>([shirtId]);
  const [offered, setOffered] = useState<string[]>([]);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const create = useMutation({
    mutationFn: () =>
      api<Proposal>("/proposals", {
        method: "POST",
        body: { type: "TRADE", offeredShirtIds: offered, requestedShirtIds: requested },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["proposals"] });
      onDone();
    },
  });

  if (target.isError) return <ErrorBox>{errorMessage(target.error)}</ErrorBox>;

  const theirOptions = theirs.data?.filter((shirt) => shirt.openToTrade && shirt.state === "FREE") ?? [];
  const myOptions = mine.data?.filter((shirt) => shirt.state === "FREE") ?? [];

  return (
    <Card className="flex flex-col gap-6 border-brand/40!">
      <div>
        <h2 className="text-2xl font-semibold text-graphite">Propor troca</h2>
        <p className="mt-1 text-base text-muted">
          Escolha o que você quer de {ownerId ? <UserName userId={ownerId} /> : "…"} e o que oferece em troca.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Picker
          title="Você quer"
          shirts={theirOptions}
          selected={requested}
          onToggle={(id) => setRequested(toggle(requested, id))}
          empty="Nenhuma camisa aberta para troca."
        />
        <Picker
          title="Você oferece"
          shirts={myOptions}
          selected={offered}
          onToggle={(id) => setOffered(toggle(offered, id))}
          empty="Você não tem camisas livres no acervo. Cadastre uma em Meu acervo."
        />
      </div>

      {create.isError && <ErrorBox>{errorMessage(create.error)}</ErrorBox>}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={() => create.mutate()}
          disabled={create.isPending || requested.length === 0 || offered.length === 0}
        >
          {create.isPending ? "Enviando…" : `Propor troca (${offered.length} por ${requested.length})`}
        </Button>
        <Link to="/propostas" className="font-medium text-muted hover:text-brand">
          Cancelar
        </Link>
        <p className="text-sm text-muted">Nenhum dinheiro é reservado numa troca. A proposta expira em 3 dias.</p>
      </div>
    </Card>
  );
}

function Picker({
  title,
  shirts,
  selected,
  onToggle,
  empty,
}: {
  title: string;
  shirts: ShirtSummary[];
  selected: string[];
  onToggle: (id: string) => void;
  empty: string;
}) {
  return (
    <div>
      <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-muted">{title}</p>
      {shirts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{empty}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {shirts.map((shirt) => {
            const isSelected = selected.includes(shirt.id);
            return (
              <li key={shirt.id}>
                <button
                  type="button"
                  onClick={() => onToggle(shirt.id)}
                  aria-pressed={isSelected}
                  className={`relative w-full overflow-hidden rounded-xl border-2 bg-card text-left transition-all ${
                    isSelected ? "border-brand shadow-md" : "border-line hover:border-brand/50"
                  }`}
                >
                  <ShirtImage photos={shirt.photos} team={shirt.team} season={shirt.season} className="aspect-square" />
                  {isSelected && (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-brand text-sm text-white">
                      ✓
                    </span>
                  )}
                  <p className="truncate px-3 py-2 text-sm font-medium text-graphite">
                    {shirt.team} {shirt.season}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
