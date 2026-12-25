# AdmitPilot

**Standalone Supabase edition:** see [standalone/README.md](standalone/README.md) for independent deployment, sign-up, authentication, storage and database setup. Existing ChatGPT Sites edition is preserved below.


A full-stack graduate university application tracker for organizing the journey from shortlist to admission.

## Features

- University and program management, application statuses, and deadline timeline
- Application checklists and tasks
- Private document uploads and downloads
- Multi-currency expenses and scholarships
- Academic profile and evidence-aware, rule-based eligibility checks
- Notes and lessons learned, search, filters and JSON export

## Architecture

React + TypeScript, Vinext, Cloudflare Workers, D1, R2, Drizzle and Zod. Hosted sign-in scopes records and files to each authenticated account. Workspace writes use revision checks to avoid silent overwrites.

## Local development

Requires Node.js 22.13 or newer and npm.

```sh
npm ci
npm run db:generate
npm run dev
```

The included Vite configuration uses local Cloudflare bindings. Apply the checked-in D1 migration to your local database before using the workspace. Local preview uses development-only mock authentication. Run `npx tsc --noEmit` for type checking and `npm run build` for a production build.

## Deployment

The hosted version uses the ChatGPT Sites authentication boundary and D1/R2 bindings. Provision your own database, bucket and trusted authentication integration for any independent deployment; do not trust caller-supplied identity headers on a public Worker. The repository does not contain a hosted project ID, credentials or application data.

## Known limitations

Eligibility uses manually verified requirements and numeric comparisons, not admission probability estimates. AI extraction, a RAG assistant, and automated notifications are future features. The first production build passed type checks and deployment, but authenticated browser workflows still need comprehensive integration testing.
