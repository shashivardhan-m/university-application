# AdmitPilot standalone edition

Vite + React + TypeScript with Supabase Auth, Postgres and Storage. No ChatGPT account required. This edition preserves the dashboard, application records, tasks, deadlines, documents, scholarships, expenses, profile and notes. Users authenticate with email and password. Google login is optional and requires configuring a provider in Supabase first.

## Configure the project

1. Create a Supabase project. Apply the SQL migration under `supabase/migrations` once.
2. Under Authentication > URL Configuration, set Site URL to your live HTTPS domain and allow the exact local development and production callback URLs. Enable Email sign-up, email confirmation and password recovery. For public testing configure an SMTP service that supports your recipients and desired sending rate.
3. Copy `.env.example` to `.env.local`. Set the project URL and the **publishable** key (never a service-role or secret key).
4. Run `npm ci`, `npm run dev` or `npm run build`.

For Netlify Git deployment use repository base `standalone`, build command `npm run build`, and publish folder `dist`. The checked-in deployment.ts contains only the public URL and publishable key for the configured AdmitPilot project. Override the two VITE_SUPABASE variables in the Netlify build environment for another project. A publishable key is designed for client use; never commit private credentials. If you enable Google OAuth, configure its credentials and authorized redirect on Supabase and set VITE_ENABLE_GOOGLE_AUTH=true.

The original ChatGPT Sites edition remains in the repo root. The two environments have separate data; old records and documents are not automatically migrated.

## Security

Workspace rows are owned by Supabase user UUIDs. RLS grants authenticated users read, insert and update only on their own row. A private bucket enforces owner and folder restrictions. File size is capped at 10 MB. Revision checks prevent accidental overwrites between tabs. No admin or service-role key is required by the client. Review RLS with two test accounts before inviting users to upload real sensitive documents.

Beta: eligibility is a rule-based approximation, not a guarantee. Application requirements must be verified manually; automated reminders and AI extraction are not included.
