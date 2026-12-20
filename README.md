# invoiceninja-mcp

Remote MCP server for a self-hosted Invoice Ninja v5, served at `https://crm.pavitra.dev/mcp`.
Streamable HTTP (stateless) with a small built-in OAuth 2.1 server (dynamic client registration, PKCE),
so it can be added to Claude as a custom connector.

## Model
client → project (custom fields: Status, Deployed, Deployed URL) → iterations (Invoice Ninja tasks: status, Deployed, Deployed URL, time)
→ quotes per iteration (quote custom field 1 = iteration id) → invoices → payments.

No tool emails a client. Quotes and invoices are created as drafts; "mark sent" only changes status.

## Env
| Var | Purpose |
|---|---|
| `PUBLIC_URL` | Public origin, default `https://crm.pavitra.dev` |
| `IN_URL` | Invoice Ninja base URL, default `PUBLIC_URL` |
| `IN_API_TOKEN` | Invoice Ninja API token |
| `MCP_LOGIN_PASSWORD` | Password asked on the connect page (12+ chars). Changing it signs every client out. |
| `MCP_SIGNING_SECRET` | Optional extra secret mixed into the token signing key |

## Routing (Coolify / Traefik)
Domains on the app, prefix stripping off:
`https://crm.pavitra.dev/mcp`, `https://crm.pavitra.dev/.well-known/oauth-protected-resource`,
`https://crm.pavitra.dev/.well-known/oauth-authorization-server`. Port 3000.

## Run locally
```
npm ci
PUBLIC_URL=http://localhost:3000 IN_URL=https://crm.pavitra.dev IN_API_TOKEN=... MCP_LOGIN_PASSWORD=... node server.js
```
