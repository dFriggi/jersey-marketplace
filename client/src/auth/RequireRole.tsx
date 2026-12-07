import type { ReactNode } from "react";
import type { UserRole } from "../api/types";
import { NotFoundPage } from "../pages/NotFoundPage";
import { RequireLogin } from "./RequireLogin";
import { useMe } from "./useMe";

// páginas só de um papel (a mediação): para quem não tem, a página não existe
export function RequireRole({ role, children }: { role: UserRole; children: ReactNode }) {
  const me = useMe();

  return <RequireLogin>{me.data?.roles.includes(role) ? children : <NotFoundPage />}</RequireLogin>;
}
