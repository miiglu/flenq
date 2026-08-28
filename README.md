# flenq

The automation platform where developers build and businesses run — with a canvas, a
conversation engine, a real browser, and a marketplace to monetise it all.

No-code automation platform (canvas + conversation engine + native browser block +
curated developer marketplace) on Cloudflare.

## Stack (locked)

- Canvas: **React Flow** (`@xyflow/react`), Node/edge graph stored as JSON
- UI: **IBM Carbon** (`@carbon/react`)
- Runtime: **Cloudflare** — Workflows (engine), Durable Objects (browser sessions),
  Browser Run (browser block), D1 (relational data), KV (cache), R2 (archives),
  Queues (inbound buffer), Workers AI + AI Gateway (AI)
- Language: TypeScript · Monorepo: **pnpm workspaces**

## Repo layout (target — from spec §8)

```
apps/
  web/          Dashboard + Canvas (React Flow + Carbon) → Cloudflare Pages
  engine/       Cloudflare Workflows engine Worker (graph interpreter)
  ai/           dedicated AI Worker (Workers AI default + AI Gateway BYOK)
  connectors/   one Worker per channel: whatsapp, gmail, email, web-chat, telegram, sms
packages/
  shared/       block-declaration schema, D1 schema, types
  engine/       graph interpreter (consumes flow_graph)
  connectors/   shared connector logic imported by each connector Worker
wrangler.jsonc  Cloudflare config
```

Refer to `spec.md` (§5 architecture, §8 repo layout, §9 connectors, §11 billing) and
`borrowed-baseline-spec.md` (n8n + Langflow baseline) for the full product/architecture
contract.

## Commands

```bash
pnpm install             # install workspace
pnpm -r typecheck        # typecheck all packages
pnpm -r build            # build all packages
pnpm -r lint             # lint all packages
pnpm -r test             # run unit tests
pnpm -r test:coverage    # run tests with coverage gate (80% lines / 75% branch)
```

## Testing & CI/CD

- **Unit tests:** each package ships `vitest` tests under `packages/<pkg>/tests/`.
  Coverage thresholds are enforced via `vitest.config.ts` (v8 provider, 80% lines /
  75% branch) — `test:coverage` fails if the gate isn't met.
- **CI (`github/workflows/ci.yml`):** on every push/PR to `main` — install →
  typecheck → lint → build → test (with coverage gate). Merges require a green run.
- **CD (`github/workflows/cd.yml`):** on merge to `main` — deploys the engine, AI,
  and connector Workers via `wrangler deploy` and the web app to Cloudflare Pages,
  then applies D1 migrations. Requires `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
  repo secrets. Steps activate as each app gains its `wrangler.jsonc`.

## Status

Planning complete; spec + baseline docs locked. Repo stage: **monorepo scaffold +
`packages/shared` (typed contract + unit tests) + CI/CD workflows (in-repo, awaiting
GitHub remote + secrets)**. Apps/packages to be added in phases.
