# Contributing

Thanks for helping. Bug reports, docs fixes, new tools and Invoice Ninja coverage improvements are all welcome.

## Ground rules

- Be kind and constructive: see the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report security problems privately: see [SECURITY.md](SECURITY.md). Don't open a public issue for them.
- For a large change (new tool area, new auth mode, new dependency), please open an issue first so we can agree on the approach.

## Development setup

Requirements: Node.js 26 (see `.nvmrc`) and npm. CI also tests 22 and 24.

```bash
git clone https://github.com/<you>/invoiceninja-mcp.git
cd invoiceninja-mcp
npm ci
npm test          # unit + integration tests against an in-memory Invoice Ninja mock
npm run dev       # runs src/index.ts with reload; needs the env vars from .env.example
```

You don't need a real Invoice Ninja to run the tests. For manual testing against a real instance, Invoice Ninja's Docker setup or the Coolify one-click service works well. Use a throwaway instance, never production data.

## Before you open a pull request

```bash
npm run check   # typecheck, lint, format check, tests, tool docs check
```

- **Tests:** add or update tests for every behaviour change (`test/`). Tool tests go through the real HTTP + OAuth + MCP stack against `test/helpers/mockInvoiceNinja.ts`.
- **Tool docs:** if you add or change a tool, run `npm run docs:tools` and commit `docs/tools.md`. CI fails when it is stale.
- **Docs:** update the guides in `docs/` when you change configuration, behaviour or setup.
- **Changelog:** add a line under `## [Unreleased]` in `CHANGELOG.md`.
- **Style:** Prettier and ESLint are enforced (`npm run format`, `npm run lint`). Keep modules small and typed, and avoid new runtime dependencies unless they're clearly worth it.
- **Commits:** clear, present-tense messages ("Add vendor balance tool"). Conventional Commits prefixes are welcome but not required.

See [docs/architecture.md](docs/architecture.md) for how the code is organised and a walkthrough of adding a tool.

## Tool design principles

1. **Safe by default.** Nothing emails a client, charges a card or refunds through a gateway unless the call asks for it explicitly. Mark such tools `external: true` and say so in the description.
2. **Model-friendly.** Write descriptions for an AI model: say what the tool does, when to use it, and what it doesn't do. Return compact data.
3. **Generic first, workflow second.** Any Invoice Ninja resource should be reachable through the generic record tools. Add a dedicated tool when it makes a common job markedly easier or safer.
4. **No secrets in output or logs.**

## Releasing (maintainers)

1. Move the `Unreleased` changelog entries under a new version heading.
2. Bump `version` in `package.json` (`npm version minor --no-git-tag-version`).
3. Merge to `main`, then tag `vX.Y.Z` and push the tag. The Docker workflow publishes `ghcr.io/pavitra14/invoiceninja-mcp:X.Y.Z` and `:latest`.
