-- Add this to an existing Nhịp Sống Supabase project.
create table if not exists public.task_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  notes text check (notes is null or char_length(notes) <= 500),
  due_at timestamptz not null,
  remind_email boolean not null default true,
  completed_at timestamptz,
  reminder_claimed_at timestamptz,
  reminder_sent_at timestamptz,
  reminder_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists task_reminders_user_due_idx on public.task_reminders(user_id, due_at);
create index if not exists task_reminders_queue_idx on public.task_reminders(due_at)
  where remind_email and reminder_sent_at is null and completed_at is null;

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

create or replace function public.claim_due_task_reminders()
returns table (id uuid, user_id uuid, title text, notes text, due_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select task.id
    from public.task_reminders as task
    where task.remind_email
      and task.completed_at is null
      and task.reminder_sent_at is null
      and task.due_at <= now()
      and (task.reminder_claimed_at is null or task.reminder_claimed_at < now() - interval '5 minutes')
    order by task.due_at
    for update skip locked
    limit 100
  )
  update public.task_reminders as task
  set reminder_claimed_at = now(), reminder_error = null
  from due
  where task.id = due.id
  returning task.id, task.user_id, task.title, task.notes, task.due_at;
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
end;
$$;

-- Email scheduler (run once after creating the two Vault secrets):
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select vault.create_secret('https://YOUR_PROJECT.supabase.co', 'task_reminders_project_url');
-- select vault.create_secret('A_LONG_RANDOM_SECRET', 'task_reminders_cron_secret');
-- select cron.schedule('send-task-reminders', '* * * * *', $$
--   select net.http_post(
--     url := (select decrypted_secret from vault.decrypted_secrets where name = 'task_reminders_project_url') || '/functions/v1/send-task-reminders',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'task_reminders_cron_secret')
--     ),
--     body := '{}'::jsonb,
--     timeout_milliseconds := 10000
--   );
-- $$);
