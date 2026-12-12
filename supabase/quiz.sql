-- Shared quizzes: authors manage their own sets; learners join by a public link or PIN.
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  pin text not null unique check (pin ~ '^[0-9]{6}$'),
  question_data jsonb not null check (jsonb_typeof(question_data) = 'array' and jsonb_array_length(question_data) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  selected_answers integer[] not null,
  score integer not null check (score >= 0),
  total integer not null check (total > 0),
  created_at timestamptz not null default now()
);

create index if not exists quizzes_owner_created_idx on public.quizzes(owner_id, created_at desc);
create index if not exists quiz_attempts_quiz_created_idx on public.quiz_attempts(quiz_id, created_at desc);

alter table public.quizzes enable row level security;
alter table public.quiz_attempts enable row level security;
revoke all on table public.quizzes from anon, authenticated;
revoke all on table public.quiz_attempts from anon, authenticated;
grant select, insert, update, delete on table public.quizzes to authenticated;

drop policy if exists "Authors manage own quizzes" on public.quizzes;
create policy "Authors manage own quizzes" on public.quizzes
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create or replace function public.quiz_get_public(p_quiz_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  quiz_row public.quizzes%rowtype;
  safe_questions jsonb;
begin
  select * into quiz_row from public.quizzes where id = p_quiz_id;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('prompt', item.value->'prompt', 'options', item.value->'options') order by item.ordinality), '[]'::jsonb)
    into safe_questions
    from jsonb_array_elements(quiz_row.question_data) with ordinality as item(value, ordinality);
  return jsonb_build_object('id', quiz_row.id, 'title', quiz_row.title, 'questions', safe_questions);
end;
$$;

create or replace function public.quiz_join_by_pin(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare quiz_id uuid;
begin
  select id into quiz_id from public.quizzes where pin = p_pin;
  if quiz_id is null then return null; end if;
  return public.quiz_get_public(quiz_id);
end;
$$;

create or replace function public.quiz_check_answer(p_quiz_id uuid, p_question_index integer, p_answer_index integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare quiz_row public.quizzes%rowtype; expected integer;
begin
  select * into quiz_row from public.quizzes where id = p_quiz_id;
  if not found or p_question_index < 0 or p_question_index >= jsonb_array_length(quiz_row.question_data) then return null; end if;
  expected := (quiz_row.question_data->p_question_index->>'correct')::integer;
  return jsonb_build_object('correct', expected = p_answer_index, 'correct_index', expected);
end;
$$;

create or replace function public.quiz_submit_attempt(p_quiz_id uuid, p_answers integer[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  quiz_row public.quizzes%rowtype;
  answer_key integer[];
  score_value integer := 0;
  answer_index integer;
  question_index integer;
  attempt_id uuid;
begin
  select * into quiz_row from public.quizzes where id = p_quiz_id;
  if not found then raise exception 'Không tìm thấy bộ quiz.'; end if;
  if coalesce(array_length(p_answers, 1), 0) <> jsonb_array_length(quiz_row.question_data) then raise exception 'Số câu trả lời không hợp lệ.'; end if;
  for question_index in 0..jsonb_array_length(quiz_row.question_data) - 1 loop
    answer_index := (quiz_row.question_data->question_index->>'correct')::integer;
    answer_key := array_append(answer_key, answer_index);
    if p_answers[question_index + 1] = answer_index then score_value := score_value + 1; end if;
  end loop;
  insert into public.quiz_attempts(quiz_id, user_id, selected_answers, score, total)
  values (p_quiz_id, (select auth.uid()), p_answers, score_value, cardinality(answer_key))
  returning id into attempt_id;
  return jsonb_build_object('attempt_id', attempt_id, 'score', score_value, 'total', cardinality(answer_key), 'correct_answers', to_jsonb(answer_key));
end;
$$;

revoke all on function public.quiz_get_public(uuid) from public;
revoke all on function public.quiz_join_by_pin(text) from public;
revoke all on function public.quiz_check_answer(uuid, integer, integer) from public;
revoke all on function public.quiz_submit_attempt(uuid, integer[]) from public;
grant execute on function public.quiz_get_public(uuid) to anon, authenticated;
grant execute on function public.quiz_join_by_pin(text) to anon, authenticated;
grant execute on function public.quiz_check_answer(uuid, integer, integer) to anon, authenticated;
grant execute on function public.quiz_submit_attempt(uuid, integer[]) to anon, authenticated;
