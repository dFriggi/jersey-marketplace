import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../api/client";
import type { Page, ShowcaseItem } from "../api/types";
import { Link } from "react-router";
import { ShirtImage } from "../components/ShirtImage";
import { Button, ErrorBox, TextField } from "../components/ui";
import { UserName } from "../components/UserName";
import { formatCents } from "../lib/money";

const PAGE_SIZE = 16;

function showcaseUrl(team: string, size: string, page: number) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (team) params.set("team", team);
  if (size) params.set("size", size);
  return `/listings?${params}`;
}

// vitrine pública: anúncios de venda ativos, com filtro por time e tamanho
export function ShowcasePage() {
  const [team, setTeam] = useState("");
  const [size, setSize] = useState("");
  // os filtros só valem quando a pessoa clica em Filtrar
  const [filters, setFilters] = useState({ team: "", size: "" });
  const [page, setPage] = useState(1);

  const showcase = useQuery({
    queryKey: ["listings", filters, page],
    queryFn: () => api<Page<ShowcaseItem>>(showcaseUrl(filters.team, filters.size, page)),
    placeholderData: keepPreviousData,
  });

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({ team: team.trim(), size: size.trim() });
    setPage(1);
  }

  const totalPages = showcase.data ? Math.max(1, Math.ceil(showcase.data.total / PAGE_SIZE)) : 1;

  return (
    <section className="flex flex-col gap-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-dark via-brand to-[#5b95f5] px-8 py-10 text-white shadow-lg">
        <div className="relative z-10 max-w-xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-white/70">Vitrine</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight">A camisa que faltava na sua coleção</h1>
          <p className="mt-3 text-lg text-white/85">
            Compre de outros colecionadores. O seu dinheiro fica guardado até a camisa chegar.
          </p>
        </div>
        <img
          src="/jersey-mark.png"
          alt=""
          className="pointer-events-none absolute -right-6 -bottom-8 w-72 opacity-15 brightness-0 invert"
        />
      </div>

      <form
        onSubmit={applyFilters}
        className="flex flex-wrap items-end gap-4 rounded-2xl border border-line bg-card p-5 shadow-sm"
      >
        <div className="min-w-64 flex-1">
          <TextField
            label="Time"
            placeholder="Ex.: São Paulo"
            value={team}
            onChange={(event) => setTeam(event.target.value)}
          />
        </div>
        <div className="w-36">
          <TextField label="Tamanho" placeholder="M" value={size} onChange={(event) => setSize(event.target.value)} />
        </div>
        <Button type="submit" variant="secondary">
          Filtrar
        </Button>
      </form>

      {showcase.isError && <ErrorBox>{errorMessage(showcase.error)}</ErrorBox>}
      {showcase.isPending && <p className="text-muted">Carregando…</p>}

      {showcase.data && showcase.data.docs.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
          Nenhuma camisa à venda com esses filtros.
        </p>
      )}

      {showcase.data && showcase.data.docs.length > 0 && (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {showcase.data.docs.map((item) => (
            <li key={item.id}>
              <ShirtCard item={item} />
            </li>
          ))}
        </ul>
      )}

      {showcase.data && totalPages > 1 && (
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

function ShirtCard({ item }: { item: ShowcaseItem }) {
  return (
    <Link
      to={`/camisas/${item.shirtId}`}
      className="group block overflow-hidden rounded-2xl border border-line bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-lg"
    >
      <div className="relative">
        <ShirtImage photos={item.photos} team={item.team} season={item.season} className="aspect-square" />
        <span className="absolute left-3 top-3 rounded-full bg-card/90 px-3 py-1 text-xs font-semibold text-graphite shadow-sm">
          Tam. {item.size}
        </span>
      </div>
      <div className="flex flex-col gap-1 border-t border-line p-5">
        <h2 className="text-lg font-semibold text-graphite group-hover:text-brand">
          {item.team} {item.season}
        </h2>
        <p className="text-sm text-muted">{item.condition}</p>
        <div className="mt-3 flex items-end justify-between gap-3">
          <p className="text-2xl font-semibold text-brand">{formatCents(item.priceCents)}</p>
          <p className="text-right text-xs text-muted">
            vendida por
            <br />
            <UserName userId={item.sellerId} className="text-sm" link={false} />
          </p>
        </div>
      </div>
    </Link>
  );
}
