// cores de cada time para desenhar a camisa quando ela não tem foto. Só as cores e o padrão, sem escudos nem marcas

export type ShirtPattern = "solid" | "vertical" | "horizontal" | "sash";

export interface TeamColors {
  base: string; // a cor do corpo da camisa
  accent: string; // listras, faixa, gola e punhos
  third?: string; // uma terceira cor nas listras
  pattern: ShirtPattern;
}

const TEAMS: Record<string, TeamColors> = {
  flamengo: { base: "#c8102e", accent: "#111111", pattern: "horizontal" },
  fluminense: { base: "#7a1f3d", accent: "#0f7a3a", third: "#ffffff", pattern: "vertical" },
  vasco: { base: "#111111", accent: "#ffffff", pattern: "sash" },
  botafogo: { base: "#111111", accent: "#ffffff", pattern: "vertical" },
  "atletico mineiro": { base: "#111111", accent: "#ffffff", pattern: "vertical" },
  cruzeiro: { base: "#1d4fb3", accent: "#ffffff", pattern: "solid" },
  corinthians: { base: "#ffffff", accent: "#111111", pattern: "solid" },
  palmeiras: { base: "#0b6b3a", accent: "#ffffff", pattern: "solid" },
  "sao paulo": { base: "#ffffff", accent: "#c8102e", third: "#111111", pattern: "horizontal" },
  santos: { base: "#ffffff", accent: "#111111", pattern: "solid" },
  gremio: { base: "#1c8fd1", accent: "#111111", third: "#ffffff", pattern: "vertical" },
  internacional: { base: "#d0021b", accent: "#ffffff", pattern: "solid" },
  bahia: { base: "#ffffff", accent: "#0050a0", third: "#d0021b", pattern: "horizontal" },
  sport: { base: "#c8102e", accent: "#111111", pattern: "horizontal" },
  "athletico paranaense": { base: "#c8102e", accent: "#111111", pattern: "horizontal" },
  fortaleza: { base: "#1d4fb3", accent: "#d0021b", third: "#ffffff", pattern: "horizontal" },
  brasil: { base: "#f7d117", accent: "#0b8a3b", pattern: "solid" },
  argentina: { base: "#8ac6ef", accent: "#ffffff", pattern: "vertical" },
};

const FALLBACK: TeamColors = { base: "#1360e4", accent: "#ffffff", pattern: "solid" };

// "São Paulo", "sao paulo" e " SÃO PAULO " dão no mesmo time
export function normalizeTeam(team: string): string {
  return team.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

export function teamColors(team: string): TeamColors {
  return TEAMS[normalizeTeam(team)] ?? FALLBACK;
}
