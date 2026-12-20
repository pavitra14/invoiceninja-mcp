# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Docker image now runs on Node.js 26 (the current LTS). Node.js 22 or newer is required; Node 20 is end of life. CI tests 22, 24 and 26.
- Moved to zod 4.
- Development uses TypeScript 7 for type checking, with TypeScript 6 installed alongside for ESLint until typescript-eslint supports 7.
- Updated GitHub Actions: setup-node 7, setup-buildx 4, setup-qemu 4, metadata 6, build-push 7.

## [1.0.0] - 2026-12-20

### Added

- Remote MCP server (streamable HTTP, stateless) for Invoice Ninja v5.
- Built-in OAuth 2.1: RFC 8414/9728 discovery, RFC 7591 dynamic client registration, PKCE (S256), refresh tokens, password consent page, sign-in rate limiting, redirect host allowlist.
- 47 tools: workflow tools for clients, projects, iterations, quotes, invoices and payments; generic list/get/create/update/bulk tools for 35 Invoice Ninja entities with a field reference generated from the official OpenAPI spec; email and email history; PDFs, client statements and document upload/download; reports, charts, search, activity and reference data; refunds; and a guarded raw `api_request` tool.
- `READ_ONLY` mode and `DISABLED_TOOLS`.
- Configurable custom-field mapping for project status, deployed flags and iteration links.
- Docker image, Compose example, Coolify guide, full documentation, test suite and CI.
