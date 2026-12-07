import { createApp } from "./app";
import { loadConfig } from "./core/config";
import { connectDatabase, disconnectDatabase } from "./core/database/connection";
import { syncIndexes } from "./core/database/sync-indexes";
import { registerEventHandlers } from "./handlers";
import { startJobs } from "./jobs";

// as models precisam ser importadas antes do syncIndexes criar os índices delas
import "./models";

const config = loadConfig();

await connectDatabase(config.MONGO_URI);
await syncIndexes();

// os handlers antes dos jobs
registerEventHandlers();
const stopJobs = startJobs();

const server = createApp().listen(config.PORT, () => {
  console.log(`API rodando em http://localhost:${config.PORT}`);
});

async function shutdown() {
  stopJobs();
  server.close();
  await disconnectDatabase();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
