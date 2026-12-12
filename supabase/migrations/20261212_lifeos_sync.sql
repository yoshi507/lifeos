-- LifeOS sync migration (2026-12-12)
-- Run once in Supabase -> SQL Editor -> New query -> Paste & Run.
-- Safe to re-run: every statement is idempotent.
--
-- What this does:
--   1. Adds updated_at to events/goals/habits (last-writer-wins sync needs it).
--   2. Allows the "urgent" task priority the app already uses.
--   3. Adds lifeos_state: one JSON document per user holding everything
--      without its own table (lists, reminders, notifications, settings,
--      chat, deletion tombstones, task list/goal links).
--   4. Re-asserts Row Level Security + own-rows-only policies on every
--      table, so the public anon key can only ever reach the signed-in
--      user's own rows.

-- 1. updated_at columns ---------------------------------------------------
alter table events add column if not exists updated_at timestamptz default now();
alter table goals  add column if not exists updated_at timestamptz default now();
alter table habits add column if not exists updated_at timestamptz default now();

update events set updated_at = created_at where updated_at is null;
update goals  set updated_at = created_at where updated_at is null;
update habits set updated_at = created_at where updated_at is null;

-- 2. "urgent" priority ------------------------------------------------------
alter table tasks drop constraint if exists tasks_priority_check;
alter table tasks add constraint tasks_priority_check
  check (priority in ('low', 'medium', 'high', 'urgent'));

-- 3. lifeos_state -----------------------------------------------------------
create table if not exists lifeos_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 4. Row Level Security: users can only see/edit their own rows ------------
alter table tasks        enable row level security;
alter table events       enable row level security;
alter table notes        enable row level security;
alter table goals        enable row level security;
alter table habits       enable row level security;
alter table lifeos_state enable row level security;

drop policy if exists "Users can manage own tasks" on tasks;
create policy "Users can manage own tasks" on tasks
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own events" on events;
create policy "Users can manage own events" on events
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own notes" on notes;
create policy "Users can manage own notes" on notes
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own goals" on goals;
create policy "Users can manage own goals" on goals
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own habits" on habits;
create policy "Users can manage own habits" on habits
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own state" on lifeos_state;
create policy "Users can manage own state" on lifeos_state
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Helpful indexes for per-user pulls
create index if not exists tasks_user_id_idx  on tasks  (user_id);
create index if not exists events_user_id_idx on events (user_id);
create index if not exists notes_user_id_idx  on notes  (user_id);
create index if not exists goals_user_id_idx  on goals  (user_id);
create index if not exists habits_user_id_idx on habits (user_id);
