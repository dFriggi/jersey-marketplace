import { dispatchPendingEvents } from "./core/events/dispatcher";
import { confirmOverdueReceipts, enforceShippingDeadlines } from "./modules/deals";
import { expireProposals } from "./modules/trading";

export interface Job {
  name: string;
  run: () => Promise<unknown>;
}

// o que roda a cada ciclo, em ordem
const JOBS: readonly Job[] = [
  { name: "aplicar o prazo de envio dos negócios", run: () => enforceShippingDeadlines() },
  { name: "expirar propostas vencidas", run: () => expireProposals() },
  { name: "confirmar recebimentos 30 dias depois do envio", run: () => confirmOverdueReceipts() },
  { name: "entregar eventos", run: dispatchPendingEvents },
];

interface JobOptions {
  intervalMs?: number;
  jobs?: readonly Job[];
}

//de tempo em tempo roda cada job
//devolve a função que para os jobs, usada quando o servidor desliga
export function startJobs({ intervalMs = 5_000, jobs = JOBS }: JobOptions = {}): () => void {
  let running = false;

  const timer = setInterval(async () => {
    //se o ciclo anterior não terminou, pula este ao invés de empilhar
    if (running) return;

    running = true;
    try {
      for (const job of jobs) {
        try {
          await job.run();
        } catch (error) {
          // um erro não para o servidor, os outros jobs nem os próximos ciclos
          console.error(`Falha no job "${job.name}":`, error);
        }
      }
    } finally {
      running = false;
    }
  }, intervalMs);

  return () => clearInterval(timer);
}
