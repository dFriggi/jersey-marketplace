export const USER_ROLES = ["USER", "MEDIATOR"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const INITIAL_REPUTATION = 100;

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

// endereço de entrega; o CEP fica só com os 8 dígitos
export interface Address {
  zipCode: string;
  street: string;
  number: string;
  complement?: string;
  district: string;
  city: string;
  state: BrazilianState;
}

// user como resto do sistema enxerga
export interface User {
  id: string;
  name: string;
  email: string;
  roles: UserRole[];
  reputationScore: number;
  address: Address;
  createdAt: Date;
}
