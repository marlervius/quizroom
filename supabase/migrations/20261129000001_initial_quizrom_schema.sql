-- Quizrom v1 initial schema
-- Security principle: correct_index, host_secret, session_token, and score calculation
-- are strictly protected server-side and never exposed directly to player clients.

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. quizzes
create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete set null,
  title text not null check (char_length(trim(title)) > 0),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index quizzes_owner_id_created_at_idx
  on public.quizzes (owner_id, created_at desc)
  where owner_id is not null;

create trigger quizzes_set_updated_at
  before update on public.quizzes
  for each row
  execute function public.set_updated_at();

-- 2. questions
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  position integer not null check (position >= 0),
  prompt text not null check (char_length(trim(prompt)) > 0),
  options jsonb not null check (
    jsonb_typeof(options) = 'array'
    and jsonb_array_length(options) = 4
  ),
  correct_index smallint not null check (correct_index between 0 and 3),
  fun_fact text,
  time_limit_sec smallint not null default 20 check (time_limit_sec between 5 and 120),
  constraint questions_quiz_id_position_key unique (quiz_id, position) deferrable initially deferred
);

-- 3. rooms
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{4}$'),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  host_secret text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  status text not null default 'lobby' check (
    status in ('lobby', 'question', 'reveal', 'leaderboard', 'finished')
  ),
  current_question_index integer not null default 0 check (current_question_index >= 0),
  question_started_at timestamptz,
  created_at timestamptz not null default now()
);

create index rooms_quiz_id_idx on public.rooms (quiz_id);

-- 4. players
create table public.players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  nickname text not null check (char_length(trim(nickname)) between 1 and 24),
  avatar text not null default '🎯',
  score integer not null default 0 check (score >= 0),
  streak integer not null default 0 check (streak >= 0),
  session_token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  joined_at timestamptz not null default now()
);

create index players_room_id_score_idx
  on public.players (room_id, score desc, joined_at asc);

create unique index players_room_id_nickname_lower_uidx
  on public.players (room_id, lower(trim(nickname)));

-- 5. answers
create table public.answers (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  choice_index smallint not null check (choice_index between 0 and 3),
  points_awarded integer not null default 0 check (points_awarded >= 0),
  answered_at timestamptz not null default now(),
  constraint answers_room_question_player_key unique (room_id, question_id, player_id)
);

create index answers_question_id_idx on public.answers (question_id);
create index answers_player_id_idx on public.answers (player_id);

-- Enable Row Level Security on every exposed table
alter table public.quizzes enable row level security;
alter table public.questions enable row level security;
alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.answers enable row level security;

-- Least privilege: revoke direct public/anon access; only signed-in hosts can
-- access their own quizzes & questions directly via PostgREST.
-- Live room state (rooms, players, answers) is exclusively accessed server-side
-- via Next.js Route Handlers so host_secret, session_token, and correct_index never leak.
revoke all on public.quizzes from anon;
revoke all on public.questions from anon;
revoke all on public.rooms from anon, authenticated;
revoke all on public.players from anon, authenticated;
revoke all on public.answers from anon, authenticated;

grant select, insert, update, delete on public.quizzes to authenticated;
grant select, insert, update, delete on public.questions to authenticated;

-- RLS policies for quizzes (authenticated hosts manage only their own quizzes)
create policy "hosts_select_own_quizzes"
  on public.quizzes
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy "hosts_insert_own_quizzes"
  on public.quizzes
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

create policy "hosts_update_own_quizzes"
  on public.quizzes
  for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "hosts_delete_own_quizzes"
  on public.quizzes
  for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- RLS policies for questions (authenticated hosts manage only questions in their own quizzes)
create policy "hosts_select_own_questions"
  on public.questions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.owner_id = (select auth.uid())
    )
  );

create policy "hosts_insert_own_questions"
  on public.questions
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.owner_id = (select auth.uid())
    )
  );

create policy "hosts_update_own_questions"
  on public.questions
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.owner_id = (select auth.uid())
    )
  );

create policy "hosts_delete_own_questions"
  on public.questions
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.owner_id = (select auth.uid())
    )
  );
