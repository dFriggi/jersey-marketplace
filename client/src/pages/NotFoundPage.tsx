import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <img src="/jersey-mark.png" alt="" className="mx-auto mb-6 h-16 w-auto opacity-40" />
      <h1 className="text-2xl font-semibold text-graphite">Página não encontrada</h1>
      <Link to="/" className="mt-4 inline-block font-medium text-brand">
        Voltar para a vitrine
      </Link>
    </div>
  );
}
