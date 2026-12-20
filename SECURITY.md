# Security policy

## Supported versions

Security fixes are released for the latest minor version. Please upgrade to the latest release before reporting.

## Reporting a vulnerability

Please **do not** open a public issue. Instead use GitHub's private reporting: **Security → Report a vulnerability** on this repository.

Include what you found, how to reproduce it, and the impact. You'll get an acknowledgement within 7 days, and we'll keep you updated until a fix is released. We're happy to credit you in the release notes.

## Scope

In scope: this server's OAuth implementation, token handling, access control, the tools' safety guarantees (for example a tool emailing or charging without being asked), secret leakage in output or logs, and path handling in `api_request`.

Out of scope: vulnerabilities in Invoice Ninja itself (report those to Invoice Ninja), and issues that need an attacker who already has the MCP password or the Invoice Ninja API token.

See [docs/security.md](docs/security.md) for the security model and a hardening checklist.
