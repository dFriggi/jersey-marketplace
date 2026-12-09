import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, errorMessage } from "../api/client";
import type { Page, ShirtSummary } from "../api/types";
import { ShirtImage } from "../components/ShirtImage";
import { Button, ErrorBox, TextField } from "../components/ui";
import { UserName } from "../components/UserName";

const PAGE_SIZE = 16;

function tradeUrl(team: string, size: string, page: number) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (team) params.set("team", team);
  if (size) params.set("size", size);
  return `/shirts?${params}`;
}

// vitrine de troca, pública: camisas livres que o dono abriu para troca
export function TradeShowcasePage() {
  const [team, setTeam] = useState("");
  const [size, setSize] = useState("");
  const [filters, setFilters] = useState({ team: "", size: "" });
  const [page, setPage] = useState(1);

  const shirts = useQuery({
    queryKey: ["trade-showcase", filters, page],
    queryFn: () => api<Page<ShirtSummary>>(tradeUrl(filters.team, filters.size, page)),
    placeholderData: keepPreviousData,
  });

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({ team: team.trim(), size: size.trim() });
    setPage(1);
  }

  const totalPages = shirts.data ? Math.max(1, Math.ceil(shirts.data.total / PAGE_SIZE)) : 1;

  return (
    <section className="flex flex-col gap-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-graphite via-[#2d3a52] to-brand-dark px-8 py-10 text-white shadow-lg">
        <div className="relative z-10 max-w-xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-white/70">Trocas</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight">Troque camisa por camisa</h1>
          <p className="mt-3 text-lg text-white/85">
            Ofereça uma ou várias camisas do seu acervo. A troca só se conclui quando as duas chegam.
          </p>
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute -right-2 -bottom-10 text-[11rem] leading-none font-semibold text-white/10"
        >
          ⇄
        </span>
      </div>

      <form
        onSubmit={applyFilters}
        className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-6 shadow-sm sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <TextField label="Time" placeholder="Ex.: Vasco" value={team} onChange={(e) => setTeam(e.target.value)} />
        </div>
        <div className="sm:w-40">
          <TextField label="Tamanho" placeholder="Ex.: M" value={size} onChange={(e) => setSize(e.target.value)} />
        </div>
        <Button type="submit" variant="secondary">
          Filtrar
        </Button>
      </form>

      {shirts.isError && <ErrorBox>{errorMessage(shirts.error)}</ErrorBox>}
      {shirts.isPending && <p className="text-muted">Carregando…</p>}

      {shirts.data && shirts.data.docs.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
          Nenhuma camisa aberta para troca com esses filtros.
        </p>
      )}

      {shirts.data && shirts.data.docs.length > 0 && (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {shirts.data.docs.map((shirt) => (
            <li key={shirt.id}>
              <TradeCard shirt={shirt} />
            </li>
          ))}
        </ul>
      )}

      {shirts.data && totalPages > 1 && (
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

function TradeCard({ shirt }: { shirt: ShirtSummary }) {
  return (
    <Link
      to={`/camisas/${shirt.id}`}
      className="group block overflow-hidden rounded-2xl border border-line bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-lg"
    >
      <div className="relative">
        <ShirtImage photos={shirt.photos} team={shirt.team} season={shirt.season} className="aspect-square" />
        <span className="absolute left-3 top-3 rounded-full bg-card/90 px-3 py-1 text-xs font-semibold text-graphite shadow-sm">
          Tam. {shirt.size}
        </span>
        <span className="absolute right-3 top-3 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white shadow-sm">
          ⇄ Troca
        </span>
      </div>
      <div className="flex flex-col gap-1 border-t border-line p-5">
        <h2 className="text-lg font-semibold text-graphite group-hover:text-brand">
          {shirt.team} {shirt.season}
        </h2>
        <p className="text-sm text-muted">{shirt.condition}</p>
        <p className="mt-3 text-sm text-muted">
          de <UserName userId={shirt.ownerId} link={false} />
        </p>
      </div>
    </Link>
  );
}
