import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDevDbRunning } from "./dev-db-utils";

/*
 * npm run demo (na raiz): sobe tudo num terminal só, para apresentar
 *   1. o banco, se ainda não estiver rodando
 *   2. o seed, que APAGA o banco e recria os dados de demonstração (pule com: npm run demo -- --sem-seed)
 *   3. a API e o site
 * Pare tudo com Ctrl+C.
 */

const ROOT = resolve(import.meta.dirname, "..", "..");
const skipSeed = process.argv.includes("--sem-seed");
const children: ChildProcess[] = [];

const COLORS = { banco: "\x1b[35m", seed: "\x1b[33m", api: "\x1b[36m", site: "\x1b[32m" } as const;
type Name = keyof typeof COLORS;

// roda um "npm run ..." na raiz, com cada linha da saída marcada com o nome do processo
function run(name: Name, args: string[]): ChildProcess {
  // sem entrada: no Windows, o Ctrl+C faz o cmd perguntar "Deseja finalizar o arquivo em lotes?", e sem entrada ele
  // não fica esperando resposta
  const child = spawn("npm", args, { cwd: ROOT, shell: true, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  const prefix = `${COLORS[name]}[${name}]\x1b[0m `;
  const print = (chunk: Buffer) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim() && !/finalizar o arquivo em lotes|Terminate batch job/i.test(line)) console.log(prefix + line);
    }
  };
  child.stdout?.on("data", print);
  child.stderr?.on("data", print);
  children.push(child);
  return child;
}

// encerra os processos e espera cada um terminar de fato
async function stopAll() {
  const running = children.filter((child) => child.exitCode === null && child.pid !== undefined);
  await Promise.all(
    running.map(
      (child) =>
        new Promise<void>((done) => {
          child.once("exit", () => done());
          // no Windows o npm roda num shell: é preciso encerrar a árvore de processos inteira
          if (process.platform === "win32")
            spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
          else child.kill("SIGINT");
          // se algum não responder, segue em frente depois de 5 segundos
          setTimeout(done, 5000);
        })
    )
  );
}

let stopping = false;
process.on("SIGINT", () => {
  if (stopping) return;
  stopping = true;
  console.log("\nDesligando tudo…");
  void stopAll().then(() => {
    console.log("Pronto, tudo desligado.");
    process.exit(0);
  });
});

// 1. banco
if (await isDevDbRunning()) {
  console.log("O banco já está rodando.");
} else {
  run("banco", ["run", "db"]);
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    await sleep(1000);
    ready = await isDevDbRunning();
  }
  if (!ready) {
    console.error("O banco não subiu em 60 segundos. Confira a saída [banco] acima.");
    await stopAll();
    process.exit(1);
  }
}

// 2. dados de demonstração
if (!skipSeed) {
  const seed = run("seed", ["run", "seed"]);
  const code = await new Promise<number | null>((done) => seed.on("exit", done));
  if (code !== 0) {
    console.error("O seed falhou. Confira a saída [seed] acima.");
    await stopAll();
    process.exit(1);
  }
}

// 3. API e site
run("api", ["run", "dev"]);
run("site", ["run", "dev:client"]);

await sleep(4000);
console.log(`
\x1b[1mJersey no ar\x1b[0m
  Site: http://localhost:5173
  Usuários: joao@jersey.test, davi@jersey.test, kaio@jersey.test, henrique@jersey.test e mediador@jersey.test
  Senha de todos: jersey-demo-123
  Para desligar: Ctrl+C
`);
