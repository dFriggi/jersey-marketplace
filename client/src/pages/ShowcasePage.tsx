import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../api/client";
import type { Page, ShowcaseItem } from "../api/types";
import { Button, ErrorBox, TextField } from "../components/ui";
import { formatCents } from "../lib/money";

const PAGE_SIZE = 12;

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
      <div>
        <h1 className="text-4xl font-semibold tracking-tight text-graphite">Vitrine</h1>
        <p className="mt-1 text-lg text-muted">Camisas à venda agora.</p>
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
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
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
  const photo = item.photos[0];

  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-card shadow-sm transition-shadow hover:shadow-md">
      <div className="flex aspect-[4/3] items-center justify-center bg-surface">
        {photo ? (
          <img src={photo} alt={`${item.team} ${item.season}`} className="h-full w-full object-cover" />
        ) : (
          <img src="/jersey-mark.png" alt="" className="w-1/3 opacity-20" />
        )}
      </div>
      <div className="flex flex-col gap-1 p-5">
        <h2 className="text-lg font-semibold text-graphite">
          {item.team} {item.season}
        </h2>
        <p className="text-sm text-muted">
          Tamanho {item.size} · {item.condition}
        </p>
        <p className="mt-3 text-2xl font-semibold text-brand">{formatCents(item.priceCents)}</p>
      </div>
    </article>
  );
}
