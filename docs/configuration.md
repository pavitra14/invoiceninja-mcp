# Configuration

All configuration comes from environment variables. The server checks them at start-up and exits with a clear message if something is wrong. See [`.env.example`](../.env.example) for a template.

## Required

| Variable             | Example                        | Description                                                                                                                                                                      |
| -------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`         | `https://crm.example.com`      | The public origin clients use to reach this server. It's used in OAuth metadata and token audiences, so it must match what clients see, including the scheme. No trailing slash. |
| `IN_URL`             | `https://invoices.example.com` | Base URL of your Invoice Ninja v5 instance. It can be an internal address such as `http://invoiceninja:9000` if the container can reach it.                                      |
| `IN_API_TOKEN`       |                                | Invoice Ninja API token (**Settings → Account Management → Integrations → API Tokens**). The server starts without it, but tool calls fail until it is set.                      |
| `MCP_LOGIN_PASSWORD` |                                | The password asked on the connect page, 12 characters or more. Until it is set, nobody can connect.                                                                              |

## Endpoint and network

| Variable        | Default   | Description                                                                                                                                                  |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MCP_PATH`      | `/mcp`    | Path of the MCP endpoint. The OAuth endpoints live under it (`/mcp/oauth/...`), and so does the health check (`/mcp/health`).                                |
| `PORT`          | `3000`    | Port to listen on.                                                                                                                                           |
| `HOST`          | `0.0.0.0` | Interface to listen on.                                                                                                                                      |
| `TRUST_PROXY`   | `true`    | Trust `X-Forwarded-*` headers from your reverse proxy. The client IP is used for sign-in rate limiting. Set it to `false` if the server is exposed directly. |
| `IN_API_SECRET` |           | Sent as `X-API-SECRET`. Only needed if your Invoice Ninja sets `API_SECRET`.                                                                                 |

## OAuth

| Variable                       | Default                                          | Description                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OAUTH_ALLOWED_REDIRECT_HOSTS` | `claude.ai,claude.com,localhost,127.0.0.1,[::1]` | Comma-separated hosts that clients may register as OAuth redirect targets. `*.example.com` allows subdomains, and `*` allows any https host (not recommended). Add your client's host when you use a client other than Claude. |
| `ACCESS_TOKEN_TTL_SECONDS`     | `3600`                                           | Access token lifetime (60 to 86400).                                                                                                                                                                                           |
| `REFRESH_TOKEN_TTL_SECONDS`    | `5184000` (60 days)                              | Refresh token lifetime.                                                                                                                                                                                                        |
| `MCP_SIGNING_SECRET`           |                                                  | Optional extra secret mixed into the key that signs client ids, codes and tokens. Change it, or `MCP_LOGIN_PASSWORD`, to sign every client out at once.                                                                        |

## Tool safety

| Variable         | Default | Description                                                                                                                                  |
| ---------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `READ_ONLY`      | `false` | When `true`, only read-only tools are registered: nothing can be created, changed, emailed or deleted.                                       |
| `DISABLED_TOOLS` |         | Comma-separated tool names that are not registered at all, e.g. `api_request,send_email,refund_payment`. See the [tool reference](tools.md). |

## Data model mapping

The workflow tools keep a few extra facts in Invoice Ninja's custom fields (`custom_value1` to `custom_value4`). Remap them if those slots are already in use. See [data model](data-model.md).

| Variable                       | Default                                               | Stores                                                       |
| ------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------ |
| `FIELD_PROJECT_STATUS`         | `custom_value1`                                       | Project status                                               |
| `FIELD_PROJECT_DEPLOYED`       | `custom_value2`                                       | Project deployed flag (`1`/`0`)                              |
| `FIELD_PROJECT_DEPLOYED_URL`   | `custom_value3`                                       | Project deployed URL                                         |
| `FIELD_ITERATION_DEPLOYED`     | `custom_value1`                                       | Iteration (task) deployed flag                               |
| `FIELD_ITERATION_DEPLOYED_URL` | `custom_value2`                                       | Iteration deployed URL                                       |
| `FIELD_QUOTE_ITERATION`        | `custom_value1`                                       | The iteration a quote prices                                 |
| `FIELD_INVOICE_ITERATION`      | `custom_value1`                                       | The iteration an invoice bills                               |
| `PROJECT_STATUSES`             | `Lead,Quoted,In progress,In review,Live,Done,On hold` | Choices that `setup_custom_fields` offers for project status |

## Other

| Variable      | Default         | Description                                                                                      |
| ------------- | --------------- | ------------------------------------------------------------------------------------------------ |
| `SERVER_NAME` | `invoice-ninja` | Name reported to MCP clients.                                                                    |
| `LOG_LEVEL`   | `info`          | `debug`, `info`, `warn` or `error`. Logs are JSON lines on stdout, and secrets are never logged. |
