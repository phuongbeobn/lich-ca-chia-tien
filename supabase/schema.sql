-- Publicly joinable shared expenses with email/password sign-in,
-- Row Level Security, and realtime updates. Any authenticated account joins
-- the shared group automatically and can read, add, and delete its expenses.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

create table if not exists public.shared_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Nhóm chi tiêu',
  created_at timestamptz not null default now()
);

create table if not exists public.shared_group_members (
  group_id uuid not null references public.shared_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.shared_expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.shared_groups(id) on delete cascade,
  paid_by text not null check (paid_by in ('phuong', 'dung', 'duong')),
  participants text[] not null default array['phuong', 'dung', 'duong']::text[] check (cardinality(participants) between 1 and 3 and participants <@ array['phuong', 'dung', 'duong']::text[]),
  amount bigint not null check (amount > 0),
  note text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.shared_groups enable row level security;
alter table public.shared_group_members enable row level security;
alter table public.shared_expenses enable row level security;

revoke all on table public.shared_groups from anon, authenticated;
revoke all on table public.shared_group_members from anon, authenticated;
revoke all on table public.shared_expenses from anon, authenticated;
grant select, insert, delete on table public.shared_expenses to authenticated;

create or replace function private.is_shared_group_member(target_group uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.shared_group_members as member
    where member.group_id = target_group
      and member.user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_shared_group_member(uuid) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_shared_group_member(uuid) to authenticated;

create or replace function public.my_shared_groups()
returns table (group_id uuid, group_name text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Bạn cần đăng nhập trước.';
  end if;

  insert into public.shared_group_members (group_id, user_id)
  select group_row.id, (select auth.uid())
  from public.shared_groups as group_row
  on conflict do nothing;

  return query
  select group_row.id, group_row.name
  from public.shared_groups as group_row
  order by group_row.created_at;
end;
$$;

revoke all on function public.my_shared_groups() from public, anon;
grant execute on function public.my_shared_groups() to authenticated;

drop policy if exists "Group members read shared expenses" on public.shared_expenses;
create policy "Group members read shared expenses"
  on public.shared_expenses for select to authenticated
  using (private.is_shared_group_member(group_id));

drop policy if exists "Group members add shared expenses" on public.shared_expenses;
create policy "Group members add shared expenses"
  on public.shared_expenses for insert to authenticated
  with check (
    private.is_shared_group_member(group_id)
    and created_by = (select auth.uid())
  );

drop policy if exists "Group members remove shared expenses" on public.shared_expenses;
drop policy if exists "Authors remove own shared expenses" on public.shared_expenses;
create policy "Group members remove shared expenses"
  on public.shared_expenses for delete to authenticated
  using (private.is_shared_group_member(group_id));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'shared_expenses'
  ) then
    alter publication supabase_realtime add table public.shared_expenses;
  end if;
end;
$$;


-- Personal reminders and Telegram delivery.
-- Add this to an existing Quang Phương Supabase project.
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
language sql
security definer
set search_path = ''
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
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'task_reminders'
  ) then
    alter publication supabase_realtime add table public.task_reminders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'telegram_connections'
  ) then
    alter publication supabase_realtime add table public.telegram_connections;
  end if;
end;
$$;
