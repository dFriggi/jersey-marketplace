import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ApiError, api, errorMessage } from "../api/client";
import type { Proposal, ShirtPage as ShirtPageData } from "../api/types";
import { useMe } from "../auth/useMe";
import { ShirtImage } from "../components/ShirtImage";
import { Button, Card, ErrorBox } from "../components/ui";
import { usePublicUser, UserName } from "../components/UserName";
import { label, SHIRT_EDITION_LABELS, SHIRT_KIND_LABELS } from "../lib/labels";
import { formatCents } from "../lib/money";

const OWNERSHIP_LABELS: Record<string, string> = {
  REGISTERED: "Cadastrou a camisa",
  PURCHASE: "Comprou",
  TRADE: "Recebeu numa troca",
  AUCTION: "Arrematou",
};

const LISTING_LABELS: Record<string, string> = {
  ACTIVE: "À venda",
  RESERVED: "Em negociação",
  CLOSED: "Vendida",
  WITHDRAWN: "Retirada",
};

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const formatDate = (iso: string) => dateFormat.format(new Date(iso));

// página pública da camisa: fotos, dados, dono, procedência e, se estiver à venda, a compra
export function ShirtPage() {
  const { id = "" } = useParams();
  const shirt = useQuery({
    queryKey: ["shirt", id],
    queryFn: () => api<ShirtPageData>(`/shirts/${id}`),
  });

  if (shirt.isPending) return <p className="text-muted">Carregando…</p>;
  if (shirt.isError) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorBox>{errorMessage(shirt.error)}</ErrorBox>
        <Link to="/" className="font-medium text-brand">
          Voltar para a vitrine
        </Link>
      </div>
    );
  }

  return <ShirtView shirt={shirt.data} />;
}

function ShirtView({ shirt }: { shirt: ShirtPageData }) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const activeListing = shirt.listings.find((listing) => listing.status === "ACTIVE");
  const owner = usePublicUser(shirt.ownerId);
  const photos = shirt.photos.length > 0 ? [shirt.photos[photoIndex] ?? shirt.photos[0]!] : [];

  return (
    <div className="flex flex-col gap-8">
      <nav className="text-sm text-muted">
        <Link to={activeListing ? "/" : "/trocas"} className="hover:text-brand">
          {activeListing ? "Vitrine" : "Trocas"}
        </Link>{" "}
        / {shirt.team} {shirt.season}
      </nav>

      <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr]">
        {/* galeria */}
        <div className="flex flex-col gap-3">
          <ShirtImage
            photos={photos}
            team={shirt.team}
            season={shirt.season}
            className="aspect-square rounded-3xl border border-line shadow-sm"
          />
          {shirt.photos.length > 1 && (
            <div className="flex gap-3">
              {shirt.photos.map((photo, index) => (
                <button
                  key={photo}
                  type="button"
                  onClick={() => setPhotoIndex(index)}
                  className={`overflow-hidden rounded-xl border-2 ${index === photoIndex ? "border-brand" : "border-line"}`}
                >
                  <img src={photo} alt="" className="h-20 w-20 bg-white object-contain p-1" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* dados e ações */}
        <div className="flex flex-col gap-6">
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-brand">
              {shirt.league} · {shirt.country}
            </p>
            <h1 className="mt-1 text-4xl font-semibold tracking-tight text-graphite">
              {shirt.team} {shirt.season}
            </h1>
            <div className="mt-4 flex flex-wrap gap-2">
              <Chip>{label(SHIRT_KIND_LABELS, shirt.kind)}</Chip>
              <Chip>Versão {label(SHIRT_EDITION_LABELS, shirt.edition).toLowerCase()}</Chip>
              <Chip>Tamanho {shirt.size}</Chip>
              <Chip>{shirt.condition}</Chip>
              {shirt.openToTrade && <Chip tone="brand">Aberta para troca</Chip>}
              {shirt.state === "RESERVED" && <Chip tone="warning">Em negociação</Chip>}
            </div>
          </div>

          {shirt.description && <p className="text-base leading-relaxed text-ink">{shirt.description}</p>}

          <Card className="flex items-center justify-between gap-4 p-5!">
            <div>
              <p className="text-sm text-muted">Dono</p>
              <UserName userId={shirt.ownerId} className="text-lg" />
            </div>
            {owner.data && (
              <div className="text-right">
                <p className="text-sm text-muted">Reputação</p>
                <p className="text-lg font-semibold text-graphite">{owner.data.reputationScore}</p>
              </div>
            )}
          </Card>

          <Actions shirt={shirt} priceCents={activeListing?.priceCents} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-xl font-semibold text-graphite">Procedência</h2>
          <ol className="flex flex-col gap-4 border-l-2 border-brand-soft pl-5">
            {shirt.ownerHistory.map((entry) => (
              <li key={`${entry.userId}-${entry.acquiredAt}`} className="relative">
                <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2 border-card bg-brand" />
                <p className="text-base">
                  <UserName userId={entry.userId} /> · {label(OWNERSHIP_LABELS, entry.via).toLowerCase()}
                </p>
                <p className="text-sm text-muted">{formatDate(entry.acquiredAt)}</p>
              </li>
            ))}
          </ol>
        </Card>

        <Card>
          <h2 className="mb-4 text-xl font-semibold text-graphite">Anúncios</h2>
          {shirt.listings.length === 0 ? (
            <p className="text-muted">Esta camisa nunca foi anunciada.</p>
          ) : (
            <ul className="divide-y divide-line">
              {shirt.listings.map((listing) => (
                <li key={listing.id} className="flex items-center justify-between py-3">
                  <div>
                    <p className="font-medium text-graphite">
                      {listing.priceCents !== undefined ? formatCents(listing.priceCents) : "Sem preço"}
                    </p>
                    <p className="text-sm text-muted">
                      {formatDate(listing.createdAt)}
                      {listing.closedAt && ` até ${formatDate(listing.closedAt)}`}
                    </p>
                  </div>
                  <Chip tone={listing.status === "ACTIVE" ? "brand" : "neutral"}>
                    {label(LISTING_LABELS, listing.status)}
                  </Chip>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

// o que a pessoa pode fazer com a camisa: comprar, propor troca ou, se for dela, ir para o acervo
function Actions({ shirt, priceCents }: { shirt: ShirtPageData; priceCents?: number }) {
  const me = useMe();
  const location = useLocation();
  const user = me.data;
  const isOwner = user?.id === shirt.ownerId;
  const forSale = priceCents !== undefined && shirt.state === "FREE";
  const forTrade = shirt.openToTrade && shirt.state === "FREE";

  if (isOwner) {
    return (
      <Card className="p-5!">
        <p className="text-base text-graphite">Esta camisa é sua.</p>
        <Link to="/acervo" className="mt-1 inline-block font-medium text-brand">
          Ver no meu acervo
        </Link>
      </Card>
    );
  }

  if (!forSale && !forTrade) {
    return (
      <Card className="p-5!">
        <p className="text-base text-muted">
          {shirt.state === "RESERVED"
            ? "Esta camisa está numa negociação agora."
            : "Esta camisa não está à venda nem aberta para troca."}
        </p>
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="flex flex-col gap-3 p-5!">
        {forSale && <p className="text-3xl font-semibold text-brand">{formatCents(priceCents)}</p>}
        <p className="text-base text-muted">Entre na sua conta para comprar ou propor uma troca.</p>
        <Link
          to="/entrar"
          state={{ from: location.pathname }}
          className="flex h-12 items-center justify-center rounded-xl bg-brand text-base font-semibold text-white hover:bg-brand-dark"
        >
          Entrar
        </Link>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {forSale && <BuyBox shirt={shirt} priceCents={priceCents} />}
      {forTrade && (
        <Link
          to={`/propostas?trocar=${shirt.id}`}
          className="flex h-12 items-center justify-center rounded-xl border border-brand bg-card text-base font-semibold text-brand hover:bg-brand-soft"
        >
          Propor troca
        </Link>
      )}
    </div>
  );
}

// a compra: a proposta reserva o valor na carteira até o vendedor responder
function BuyBox({ shirt, priceCents }: { shirt: ShirtPageData; priceCents: number }) {
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();

  const buy = useMutation({
    mutationFn: () =>
      api<Proposal>("/proposals", {
        method: "POST",
        body: { type: "PURCHASE", shirtId: shirt.id, amountCents: priceCents },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["proposals"] });
    },
  });

  if (buy.isSuccess) {
    return (
      <Card className="flex flex-col gap-2 border-success/30! bg-success-soft! p-5!">
        <p className="text-lg font-semibold text-success">Proposta de compra enviada</p>
        <p className="text-base text-ink">
          {formatCents(priceCents)} ficaram reservados na sua carteira. Se o vendedor recusar ou não responder em 3
          dias, o valor volta para o seu saldo.
        </p>
        <Link to="/propostas?caixa=enviadas" className="font-medium text-brand">
          Acompanhar em Propostas
        </Link>
      </Card>
    );
  }

  const insufficient = buy.error instanceof ApiError && buy.error.code === "insufficient_balance";

  return (
    <Card className="flex flex-col gap-4 p-5!">
      <div>
        <p className="text-sm text-muted">Preço, com frete incluso</p>
        <p className="text-4xl font-semibold text-brand">{formatCents(priceCents)}</p>
      </div>

      {confirming ? (
        <div className="flex flex-col gap-3 rounded-xl bg-brand-mist p-4">
          <p className="text-base text-ink">
            Ao confirmar, <strong>{formatCents(priceCents)}</strong> ficam reservados na sua carteira. O vendedor tem 3
            dias para aceitar. Se ele recusar, o valor volta para você.
          </p>
          {buy.isError && (
            <ErrorBox>
              {errorMessage(buy.error)}
              {insufficient && (
                <>
                  {" "}
                  <Link to="/carteira" className="font-semibold underline">
                    Depositar na carteira
                  </Link>
                </>
              )}
            </ErrorBox>
          )}
          <div className="flex gap-3">
            <Button className="flex-1" onClick={() => buy.mutate()} disabled={buy.isPending}>
              {buy.isPending ? "Enviando…" : "Confirmar compra"}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={buy.isPending}>
              Voltar
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setConfirming(true)}>Comprar</Button>
      )}

      <p className="flex items-center gap-2 text-sm text-muted">
        <span aria-hidden>🔒</span> O dinheiro só vai para o vendedor quando você confirmar que recebeu.
      </p>
    </Card>
  );
}

function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "brand" | "warning" }) {
  const tones = {
    neutral: "bg-surface text-graphite",
    brand: "bg-brand-soft text-brand-dark",
    warning: "bg-amber-100 text-amber-800",
  };

  return <span className={`rounded-full px-3 py-1 text-sm font-medium ${tones[tone]}`}>{children}</span>;
}
