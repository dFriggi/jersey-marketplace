import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api/client";
import type { PublicUser } from "../api/types";

// o perfil público de alguém (nome e reputação), guardado em cache por pessoa
export function usePublicUser(userId: string) {
  return useQuery({
    queryKey: ["user", userId],
    queryFn: () => api<PublicUser>(`/users/${userId}`),
    staleTime: 5 * 60_000,
  });
}

// o nome de uma pessoa, com link para o perfil dela (sem link quando já está dentro de outro link)
export function UserName({
  userId,
  className = "",
  link = true,
}: {
  userId: string;
  className?: string;
  link?: boolean;
}) {
  const user = usePublicUser(userId);
  const name = user.data?.name ?? "…";

  if (!link) return <span className={`font-medium text-graphite ${className}`}>{name}</span>;

  return (
    <Link to={`/usuarios/${userId}`} className={`font-medium text-graphite hover:text-brand ${className}`}>
      {name}
    </Link>
  );
}
