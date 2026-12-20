# Connecting clients

The MCP endpoint is `{PUBLIC_URL}{MCP_PATH}`, e.g. `https://mcp.example.com/mcp`. It speaks MCP over **streamable HTTP** (stateless, JSON responses) and requires an OAuth access token. Clients find the sign-in automatically through the standard discovery documents.

## Claude (web, desktop and mobile)

1. Open **Settings → Connectors → Add custom connector**. On Team and Enterprise plans an owner may need to add it under the organization's settings.
2. Name: `Invoice Ninja`. URL: `https://mcp.example.com/mcp`. Leave the OAuth client id and secret empty, because the server registers Claude automatically.
3. Press **Connect**. A page on your server asks for the MCP password. Enter it and press **Allow access**.
4. Back in Claude, ask something like "show my dashboard". On a new instance, ask Claude to run `setup_custom_fields` once, so the project status and deployed fields get labels in the Invoice Ninja web app.

Connectors added on claude.ai are also available in the Claude desktop and mobile apps.

## Claude Code

```bash
claude mcp add --transport http invoiceninja https://mcp.example.com/mcp
```

Then run `/mcp` inside Claude Code to sign in. Claude Code's local callback uses `localhost`, which is allowed by default.

## MCP Inspector (testing)

```bash
npx @modelcontextprotocol/inspector
```

Choose the **Streamable HTTP** transport, enter the URL and use **Open Auth Settings → Quick OAuth Flow**. The Inspector's callback runs on `localhost`, which is allowed by default.

## Other MCP clients

Any client that supports the MCP authorization spec (OAuth 2.1 with PKCE and dynamic client registration) works. Add the client's OAuth redirect host to `OAUTH_ALLOWED_REDIRECT_HOSTS`. For example, a client that redirects to `https://app.example-client.com/oauth/callback` needs:

```
OAUTH_ALLOWED_REDIRECT_HOSTS=claude.ai,claude.com,localhost,127.0.0.1,[::1],app.example-client.com
```

Registration with any other redirect host is refused, and the server logs which host was refused.

## Signing out

- Remove the connector in the client to stop that client.
- Change `MCP_LOGIN_PASSWORD` (or set or change `MCP_SIGNING_SECRET`) and restart to sign **every** client out.
