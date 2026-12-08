// nomes em português do que a API devolve em códigos

export const SHIRT_KIND_LABELS: Record<string, string> = {
  HOME: "Titular",
  AWAY: "Reserva",
  THIRD: "Terceira",
  GOALKEEPER: "Goleiro",
  TRAINING: "Treino",
};

export const SHIRT_EDITION_LABELS: Record<string, string> = {
  PLAYER: "Jogador",
  FAN: "Torcedor",
};

export const label = (labels: Record<string, string>, code: string) => labels[code] ?? code;
