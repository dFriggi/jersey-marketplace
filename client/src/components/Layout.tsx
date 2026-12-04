import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { api } from "../api/client";
import { ME_KEY, useMe } from "../auth/useMe";

const navLink = ({ isActive }: { isActive: boolean }) =>
  `text-base font-medium transition-colors ${isActive ? "text-brand" : "text-graphite hover:text-brand"}`;

// moldura de todas as páginas: cabeçalho com a navegação e quem está logado
export function Layout() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const logout = useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST" }),
    onSuccess: () => {
      queryClient.setQueryData(ME_KEY, null);
      navigate("/");
    },
  });

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-6">
          <Link to="/" className="flex items-center gap-3" aria-label="Jersey, ir para a vitrine">
            <img src="/jersey-mark.png" alt="" className="h-10 w-auto" />
            <span className="text-3xl font-semibold tracking-tight text-graphite">Jersey</span>
          </Link>

          <nav className="flex items-center gap-8">
            <NavLink to="/" end className={navLink}>
              Vitrine
            </NavLink>

            {me.data ? (
              <>
                <span className="text-base text-muted">Olá, {me.data.name}</span>
                <button
                  type="button"
                  className="text-base font-medium text-graphite hover:text-brand"
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                >
                  Sair
                </button>
              </>
            ) : (
              <>
                <NavLink to="/entrar" className={navLink}>
                  Entrar
                </NavLink>
                <NavLink to="/cadastro" className={navLink}>
                  Criar conta
                </NavLink>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">
        <Outlet />
      </main>
    </div>
  );
}
