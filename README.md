# LifeOS — Personal Command Centre

> AI-powered personal operating system for tasks, goals, habits, notes, calendar and intelligent planning.

Built for the **£1 Million App Challenge**.

## Features

- Beautiful Dashboard
- Task Management (lists, priorities)
- Calendar
- Notes
- Goals
- Habits
- Reminders with browser notifications
- AI Assistant (natural language → real actions, rule-based)
- Global Search
- Analytics
- Dark / Light mode
- Mobile-first PWA
- Persistent localStorage (works fully offline / local-only)
- **Backup export/import** — one JSON file with everything; import can merge
  (non-destructive, newer item wins) or replace
- **Supabase cloud sync** — sign in and data syncs across devices,
  last-writer-wins per item, offline changes sync on reconnect
- Onboarding

## Quick Start

```bash
npm install
npm run dev
```

Open http://localhost:3000

**Linux ARM / Raspberry Pi:** supported — LifeOS is a web app (architecture-independent in the browser), and self-hosting works on arm64 too (e.g. a Raspberry Pi running 64-bit Raspberry Pi OS) with arm64 Node.js: `npm install` picks the linux-arm64 builds of Next.js's native dependencies automatically. No x86-only binary is shipped.

Without Supabase env vars the app runs in **local-only mode**: no login wall,
data stays in your browser, and Settings → Backup can export/import it.

## Cloud sync setup (Supabase)

1. Create a Supabase project, then in the SQL Editor run:
   - fresh project: `supabase-schema.sql`
   - existing LifeOS project: `supabase/migrations/20261212_lifeos_sync.sql`
     (idempotent; adds the `lifeos_state` table, `updated_at` columns,
     `urgent` priority, and re-asserts Row Level Security)
2. Copy `.env.local.example` to `.env.local` and fill in the two values from
   Supabase → Project Settings → API:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`

   The anon key is publishable by design: every table has Row Level Security
   restricting rows to the signed-in user (`auth.uid() = user_id`). Never use
   a service-role key in this app.
3. Sign up / sign in in the app. Tasks, events, notes, goals and habits sync
   to their tables; lists, reminders, notifications, settings and chat sync
   as one JSON document in `lifeos_state`. Deletions propagate via
   tombstones. If the migration hasn't been run yet, the five main tables
   still sync and Settings explains what's missing.

## Deploy (Vercel)

Push to GitHub → Import on Vercel (free). Then set the same two environment
variables in Vercel → Project → Settings → Environment Variables
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) and redeploy.
Without them the deployed app runs local-only.

## Development

```bash
npm run lint
npm run typecheck
npm test        # vitest: backup round-trip, merge + sync logic
npm run build
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests and a no-env
build on every push to `main`.

## Tech

Next.js 16, TypeScript, Tailwind 4, Zustand, Supabase, date-fns, lucide-react, next-themes
