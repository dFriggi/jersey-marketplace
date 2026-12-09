import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { api, errorMessage } from "../api/client";
import type { NewShirt, ShirtKind, ShirtPage, ShirtSummary } from "../api/types";
import { useMe } from "../auth/useMe";
import { ShirtImage } from "../components/ShirtImage";
import { Button, Card, ErrorBox, SelectField, TextField } from "../components/ui";
import { label, SHIRT_EDITION_LABELS, SHIRT_KIND_LABELS } from "../lib/labels";
import { formatCents, parseReais } from "../lib/money";

const SIZES = ["PP", "P", "M", "G", "GG", "XG", "XGG", "Infantil"] as const;
const CONDITIONS = ["Nova com etiqueta", "Nova sem etiqueta", "Seminova", "Usada", "Com defeito"] as const;
const KINDS = Object.keys(SHIRT_KIND_LABELS) as ShirtKind[];

// a lista de camisas do acervo e a página de cada uma (que diz se ela está anunciada)
const collectionKey = (userId: string) => ["collection", userId];

// meu acervo: cadastrar camisas, anunciar, retirar o anúncio e abrir para troca
export function CollectionPage() {
  const me = useMe();
  const userId = me.data?.id ?? "";
  const [creating, setCreating] = useState(false);

  const shirts = useQuery({
    queryKey: collectionKey(userId),
    queryFn: () => api<ShirtSummary[]>(`/users/${userId}/shirts`),
    enabled: userId !== "",
  });

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-graphite">Meu acervo</h1>
          <p className="mt-1 text-lg text-muted">
            {shirts.data ? `${shirts.data.length} camisa${shirts.data.length === 1 ? "" : "s"}` : "Suas camisas"}.
            Anuncie para vender ou abra para troca.
          </p>
        </div>
        {!creating && <Button onClick={() => setCreating(true)}>+ Cadastrar camisa</Button>}
      </div>

      {creating && <NewShirtForm userId={userId} onClose={() => setCreating(false)} />}

      {shirts.isError && <ErrorBox>{errorMessage(shirts.error)}</ErrorBox>}
      {shirts.isPending && <p className="text-muted">Carregando…</p>}

      {shirts.data && shirts.data.length === 0 && !creating && (
        <div className="rounded-2xl border border-dashed border-line bg-card p-12 text-center">
          <p className="text-lg text-muted">Seu acervo está vazio.</p>
          <Button className="mt-4" onClick={() => setCreating(true)}>
            Cadastrar a primeira camisa
          </Button>
        </div>
      )}

      {shirts.data && shirts.data.length > 0 && (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shirts.data.map((shirt) => (
            <li key={shirt.id}>
              <CollectionCard shirt={shirt} userId={userId} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// uma camisa do acervo com as ações do dono
function CollectionCard({ shirt, userId }: { shirt: ShirtSummary; userId: string }) {
  const queryClient = useQueryClient();
  const [price, setPrice] = useState("");
  const [priceError, setPriceError] = useState<string>();
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  const page = useQuery({
    queryKey: ["shirt", shirt.id],
    queryFn: () => api<ShirtPage>(`/shirts/${shirt.id}`),
  });
  const activeListing = page.data?.listings.find((listing) => listing.status === "ACTIVE");
  const reserved = shirt.state === "RESERVED";

  // depois de qualquer ação, a camisa, o acervo e as vitrines mudam
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["shirt", shirt.id] });
    void queryClient.invalidateQueries({ queryKey: collectionKey(userId) });
    void queryClient.invalidateQueries({ queryKey: ["listings"] });
    void queryClient.invalidateQueries({ queryKey: ["trade-showcase"] });
  };

  const list = useMutation({
    mutationFn: (priceCents: number) => api("/listings", { method: "POST", body: { shirtId: shirt.id, priceCents } }),
    onSuccess: () => {
      setPrice("");
      refresh();
    },
  });

  const withdraw = useMutation({
    mutationFn: (listingId: string) => api(`/listings/${listingId}/withdraw`, { method: "PATCH" }),
    onSuccess: () => {
      setConfirmWithdraw(false);
      refresh();
    },
  });

  const toggleTrade = useMutation({
    mutationFn: (openToTrade: boolean) =>
      api(`/shirts/${shirt.id}/open-to-trade`, { method: "PATCH", body: { openToTrade } }),
    onSuccess: refresh,
  });

  function submitListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const priceCents = parseReais(price);
    if (priceCents === null || priceCents <= 0) {
      setPriceError("Informe um preço, por exemplo 350 ou 349,90");
      return;
    }
    setPriceError(undefined);
    list.mutate(priceCents);
  }

  const error = list.error ?? withdraw.error ?? toggleTrade.error;

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
      <Link to={`/camisas/${shirt.id}`} className="relative block">
        <ShirtImage photos={shirt.photos} team={shirt.team} season={shirt.season} className="aspect-[4/3]" />
        <span className="absolute left-3 top-3">
          {reserved ? (
            <Badge tone="warning">Em negociação</Badge>
          ) : activeListing ? (
            <Badge tone="brand">À venda · {formatCents(activeListing.priceCents ?? 0)}</Badge>
          ) : (
            <Badge tone="neutral">No acervo</Badge>
          )}
        </span>
      </Link>

      <div className="flex flex-1 flex-col gap-4 border-t border-line p-5">
        <div>
          <Link to={`/camisas/${shirt.id}`} className="text-lg font-semibold text-graphite hover:text-brand">
            {shirt.team} {shirt.season}
          </Link>
          <p className="text-sm text-muted">
            Tamanho {shirt.size} · {shirt.condition}
          </p>
        </div>

        {/* troca */}
        <label className={`flex items-center justify-between gap-3 ${reserved ? "opacity-50" : "cursor-pointer"}`}>
          <span className="text-sm font-medium text-graphite">Aberta para troca</span>
          <input
            type="checkbox"
            className="peer sr-only"
            checked={shirt.openToTrade}
            disabled={reserved || toggleTrade.isPending}
            onChange={(event) => toggleTrade.mutate(event.target.checked)}
          />
          <span
            aria-hidden
            className="relative h-6 w-11 rounded-full bg-line transition-colors after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-brand peer-checked:after:translate-x-5"
          />
        </label>

        {/* venda */}
        <div className="mt-auto">
          {reserved && <p className="text-sm text-muted">Esta camisa está num negócio em andamento.</p>}

          {!reserved && activeListing && !confirmWithdraw && (
            <Button variant="secondary" className="w-full" onClick={() => setConfirmWithdraw(true)}>
              Retirar anúncio
            </Button>
          )}

          {!reserved && activeListing && confirmWithdraw && (
            <div className="flex flex-col gap-2 rounded-xl bg-brand-mist p-3">
              <p className="text-sm text-ink">Retirar o anúncio? A camisa sai da vitrine.</p>
              <div className="flex gap-2">
                <Button
                  className="h-10 flex-1"
                  onClick={() => withdraw.mutate(activeListing.id)}
                  disabled={withdraw.isPending}
                >
                  Retirar
                </Button>
                <Button variant="secondary" className="h-10" onClick={() => setConfirmWithdraw(false)}>
                  Voltar
                </Button>
              </div>
            </div>
          )}

          {!reserved && !activeListing && page.isSuccess && (
            <form onSubmit={submitListing} className="flex flex-col gap-3">
              <TextField
                label="Preço (R$)"
                inputMode="decimal"
                placeholder="350,00"
                value={price}
                error={priceError}
                onChange={(event) => setPrice(event.target.value)}
              />
              <Button type="submit" className="w-full" disabled={list.isPending}>
                {list.isPending ? "Anunciando…" : "Anunciar"}
              </Button>
            </form>
          )}
        </div>

        {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      </div>
    </article>
  );
}

const EMPTY_SHIRT = {
  team: "",
  country: "Brasil",
  league: "Brasileirão",
  season: "",
  kind: "HOME",
  edition: "FAN",
  size: "",
  condition: "",
  description: "",
  photo: "",
  openToTrade: false,
};
type ShirtForm = typeof EMPTY_SHIRT;
type ShirtErrors = Partial<Record<keyof ShirtForm, string>>;

function validateShirt(form: ShirtForm): ShirtErrors {
  const errors: ShirtErrors = {};
  if (!form.team.trim()) errors.team = "Informe o time";
  if (!form.country.trim()) errors.country = "Informe o país";
  if (!form.league.trim()) errors.league = "Informe a liga";
  if (!form.season.trim()) errors.season = "Informe a temporada, por exemplo 2005";
  if (!form.size) errors.size = "Escolha o tamanho";
  if (!form.condition) errors.condition = "Escolha o estado";
  if (form.photo.trim() && !/^https?:\/\/\S+$/.test(form.photo.trim()))
    errors.photo = "Use um link que comece com http";
  return errors;
}

// cadastro de camisa no acervo
function NewShirtForm({ userId, onClose }: { userId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ShirtForm>(EMPTY_SHIRT);
  const [touched, setTouched] = useState(false);
  const errors = touched ? validateShirt(form) : {};

  const field = (key: Exclude<keyof ShirtForm, "openToTrade">) => ({
    value: form[key],
    error: errors[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
  });

  const create = useMutation({
    mutationFn: () => {
      const body: NewShirt = {
        team: form.team.trim(),
        country: form.country.trim(),
        league: form.league.trim(),
        season: form.season.trim(),
        kind: form.kind as NewShirt["kind"],
        edition: form.edition as NewShirt["edition"],
        size: form.size,
        condition: form.condition,
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        photos: form.photo.trim() ? [form.photo.trim()] : [],
        openToTrade: form.openToTrade,
      };
      return api<ShirtSummary>("/shirts", { method: "POST", body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: collectionKey(userId) });
      void queryClient.invalidateQueries({ queryKey: ["trade-showcase"] });
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (Object.keys(validateShirt(form)).length > 0) return;
    create.mutate();
  }

  return (
    <Card>
      <h2 className="mb-6 text-2xl font-semibold text-graphite">Cadastrar camisa</h2>
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <div className="grid gap-5 sm:grid-cols-3">
          <TextField label="Time" placeholder="Ex.: São Paulo" maxLength={60} {...field("team")} />
          <TextField label="Temporada" placeholder="Ex.: 2005" maxLength={20} {...field("season")} />
          <TextField label="País" maxLength={60} {...field("country")} />
          <TextField label="Liga" maxLength={60} {...field("league")} />
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium text-graphite">Tipo</span>
            <select
              className="h-12 rounded-xl border border-line bg-card px-4 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft"
              value={form.kind}
              onChange={(event) => setForm({ ...form, kind: event.target.value })}
            >
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {label(SHIRT_KIND_LABELS, kind)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium text-graphite">Versão</span>
            <select
              className="h-12 rounded-xl border border-line bg-card px-4 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft"
              value={form.edition}
              onChange={(event) => setForm({ ...form, edition: event.target.value })}
            >
              {Object.keys(SHIRT_EDITION_LABELS).map((edition) => (
                <option key={edition} value={edition}>
                  {label(SHIRT_EDITION_LABELS, edition)}
                </option>
              ))}
            </select>
          </label>
          <SelectField label="Tamanho" options={SIZES} {...field("size")} />
          <SelectField label="Estado" options={CONDITIONS} {...field("condition")} />
          <TextField label="Foto (link, opcional)" placeholder="https://…" {...field("photo")} />
        </div>

        <TextField
          label="Descrição (opcional)"
          placeholder="Ex.: patch da Libertadores, número 10 nas costas"
          maxLength={500}
          {...field("description")}
        />

        <label className="flex items-center gap-3 text-base text-graphite">
          <input
            type="checkbox"
            className="h-5 w-5 accent-brand"
            checked={form.openToTrade}
            onChange={(event) => setForm({ ...form, openToTrade: event.target.checked })}
          />
          Aberta para troca
        </label>

        <p className="text-sm text-muted">Sem foto, a camisa aparece desenhada nas cores do time.</p>

        {create.isError && <ErrorBox>{errorMessage(create.error)}</ErrorBox>}

        <div className="flex gap-3">
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Cadastrando…" : "Cadastrar"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Badge({ children, tone }: { children: ReactNode; tone: "neutral" | "brand" | "warning" }) {
  const tones = {
    neutral: "bg-card/90 text-graphite",
    brand: "bg-brand text-white",
    warning: "bg-amber-100 text-amber-800",
  };
  return <span className={`rounded-full px-3 py-1 text-xs font-semibold shadow-sm ${tones[tone]}`}>{children}</span>;
}
