import mongoose from "mongoose";
import { DEFAULT_MONGO_URI } from "../src/core/config";
import { connectDatabase, disconnectDatabase } from "../src/core/database/connection";
import { syncIndexes } from "../src/core/database/sync-indexes";
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from "../src/seed";
import "../src/models";

/*
 * npm run seed (com o banco do npm run db rodando)
 * APAGA o banco e cria os dados de demonstração do zero
 */

if (process.env.NODE_ENV === "production") {
  console.error("O seed apaga o banco inteiro e não roda em produção");
  process.exit(1);
}

const uri = process.env.MONGO_URI ?? DEFAULT_MONGO_URI;

await connectDatabase(uri);
await mongoose.connection.dropDatabase();
await syncIndexes();

await seedDemo();
await disconnectDatabase();

console.log(`Banco ${uri} recriado com os dados de demonstração.`);
console.log(`Todos entram com a senha ${DEMO_PASSWORD}:`);
for (const user of Object.values(DEMO_USERS)) console.log(`  ${user.email.padEnd(22)} ${user.name}`);
