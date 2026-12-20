# Self-hosting

The server is one stateless container. It needs:

1. A reachable Invoice Ninja v5 instance and an API token.
2. HTTPS in front of it. MCP clients such as Claude only connect to `https://` URLs.
3. The four required settings: `PUBLIC_URL`, `IN_URL`, `IN_API_TOKEN` and `MCP_LOGIN_PASSWORD` (see [configuration](configuration.md)).

Once it's running, `GET {PUBLIC_URL}{MCP_PATH}/health` returns `{"ok":true, ...}` and tells you whether the token and password are set.

## Where to serve it

Choose one:

- **Its own host name**, e.g. `https://mcp.example.com/mcp`. This is the simplest option: send everything on that host to the container.
- **A path on the Invoice Ninja host**, e.g. `https://invoices.example.com/mcp`. This keeps one domain. Your proxy must send three path prefixes on that host to this container and everything else to Invoice Ninja:
  - `/mcp` (or your `MCP_PATH`)
  - `/.well-known/oauth-protected-resource`
  - `/.well-known/oauth-authorization-server`

  Don't strip the prefixes: the server expects the full paths.

> **Cloudflare tip:** Cloudflare's free certificates cover one level of subdomain (`*.example.com`). A two-level name such as `mcp.crm.example.com` fails HTTPS when proxied through Cloudflare. Use a one-level name, or a path on an existing host.

## Docker

```bash
docker run -d --name invoiceninja-mcp --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file .env \
  ghcr.io/pavitra14/invoiceninja-mcp:latest
```

Images are published for every release on the GitHub Container Registry. Pin a version tag such as `:1.0.0` in production.

## Docker Compose

```bash
cp .env.example .env   # fill it in
docker compose -f docker-compose.example.yml up -d
```

If Invoice Ninja runs in the same Compose project, set `IN_URL` to its internal address (for example `http://invoiceninja:9000`), so API calls never leave the host.

## Coolify

**Option A: from the GitHub repository.**

1. Create an application from the public repository `https://github.com/pavitra14/invoiceninja-mcp`, branch `main`, with build pack **Dockerfile** and port **3000**. You can also fork it and use your fork through the Coolify GitHub App.
2. Set **Domains**:
   - its own host: `https://mcp.example.com`
   - or the same host as Invoice Ninja (path routing), all three:
     `https://invoices.example.com/mcp,https://invoices.example.com/.well-known/oauth-protected-resource,https://invoices.example.com/.well-known/oauth-authorization-server`
3. In **Advanced**, turn **Strip Prefixes** off when you use path routing.
4. Add the environment variables from `.env.example`, and mark `IN_API_TOKEN` and `MCP_LOGIN_PASSWORD` as secrets.
5. Deploy, then open `/mcp/health`.

**Option B: Docker image.** Create an application from the image `ghcr.io/pavitra14/invoiceninja-mcp`, and set the same domains and environment variables.

Invoice Ninja itself is available as a Coolify one-click service ("Invoice Ninja"). After it's deployed, sign in with the email in `IN_USER_EMAIL` and the password Coolify generated in `SERVICE_PASSWORD_INVOICENINJAUSER`, then create the API token.

## Reverse proxy examples

**Caddy (own host)**

```caddy
mcp.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

**Caddy (path on the Invoice Ninja host)**

```caddy
invoices.example.com {
  @mcp path /mcp /mcp/* /.well-known/oauth-protected-resource* /.well-known/oauth-authorization-server*
  reverse_proxy @mcp 127.0.0.1:3000
  reverse_proxy 127.0.0.1:9000   # Invoice Ninja
}
```

**nginx (own host)**

```nginx
server {
  server_name mcp.example.com;
  listen 443 ssl;
  # ssl_certificate ...;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
    client_max_body_size 30m;
  }
}
```

## From source

```bash
git clone https://github.com/pavitra14/invoiceninja-mcp.git
cd invoiceninja-mcp
npm ci
npm run build
cp .env.example .env   # fill it in
set -a; . ./.env; set +a
npm start
```

Node.js 22 or newer is required. 26 (the current LTS) is recommended, and is what the Docker image uses.

## Upgrading

The server keeps no state, so upgrading means pulling the new image (or the new commit) and restarting. Connected clients stay signed in unless you change `MCP_LOGIN_PASSWORD` or `MCP_SIGNING_SECRET`. Read [CHANGELOG.md](../CHANGELOG.md) before upgrading across a major version.
