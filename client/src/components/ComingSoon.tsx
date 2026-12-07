// tela ainda em construção: cada PR do front troca uma destas pela tela de verdade
export function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-4xl font-semibold tracking-tight text-graphite">{title}</h1>
      <div className="rounded-2xl border border-dashed border-line bg-card px-8 py-16 text-center">
        <img src="/jersey-mark.png" alt="" className="mx-auto mb-4 h-12 w-auto opacity-30" />
        <p className="text-lg text-muted">{description}</p>
        <p className="mt-1 text-sm text-muted">Em construção.</p>
      </div>
    </section>
  );
}
