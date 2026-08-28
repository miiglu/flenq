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
pnpm install        # install workspace
pnpm -r typecheck   # typecheck all packages
pnpm -r build       # build all packages
pnpm -r lint        # lint all packages
```

## Status

Planning complete; spec + baseline docs locked. This repo is at **monorepo scaffold**
stage — root workspace only; apps/packages to be added in phases.
