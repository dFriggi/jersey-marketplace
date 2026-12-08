import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../api/client";
import type { User } from "../api/types";

export const ME_KEY = ["me"] as const;

// quem está logado, ou null; o servidor responde 401 quando não há login
async function fetchMe(): Promise<User | null> {
  try {
    return await api<User>("/users/me");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 60_000 });
}
