import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, errorMessage } from "../api/client";
import type { ShirtSummary } from "../api/types";
import { useMe } from "../auth/useMe";
import { ShirtImage } from "../components/ShirtImage";
import { ErrorBox } from "../components/ui";
import { usePublicUser } from "../components/UserName";

// perfil público: nome, reputação e o acervo da pessoa
export function ProfilePage() {
  const { id = "" } = useParams();
  const me = useMe();
  const user = usePublicUser(id);
  const shirts = useQuery({
    queryKey: ["user-shirts", id],
    queryFn: () => api<ShirtSummary[]>(`/users/${id}/shirts`),
  });

  if (user.isError) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorBox>{errorMessage(user.error)}</ErrorBox>
        <Link to="/" className="font-medium text-brand">
          Voltar para a vitrine
        </Link>
      </div>
    );
  }

  const isMe = me.data?.id === id;
  const name = user.data?.name ?? "…";
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
  const forTrade = shirts.data?.filter((shirt) => shirt.openToTrade).length ?? 0;

  return (
    <section className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-6 rounded-3xl border border-line bg-card p-8 shadow-sm">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-dark text-2xl font-semibold text-white shadow-md">
          {initials}
        </div>
        <div className="flex-1">
          <h1 className="text-3xl font-semibold tracking-tight text-graphite">{name}</h1>
          <p className="mt-1 text-base text-muted">Colecionador na Jersey</p>
        </div>
        <dl className="flex gap-8 text-center">
          <div>
            <dt className="text-sm text-muted">Reputação</dt>
            <dd className="text-2xl font-semibold text-brand">{user.data?.reputationScore ?? "–"}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Camisas</dt>
            <dd className="text-2xl font-semibold text-graphite">{shirts.data?.length ?? "–"}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Para troca</dt>
            <dd className="text-2xl font-semibold text-graphite">{shirts.data ? forTrade : "–"}</dd>
          </div>
        </dl>
        {isMe && (
          <Link to="/acervo" className="font-medium text-brand">
            Gerenciar meu acervo
          </Link>
        )}
      </div>

      <div>
        <h2 className="mb-4 text-2xl font-semibold text-graphite">Acervo</h2>

        {shirts.isError && <ErrorBox>{errorMessage(shirts.error)}</ErrorBox>}
        {shirts.isPending && <p className="text-muted">Carregando…</p>}

        {shirts.data && shirts.data.length === 0 && (
          <p className="rounded-2xl border border-dashed border-line bg-card p-12 text-center text-lg text-muted">
            Nenhuma camisa no acervo ainda.
          </p>
        )}

        {shirts.data && shirts.data.length > 0 && (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {shirts.data.map((shirt) => (
              <li key={shirt.id}>
                <Link
                  to={`/camisas/${shirt.id}`}
                  className="group block overflow-hidden rounded-2xl border border-line bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-lg"
                >
                  <div className="relative">
                    <ShirtImage
                      photos={shirt.photos}
                      team={shirt.team}
                      season={shirt.season}
                      className="aspect-square"
                    />
                    {shirt.openToTrade && shirt.state === "FREE" && (
                      <span className="absolute right-3 top-3 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white shadow-sm">
                        ⇄ Troca
                      </span>
                    )}
                    {shirt.state === "RESERVED" && (
                      <span className="absolute right-3 top-3 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 shadow-sm">
                        Em negociação
                      </span>
                    )}
                  </div>
                  <div className="border-t border-line p-5">
                    <p className="text-lg font-semibold text-graphite group-hover:text-brand">
                      {shirt.team} {shirt.season}
                    </p>
                    <p className="text-sm text-muted">
                      Tamanho {shirt.size} · {shirt.condition}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
