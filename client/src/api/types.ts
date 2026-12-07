// formatos que a API devolve; datas chegam como texto (ISO)

export const BRAZILIAN_STATES = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;
export type BrazilianState = (typeof BRAZILIAN_STATES)[number];

// endereço de entrega; o CEP vai com os 8 dígitos
export interface Address {
  zipCode: string;
  street: string;
  number: string;
  complement?: string;
  district: string;
  city: string;
  state: BrazilianState;
}

export type UserRole = "USER" | "MEDIATOR";

// quem está logado (GET /users/me)
export interface User {
  id: string;
  name: string;
  email: string;
  reputationScore: number;
  roles: UserRole[];
  address: Address;
}

export interface Page<T> {
  docs: T[];
  total: number;
  page: number;
  size: number;
}

export interface ShowcaseItem {
  id: string;
  shirtId: string;
  sellerId: string;
  priceCents: number;
  team: string;
  season: string;
  size: string;
  condition: string;
  photos: string[];
  createdAt: string;
}
