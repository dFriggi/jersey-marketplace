import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, errorMessage } from "../api/client";
import type { Page, StatementEntry, WalletBalance } from "../api/types";
import { Button, Card, ErrorBox, TextField } from "../components/ui";
import { formatCents, parseReais } from "../lib/money";

const PAGE_SIZE = 15;
const QUICK_AMOUNTS = [5000, 10000, 20000, 50000];

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

// o que cada linha do extrato quer dizer, conforme o tipo e a parte do saldo que ela mexe
function describe(entry: StatementEntry): string {
  const held = entry.balance === "held";
  switch (entry.type) {
    case "DEPOSIT":
      return "Depósito por Pix";
    case "HOLD":
      return held ? "Valor reservado para uma proposta" : "Saiu do disponível para a reserva";
    case "RELEASE":
      return held ? "Reserva liberada" : "Reserva devolvida ao disponível";
    case "TO_ESCROW":
      return "Proposta aceita: valor guardado até a entrega";
    case "SETTLE":
      return "Venda recebida";
    case "REFUND":
      return "Devolução de negócio cancelado";
  }
}

// carteira: saldo disponível e reservado, depósito por Pix simulado e extrato
export function WalletPage() {
  const [page, setPage] = useState(1);

  const balance = useQuery({ queryKey: ["wallet"], queryFn: () => api<WalletBalance>("/wallet") });
  const entries = useQuery({
    queryKey: ["wallet", "entries", page],
    queryFn: () => api<Page<StatementEntry>>(`/wallet/entries?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });

  const totalPages = entries.data ? Math.max(1, Math.ceil(entries.data.total / PAGE_SIZE)) : 1;

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight text-graphite">Carteira</h1>
        <p className="mt-1 text-lg text-muted">O seu saldo na Jersey e tudo que entrou e saiu.</p>
      </div>

      {balance.isError && <ErrorBox>{errorMessage(balance.error)}</ErrorBox>}

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr_1.2fr]">
        <div className="rounded-3xl bg-gradient-to-br from-brand-dark via-brand to-[#5b95f5] p-8 text-white shadow-lg">
          <p className="text-sm font-semibold uppercase tracking-widest text-white/70">Disponível</p>
          <p className="mt-2 text-4xl font-semibold tracking-tight">
            {balance.data ? formatCents(balance.data.availableCents) : "…"}
          </p>
          <p className="mt-3 text-sm text-white/80">Pode ser usado em novas compras.</p>
        </div>

        <Card>
          <p className="text-sm font-semibold uppercase tracking-widest text-muted">Reservado</p>
          <p className="mt-2 text-4xl font-semibold tracking-tight text-graphite">
            {balance.data ? formatCents(balance.data.heldCents) : "…"}
          </p>
          <p className="mt-3 text-sm text-muted">
            Preso em propostas esperando resposta. Volta para o disponível se a proposta for recusada.
          </p>
        </Card>

        <DepositCard />
      </div>

      <Card className="p-0!">
        <div className="flex items-center justify-between border-b border-line px-8 py-5">
          <h2 className="text-xl font-semibold text-graphite">Extrato</h2>
          <p className="text-sm text-muted">Cada movimento é registrado em partidas dobradas</p>
        </div>

        {entries.isError && (
          <div className="p-8">
            <ErrorBox>{errorMessage(entries.error)}</ErrorBox>
          </div>
        )}
        {entries.isPending && <p className="p-8 text-muted">Carregando…</p>}
        {entries.data && entries.data.docs.length === 0 && (
          <p className="p-8 text-center text-muted">Nenhuma movimentação ainda. Faça um depósito para começar.</p>
        )}

        {entries.data && entries.data.docs.length > 0 && (
          <ul className="divide-y divide-line">
            {entries.data.docs.map((entry) => (
              <li key={entry.id} className="flex items-center gap-4 px-8 py-4">
                <span
                  aria-hidden
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-semibold ${
                    entry.amountCents > 0 ? "bg-success-soft text-success" : "bg-danger-soft text-danger"
                  }`}
                >
                  {entry.amountCents > 0 ? "↓" : "↑"}
                </span>
                <div className="flex-1">
                  <p className="font-medium text-graphite">{describe(entry)}</p>
                  <p className="text-sm text-muted">
                    {dateFormat.format(new Date(entry.createdAt))} ·{" "}
                    {entry.balance === "held" ? "saldo reservado" : "saldo disponível"}
                    {entry.dealId && (
                      <>
                        {" · "}
                        <Link to={`/negocios/${entry.dealId}`} className="text-brand hover:underline">
                          ver negócio
                        </Link>
                      </>
                    )}
                    {!entry.dealId && entry.proposalId && (
                      <>
                        {" · "}
                        <Link to="/propostas" className="text-brand hover:underline">
                          ver propostas
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                <p
                  className={`text-lg font-semibold tabular-nums ${entry.amountCents > 0 ? "text-success" : "text-danger"}`}
                >
                  {entry.amountCents > 0 ? "+" : "−"} {formatCents(Math.abs(entry.amountCents))}
                </p>
              </li>
            ))}
          </ul>
        )}

        {entries.data && totalPages > 1 && (
          <div className="flex items-center justify-center gap-4 border-t border-line px-8 py-4">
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
      </Card>
    </section>
  );
}

// depósito por Pix simulado: escolhe o valor, "paga" o QR code e o valor entra no saldo
function DepositCard() {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string>();
  const [pendingCents, setPendingCents] = useState<number | null>(null);

  const deposit = useMutation({
    mutationFn: (amountCents: number) => api("/wallet/deposits", { method: "POST", body: { amountCents } }),
    onSuccess: () => {
      setPendingCents(null);
      setAmount("");
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
  });

  function generatePix(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseReais(amount);
    if (cents === null || cents <= 0) {
      setError("Informe um valor, por exemplo 100 ou 49,90");
      return;
    }
    setError(undefined);
    deposit.reset();
    setPendingCents(cents);
  }

  if (pendingCents !== null) {
    return (
      <Card className="flex flex-col items-center gap-4 text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-muted">Pague com Pix</p>
        <FakeQrCode seed={pendingCents} />
        <p className="text-2xl font-semibold text-graphite">{formatCents(pendingCents)}</p>
        <p className="text-xs text-muted">Simulação: nenhum pagamento de verdade é feito.</p>
        {deposit.isError && <ErrorBox>{errorMessage(deposit.error)}</ErrorBox>}
        <div className="flex w-full gap-3">
          <Button className="flex-1" onClick={() => deposit.mutate(pendingCents)} disabled={deposit.isPending}>
            {deposit.isPending ? "Confirmando…" : "Já paguei"}
          </Button>
          <Button variant="secondary" onClick={() => setPendingCents(null)} disabled={deposit.isPending}>
            Voltar
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <p className="text-sm font-semibold uppercase tracking-widest text-muted">Depositar</p>
      <form onSubmit={generatePix} className="mt-3 flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {QUICK_AMOUNTS.map((cents) => (
            <button
              key={cents}
              type="button"
              onClick={() => setAmount(String(cents / 100))}
              className="rounded-full border border-line px-4 py-1.5 text-sm font-medium text-graphite hover:border-brand hover:text-brand"
            >
              {formatCents(cents)}
            </button>
          ))}
        </div>
        <TextField
          label="Valor (R$)"
          inputMode="decimal"
          placeholder="100,00"
          value={amount}
          error={error}
          onChange={(event) => setAmount(event.target.value)}
        />
        <Button type="submit">Gerar Pix</Button>
        {deposit.isSuccess && <p className="text-sm font-medium text-success">Depósito confirmado.</p>}
      </form>
    </Card>
  );
}

// um QR code de mentira, só para a simulação parecer um Pix; os quadrados mudam com o valor
function FakeQrCode({ seed }: { seed: number }) {
  const size = 21;
  let state = seed % 2147483647 || 1;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  const isFinder = (x: number, y: number) => (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
  const finderCell = (x: number, y: number) => {
    const cx = x >= size - 7 ? x - (size - 7) : x;
    const cy = y >= size - 7 ? y - (size - 7) : y;
    const ring = Math.max(Math.abs(cx - 3), Math.abs(cy - 3));
    return ring !== 2;
  };

  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const filled = isFinder(x, y) ? finderCell(x, y) : random() > 0.5;
      if (filled) cells.push({ x, y });
    }
  }

  return (
    <svg
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      className="h-40 w-40 rounded-xl bg-white"
      aria-label="QR code do Pix"
    >
      {cells.map(({ x, y }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#2a2a2a" />
      ))}
    </svg>
  );
}
