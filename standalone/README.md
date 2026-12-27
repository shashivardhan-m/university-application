# AdmitPilot standalone edition

Vite + React + TypeScript with Supabase Auth, Postgres and Storage. No ChatGPT account required. This edition preserves the dashboard, application records, tasks, deadlines, documents, scholarships, expenses, profile and notes.

## Requirements

- Node.js 22.13+ and npm
- A Supabase project (public/publishable key only; never a secret or service-role key)

## Configure Supabase

1. Create a Supabase project.
2. Apply the SQL migrations in `supabase/migrations/` in order (SQL editor or `supabase db push`):
   - `20261225163518_admitpilot_workspace_and_storage.sql`
   - `20261227000000_admitpilot_security_hardening.sql` (server-side validation, revision/owner enforcement, column grants, storage quotas/policies)
   - `20261227120000_admitpilot_storage_quota_and_schema_hardening.sql` (unexpected top-level field check, two-step Storage upload metadata validation, per-user upload quota lock)
3. Authentication > Providers: enable Email. Keep email confirmation enabled.
4. Authentication > URL Configuration: set Site URL to your production HTTPS origin (e.g. `https://your-site.netlify.app`) and add Redirect URLs for every environment you use, for example:
   - `https://your-site.netlify.app/`
   - `http://localhost:5173/` (Vite dev)
   - `http://localhost:4173/` (Vite preview / local E2E)
5. Configure a custom SMTP provider for public signups/password resets (Supabase built-in email is rate/recipient limited). Do not disable email verification to bypass delivery.
6. Authentication > Attack Protection: enable **Leaked Password Protection**.
7. Cross-device email links (recommended): with PKCE enabled, `{{ .ConfirmationURL }}` links require opening in the same browser that requested them. To allow users to confirm their email or reset their password on any device/browser, update the Supabase **Confirm signup** and **Reset password** email templates to link directly using `token_hash`:
   - Confirm signup: `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=signup`
   - Reset password: `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=recovery`
8. Optional Google sign-in: configure the Google provider in Supabase, then set `VITE_ENABLE_GOOGLE_AUTH=true`.

## Local development

```sh
cp .env.example .env.local
# set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY
npm ci
npm run dev
```

`.env.local` is ignored by git. The app fails closed when Supabase env vars are missing or malformed (no hardcoded fallback project).

## Scripts

- `npm run dev` / `npm run build` / `npm run preview`
- `npm run typecheck` / `npm run lint`
- `npm test` (Vitest unit/component tests)
- `npm run test:integration` (Vitest integration tests against an in-memory fake Supabase server; no real Supabase project)
- `npm run test:e2e` (Playwright across Chromium, Firefox and WebKit against a local production build + fake Supabase server; requires `npx playwright install chromium firefox webkit`)
- `npm run audit:prod` (`npm audit --omit=dev`)

## Netlify deployment

This folder can be deployed as a Netlify site (Git continuous deployment):

- Base directory: `standalone` (or use the repo-root `netlify.toml` which sets `base = "standalone"`)
- Build command: `npm run build`
- Publish directory: `dist`
- Environment variables (build): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, optionally `VITE_ENABLE_GOOGLE_AUTH=true`

`netlify.toml` includes SPA fallback (`/* -> /index.html`) and security headers (CSP, HSTS, frame/referrer/permissions policies). Confirm Supabase Auth redirect URLs include the deployed Netlify origin.

## Security notes

- Uses Supabase publishable/anon key only; service-role/secret keys are rejected by config validation.
- Workspace rows are owned by `auth.uid()`; RLS restricts select/insert/update to the owner row. The hardening migration adds server-side workspace validation, revision/owner enforcement, and column-level grants.
- Storage bucket `admitpilot-documents` is private. Object paths are `<auth.uid()>/<uuid>`; uploads are validated (type/size) and capped per account (500 files / 250 MB total, 10 MB per file).
- The browser uses PKCE auth flow; auth callback tokens/codes are exchanged and scrubbed from the URL.
- No real credentials are committed. Never commit `.env.local` or Supabase secret keys.

## Data portability / limitations

- Exports: **Metadata export** (JSON, no file bytes/IDs) and **Full backup** (JSON with embedded document bytes). Import supports versioned exports and legacy root-edition JSON (legacy file references are stripped; attachments must be re-uploaded).
- The standalone Supabase edition and the original ChatGPT Sites edition use separate storage/auth backends; data does not migrate automatically.
- Eligibility checks are rule-based approximations from manually entered requirements and are **not** admission guarantees.
- Automated reminders/notifications and AI extraction are not included.

## Manual verification checklist (Supabase / Netlify)

- [ ] Apply all three SQL migrations to the target Supabase project.
- [ ] Confirm Email provider + confirmation enabled; SMTP configured.
- [ ] Confirm redirect URLs include production + local dev/preview URLs.
- [ ] Create two test accounts and verify account A cannot read/write account B workspace or documents (RLS/storage policies).
- [ ] Confirm Netlify env vars are set and a Git deploy from `main` publishes `standalone/dist`.
- [ ] Verify sign up/confirm/sign in/reset password flows on the deployed HTTPS URL.
