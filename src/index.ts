#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createApp } from "./app.js";
import { loadConfig, passwordReady } from "./config.js";
import { createLogger } from "./logger.js";
import { enabledTools } from "./mcp/server.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

let config;
try {
  config = loadConfig(process.env, pkg.version);
} catch (e) {
  console.error((e as Error).message);
  console.error("See docs/configuration.md for every option.");
  process.exit(1);
}
const log = createLogger(config.logLevel);
const app = createApp({ config, log });

const server = app.listen(config.port, config.host, () => {
  log.info("invoiceninja-mcp started", {
    version: config.version,
    listen: `${config.host}:${config.port}`,
    endpoint: `${config.publicUrl}${config.mcpPath}`,
    invoice_ninja: new URL(config.invoiceNinjaUrl).host,
    tools: enabledTools(config).length,
    read_only: config.readOnly,
    password_set: passwordReady(config),
    api_token_set: Boolean(config.invoiceNinjaToken),
  });
  if (!passwordReady(config))
    log.warn("MCP_LOGIN_PASSWORD is missing or shorter than 12 characters: nobody can connect until it is set");
  if (!config.invoiceNinjaToken) log.warn("IN_API_TOKEN is not set: tool calls will fail until it is set");
});

const shutdown = (signal: string) => {
  log.info("shutting down", { signal });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
