import { loadConfig, loadLocalEnvFile } from "./config.js";
import { createApp } from "./app.js";

loadLocalEnvFile();
const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.port, () => {
  console.log(
    `[server] Translate proxy listening on http://localhost:${config.port} (provider=${config.provider}, env=${config.nodeEnv})`,
  );
});

function shutdown(signal: string) {
  console.log(`[server] Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
