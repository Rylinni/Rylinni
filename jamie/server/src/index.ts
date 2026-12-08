import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await buildApp(config);

if (!config.anthropicApiKey) {
  app.log.warn("ANTHROPIC_API_KEY is not set: Jamie can only pull up things named outright.");
}
if (!config.serperApiKey) {
  app.log.info("SERPER_API_KEY is not set: images come from Wikipedia and Openverse.");
}
if (!config.deepgramApiKey) {
  app.log.warn("DEEPGRAM_API_KEY is not set: Jamie will accept typed lines only.");
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.port, host: config.host });
