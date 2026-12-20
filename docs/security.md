# Security

This server gives an AI client access to your invoicing data: client details, amounts and payment history. This page explains how access is controlled and how to harden a deployment.

## Who can call the tools

Every MCP request needs an **OAuth access token** issued by this server. To get one, a person has to:

1. Use a client registered with a redirect URI on an **allowed host** (`OAUTH_ALLOWED_REDIRECT_HOSTS`, which defaults to Claude and loopback addresses).
2. Complete the authorization page by typing the **MCP password** (`MCP_LOGIN_PASSWORD`, 12+ characters).
3. Prove possession of the PKCE verifier (S256 only) when exchanging the code.

Discovery documents, the consent page, the registration endpoint and the health check are public. They reveal no data. The health check reports only whether the token and password are set.

## Token design

- Client ids, authorization codes, access tokens and refresh tokens are **HMAC-SHA256-signed** payloads (`base64url(payload).base64url(mac)`), so the server keeps no state.
- The signing key is `SHA-256("in-mcp-v1|" + MCP_LOGIN_PASSWORD + "|" + MCP_SIGNING_SECRET)`. Changing either value **revokes every token at once**.
- Access tokens carry an audience (`{PUBLIC_URL}{MCP_PATH}`) and are refused by any other deployment. They last 1 hour by default, and refresh tokens last 60 days.
- Authorization codes last 5 minutes and are single-use per process.
- Payloads are signed, not encrypted. They contain no secrets: only a hash of the client id, an expiry and a random id.

There is no per-token revocation list. To cut off one client, remove its connector. To cut off everyone, rotate the password or the signing secret.

## Brute-force protection

Wrong passwords are limited to 5 per IP per 15 minutes, and 30 per hour across all IPs, which covers spoofed IPs. The client IP comes from `CF-Connecting-IP` or the proxy's `X-Forwarded-For` when `TRUST_PROXY=true`. Password comparison is constant-time.

## What the tools can do

The Invoice Ninja API token has the permissions of the user who created it, and so does the MCP. Create the token as a user with only the permissions you want to grant.

Tools are annotated for the model (`readOnlyHint`, `destructiveHint`, `openWorldHint`), and the following can reach people or money outside Invoice Ninja:

| Tool / action                                        | Effect                                       |
| ---------------------------------------------------- | -------------------------------------------- |
| `send_email`                                         | Emails a document to a client or vendor      |
| `bulk_action` with `email`, `send_email`, `send_now` | Emails documents or sends recurring invoices |
| `bulk_action` with `auto_bill`                       | Charges the client's saved payment method    |
| `refund_payment` with `gateway_refund: true`         | Sends money back through the payment gateway |
| `client_statement` with `email_to_client: true`      | Emails a statement                           |
| `create_record` with `query.send_email`              | Emails a new document                        |
| `api_request`                                        | Any endpoint not refused below               |

Creating quotes and invoices with the workflow tools **never** emails anyone. The server's instructions tell the model to use the outward-reaching tools only when the user asked for that exact step, and clients like Claude also ask before running write tools.

`api_request` refuses: sign-in and logout, token refresh, self-update, licence claims, purchases, one-time tokens, API tokens, passkeys, support, user password routes, deleting the company, path traversal and absolute URLs.

## Hardening checklist

- [ ] Serve only over HTTPS, behind a reverse proxy, and set `TRUST_PROXY` to match.
- [ ] Use a long, unique `MCP_LOGIN_PASSWORD`, and set `MCP_SIGNING_SECRET` to a random 32+ byte value.
- [ ] Keep `OAUTH_ALLOWED_REDIRECT_HOSTS` to the clients you use.
- [ ] Create the Invoice Ninja API token for a user with only the permissions you need.
- [ ] Consider `DISABLED_TOOLS=api_request,refund_payment` and, if you only want reporting, `READ_ONLY=true`.
- [ ] Keep `IN_API_TOKEN` and `MCP_LOGIN_PASSWORD` in your platform's secret store, never in the repository.
- [ ] Watch the logs: `sign-in failed`, `sign-in locked` and `client registration refused` are logged with the IP or host.
- [ ] Keep the image up to date. Dependabot and CI run on the repository.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
