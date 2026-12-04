import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useMe } from "./useMe";

// páginas que exigem login: sem login, vai para a tela de entrar e volta depois
export function RequireLogin({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();

  if (me.isPending) return <p className="text-muted">Carregando…</p>;
  if (!me.data) return <Navigate to="/entrar" state={{ from: location.pathname }} replace />;

  return children;
}
