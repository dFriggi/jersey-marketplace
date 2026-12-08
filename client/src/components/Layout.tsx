import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { api } from "../api/client";
import { ME_KEY, useMe } from "../auth/useMe";

const tab = ({ isActive }: { isActive: boolean }) =>
  `-mb-px border-b-2 px-1 pb-3 text-base font-medium transition-colors ${
    isActive ? "border-brand text-brand" : "border-transparent text-graphite hover:text-brand"
  }`;

const topLink = ({ isActive }: { isActive: boolean }) =>
  `text-base font-medium transition-colors ${isActive ? "text-brand" : "text-graphite hover:text-brand"}`;

// moldura de todas as páginas: marca e conta em cima, navegação em abas embaixo
export function Layout() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const logout = useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST" }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
      navigate("/");
    },
  });

  const user = me.data;
  const isMediator = user?.roles.includes("MEDIATOR") ?? false;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-card/90 shadow-sm backdrop-blur">
        <div className="brand-stripe h-1" />
        <div className="mx-auto flex max-w-6xl flex-col px-6">
          <div className="flex h-20 items-center justify-between">
            <Link to="/" className="flex items-center gap-3" aria-label="Jersey, ir para a vitrine">
              <img src="/jersey-mark.png" alt="" className="h-10 w-auto" />
              <span className="text-3xl font-semibold tracking-tight text-graphite">Jersey</span>
            </Link>

            {user ? (
              <div className="flex items-center gap-6">
                <Link
                  to={`/usuarios/${user.id}`}
                  className="group text-right leading-tight"
                  title="Ver o meu perfil público"
                >
                  <p className="text-base font-medium text-graphite group-hover:text-brand">{user.name}</p>
                  <p className="text-sm text-muted">Reputação {user.reputationScore}</p>
                </Link>
                <button
                  type="button"
                  className="text-base font-medium text-muted hover:text-brand"
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                >
                  Sair
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-6">
                <NavLink to="/entrar" className={topLink}>
                  Entrar
                </NavLink>
                <Link
                  to="/cadastro"
                  className="rounded-xl bg-brand px-5 py-2.5 text-base font-semibold text-white shadow-sm hover:bg-brand-dark"
                >
                  Criar conta
                </Link>
              </div>
            )}
          </div>

          <nav className="flex flex-wrap gap-x-8" aria-label="Seções do site">
            <NavLink to="/" end className={tab}>
              Vitrine
            </NavLink>
            <NavLink to="/trocas" className={tab}>
              Trocas
            </NavLink>
            {user && (
              <>
                <NavLink to="/acervo" className={tab}>
                  Meu acervo
                </NavLink>
                <NavLink to="/propostas" className={tab}>
                  Propostas
                </NavLink>
                <NavLink to="/negocios" className={tab}>
                  Negócios
                </NavLink>
                <NavLink to="/carteira" className={tab}>
                  Carteira
                </NavLink>
              </>
            )}
            {isMediator && (
              <NavLink to="/mediacao" className={tab}>
                Mediação
              </NavLink>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
        <Outlet />
      </main>

      <footer className="border-t border-line bg-card/70">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-sm text-muted">
          <div className="flex items-center gap-2">
            <img src="/jersey-mark.png" alt="" className="h-5 w-auto opacity-70" />
            <span className="font-semibold text-graphite">Jersey</span>
            <span>· compra, venda e troca de camisas de futebol</span>
          </div>
          <p>O dinheiro fica guardado até a camisa chegar.</p>
        </div>
      </footer>
    </div>
  );
}
