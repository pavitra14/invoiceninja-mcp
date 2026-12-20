import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Express } from "express";
import { createOAuthRouter, requireBearer } from "./auth/oauth.js";
import { TokenSigner } from "./auth/tokens.js";
import { passwordReady, type Config } from "./config.js";
import { InvoiceNinjaClient } from "./invoiceninja/client.js";
import type { Logger } from "./logger.js";
import { buildMcpServer, enabledTools } from "./mcp/server.js";

export interface AppDeps {
  config: Config;
  log: Logger;
  client?: InvoiceNinjaClient;
}

/**
 * Builds the HTTP app: OAuth discovery and endpoints, health check, and the MCP endpoint
 * (streamable HTTP, stateless: a fresh MCP server per request).
 */
export function createApp({ config, log, client }: AppDeps): Express {
  const inClient =
    client ??
    new InvoiceNinjaClient({
      baseUrl: config.invoiceNinjaUrl,
      token: config.invoiceNinjaToken,
      apiSecret: config.invoiceNinjaApiSecret,
    });
  const signer = new TokenSigner(config.signingKey);
  const p = config.mcpPath;
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "30mb" }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version");
    res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    if (req.method === "OPTIONS") return void res.status(204).end();
    next();
  });

  app.use(createOAuthRouter(config, signer, log));

  app.get(`${p}/health`, (_req, res) => {
    res.json({
      ok: true,
      version: config.version,
      password_set: passwordReady(config),
      api_token_set: inClient.configured,
      read_only: config.readOnly,
      tools: enabledTools(config).length,
    });
  });

  const auth = requireBearer(config, signer);
  app.post(p, auth, async (req, res) => {
    const server = buildMcpServer({ client: inClient, config });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      const body = req.body as { method?: string; params?: { name?: string } } | undefined;
      if (body?.method === "tools/call") log.info("tool call", { tool: body.params?.name });
    } catch (e) {
      log.error("mcp request failed", { error: (e as Error).message });
      if (!res.headersSent)
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  });
  const notAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).set("Allow", "POST").json({ error: "This server is stateless: use POST" });
  };
  app.get(p, auth, notAllowed);
  app.delete(p, auth, notAllowed);

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });
  return app;
}
