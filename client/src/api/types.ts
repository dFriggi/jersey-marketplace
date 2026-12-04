// formatos que a API devolve; datas chegam como texto (ISO)

export interface User {
  id: string;
  name: string;
  email: string;
  reputationScore: number;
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
