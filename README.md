# Invoice Ninja MCP

A remote [Model Context Protocol](https://modelcontextprotocol.io) server for self-hosted [Invoice Ninja](https://invoiceninja.com) v5. It lets Claude, and any other MCP client, run your invoicing: clients, projects, quotes, invoices, payments, expenses, reports and the rest of the Invoice Ninja API.

[![CI](https://github.com/pavitra14/invoiceninja-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/pavitra14/invoiceninja-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

- **Full API coverage.** 47 tools: friendly workflow tools for the everyday jobs, generic tools that reach every Invoice Ninja resource (35 entities, all bulk actions), PDFs, email, documents, reports, charts, search, and a guarded raw API tool for anything else.
- **Built-in OAuth 2.1.** Discovery metadata, dynamic client registration and PKCE, protected by one password you choose. It adds as a Claude custom connector in a minute, with no external identity provider.
- **Stateless and small.** No database. One container, three runtime dependencies.
- **Safe by default.** Creating quotes and invoices never emails anyone. Tools that reach clients or move money are clearly marked for the model. There's a read-only mode and a per-tool switch, and the raw API tool refuses sign-in, licensing, self-update and API-token endpoints.
- **A freelancer workflow, optional.** client → project → iterations → quotes → invoices → payments, with project status and "deployed" flags stored in Invoice Ninja custom fields you can remap.

## Quick start

You need a running Invoice Ninja v5 instance and an API token from **Settings → Account Management → Integrations → API Tokens**.

```bash
docker run -d --name invoiceninja-mcp -p 3000:3000 \
  -e PUBLIC_URL=https://mcp.example.com \
  -e IN_URL=https://invoices.example.com \
  -e IN_API_TOKEN=your-token \
  -e MCP_LOGIN_PASSWORD='a long password' \
  ghcr.io/pavitra14/invoiceninja-mcp:latest
```

Put it behind HTTPS (Traefik, Caddy, nginx, Cloudflare Tunnel or Coolify), then check `https://mcp.example.com/mcp/health`.

Then add it to Claude: **Settings → Connectors → Add custom connector**, URL `https://mcp.example.com/mcp`. Press **Connect**, enter your MCP password, and press **Allow access**.

## Documentation

| Guide                                            | What it covers                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| [Self-hosting](docs/self-hosting.md)             | Docker, Docker Compose, Coolify, reverse proxies, serving on the same domain as Invoice Ninja, running from source |
| [Connecting clients](docs/connecting-clients.md) | Claude (web, desktop, mobile), Claude Code, MCP Inspector, other MCP clients                                       |
| [Configuration](docs/configuration.md)           | Every environment variable                                                                                         |
| [Data model](docs/data-model.md)                 | How clients, projects, iterations, quotes and invoices map onto Invoice Ninja, and the custom fields               |
| [Tool reference](docs/tools.md)                  | All 47 tools and their parameters (generated from the code)                                                        |
| [Security](docs/security.md)                     | Threat model, OAuth design, what can reach the outside world, hardening                                            |
| [Architecture](docs/architecture.md)             | How the code is organised and how to add a tool                                                                    |
| [Troubleshooting](docs/troubleshooting.md)       | Common problems and fixes                                                                                          |

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Invoice Ninja is a trademark of Invoice Ninja LLC. This project is not affiliated with or endorsed by Invoice Ninja.
