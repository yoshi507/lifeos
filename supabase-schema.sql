-- LifeOS Database Schema (fresh installs)
-- Run this in Supabase → SQL Editor → New query → Paste & Run
-- Existing installs: run supabase/migrations/20261212_lifeos_sync.sql instead.

-- Tasks
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  status text not null default 'todo' check (status in ('todo', 'in-progress', 'done')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  due_date timestamptz,
  tags text[] default '{}',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Events
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean default false,
  color text default '#6366f1',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Notes
create table if not exists notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  content text default '',
  tags text[] default '{}',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Goals
create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  progress integer default 0 check (progress >= 0 and progress <= 100),
  status text default 'active' check (status in ('active', 'completed', 'paused')),
  target_date timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Habits
create table if not exists habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  frequency text default 'daily' check (frequency in ('daily', 'weekly')),
  streak integer default 0,
  best_streak integer default 0,
  completed_dates text[] default '{}',
  color text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Everything without its own table (lists, reminders, notifications,
-- settings, chat, deletion tombstones, task list/goal links) syncs as one
-- JSON document per user.
create table if not exists lifeos_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table tasks enable row level security;
alter table events enable row level security;
alter table notes enable row level security;
alter table goals enable row level security;
alter table habits enable row level security;
alter table lifeos_state enable row level security;

-- Policies: signed-in users can only see/edit their own rows. This is what
-- makes the public anon key safe to ship in the browser.
drop policy if exists "Users can manage own tasks" on tasks;
create policy "Users can manage own tasks" on tasks
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own events" on events;
create policy "Users can manage own events" on events
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own notes" on notes;
create policy "Users can manage own notes" on notes
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own goals" on goals;
create policy "Users can manage own goals" on goals
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own habits" on habits;
create policy "Users can manage own habits" on habits
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can manage own state" on lifeos_state;
create policy "Users can manage own state" on lifeos_state
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
