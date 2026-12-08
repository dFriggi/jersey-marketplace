const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

// 35000 -> "R$ 350,00"
export function formatCents(cents: number): string {
  return brl.format(cents / 100);
}

// "1.234,50", "350,5" ou "350.50" -> centavos; null quando o texto não é um valor válido
export function parseReais(text: string): number | null {
  const trimmed = text.trim();
  // com vírgula, o ponto é separador de milhar; sem vírgula, o ponto é o decimal
  const normalized = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;

  return Math.round(Number(normalized) * 100);
}
