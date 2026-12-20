# Architecture

```
src/
├── index.ts               entry point: config, logger, HTTP server, graceful shutdown
├── app.ts                 Express app: OAuth routes, /health, the MCP endpoint
├── config.ts              environment parsing and validation (zod)
├── logger.ts              JSON-lines logger with secret redaction
├── auth/
│   ├── oauth.ts           OAuth 2.1 server: discovery, registration, authorize, token, bearer check
│   ├── tokens.ts          HMAC-signed stateless tokens
│   ├── rateLimit.ts       failed sign-in limiter, single-use code set
│   └── pages.ts           consent page HTML
├── invoiceninja/
│   ├── client.ts          Invoice Ninja v5 REST client (JSON, multipart, files, pagination, errors)
│   ├── constants.ts       entities, statuses, bulk actions, reports, charts, templates, blocked paths
│   └── format.ts          compact views of records for the workflow tools
├── mcp/
│   ├── tool.ts            ToolDefinition type, defineTool, result helpers, shared schemas
│   ├── server.ts          tool catalogue (ALL_TOOLS), filtering, MCP server factory, instructions
│   └── tools/             one module per area (overview, clients, projects, billing, records,
│                          communication, files, insights, advanced)
└── data/fields.json       field reference generated from the official OpenAPI spec
```

## Request flow

1. A client discovers auth through `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registers, and sends the user to `/mcp/oauth/authorize`. The user enters the password, and the client exchanges the code at `/mcp/oauth/token`.
2. Each `POST /mcp` passes `requireBearer`, then gets a **fresh** `McpServer` with a stateless `StreamableHTTPServerTransport` (JSON responses). Nothing is kept between requests, so the server scales horizontally and restarts cleanly.
3. Tool handlers receive `{ client, config }`. They call Invoice Ninja through `InvoiceNinjaClient` and return results through `jsonResult` / `fileResult`. Thrown errors become MCP tool errors (`isError: true`) with Invoice Ninja's message.

## Adding a tool

1. Pick the module in `src/mcp/tools/` (or add one and include it in `ALL_TOOLS` in `src/mcp/server.ts`).
2. Define it:

   ```ts
   defineTool({
     name: "list_vendors_with_balance", // snake_case, unique
     title: "List vendors with a balance",
     category: "Reports & insights",
     description: "What it does and when to use it, written for the model.",
     readOnly: true, // set destructive / external when they apply
     input: { min_balance: z.number().default(0) },
     async handler({ min_balance }, { client }) {
       const vendors = await client.list("vendors");
       return jsonResult(vendors.filter((v) => Number(v.balance) >= min_balance));
     },
   });
   ```

3. Add a test in `test/tools.test.ts`, and extend `test/helpers/mockInvoiceNinja.ts` if the tool calls an endpoint the mock doesn't have.
4. Run `npm run docs:tools` to regenerate [tools.md](tools.md), then `npm run check`.

Guidelines:

- Prefer one clear tool over options that change what a tool does.
- Mark anything that emails, charges or calls outside Invoice Ninja as `external: true`, and say in the description that it needs the user's approval.
- Return compact data (`compact()`), and never return the API token or other secrets.
- Keep Invoice Ninja specifics (ids, statuses, endpoints) in `invoiceninja/`, not in tool modules.

## Updating the field reference

`src/data/fields.json` is generated from Invoice Ninja's OpenAPI spec:

```bash
npm run fields:generate            # downloads v5-stable openapi/api-docs.yaml
npm run fields:generate -- ./api-docs.yaml
```
