# Jersey Marketplace

Marketplace de camisas de time: cada pessoa monta o seu acervo, anuncia camisas para venda, abre camisas para troca e
negocia por propostas. O dinheiro é fictício e fica em escrow até quem recebeu a camisa confirmar a entrega. Se algo
der errado, abre-se uma disputa e um mediador decide.

Backend em TypeScript com Express 5 e MongoDB (Mongoose). Front em React com Vite, TanStack Query e Tailwind, no
pacote `client/`. A arquitetura está em
[`docs/arquitetura.md`](docs/arquitetura.md) e as regras para quem escreve código, em [`AGENTS.md`](AGENTS.md).

## Como rodar do zero

Precisa de **Node 24** (o mesmo do CI) e do git. O MongoDB não precisa ser instalado: o `npm run db` baixa e sobe um.

```bash
git clone <url-do-repositório>
cd jersey-marketplace
npm install
cp server/.env.example server/.env
```

Troque o `JWT_SECRET` do `server/.env` por um segredo de pelo menos 32 caracteres. O próprio `.env.example` mostra
como gerar um.

### Para apresentar: um comando só

```bash
npm run demo
```

Sobe o banco (se ainda não estiver rodando), roda o seed, sobe a API e o site, tudo num terminal, com a saída de cada um
marcada por cor. Quando aparecer "Jersey no ar", abra http://localhost:5173. Para não apagar os dados, use
`npm run demo -- --sem-seed`. Pare tudo com Ctrl+C.

### Passo a passo, um terminal para cada parte

Depois, em **quatro terminais**, na raiz do projeto:

```bash
npm run db          # 1. sobe o MongoDB (replica set rs0 na porta 27017). Deixe rodando
npm run seed        # 2. APAGA o banco e cria os dados de demonstração
npm run dev         # 3. sobe a API em http://localhost:3333 e recarrega a cada mudança
npm run dev:client  # 4. sobe o site em http://localhost:5173
```

Para conferir: `curl http://localhost:3333/health` responde `{"status":"ok"}`, e o site abre em
http://localhost:5173. O site repassa as chamadas de `/api` para a API, então o cookie de login funciona sem CORS.

Os dados do banco ficam em `server/.data/mongo` e sobrevivem entre execuções. Para começar de novo, rode o
`npm run seed` outra vez. Se o banco ficar preso em segundo plano, `npm run db:stop` o desliga.

### Usuários de demonstração

O `npm run seed` cria estes usuários. Todos entram com a senha **`jersey-demo-123`**.

| E-mail                 | Quem é                | O que já tem                                                      |
| ---------------------- | --------------------- | ----------------------------------------------------------------- |
| `mediador@jersey.test` | Mediação Jersey       | Papel de mediador: vê e decide as disputas                        |
| `joao@jersey.test`     | João Pedro Costa (SP) | R$ 650 de saldo, um Flamengo a caminho e uma proposta de troca    |
| `davi@jersey.test`     | Davi Friggi (RJ)      | Enviou duas camisas: uma está a caminho e a outra está em disputa |
| `kaio@jersey.test`     | Kaio Fernandes (MG)   | Abriu a disputa do Fluminense e recebeu uma proposta de compra    |
| `henrique@jersey.test` | Henrique Bloch (RS)   | Camisas à venda e R$ 280 reservados numa proposta pelo Atlético   |

O seed deixa pronto um caso de cada etapa:

- **Vitrine:** camisas à venda (`GET /listings`) e abertas para troca (`GET /shirts`).
- **Proposta pendente:** a troca do Kaio (Cruzeiro) pelo Corinthians do João e a compra do Henrique pelo Atlético do Kaio.
- **Negócio a caminho:** o Davi enviou o Flamengo, e o João pode confirmar o recebimento ou relatar um problema.
- **Disputa:** o Kaio relatou um problema com o Fluminense, e o mediador decide entre concluir e cancelar.

## Comandos

Todos rodam na raiz do projeto.

| Comando              | O que faz                                                 |
| -------------------- | --------------------------------------------------------- |
| `npm run dev`        | API com recarga automática                                |
| `npm run dev:client` | Site em http://localhost:5173                             |
| `npm run db`         | MongoDB local (`npm run db:stop` desliga)                 |
| `npm run seed`       | Recria o banco com os dados de demonstração               |
| `npm test`           | Testes (cada arquivo sobe o seu próprio banco em memória) |
| `npm run lint`       | ESLint                                                    |
| `npm run typecheck`  | TypeScript sem gerar arquivos                             |
| `npm run format`     | Prettier (`format:check` só confere, como no CI)          |

O CI roda `format:check`, `lint`, `typecheck` e `test` em todo PR.

## API

Base: `http://localhost:3333`. Corpo e resposta em JSON. O dinheiro vai sempre em **centavos inteiros**
(`amountCents: 35000` são R$ 350,00).

**Login:** o `POST /auth/login` grava um cookie `httpOnly` chamado `token`. O front deve mandar as requisições com
`credentials: "include"`. As rotas marcadas com 🔒 respondem 401 sem esse cookie, e as marcadas com 🛡️ exigem também o
papel de mediador (403 `missing_role` para quem não tem).

**Listas paginadas** aceitam `?page=1&pageSize=20` (no máximo 50) e devolvem `{ docs, total, page, size }`.

**Erros** vêm sempre no formato `{ "error": { "code", "message", "details"? } }`. O `code` é estável e é o que o front
deve usar para decidir o que mostrar. Um corpo inválido responde 400 `invalid_input`, com os campos em
`details.issues[].path`.

### Contas

| Rota                  | Corpo / query                        | Observação                                 |
| --------------------- | ------------------------------------ | ------------------------------------------ |
| `POST /auth/register` | `{ name, email, password, address }` | Senha de 8 a 72 caracteres. Responde 201   |
| `POST /auth/login`    | `{ email, password }`                | Grava o cookie e devolve o usuário         |
| `POST /auth/logout`   |                                      | Apaga o cookie                             |
| `GET /users/me` 🔒    |                                      | Perfil de quem está logado, com o endereço |
| `GET /users/:id`      |                                      | Perfil público: nome e reputação           |

O `address` é `{ zipCode, street, number, complement?, district, city, state }`: o CEP vai com 8 dígitos (o hífen é
aceito) e o `state` é a sigla da UF.

### Camisas e anúncios

| Rota                                 | Corpo / query              | Observação                                          |
| ------------------------------------ | -------------------------- | --------------------------------------------------- |
| `GET /listings`                      | `?team&size&page&pageSize` | Vitrine de venda, pública                           |
| `GET /shirts`                        | `?team&size&page&pageSize` | Vitrine de troca, pública                           |
| `GET /shirts/:id`                    |                            | Página da camisa: dados, donos anteriores, anúncios |
| `GET /users/:id/shirts`              |                            | Acervo de um usuário                                |
| `POST /shirts` 🔒                    | ver abaixo                 | Cadastra uma camisa no acervo de quem está logado   |
| `PATCH /shirts/:id/open-to-trade` 🔒 | `{ openToTrade }`          | Abre ou fecha a camisa para troca                   |
| `POST /listings` 🔒                  | `{ shirtId, priceCents }`  | Anuncia uma camisa para venda                       |
| `PATCH /listings/:id/withdraw` 🔒    |                            | Retira o anúncio                                    |

O corpo do `POST /shirts` é `{ team, country, league, season, kind, edition, size, condition, description?, photos?,
openToTrade }`. O `kind` é `HOME`, `AWAY`, `THIRD`, `GOALKEEPER` ou `TRAINING`, o `edition` é `PLAYER` ou `FAN`, e
`photos` é uma lista de até 5 URLs.

### Carteira

| Rota                       | Corpo / query     | Observação                                                        |
| -------------------------- | ----------------- | ----------------------------------------------------------------- |
| `GET /wallet` 🔒           |                   | `{ availableCents, heldCents }`. O `held` está preso em propostas |
| `POST /wallet/deposits` 🔒 | `{ amountCents }` | Depósito fictício de até R$ 100.000                               |
| `GET /wallet/entries` 🔒   | `?page&pageSize`  | Extrato                                                           |

### Propostas

| Rota                              | Corpo / query                                           | Observação                           |
| --------------------------------- | ------------------------------------------------------- | ------------------------------------ |
| `POST /proposals` 🔒              | `{ type: "PURCHASE", shirtId, amountCents }`            | Compra: reserva o valor na carteira  |
|                                   | `{ type: "TRADE", offeredShirtIds, requestedShirtIds }` | Troca: de 1 a 10 camisas por lado    |
| `GET /proposals` 🔒               | `?box=received\|sent&page&pageSize`                     | Recebidas (padrão) ou enviadas       |
| `PATCH /proposals/:id/accept` 🔒  |                                                         | Quem recebeu aceita e abre o negócio |
| `PATCH /proposals/:id/decline` 🔒 |                                                         | Quem recebeu recusa                  |
| `PATCH /proposals/:id/cancel` 🔒  |                                                         | Quem enviou desiste                  |

A proposta vale por 3 dias. Ao aceitar uma, as outras propostas pendentes pelas mesmas camisas se encerram.

### Negócios

| Rota                                | Corpo / query                | Observação                                                  |
| ----------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| `GET /deals` 🔒                     | `?page&pageSize`             | Negócios de quem está logado                                |
| `GET /deals/:id` 🔒                 |                              | Só as partes. Cada envio traz o `toAddress` para quem envia |
| `PATCH /deals/:id/ship` 🔒          | `{ trackingCode }`           | Quem envia informa o rastreio (4 a 40 caracteres)           |
| `PATCH /deals/:id/receive` 🔒       |                              | Quem recebe confirma a entrega                              |
| `PATCH /deals/:id/dispute` 🔒       | `{ reason }`                 | Quem espera uma camisa já enviada relata um problema        |
| `GET /admin/disputes` 🛡️            | `?page&pageSize`             | Disputas abertas, da mais antiga para a mais nova           |
| `PATCH /admin/deals/:id/resolve` 🛡️ | `{ outcome, justification }` | `outcome` é `COMPLETE` ou `CANCEL`                          |

O `reason` e a `justification` têm de 10 a 500 caracteres e ficam no histórico do negócio. O endereço (`toAddress`)
só aparece para quem precisa enviar a camisa e some quando o negócio termina.

O negócio passa por `AWAITING_SHIPMENT` → `IN_TRANSIT` → `COMPLETED`, ou termina em `CANCELLED`. Uma disputa o coloca em
`DISPUTED` até o mediador decidir. Quando ele conclui, as camisas trocam de dono e o vendedor recebe. Quando cancela, o
comprador recebe o dinheiro de volta e as camisas voltam para quem as tinha.

### Jobs

O `npm run dev` também roda estes jobs a cada 5 segundos:

- **Prazo de envio:** um negócio sem envio 5 dias depois de aberto é cancelado. Se só uma das partes enviou, ele vai para
  disputa.
- **Expiração de propostas:** proposta pendente há mais de 3 dias expira e devolve o valor reservado.
- **Confirmação automática:** uma camisa enviada há 30 dias sem confirmação nem disputa é dada como recebida.
- **Eventos:** entrega os eventos de domínio aos módulos que os assinam, como a reputação quando um negócio termina.
