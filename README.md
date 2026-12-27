# AdmitPilot

This repository contains two editions:

- **Standalone Supabase edition (primary for public beta):** [`standalone/`](standalone/README.md) — Vite + React + TypeScript + Supabase Auth/Postgres/Storage + Netlify. No ChatGPT account required.
- **Original ChatGPT Sites edition (preserved):** root app — Vinext + Cloudflare Workers/D1/R2 with ChatGPT Sites identity boundary.

## Standalone (recommended)

See [standalone/README.md](standalone/README.md) for setup, Supabase migrations, auth/SMTP configuration, Netlify deployment, testing, and security notes.

Quick check:

```sh
cd standalone
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

## Root ChatGPT Sites edition

Requires Node.js 22.13+ and npm.

```sh
npm ci
npm run typecheck
npm run lint
npm run build
```

The root edition uses local Cloudflare bindings for development. For any non-Sites deployment, identity headers must only be trusted inside an authorized hosting boundary; set `ADMITPILOT_TRUST_SITES_AUTH=true` only when the deployment gateway strips caller-supplied `oai-authenticated-user-*` headers and injects verified values. Otherwise the app fails closed.

## Known limitations

- Eligibility checks are rule-based and not admission guarantees.
- The standalone and root editions use separate data stores; data does not migrate automatically.
- Live Supabase RLS/SMTP/Netlify production configuration requires manual project setup (see standalone README).
