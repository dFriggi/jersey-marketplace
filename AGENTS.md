# AGENTS.md

Regras curtas para quem escreve código aqui (pessoas e ferramentas de IA).

**Leia antes:** `docs/arquitetura.md`. A seção 5 lista os campos e índices de cada collection. Onde o documento
divergir do código, vale o código.

## O projeto

Marketplace de camisas de time: acervo de camisas, venda, troca e (se der tempo) leilão. Dinheiro fictício com
escrow. Backend em TypeScript com Express e MongoDB (Mongoose). Dentro de `server/src/`, `core/` é a infraestrutura e
`modules/<nome>/` são os módulos de negócio (catalog, wallet, trading, deals, users).

Comandos: `npm test`, `npm run lint`, `npm run typecheck`, `npm run format`, `npm run db`, `npm run seed`,
`npm run dev`. Como rodar do zero e a lista de rotas estão no `README.md`.

## As regras

1. **Regra de negócio é função pura**, em `*.rules.ts`. Ela recebe fatos (entidades, `now`, quem pediu) e devolve a
   decisão. Não importa `mongoose` nem `express`, não usa `new Date()`, não é `async`, não usa `try/catch`. Ação
   inválida lança um `DomainError`.
2. **Só o repository fala com o banco.** Ele herda `BaseRepository<TDoc, TEntity>` e implementa `toEntity`: devolve
   objetos simples com `id` em texto, nunca documentos do Mongoose nem `ObjectId`. Mudança de estado disputada usa
   `compareAndSet` com o estado esperado no filtro e `$inc: { version: 1 }`, exposta com nome de negócio (por exemplo
   `reserveIfFree`). Não existe update genérico público.
3. **Vários documentos de uma vez = `runInTransaction(fn)`.** Dentro dela não vai efeito externo (e-mail, HTTP): o
   driver pode reexecutar `fn`. E não capture o erro de duplicado para seguir em frente: ele aborta a transação, e o
   driver reexecuta tudo em loop. Deixe o erro subir.
4. **Dinheiro em centavos inteiros** (campos `*Cents`, funções em `core/money.ts`). **Hora vem de `clock.now()`**
   (`core/clock.ts`), nunca de `new Date()` fora dali; as regras recebem `now` por parâmetro.
5. **Um módulo só usa outro pelo `index.ts` dele.** De dados de outro módulo, guarde só o id.

## Erros

`new DomainError(kind, code, message, details?)`. O `kind` é `validation`, `unauthorized`, `forbidden`, `not_found`,
`conflict` ou `business_rule`. O `code` é estável (`snake_case`, em inglês) e é o que o front e os testes usam. Para
transição de estado proibida, use `invalidTransition(entity, from, to)`.

## Models

- `{ timestamps: true, versionKey: false }` e o nome da collection explícito.
- Quem tem estado leva `status` (ou `state`) e `version: number`.
- Subdocumentos de histórico ou snapshot com `_id: false`.
- Índice único parcial usa um booleano (`open`, `active`) no `partialFilterExpression`.
- Registrar com `mongoose.models.X ?? model(...)` (o Node não aceita `import { models } from "mongoose"`), como em `server/test/helpers/test-item.ts`.
- Os índices só existem se o `syncIndexes()` rodar (o `autoIndex` está desligado) **e** o arquivo da model tiver sido
  importado antes.

## Testes

- Regras: testes unitários ao lado do arquivo (`x.rules.test.ts`), sem banco. Use `it.each` para tabelas de
  transições.
- Testes com banco ficam em `server/test/` e chamam `useTestDatabase()` (um banco novo por arquivo). Importe a model
  no topo do arquivo de teste.
- Concorrência: dispare várias chamadas com `Promise.allSettled` e confira que só uma vence.

## Git

Branches curtas (`feat/descricao`). Commits `tipo(escopo): descrição` (tipos e escopos em `commitlint.config.js`). PR
pequeno, revisado por outra pessoa, com o CI verde. Não usamos issues.

## Onde fica cada coisa

- Rotas: `modules/<nome>/*.routes.ts`, com `validate(Schema, req.x)`, `requireAuth` e `requireRole("MEDIATOR")`
  (`core/http/`). Ao criar uma rota, atualize a lista no `README.md`.
- Jobs: `server/src/jobs.ts`. Cada job processa um lote, um item por transação, e loga a falha de um item sem parar os
  outros.
- Eventos: o service publica na transação (`core/events/publisher.ts`). O módulo que reage exporta um
  `registerXHandlers()` pelo `index.ts`, chamado em `server/src/handlers.ts`.
- Models: toda model nova entra em `server/src/models.ts`, senão o `syncIndexes()` não cria os índices dela.
- Seed: `server/src/seed.ts` monta os dados de demonstração pelos services. Se uma regra mudar e o seed quebrar, o
  `test/seed.test.ts` avisa.

## O que ainda não existe

`BaseService`, `worker.ts`, notificações, avaliações, `matching`, `auction` e as regras de arquitetura no lint. Não
invente essas APIs: se precisar de uma delas, avise antes.
