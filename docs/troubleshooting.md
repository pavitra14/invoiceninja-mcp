# Troubleshooting

Start with the health check: `curl https://your-host/mcp/health`.

```json
{ "ok": true, "version": "1.0.0", "password_set": true, "api_token_set": true, "read_only": false, "tools": 47 }
```

| Symptom                                                                | Likely cause                                                                  | Fix                                                                                                     |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The container exits at start with `Invalid configuration: ...`         | A required variable is missing or malformed                                   | Fix the variable named in the message ([configuration](configuration.md)).                              |
| `/mcp/health` returns Invoice Ninja's page or a 404 from Invoice Ninja | Path routing sends `/mcp` to Invoice Ninja                                    | Route `/mcp` and both `/.well-known/oauth-*` prefixes to this server ([self-hosting](self-hosting.md)). |
| `/mcp/health` 404s from this server                                    | The proxy strips the path prefix                                              | Turn prefix stripping off (Coolify: Advanced → Strip Prefixes).                                         |
| HTTPS error on a name like `mcp.crm.example.com` behind Cloudflare     | Cloudflare's free certificate covers one subdomain level only                 | Use `mcp-crm.example.com` or a path on an existing host.                                                |
| Claude says it can't connect, or loops back to Connect                 | `PUBLIC_URL` doesn't match the public URL (http vs https, wrong host or port) | Set `PUBLIC_URL` to exactly the origin clients use.                                                     |
| The connect page says the password is not set                          | `MCP_LOGIN_PASSWORD` is empty or shorter than 12 characters                   | Set it and restart.                                                                                     |
| Registration fails with `invalid_redirect_uri`                         | The client's redirect host isn't allowed                                      | Add it to `OAUTH_ALLOWED_REDIRECT_HOSTS`. The log shows the refused host.                               |
| "Too many wrong tries"                                                 | 5 wrong passwords from one IP in 15 minutes (or 30 per hour overall)          | Wait, or restart the server to clear the counter.                                                       |
| Tools fail with `IN_API_TOKEN is not set`                              | No token configured                                                           | Create one in Invoice Ninja and set `IN_API_TOKEN`.                                                     |
| Tools fail with `(403): Invalid token`                                 | The token is wrong or was deleted                                             | Create a new token.                                                                                     |
| Tools fail with `(403)` on some endpoints only                         | The token's user lacks the permission                                         | Use a token from a user with the needed permissions.                                                    |
| Tool errors mention `X-API-SECRET` / unauthorized on every call        | Your Invoice Ninja sets `API_SECRET`                                          | Set `IN_API_SECRET` to the same value.                                                                  |
| Everyone was signed out after a change                                 | `MCP_LOGIN_PASSWORD` or `MCP_SIGNING_SECRET` changed                          | This is expected: reconnect the clients.                                                                |
| Custom fields don't show in Invoice Ninja                              | They aren't labelled yet                                                      | Run `setup_custom_fields` once.                                                                         |
| `run_report` returns a hash and "still being prepared"                 | A large report is still running                                               | Wait a moment, then call `api_request` with `POST reports/preview/<hash>`.                              |

Set `LOG_LEVEL=debug` for more detail. Logs never include tokens or passwords.
