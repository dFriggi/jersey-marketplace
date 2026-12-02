import type { HoldReasonType, HoldStatus } from "./hold.model";
import type { LedgerEntryType } from "./ledger-entry.model";

// a carteira como o wallet enxerga
export interface Account {
  id: string;
  userId: string;
  availableCents: number;
  heldCents: number;
  version: number;
}

// a retenção como o wallet enxerga
export interface Hold {
  id: string;
  userId: string;
  amountCents: number;
  reason: { type: HoldReasonType; refId: string };
  status: HoldStatus;
  dealId?: string;
  beneficiaryId?: string;
  version: number;
}

// uma linha do lançamento: negativo sai da conta, positivo entra
export interface LedgerLine {
  account: string;
  amountCents: number;
}

// um lançamento em partidas dobradas: as linhas somam zero
export interface Journal {
  type: LedgerEntryType;
  lines: LedgerLine[];
}

// uma linha gravada no ledger, como o wallet enxerga
export interface LedgerEntry {
  id: string;
  journalId: string;
  account: string;
  amountCents: number;
  type: LedgerEntryType;
  refs: LedgerRefs;
  createdAt: Date;
}

// a que o lançamento se refere, com ids em texto
export interface LedgerRefs {
  holdId?: string;
  proposalId?: string;
  dealId?: string;
}

// o saldo como a rota devolve; sem carteira, tudo zero
export interface WalletBalance {
  availableCents: number;
  heldCents: number;
}

// uma linha do extrato do usuário: de qual parte do saldo ela é e quanto entrou ou saiu
export interface StatementEntry {
  id: string;
  type: LedgerEntryType;
  balance: "available" | "held";
  amountCents: number;
  holdId?: string;
  proposalId?: string;
  dealId?: string;
  createdAt: Date;
}
