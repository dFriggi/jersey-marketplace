# Arquitetura do Projeto — Marketplace de Camisas

> **Estado atual do projeto (leia primeiro)**
>
> Este documento descreve o desenho completo. Nem tudo está construído ainda, e onde ele divergir do código, vale o código.
>
> - **Já existe:** o core (erros, dinheiro, relógio, configuração, transação, índices, repository base, eventos com outbox, camada HTTP com validação Zod, login por cookie e papéis), os módulos `users`, `catalog`, `wallet`, `trading` e `deals` (com disputa e mediação), os jobs, o `server.ts` e o seed de demonstração. Como rodar e a lista de rotas estão no `README.md`.
> - **Não existe:** `BaseService`, `worker.ts`, agenda, notificações, avaliações, contraproposta, `matching`, `auction` e as regras de arquitetura no lint.
> - **Jobs:** rodam dentro do processo da API, num `setInterval` de 5 segundos (`server/src/jobs.ts`), sem agenda e sem `worker.ts`. Os handlers de eventos são registrados em `server/src/handlers.ts`. A confirmação automática do recebimento acontece 30 dias depois do envio, e ainda não há penalidade de reputação para quem não envia.
> - **O que mudou em relação ao desenho inicial:** os erros são uma classe só, `DomainError(kind, code, message, details?)`, no lugar de várias subclasses; não usamos issues do GitHub (a descrição do PR conta o que mudou); não há `docs/DOMAIN.md` nem `docs/adr/` por enquanto; as regras de arquitetura no lint entram depois dos primeiros módulos; o banco local sobe com `npm run db`, sem Docker.

## 1. Contexto e escopo

Vamos construir um marketplace onde o usuário anuncia suas camisas de time e pode **vender**, **trocar** ou, se der tempo, **leiloar**. A complexidade do projeto vem da profundidade das regras (estados, dinheiro, concorrência, prazos), não da quantidade de telas.

O que torna o sistema diferente de um CRUD:

- **Duas máquinas de estado**: Proposta (negociação) e Negócio (envio, recebimento, disputa), com transições inválidas bloqueadas.
- **Estoque único**: cada camisa existe uma vez só; duas pessoas não podem comprar ou fechar troca da mesma camisa.
- **Dinheiro com garantia (escrow)**: saldo fictício retido na proposta, guardado durante o envio e liberado só na conclusão.
- **Tempo**: proposta expira, prazo de envio vence, recebimento é confirmado automaticamente.

### Prioridades

| Prioridade   | Funcionalidades                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Núcleo       | Anúncios, carteira com escrow, propostas (troca, troca + dinheiro, compra direta), ciclo do negócio (envio, recebimento, conclusão) |
| Segunda      | Reputação, disputa simples, matchmaking pela lista de desejos                                                                       |
| Se der tempo | Leilão com anti-sniper e lances em tempo real                                                                                       |

**Venda direta não é um módulo à parte**: é uma proposta só com dinheiro, no preço pedido, aceita automaticamente. Usa exatamente o mesmo fluxo atômico da troca.

### Cronograma (cerca de 7 semanas)

| Semana | Entrega                                                                                       |
| ------ | --------------------------------------------------------------------------------------------- |
| 1      | Setup: repositório, CI, Docker com Mongo, login, catálogo básico funcionando de ponta a ponta |
| 2      | Carteira (ledger) e propostas: criar, recusar, cancelar, com retenção de saldo                |
| 3      | Aceite com concorrência e escrow, contraproposta, expiração por job                           |
| 4      | Negócio: envio, recebimento, prazos, liquidação. **Checkpoint**                               |
| 5      | Reputação, disputa, matchmaking                                                               |
| 6      | Leilão, se o checkpoint passou; senão, acabamento e testes                                    |
| 7      | Folga e preparação da apresentação                                                            |

**Regra do checkpoint (semana 4):** se o ciclo completo de troca não estiver pronto e testado, o leilão sai do escopo. Se o prazo real for mais curto, cortamos matchmaking e disputa; o núcleo não muda.

## 2. Visão geral da arquitetura

Um único backend em Express + TypeScript, dividido em **módulos de negócio**, com as camadas clássicas (rotas, services, repositories) dentro de cada módulo e uma camada nova de **regras puras** no centro. O front é React + TypeScript e conversa com o backend por HTTP/JSON, com contratos Zod compartilhados.

A ideia central cabe numa frase do curso: **"o Core decide, o Shell executa"**. As regras de negócio decidem sem tocar em banco, HTTP ou relógio; as outras camadas buscam os dados e executam o que foi decidido.

```
 client/  (React + TypeScript)
    │  HTTP/JSON, contratos do shared/
    ▼
 ┌─────────────────────────────────────────────────────────┐
 │ server/  (Express + TypeScript)                         │
 │                                                         │
 │   Routes (HTTP)               Jobs (timer)              │
 │        └────────────┬──────────────┘                    │
 │                     ▼                                   │
 │   Services (shell): carregam os fatos, chamam as        │
 │   rules, executam e publicam eventos                    │
 │        │ decide                    │ executa            │
 │        ▼                           ▼                    │
 │   Rules (core funcional)      Repositories + Models     │
 │   puras: sem banco, sem HTTP  único lugar com o Mongo   │
 └─────────────────────────────────────────┬───────────────┘
                                           ▼
                                 MongoDB (replica set)
```

Routes e Jobs chamam os Services; os Services consultam as Rules para decidir e usam os Repositories para executar. As Rules não dependem de nenhuma outra camada.

### Decisões principais

| Decisão           | Escolha                                                               | Por quê (embasamento no curso)                                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estilo            | Monólito modular                                                      | Slide "Monolith First": fronteiras lógicas sem o custo da rede. O aceite de proposta precisa ser atômico entre catálogo, carteira e negócio; com um banco só, basta uma transação |
| Camadas           | Routes / Jobs → Services → Repositories                               | Já conhecemos; a regra "uma camada só usa a de baixo" é a regra de dependência do slide "Flipping the Dependencies"                                                               |
| Regras de negócio | Camada `rules/` de funções puras                                      | Functional Core, Imperative Shell. Corrige a "ilusão das camadas": regra presa no service, testável só com banco                                                                  |
| Organização       | Pastas por módulo de negócio, camadas dentro                          | Slide "Monolith First": fronteiras por capacidade de negócio, não por substantivo técnico                                                                                         |
| Banco             | MongoDB (replica set de 1 nó)                                         | Conhecemos Mongoose; transações exigem replica set; concorrência por updates atômicos condicionais                                                                                |
| Jobs e eventos    | Timer no processo + collection de eventos (outbox)                    | Sem fila nem serviço externo: roda sobre o próprio Mongo (YAGNI)                                                                                                                  |
| Dinheiro          | Centavos inteiros + ledger de partidas dobradas, saldo fictício       | Invariantes testáveis: nenhum centavo some                                                                                                                                        |
| Front             | React + Vite + TS + Tailwind + shadcn + TanStack Query, gerado com IA | Liberado pelo professor; o foco da avaliação é o backend                                                                                                                          |

### O que deliberadamente não faremos

Microsserviços, Redis, RabbitMQ, Kafka, AWS, pagamento real, frete real e chat. O slide "These are Solutions, Not Problems" resume: arquitetura não começa pela escolha de tecnologia. Se algo disso virar necessidade, as fronteiras dos módulos permitem adicionar sem reescrever o núcleo.

## 3. Estrutura de pastas e módulos

Um repositório com três pacotes (npm workspaces): `shared/` com os contratos, `server/` com o backend e `client/` com o front.

```
manto/
├── shared/                    contratos Zod usados pelo server e pelo client
│   └── src/{shirt,listing,proposal,deal,wallet,auth}.schema.ts
├── server/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── users/         cadastro, login, perfil, reputação e avaliações
│   │   │   ├── catalog/       camisas (acervo), anúncios e lista de desejos
│   │   │   ├── wallet/        carteira, retenções, escrow, extrato
│   │   │   ├── trading/       propostas, contrapropostas, compra direta
│   │   │   ├── deals/         negócio fechado: envio, recebimento, disputa
│   │   │   ├── matching/      sugestões de troca
│   │   │   └── auction/       leilão (incremento final)
│   │   ├── core/              infraestrutura compartilhada, sem regra de negócio
│   │   │   ├── database/      conexão e transação (AsyncLocalStorage + session)
│   │   │   ├── repository/    base.repository.ts
│   │   │   ├── service/       base.service.ts
│   │   │   ├── middlewares/   async, transaction, auth, body/query/params, error, response
│   │   │   ├── errors/        DomainError (kind + code) e invalidTransition
│   │   │   ├── events/        event bus + collection de eventos (outbox)
│   │   │   ├── clock.ts       único lugar com new Date()
│   │   │   └── money.ts       operações em centavos (puro)
│   │   ├── app.ts             monta o Express e registra as rotas
│   │   ├── jobs.ts            os jobs, rodando num timer dentro da API
│   │   ├── handlers.ts        registra quem reage a cada evento
│   │   └── server.ts
│   └── test/
│       ├── integration/       supertest + Mongo em memória
│       └── concurrency/       disparos simultâneos
└── client/
    └── src/
        ├── api/               axios + hooks do TanStack Query
        ├── features/<módulo>/ pages, components e hooks de cada funcionalidade
        ├── components/ui/     shadcn
        └── lib/
```

Todo módulo segue o mesmo formato. Exemplo do módulo de trocas:

```
modules/trading/
├── proposal.model.ts          schema Mongoose + índices
├── proposal.repository.ts     acesso a dados
├── proposal.types.ts          tipos do domínio (Proposal, ProposalStatus...)
├── proposal.rules.ts          regras puras (core)
├── proposal.rules.test.ts     testes unitários, ao lado da regra
├── proposal.service.ts        service de entidade (consultas, CRUD simples)
├── trade.service.ts           service de fluxo (aceitar, contrapropor, comprar)
├── trading.routes.ts          rotas HTTP
├── trading.jobs.ts            jobs do módulo (expirar propostas)
└── index.ts                   API pública: o que outros módulos podem usar
```

### Os módulos

| Módulo   | Responsabilidade                                                                                | Onde está a complexidade                                          |
| -------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| users    | Cadastro, login, perfil público, reputação e avaliações                                         | Pontuação aplicada por eventos, sem duplicar                      |
| catalog  | Acervo de camisas (com `openToTrade`), anúncios de venda e leilão, histórico e lista de desejos | Disponibilidade da camisa sob concorrência, transferência de dono |
| wallet   | Saldo fictício, retenções, escrow, extrato                                                      | Invariantes financeiras                                           |
| trading  | Propostas de troca e compra direta, contrapropostas, aceite, recusa, expiração                  | Máquina de estados + race condition no aceite                     |
| deals    | Negócio fechado: remessas, prazos, disputa, liquidação                                          | Máquina de estados + jobs de prazo                                |
| matching | Sugestões de troca cruzando desejos e acervos                                                   | Algoritmo de pontuação (puro)                                     |
| auction  | Lances, incremento mínimo, anti-sniper, encerramento                                            | Concorrência de lances + tempo                                    |

**Regra de fronteira:** um módulo só usa outro pelo `index.ts` dele. Nunca importa o repository, o model ou as collections de outro módulo (slide "Shared Databases are Fake Boundaries").

## 4. As camadas em detalhe

Sete peças, de baixo para cima. As setas de dependência sempre apontam para baixo: Routes e Jobs chamam Services; Services chamam Rules e Repositories; Rules não chamam ninguém.

| Camada       | Papel no curso             | Pode importar                                                                        | Não pode                                                |
| ------------ | -------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Models       | Adapter de saída           | mongoose                                                                             | regra de negócio, hooks com lógica                      |
| Repositories | Adapter de saída           | models, core/database                                                                | outro repository, services                              |
| Rules        | Functional Core            | tipos, core/money, core/errors                                                       | mongoose, express, repositories, services, `new Date()` |
| Services     | Imperative Shell           | rules, repositories do próprio módulo, `index.ts` de outros módulos, eventBus, clock | repository ou model de outro módulo                     |
| Routes       | Adapter de entrada (HTTP)  | services, middlewares, schemas do shared                                             | repositories, rules direto                              |
| Jobs         | Adapter de entrada (tempo) | services                                                                             | repositories                                            |
| Eventos      | Reações desacopladas       | services                                                                             | executar efeito dentro da regra                         |

### 4.1 Models: a forma dos dados

O schema Mongoose de cada collection, com validações de tipo e **índices**. Só define estrutura.

- Nada de lógica nem de `pre('save')` com regra de negócio.
- Todo dinheiro é inteiro em centavos (`priceCents`).
- Entidades com estado têm `status` e `version`.
- Índices são a última linha de defesa. Exemplo: uma camisa só pode estar em **um negócio ativo**:

```ts
DealSchema.index({ shirtIds: 1 }, { unique: true, partialFilterExpression: { active: true } });
```

### 4.2 Repositories: acesso a dados

O único lugar que conversa com o Mongo. É a camada de dados.

- Herda do `BaseRepository`, que pega a `session` da transação no `AsyncLocalStorage`.
- Um repository não chama outro.
- Devolve sempre **objetos simples** (`.lean()` mapeado para o tipo do domínio), nunca documentos do Mongoose.
- **Sobrescreve os métodos que não deveriam existir** : em Proposal, Deal e Listing, o `update()` genérico não muda `status`. Estado só muda por método com intenção.
- Tem **métodos atômicos de concorrência** (compare-and-set). O banco só muda o status se ele ainda for o esperado, numa única operação:

```ts
// catalog/shirt.repository.ts
async reserveIfFree(id: string): Promise<Shirt> {
  const doc = await ShirtModel.findOneAndUpdate(
    { _id: id, state: 'FREE' },
    { $set: { state: 'RESERVED' }, $inc: { version: 1 } },
    { new: true, session: currentSession() },
  ).lean();

  if (!doc) throw new DomainError('conflict', 'shirt_unavailable', 'Esta camisa acabou de ser negociada');
  return toShirt(doc);
}
```

O mesmo padrão garante que o saldo nunca fica negativo:

```ts
// wallet/account.repository.ts
async hold(userId: string, amountCents: number) {
  const doc = await AccountModel.findOneAndUpdate(
    { userId, availableCents: { $gte: amountCents } },
    { $inc: { availableCents: -amountCents, heldCents: amountCents } },
    { new: true, session: currentSession() },
  ).lean();

  if (!doc) throw new DomainError('business_rule', 'insufficient_balance', 'Saldo insuficiente');
  return doc;
}
```

### 4.3 Rules: o core funcional

Todas as **decisões de negócio**, como funções puras: recebem fatos, devolvem decisões. É a camada que falta na arquitetura em camadas clássica e a que o professor mais vai olhar.

Regras (verificadas por lint no CI):

- Não importa mongoose, express, repositories nem services.
- Não usa `new Date()` nem `Date.now()`: o "agora" chega como parâmetro `now`.
- Não é `async`. Se precisa esperar algo, está misturando buscar dado com decidir.
- Não tem efeito colateral: não salva, não envia, não loga.
- **Ação inválida** (transição proibida, sem permissão, prazo vencido): lança um `DomainError` com o `kind` adequado (veja a tabela em 4.5), ou usa `invalidTransition(...)` para transição de estado proibida.
- **Ação válida**: devolve um objeto de decisão com o novo estado e os eventos.
- Proibido usar `try/catch` para controlar fluxo de negócio.

```ts
// trading/proposal.rules.ts
export function acceptProposal({ proposal, actorId, shirts, now }: AcceptInput): AcceptDecision {
  if (proposal.status !== "PENDING") throw invalidTransition("proposal", proposal.status, "ACCEPTED");

  if (actorId !== proposal.receiverId)
    throw new DomainError("forbidden", "only_receiver_can_accept", "Só quem recebeu a proposta pode aceitá-la");

  if (now >= proposal.expiresAt) throw new DomainError("business_rule", "proposal_expired", "Esta proposta expirou");

  if (shirts.some((s) => s.state !== "FREE"))
    throw new DomainError("business_rule", "shirt_unavailable", "Uma das camisas não está mais disponível");

  return {
    proposal: { ...proposal, status: "ACCEPTED", decidedAt: now },
    deal: openDeal(proposal, shirts, now),
    events: [{ type: "PROPOSAL_ACCEPTED", proposalId: proposal.id }],
  };
}
```

| Módulo   | Regras puras                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------ |
| users    | Pontuação por evento, suspensão abaixo de 50, uma avaliação por parte por negócio                |
| catalog  | Quem pode editar a camisa, abrir/fechar para troca, anunciar ou retirar; transferência de dono   |
| trading  | Composição válida da proposta, aceitar, recusar, contrapropor, expirar, invalidar, compra direta |
| deals    | Remessas de cada parte, status derivado das remessas, prazos, confirmação automática, disputa    |
| wallet   | Linhas do lançamento (soma zero), validação de valores                                           |
| matching | "Dupla coincidência" e pontuação das sugestões                                                   |
| auction  | Lance válido, incremento mínimo, anti-sniper                                                     |

### 4.4 Services: o shell

A camada de negócio clássica, **sem as decisões**. Coordena o mundo externo. Dois tipos:

- **Services de entidade**: herdam do `BaseService`; consultas e CRUD simples (`ListingService.paginateAvailable()`). Seguem a convenção `find`, `list`, `count`, `paginate`.
- **Services de fluxo (não-CRUD)**: um método por ação de negócio, com nome que descreve o efeito.

Todo service de fluxo segue o mesmo roteiro (o "sanduíche de I/O" do curso):

1. Carregar os fatos (repositories, services de outros módulos).
2. Decidir (rules, puro).
3. Executar (repositories atômicos, outros services).
4. Publicar os eventos.

```ts
// trading/trade.service.ts
class TradeService {
  async acceptProposal(proposalId: string, actorId: string): Promise<Deal> {
    // 1. fatos
    const proposal = await proposalRepository.findByIdOrFail(proposalId);
    const shirts = await catalog.shirtService.listByIds(allShirtIds(proposal));

    // 2. decisão (pura)
    const decision = acceptProposal({ proposal, actorId, shirts, now: clock.now() });

    // 3. execução (tudo dentro da transação aberta pelo middleware)
    await catalog.shirtService.reserveAll(allShirtIds(proposal)); // compare-and-set em cada camisa
    await wallet.walletService.moveHoldToEscrow(proposal.holdId);
    await proposalRepository.saveTransition(decision.proposal, { from: "PENDING" });
    const deal = await deals.dealService.open(decision.deal);
    await this.invalidateCompetingProposals(allShirtIds(proposal), proposal.id);

    // 4. eventos
    await eventBus.publish(decision.events);
    return deal;
  }
}
```

- Service pode chamar service, mas de outro módulo só pelo `index.ts`.
- Service não tem `if` de regra de negócio. Apareceu um, ele vai para as rules.
- `clock.now()` só é chamado aqui ou nos jobs.

**Por que a regra checa o status e o repository também faz compare-and-set?** A regra decide com os fatos lidos e devolve um erro claro. O compare-and-set garante a atomicidade se alguém mudou o estado entre a leitura e a escrita. A regra explica, o banco garante.

### 4.5 Routes: entrada HTTP

A porta de entrada, com middlewares do Express e Zod. Cada rota:

1. Valida o **formato** com os schemas do `shared/` (tipos, obrigatórios, tamanhos).
2. Autentica e autoriza por **papel** (`USER`, `MEDIATOR`).
3. Abre transação quando escreve em mais de uma collection.
4. Chama **um** método de service e responde.

Validação em dois níveis: a rota valida formato ("`priceCents` é inteiro positivo?"); a regra valida negócio ("você é dono desta camisa?").

```ts
// trading/trading.routes.ts
route.patch(
  "/proposals/:id/accept",
  AuthHandler(),
  TransactionHandler(async (req, res) => {
    const deal = await tradeService.acceptProposal(req.params.id, req.user.id);
    res.status(200).json(deal);
  })
);
```

Rotas principais (REST: substantivos no plural, PATCH para ações):

| Recurso    | Rotas                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth       | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`                                                                                                          |
| Perfil     | `GET /users/:id` (perfil público com reputação), `GET /users/:id/shirts` (acervo)                                                                                       |
| Camisas    | `POST /shirts`, `GET /shirts/:id` (com histórico de donos e anúncios), `PUT /shirts/:id`, `PATCH /shirts/:id/open-to-trade`, `GET /shirts?openToTrade=true&team=&size=` |
| Anúncios   | `GET /listings?type=SALE&team=&size=&page=`, `POST /listings` (`shirtId`, `type`, `priceCents`), `PATCH /listings/:id/withdraw`                                         |
| Propostas  | `POST /proposals` (troca, troca + dinheiro ou compra direta), `PATCH /proposals/:id/accept`, `/reject`, `/cancel`, `POST /proposals/:id/counter`                        |
| Negócios   | `GET /deals`, `GET /deals/:id`, `PATCH /deals/:id/ship`, `PATCH /deals/:id/receive`                                                                                     |
| Disputas   | `POST /deals/:id/dispute`, `PATCH /deals/:id/dispute/resolve` (MEDIATOR)                                                                                                |
| Carteira   | `GET /wallet`, `GET /wallet/entries`, `POST /wallet/deposits` (saldo fictício)                                                                                          |
| Avaliações | `POST /deals/:id/reviews`                                                                                                                                               |
| Matching   | `GET /wishes`, `POST /wishes`, `GET /matches`                                                                                                                           |
| Leilão     | `POST /auctions`, `POST /auctions/:id/bids`, `GET /auctions/:id/stream` (SSE)                                                                                           |

Mapeamento de erros no `error-handler`. O corpo é sempre `{ error: 'listing_unavailable', message: '...' }`:

Todo erro de domínio é um `DomainError(kind, code, message, details?)`. O `kind` decide o status HTTP; o `code` é estável e é o que o front e os testes usam.

| `kind`        | HTTP | Exemplo                                                         |
| ------------- | ---- | --------------------------------------------------------------- |
| validation    | 400  | Campo faltando (vem do Zod)                                     |
| unauthorized  | 401  | Não logado                                                      |
| forbidden     | 403  | Não é o destinatário da proposta                                |
| not_found     | 404  | Proposta não existe                                             |
| conflict      | 409  | Camisa já reservada, proposta já recusada (`invalidTransition`) |
| business_rule | 422  | Saldo insuficiente, proposta expirada                           |

### 4.6 Jobs: entrada por tempo

A mesma coisa que uma rota, acionada pelo relógio. Os jobs rodam num `setInterval` dentro da própria API (`server/src/jobs.ts`), um de cada vez, e a falha de um não impede os outros.

- O job só chama services.
- Todo job é **idempotente**: rodar duas vezes não duplica efeito.
- O job usa a **mesma regra pura** que a API usaria (`expireProposal()`).

| Job (`jobs.ts`)        | Faz                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| Prazo de envio         | Negócio sem nenhum envio em 5 dias é cancelado e o escrow volta. Se só uma parte enviou, vai para disputa |
| Expiração de propostas | Propostas pendentes há mais de 3 dias viram EXPIRED e devolvem a retenção                                 |
| Confirmação automática | Envio há 30 dias sem confirmação nem disputa tem o recebimento confirmado                                 |
| Entrega de eventos     | Processa os eventos pendentes                                                                             |

Todos rodam a cada 5 segundos, em lotes (100 negócios ou propostas, 50 eventos), cada item na sua transação. Ainda não há
penalidade de reputação para quem não envia, nem o job do leilão.

### 4.7 Eventos: reações desacopladas

Um pub/sub em miniatura, sem serviço externo.

1. A regra **devolve** eventos como dados (`PROPOSAL_ACCEPTED`, `DEAL_COMPLETED`).
2. O service chama `eventBus.publish()`, que grava os eventos na collection `domain_events` **dentro da mesma transação** (padrão outbox). Se a transação falha, o evento some junto.
3. O job `DISPATCH_EVENTS` lê os eventos pendentes e chama os handlers inscritos.

| Evento                                     | Quem reage                            |
| ------------------------------------------ | ------------------------------------- |
| PROPOSAL\_CREATED, PROPOSAL\_ACCEPTED      | Notificações in-app                   |
| DEAL\_COMPLETED                            | users (+5 de reputação), notificações |
| DEAL\_CANCELLED\_BY\_DEADLINE              | users (−20 para quem não enviou)      |
| DISPUTE\_RESOLVED                          | users (−30 para quem perdeu)          |
| SHIRT\_OPENED\_TO\_TRADE, LISTING\_CREATED | matching (recalcula sugestões)        |

**Regra para escolher o caminho:** o que precisa ser atômico com a ação (reservar camisa, mover dinheiro) é chamada direta de service, na mesma transação. O que é reação (pontuação, notificação, sugestões) vai por evento.

## 5. Modelo de dados

São 12 collections no núcleo e 2 no leilão. A peça central é a separação entre **camisa** (o objeto físico, que vive anos e passa de dono em dono) e **anúncio** (um episódio de venda ou leilão na vida da camisa).

### Princípios

- **Cada módulo é dono das suas collections.** Dados de outro módulo são referenciados só pelo id.
- **Embutir** quando o dado pertence ao documento, é lido junto e tem tamanho limitado (remessas, disputa, histórico). **Referenciar** quando atravessa módulos.
- **Snapshot para histórico:** anúncio e negócio guardam como a camisa estava naquele momento.
- **Padrões:** dinheiro em `*Cents` (inteiro), datas em UTC, `createdAt`/`updatedAt` automáticos, `version` em toda entidade com estado.
- **Unicidade parcial com campo booleano** (`open`, `active`): o índice único vale só para os documentos em aberto.

### Collections por módulo

| Módulo                 | Collections                                                  |
| ---------------------- | ------------------------------------------------------------ |
| users                  | `users` (com reputação embutida), `reviews`                  |
| catalog                | `shirts`, `listings`, `wishes`                               |
| wallet                 | `accounts`, `holds`, `ledger_entries`                        |
| trading                | `proposals`                                                  |
| deals                  | `deals` (remessas, pagamento, disputa e histórico embutidos) |
| core                   | `domain_events`                                              |
| auction (se der tempo) | `auctions`, `bids`                                           |

### users

```ts
// users
{
  _id, name, email,                       // índice único em email
  passwordHash, roles: ['USER'] | ['USER', 'MEDIATOR'],
  address: { street, number, complement?, city, state, zip },
  reputation: { score: 100, ratingSum: 0, ratingCount: 0 },
  createdAt, updatedAt
}

// reviews
{ _id, dealId, fromUserId, toUserId, rating, comment?, createdAt }
// índice único { dealId, fromUserId }: uma avaliação por parte por negócio
```

A reputação fica dentro de `users`, que é o perfil do usuário. A média de estrelas é `ratingSum / ratingCount`, sem recalcular as avaliações a cada leitura. O negócio copia o endereço no momento do acordo.

### catalog

```ts
// shirts: o acervo
{
  _id, ownerId,
  team, country, league, season,
  kind: 'HOME' | 'AWAY' | 'THIRD' | 'GOALKEEPER' | 'TRAINING',
  edition: 'PLAYER' | 'FAN',
  size, condition, description, photos: [url],   // estado atual
  openToTrade: bool,                            // definido no cadastro, editável
  state: 'FREE' | 'RESERVED' | 'IN_AUCTION',     // disponibilidade física: alvo do compare-and-set
  activeListingId?,
  ownerHistory: [{ userId, acquiredAt, via: 'REGISTERED' | 'PURCHASE' | 'TRADE' | 'AUCTION', dealId? }],
  version, createdAt, updatedAt
}
// índices: { ownerId }, { openToTrade, state, team, size }

// listings: histórico de vendas e leilões
{
  _id, shirtId, sellerId,
  type: 'SALE' | 'AUCTION', priceCents?,
  snapshot: { condition, photos, description },
  status: 'ACTIVE' | 'RESERVED' | 'CLOSED' | 'WITHDRAWN',
  open: bool,                                   // true em ACTIVE e RESERVED
  outcome?: 'SOLD' | 'AUCTIONED', closedByDealId?,
  createdAt, closedAt?
}
// índices: { shirtId } único parcial em open: true, { status, type, createdAt: -1 }, { shirtId, createdAt: -1 }

// wishes
{ _id, userId, team?, country?, league?, seasonFrom?, seasonTo?, size?, createdAt }
```

Regras do catálogo:

- A **troca** é uma propriedade da camisa (`openToTrade`); o **anúncio** serve só para venda e leilão.
- A trava de concorrência fica na **camisa** (`state: FREE → RESERVED`), porque ela pode estar aberta a troca e à venda ao mesmo tempo.
- Ao concluir um negócio, a camisa muda de `ownerId`, volta a `FREE`, ganha uma entrada em `ownerHistory`, e o anúncio (se houver) fecha com `outcome`.
- Desligar `openToTrade` invalida as propostas de troca pendentes que pedem a camisa.
- A procedência da camisa = `ownerHistory` (trocas e vendas) + `listings` (preços e estado em cada anúncio).

### wallet

```ts
// accounts
{ _id, userId, availableCents, heldCents, version, updatedAt }     // índice único { userId }

// holds: cada valor bloqueado é um documento
{
  _id, userId, amountCents,
  reason: { type: 'PROPOSAL' | 'BID', refId },
  status: 'ACTIVE' | 'IN_ESCROW' | 'RELEASED' | 'SETTLED',
  dealId?, beneficiaryId?, version, createdAt, updatedAt
}
// índices: { userId, status }, { 'reason.type', 'reason.refId' } único

// ledger_entries: imutável
{
  _id, journalId,
  account: 'user:<id>:available' | 'user:<id>:held' | 'escrow' | 'external',
  amountCents,                                  // com sinal
  type: 'DEPOSIT' | 'HOLD' | 'RELEASE' | 'TO_ESCROW' | 'SETTLE' | 'REFUND',
  refs: { holdId?, proposalId?, dealId? }, createdAt
}
// índices: { account, createdAt: -1 }, { journalId }
```

- **Não existe um documento "conta do escrow".** Se existisse, toda transação do sistema escreveria nele, e as transações do Mongo entrariam em conflito (write conflict). O escrow é a soma dos holds `IN_ESCROW`; cada negócio mexe só no seu hold e nas contas dos envolvidos.
- O repository do ledger sobrescreve `update`, `disable` e `remove` para lançar erro. As linhas de cada `journalId` somam zero.
- Ciclo do hold: `ACTIVE → IN_ESCROW → SETTLED`, ou `ACTIVE/IN_ESCROW → RELEASED` quando a proposta não vinga ou o negócio é cancelado.

| Momento (compra de R$ 350) | Linhas do lançamento                            |
| -------------------------- | ----------------------------------------------- |
| Proposta criada            | `user:A:available −35000`, `user:A:held +35000` |
| Aceite                     | `user:A:held −35000`, `escrow +35000`           |
| Negócio concluído          | `escrow −35000`, `user:B:available +35000`      |

### trading

```ts
// proposals
{
  _id, mode: 'TRADE' | 'BUY_NOW',
  authorId, receiverId,
  offeredShirtIds: [id],                        // do autor: qualquer camisa FREE dele
  requestedShirtIds: [id],                      // do destinatário
  cash?: { amountCents, payer: 'AUTHOR' | 'RECEIVER' },
  holdId?,
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'SUPERSEDED' | 'EXPIRED' | 'INVALIDATED',
  parentId?, round,                             // cadeia de contrapropostas (máximo 5)
  requestedKey,                                 // ids pedidos ordenados e concatenados
  expiresAt, decidedAt?, dealId?, version, createdAt, updatedAt
}
```

| Índice                                                             | Para quê                                    |
| ------------------------------------------------------------------ | ------------------------------------------- |
| `{ receiverId, status, createdAt: -1 }`                            | Propostas recebidas                         |
| `{ authorId, status, createdAt: -1 }`                              | Propostas enviadas                          |
| `{ status, expiresAt }`                                            | Job de expiração                            |
| `{ offeredShirtIds, status }` e `{ requestedShirtIds, status }`    | Achar propostas concorrentes para invalidar |
| `{ authorId, requestedKey }` único, parcial em `status: 'PENDING'` | Sem proposta pendente duplicada             |

| Tipo                          | O que pode ser pedido                                    | O que pode ser oferecido                |
| ----------------------------- | -------------------------------------------------------- | --------------------------------------- |
| `TRADE` (com ou sem dinheiro) | Camisas do outro com `openToTrade: true` e `state: FREE` | Qualquer camisa minha com `state: FREE` |
| `BUY_NOW`                     | Camisa com anúncio `SALE` ativo, pelo preço pedido       | Só dinheiro                             |

### deals

```ts
// deals
{
  _id,
  origin: { type: 'PROPOSAL' | 'AUCTION', refId },
  partyIds: [userId, userId],
  shirtIds: [id],
  shipments: [{                                 // uma remessa por direção
    fromUserId, toUserId,
    items: [{ shirtId, team, season, size, condition, photo }],   // snapshot
    toAddress: { ... },                                           // snapshot
    shipBy, trackingCode?, shippedAt?, receivedAt?, autoConfirmed?
  }],
  payment?: { payerId, payeeId, amountCents, holdId },
  status: 'AWAITING_SHIPMENT' | 'IN_TRANSIT' | 'IN_DISPUTE' | 'COMPLETED' | 'CANCELLED',
  active: bool,                                 // true até COMPLETED ou CANCELLED
  dispute?: {
    openedBy, reason: 'FAKE' | 'DAMAGED' | 'NOT_RECEIVED' | 'OTHER',
    description, photos: [url], openedAt,
    resolution?: { decision: 'FAVOR_COMPLAINANT' | 'FAVOR_RESPONDENT', mediatorId, justification, resolvedAt }
  },
  history: [{ from, to, at, byUserId?, reason }],
  completedAt?, cancelledAt?, version, createdAt, updatedAt
}
```

| Índice                                          | Para quê                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `{ shirtIds }` único, parcial em `active: true` | Última linha de defesa: uma camisa em no máximo um negócio ativo |
| `{ partyIds, status, createdAt: -1 }`           | Meus negócios                                                    |
| `{ status, 'shipments.shipBy' }`                | Job de prazo de envio                                            |
| `{ status, 'shipments.shippedAt' }`             | Job de confirmação automática                                    |
| `{ status }` parcial em `IN_DISPUTE`            | Fila do mediador                                                 |

- **Remessas em vez de "obrigações por parte":** troca = 2 remessas; compra = 1 remessa + `payment`; troca com dinheiro = 2 remessas + `payment`. O status sai das remessas (todas enviadas → `IN_TRANSIT`; todas recebidas → `COMPLETED`), por uma função pura.
- **Disputa embutida:** no máximo uma por negócio, lida junto com ele; abrir a disputa muda o status na mesma escrita.
- **`history` embutido** registra cada transição (de, para, quem, por quê). Dispensa uma collection de auditoria separada e ajuda o mediador.

### core

```ts
// domain_events: outbox
{ _id, type, payload, occurredAt, status: 'PENDING' | 'PROCESSED' | 'FAILED', attempts, lastError?, processedAt? }
// índice { status, occurredAt }

// notifications
{ _id, userId, type, message, link, readAt?, createdAt }
// índice { userId, readAt, createdAt: -1 }
```

Idempotência dos eventos: o handler aplica o efeito (por exemplo, o `$inc` na reputação) e marca o evento como processado **na mesma transação**. Ou as duas coisas acontecem, ou nenhuma.

### auction (esboço)

```ts
// auctions
{ _id, shirtId, listingId, sellerId, startingCents, minIncrementCents,
  currentBid?: { bidderId, amountCents, holdId, at },
  endsAt, originalEndsAt, status: 'OPEN' | 'CLOSED' | 'CANCELLED', dealId?, version }

// bids: histórico
{ _id, auctionId, bidderId, amountCents, at }
```

O lance usa compare-and-set na `version` do leilão: dois lances simultâneos, o segundo encontra outra versão e é recusado. O novo `endsAt` (anti-sniper) é calculado pela regra pura.

### Decisões registradas

| Decisão                            | Alternativa descartada                         | Motivo                                                                   |
| ---------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| `shirts` + `listings` separados    | Só anúncios; ou camisa com anúncio como estado | Ciclos de vida diferentes: acervo público, revenda e procedência         |
| Troca como `openToTrade` na camisa | Exigir anúncio para trocar                     | O dono decide no cadastro; evita spam sem burocracia                     |
| Reputação embutida em `users`      | Collection e módulo próprios                   | Menos uma collection e um módulo; idempotência pela transação do handler |
| Disputa embutida em `deals`        | Collection `disputes`                          | Uma por negócio, lida junto, escrita atômica                             |
| Escrow como soma de holds          | Documento único de conta do sistema            | Evita write conflict em toda transação                                   |
| Fotos por URL                      | Upload de arquivo                              | Formato não é a complexidade que importa                                 |

## 6. Infraestrutura compartilhada (`core/`)

Tudo aqui é mecânica reutilizável, sem regra de negócio. Essa base é montada antes de o repositório ser aberto para o time, para que todos comecem do mesmo padrão.

| Peça                  | Como funciona                                                                                                                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transação             | `runInTransaction(fn)` abre uma `session`, guarda no `AsyncLocalStorage` (o contexto) e roda `session.withTransaction()`. O `BaseRepository` pega a session de lá sozinho. O driver pode reexecutar `fn` em caso de conflito, então dentro dela não pode haver efeito externo (e-mail, HTTP). |
| Mongo                 | Transação exige replica set. Em desenvolvimento, `npm run db` sobe um replica set de 1 nó (mongodb-memory-server), sem Docker. Nos testes, `MongoMemoryReplSet`.                                                                                                                              |
| Dinheiro (`money.ts`) | Funções puras de centavos: somar, dividir, formatar. Nenhum `float` no sistema.                                                                                                                                                                                                               |
| Carteira              | Collection `accounts` com o saldo materializado (`availableCents`, `heldCents`), alterado só por `$inc` condicional. Collection `ledger_entries` registra cada movimentação em partidas dobradas (soma zero): é a auditoria e o extrato.                                                      |
| Erros                 | `DomainError(kind, code, message, details?)`, com `kind` em validation, unauthorized, forbidden, not_found, conflict ou business_rule, e a função `invalidTransition(...)`. Convertidos em HTTP pelo `error-handler`.                                                                         |
| Auth                  | Senha com bcrypt; JWT assinado com `jose` em cookie httpOnly. Papéis `USER` e `MEDIATOR`.                                                                                                                                                                                                     |
| Clock                 | `clock.now()`: o único lugar do sistema que cria a data atual. Nos testes de integração dá para fixar.                                                                                                                                                                                        |
| Eventos               | `eventBus.publish()` grava em `domain_events` na transação corrente; `handlers.ts` registra os handlers.                                                                                                                                                                                      |

## 7. Fluxo de ponta a ponta: "Comprar agora"

Compra direta é uma proposta só com dinheiro, no preço pedido, aceita automaticamente. Ela passa por todas as camadas e usa o mesmo aceite atômico da troca.

1. **Front:** o usuário abre um anúncio de venda, clica em "Comprar por R$ 350" e o client envia `POST /proposals { mode: 'BUY_NOW', requestedShirtIds: [x], cashCents: 35000 }`.
2. **Route:** o Zod valida o formato, o `AuthHandler` identifica o usuário e o `TransactionHandler` abre a transação.
3. **Service** `TradeService.buyNow()`:
   1. Carrega a camisa, o anúncio ativo dela e a reputação do comprador.
   2. Regra `createProposal()`: existe anúncio `SALE` ativo, valor igual ao preço pedido, comprador diferente do dono, comprador não suspenso.
   3. `wallet.hold(comprador, 35000)`: compare-and-set no saldo, ou erro 422 se não houver saldo.
   4. Grava a proposta.
   5. Regra `acceptProposal()` com aceite automático.
   6. `reserveIfFree(x)`: compare-and-set na camisa, ou **409 se outra pessoa comprou ou fechou troca no mesmo milissegundo**. O anúncio passa a `RESERVED`.
   7. Move a retenção para o escrow, abre o Deal, invalida propostas concorrentes pela camisa, publica `PROPOSAL_ACCEPTED`.
4. **Transação confirma.** Qualquer erro em qualquer passo desfaz tudo, inclusive a retenção do saldo.
5. **Depois:** o vendedor informa o rastreio (`PATCH /deals/:id/ship`), o comprador confirma (`/receive`) e a regra `completeDeal()` decide a liquidação: o escrow vai para o vendedor, a camisa muda de dono (entra no acervo do comprador, com uma entrada em `ownerHistory`) e o anúncio fecha como `SOLD`. O evento `DEAL_COMPLETED` dispara reputação e notificações.

**O contraste com o projeto anterior:** no Mercado-Livre-React, o navegador calculava o novo estoque e mandava um PUT sobrescrevendo o produto. Isso deixava a regra no cliente, permitia vender o mesmo item duas vezes (lost update) e não tinha atomicidade entre os itens do carrinho. Aqui, o cliente só expressa a intenção ("quero comprar"); o servidor decide e o banco garante. Esse antes e depois é um bom case para a apresentação.

## 8. Estratégia de testes

A maioria dos testes fica nas rules: rodam em milissegundos, sem banco, sem mock e sem relógio. Testes com banco ficam para o que só o banco garante (transação, compare-and-set, índices). É a pirâmide do curso: "maximizar feedback útil ao menor custo".

| Camada                | Tipo                      | Ferramenta                                 | O que provar                                                                                          |
| --------------------- | ------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Rules                 | Unitário puro (a maioria) | Vitest (mesma API do Jest)                 | Toda transição válida e inválida em tabela (`it.each`), prazos com datas fixas, anti-sniper, centavos |
| Rules da carteira     | Propriedade               | fast-check                                 | Para qualquer sequência de operações: soma zero, nenhum saldo negativo, nenhum centavo some           |
| Services + routes     | Integração                | supertest + MongoMemoryReplSet + factories | Fluxos completos, mapeamento de erros, rollback da transação                                          |
| Repositories atômicos | Concorrência              | `Promise.all` com 10 requisições           | 10 compras da mesma camisa: 1 sucesso e 9 respostas 409; saldo final exato                            |
| Jobs                  | Integração                | Handler chamado direto com relógio fixo    | Expiração e prazos com efeito único (idempotência)                                                    |
| Front                 | E2E (poucos)              | Playwright                                 | 2 ou 3 jornadas: anunciar, receber proposta, aceitar, enviar, concluir                                |

Exemplo do estilo de teste das rules:

```ts
it("RN-16: só o destinatário aceita a proposta", () => {
  const proposal = aProposal({ status: "PENDING", receiverId: "bob" });
  expect(() => acceptProposal({ proposal, actorId: "alice", shirts: [aShirt()], now: NOW })).toThrow(
    expect.objectContaining({ kind: "forbidden" })
  );
});
```

**Convenção:** cada regra de negócio ganha um ID (`RN-16`) no documento de domínio, e o nome do teste cita esse ID. Assim fica fácil mostrar na apresentação que cada regra tem teste.

## 9. Como garantir que a arquitetura seja respeitada

Nada de depender só de combinado: "princípios precisam virar restrições executáveis" (deck _The Architecture of Change_). O processo também é avaliado, então o histórico no GitHub precisa contar a história do projeto.

### Lint de arquitetura no CI

Ainda não ativado: entra depois dos primeiros módulos. Dá para fazer com `no-restricted-imports` do ESLint, ou com `eslint-plugin-boundaries` / `dependency-cruiser`:

- `*.rules.ts` não importa mongoose, express, repositories nem services.
- Um módulo só importa outro pelo `index.ts`.
- `client/` não importa `server/`.

### Pipeline (GitHub Actions, em todo PR)

formatação → lint → tipos → testes (os unitários e os que usam banco rodam juntos). O workflow é `.github/workflows/ci.yml`. Meta: menos de 5 minutos. Build quebrado na `main` é prioridade zero: ninguém faz merge de outra coisa antes de voltar ao verde.

### Fluxo de Git (trunk-based)

- `main` protegida: sem push direto, PR com 1 aprovação e CI verde.
- Branches curtas (idealmente menos de 2 dias), nomeadas `tipo/descricao`, por exemplo `feat/aceitar-proposta`.
- PRs pequenos (meta: menos de 400 linhas). A descrição do PR vem da mensagem do commit e explica o que mudou e por quê.
- Commits no padrão Conventional Commits: `feat(trading): ...`, `test(wallet): ...`, `fix(deals): ...`. Tipos e escopos válidos estão em `commitlint.config.js`; ao commitar, rodam a formatação, o lint e a validação da mensagem.
- Revisar os PRs dos colegas em até 24h antes de abrir novos, para a revisão não virar gargalo.
- Squash merge: cada commit na `main` corresponde a um PR revisado.

### Documentação no repositório

- `README.md`: como rodar o projeto do zero e como contribuir.
- `docs/arquitetura.md`: este documento.
- `AGENTS.md`: as regras de cada camada, curtas, para as pessoas e para as ferramentas de IA seguirem.

## 10. Front-end, divisão do trabalho e próximos passos

### Front-end

O professor liberou IA para o front, então o esforço humano vai para o backend. Mesmo assim, todo código de front gerado por IA passa por PR e revisão.

- Vite + React + **TypeScript** + Tailwind + shadcn, react-router e react-hook-form.
- **TanStack Query** para os dados do servidor (em vez de guardar tudo num Context).
- Uma pasta por funcionalidade: `features/catalog`, `features/trading`, `features/deals`, `features/wallet`, `features/auction`.
- Tipos e validação dos formulários vêm do `shared/`. Se o contrato da API mudar, o front quebra na compilação, não na demo.
- **O front não tem regra de negócio.** No máximo esconde um botão; quem decide é o servidor.

### Divisão do trabalho

Cada pessoa é dona de um conjunto de módulos e faz a fatia completa: rules, service, routes, testes e o front da sua funcionalidade. Isso deixa a contribuição de cada um visível no histórico.

| Pessoa | Módulos                                            | Desafio principal                                                                      |
| ------ | -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1      | catalog (acervo e anúncios) + wallet               | Ledger de partidas dobradas, testes de propriedade e a trava de concorrência da camisa |
| 2      | trading + deals                                    | Máquinas de estado da proposta e do negócio, concorrência no aceite e prazos           |
| 3      | users (com reputação) + core (eventos, HTTP, jobs) | A infraestrutura que os outros módulos usam                                            |
| Todos  | auction (se o checkpoint passar)                   | Reaproveita os módulos acima                                                           |

Todo PR é revisado por outra pessoa.

### Próximos passos

- [x] Core básico: erros, dinheiro, relógio, configuração, contexto, transação, índices e repository base
- [x] Infraestrutura de testes com banco em memória e CI
- [x] Models e índices das collections do núcleo (seção 5)
- [x] Repositories, rules e testes de cada módulo
- [x] O que falta do core: eventos (outbox), camada HTTP, jobs e `server.ts`
- [x] Módulo `users` (login e reputação)
- [x] Seed de demonstração e README
- [ ] Regras de arquitetura no lint
- [ ] Front-end
