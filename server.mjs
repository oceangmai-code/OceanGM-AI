import http from "node:http";
import { ALIASES, loadConfig, publicBrain, VERSION } from "./src/config.mjs";
import { MEDIA_ALIASES } from "./src/media.mjs";
import { createApp } from "./src/app.mjs";
import { log } from "./src/util.mjs";
import path from "node:path";

const config = loadConfig();
const app = await createApp(config);
const port = Number.parseInt(process.env.PORT || "3000", 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("PORT must be an integer between 1 and 65535.");
  process.exit(1);
}
const host = process.env.HOST || "0.0.0.0";

const server = http.createServer((req, res) => {
  app.handle(req, res).catch((error) => {
    log("error", "fatal request error", { error: error?.stack || error?.message });
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Internal server error", type: "server_error" } }));
    } else {
      res.end();
    }
  });
});

server.requestTimeout = 0;
server.headersTimeout = 65000;
server.keepAliveTimeout = 65000;

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error("Port " + port + " is already in use. Set PORT to another number.");
    process.exit(1);
  }
  throw error;
});

server.listen(port, host, () => {
  const providers = Object.entries(config.providers)
    .filter(([id]) => Boolean(config._secrets?.[id]))
    .map(([id]) => id);
  const brain = publicBrain(config);
  console.log("");
  console.log("  OCEAN AI " + VERSION);
  console.log("  local    http://localhost:" + port);
  console.log("  provider " + (providers.length ? providers.join(", ") : "none yet"));
  console.log("  brain    " + (brain.configured ? brain.provider + (brain.model ? " · " + brain.model : "") : "not connected — paste a key in Settings"));
  console.log("  models   " + Object.keys(ALIASES).join(", "));
  console.log("  media    " + Object.keys(MEDIA_ALIASES).join(", "));
  console.log("  admin    data/ADMIN_KEY.txt (first run only)");
  console.log("");
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log("\n" + signal + " - shutting down");
  server.close(async () => {
    await app.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(0);
  }, 5000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (error) => {
  log("error", "unhandled rejection", { error: error?.stack || error?.message });
});
