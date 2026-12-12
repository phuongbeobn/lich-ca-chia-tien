-- Telegram reminders for an existing Quang Phương Supabase project.
create table if not exists public.task_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  notes text check (notes is null or char_length(notes) <= 500),
  due_at timestamptz not null,
  remind_telegram boolean not null default true,
  completed_at timestamptz,
  reminder_claimed_at timestamptz,
  reminder_sent_at timestamptz,
  reminder_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.task_reminders add column if not exists remind_telegram boolean not null default true;
drop index if exists public.task_reminders_queue_idx;
create index if not exists task_reminders_user_due_idx on public.task_reminders(user_id, due_at);
create index if not exists task_reminders_queue_idx on public.task_reminders(due_at)
  where remind_telegram and reminder_sent_at is null and completed_at is null;

alter table public.task_reminders enable row level security;
revoke all on table public.task_reminders from anon, authenticated;
grant select, insert, update, delete on table public.task_reminders to authenticated;

drop policy if exists "Users read own task reminders" on public.task_reminders;
create policy "Users read own task reminders" on public.task_reminders for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users add own task reminders" on public.task_reminders;
create policy "Users add own task reminders" on public.task_reminders for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own task reminders" on public.task_reminders;
create policy "Users update own task reminders" on public.task_reminders for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own task reminders" on public.task_reminders;
create policy "Users delete own task reminders" on public.task_reminders for delete to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.telegram_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id text not null unique,
  telegram_username text,
  connected_at timestamptz not null default now()
);
alter table public.telegram_connections enable row level security;
revoke all on table public.telegram_connections from anon, authenticated;
grant select, delete on table public.telegram_connections to authenticated;
drop policy if exists "Users read own Telegram connection" on public.telegram_connections;
create policy "Users read own Telegram connection" on public.telegram_connections for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users disconnect own Telegram" on public.telegram_connections;
create policy "Users disconnect own Telegram" on public.telegram_connections for delete to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.telegram_link_codes (
  code uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.telegram_link_codes enable row level security;
revoke all on table public.telegram_link_codes from public, anon, authenticated;
grant all on table public.telegram_link_codes to service_role;

drop function if exists public.claim_due_task_reminders();
create function public.claim_due_task_reminders()
returns table (id uuid, user_id uuid, title text, notes text, due_at timestamptz, chat_id text)
language sql security definer set search_path = ''
as $$
  with due as (
    select task.id, connection.chat_id
    from public.task_reminders as task
    join public.telegram_connections as connection on connection.user_id = task.user_id
    where task.remind_telegram
      and task.completed_at is null
      and task.reminder_sent_at is null
      and task.due_at <= now()
      and (task.reminder_claimed_at is null or task.reminder_claimed_at < now() - interval '5 minutes')
    order by task.due_at
    for update of task skip locked
    limit 100
  ), claimed as (
    update public.task_reminders as task
    set reminder_claimed_at = now(), reminder_error = null
    from due
    where task.id = due.id
    returning task.id, task.user_id, task.title, task.notes, task.due_at
  )
  select claimed.id, claimed.user_id, claimed.title, claimed.notes, claimed.due_at, due.chat_id
  from claimed join due on due.id = claimed.id;
$$;

revoke all on function public.claim_due_task_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_task_reminders() to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_reminders'
  ) then
    alter publication supabase_realtime add table public.task_reminders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'telegram_connections'
  ) then
    alter publication supabase_realtime add table public.telegram_connections;
  end if;
end;
$$;
