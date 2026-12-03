-- Quizrom v2: Multi-format show engine, Bluff rounds, AI host & atomic scoring RPCs

-- 1. Extend questions to support multiple_choice, closest_number, free_text, and bluff
alter table public.questions
  add column if not exists question_type text not null default 'multiple_choice'
    check (question_type in ('multiple_choice', 'closest_number', 'free_text', 'bluff')),
  add column if not exists config jsonb not null default '{}'::jsonb;

-- Drop old MCQ-only NOT NULL / CHECK constraints on options & correct_index so other formats can leave them null
alter table public.questions
  alter column options drop not null,
  alter column correct_index drop not null;

alter table public.questions
  drop constraint if exists questions_options_check,
  drop constraint if exists questions_correct_index_check;

alter table public.questions
  add constraint questions_format_fields_check check (
    (
      question_type = 'multiple_choice'
      and options is not null
      and jsonb_typeof(options) = 'array'
      and jsonb_array_length(options) = 4
      and correct_index is not null
      and correct_index between 0 and 3
    )
    or (
      question_type in ('closest_number', 'free_text', 'bluff')
      and (options is null or jsonb_typeof(options) = 'array')
      and (correct_index is null or correct_index between 0 and 3)
    )
  );

-- 2. Extend rooms for bluff_vote phase, AI host commentary, shuffled bluff choices, and +time extensions
alter table public.rooms
  drop constraint if exists rooms_status_check;

alter table public.rooms
  add constraint rooms_status_check check (
    status in ('lobby', 'question', 'bluff_vote', 'reveal', 'leaderboard', 'finished')
  );

alter table public.rooms
  add column if not exists host_commentary text,
  add column if not exists bluff_choices jsonb,
  add column if not exists time_extension_sec smallint not null default 0
    check (time_extension_sec between 0 and 120);

-- 3. Extend answers for multi-format submissions, AI judge feedback, response timing, and bluff stats
alter table public.answers
  alter column choice_index drop not null;

alter table public.answers
  add column if not exists answer_text text,
  add column if not exists answer_number double precision,
  add column if not exists bluff_choice_id text,
  add column if not exists is_correct boolean,
  add column if not exists judge_reason text,
  add column if not exists response_ms integer check (response_ms is null or response_ms >= 0),
  add column if not exists fooled_count smallint not null default 0 check (fooled_count >= 0);

-- 4. New bluffs table (Phase 1 submissions for bluff / Fibbage-style rounds)
create table if not exists public.bluffs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  bluff_text text not null check (char_length(trim(bluff_text)) between 1 and 80),
  created_at timestamptz not null default now(),
  constraint bluffs_room_question_player_key unique (room_id, question_id, player_id)
);

create index if not exists bluffs_room_question_idx
  on public.bluffs (room_id, question_id);

create index if not exists bluffs_player_id_idx
  on public.bluffs (player_id);

alter table public.bluffs enable row level security;
revoke all on public.bluffs from anon, authenticated;

-- 5. Atomic answer recording using FOR SHARE lock on rooms
-- Allows concurrent player answers without blocking each other, while synchronizing cleanly with FOR UPDATE reveal.
create or replace function public.record_answer_atomic(
  p_room_id uuid,
  p_question_id uuid,
  p_player_id uuid,
  p_expected_status text,
  p_choice_index smallint default null,
  p_answer_text text default null,
  p_answer_number double precision default null,
  p_bluff_choice_id text default null,
  p_points_awarded integer default 0,
  p_is_correct boolean default null,
  p_response_ms integer default null,
  p_answered_at timestamptz default now()
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  select r.status
    into v_status
    from public.rooms r
   where r.id = p_room_id
   for share;

  if not found then
    return 'NOT_FOUND';
  end if;

  if v_status <> p_expected_status then
    return 'CLOSED';
  end if;

  insert into public.answers (
    room_id,
    question_id,
    player_id,
    choice_index,
    answer_text,
    answer_number,
    bluff_choice_id,
    points_awarded,
    is_correct,
    response_ms,
    answered_at
  )
  values (
    p_room_id,
    p_question_id,
    p_player_id,
    p_choice_index,
    p_answer_text,
    p_answer_number,
    p_bluff_choice_id,
    greatest(0, coalesce(p_points_awarded, 0)),
    p_is_correct,
    p_response_ms,
    coalesce(p_answered_at, now())
  );

  return 'OK';
exception
  when unique_violation then
    return 'DUPLICATE';
end;
$$;

-- 6. Atomic reveal transition + bulk answer & player score update
create or replace function public.apply_reveal_scores(
  p_room_id uuid,
  p_question_id uuid,
  p_expected_statuses text[],
  p_answer_updates jsonb,
  p_player_deltas jsonb,
  p_host_commentary text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  select r.status
    into v_status
    from public.rooms r
   where r.id = p_room_id
   for update;

  if not found or not (v_status = any(p_expected_statuses)) then
    return false;
  end if;

  update public.rooms
     set status = 'reveal',
         host_commentary = coalesce(p_host_commentary, host_commentary)
   where id = p_room_id;

  if p_answer_updates is not null and jsonb_array_length(p_answer_updates) > 0 then
    update public.answers a
       set points_awarded = greatest(0, u.points_awarded),
           is_correct = u.is_correct,
           judge_reason = u.judge_reason,
           fooled_count = greatest(0, coalesce(u.fooled_count, 0))
      from jsonb_to_recordset(p_answer_updates) as u(
        player_id uuid,
        points_awarded integer,
        is_correct boolean,
        judge_reason text,
        fooled_count smallint
      )
     where a.room_id = p_room_id
       and a.question_id = p_question_id
       and a.player_id = u.player_id;
  end if;

  if p_player_deltas is not null and jsonb_array_length(p_player_deltas) > 0 then
    update public.players p
       set score = greatest(0, p.score + d.score_delta),
           streak = greatest(0, d.next_streak)
      from jsonb_to_recordset(p_player_deltas) as d(
        player_id uuid,
        score_delta integer,
        next_streak integer
      )
     where p.room_id = p_room_id
       and p.id = d.player_id;
  end if;

  return true;
end;
$$;

-- 7. Atomic host override for free-text AI judgment
create or replace function public.override_answer_judgment(
  p_room_id uuid,
  p_question_id uuid,
  p_player_id uuid,
  p_new_is_correct boolean,
  p_new_points integer,
  p_reason text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_room_status text;
  v_old_points integer;
  v_old_correct boolean;
  v_delta integer;
  v_new_score integer;
begin
  select r.status
    into v_room_status
    from public.rooms r
   where r.id = p_room_id
   for update;

  if not found or v_room_status not in ('reveal', 'leaderboard') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_ROOM_STATE');
  end if;

  select a.points_awarded, a.is_correct
    into v_old_points, v_old_correct
    from public.answers a
   where a.room_id = p_room_id
     and a.question_id = p_question_id
     and a.player_id = p_player_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'ANSWER_NOT_FOUND');
  end if;

  v_delta := greatest(0, p_new_points) - coalesce(v_old_points, 0);

  update public.answers
     set is_correct = p_new_is_correct,
         points_awarded = greatest(0, p_new_points),
         judge_reason = coalesce(p_reason, judge_reason)
   where room_id = p_room_id
     and question_id = p_question_id
     and player_id = p_player_id;

  update public.players
     set score = greatest(0, score + v_delta),
         streak = case
           when p_new_is_correct and not coalesce(v_old_correct, false) then greatest(1, streak + 1)
           when not p_new_is_correct and coalesce(v_old_correct, false) then 0
           else streak
         end
   where id = p_player_id
     and room_id = p_room_id
  returning score into v_new_score;

  return jsonb_build_object(
    'ok', true,
    'delta', v_delta,
    'newScore', coalesce(v_new_score, 0)
  );
end;
$$;

-- Least-privilege execution permissions on RPC functions (server-only via SUPABASE_SECRET_KEY)
revoke execute on function public.record_answer_atomic(uuid, uuid, uuid, text, smallint, text, double precision, text, integer, boolean, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.record_answer_atomic(uuid, uuid, uuid, text, smallint, text, double precision, text, integer, boolean, integer, timestamptz) to service_role;

revoke execute on function public.apply_reveal_scores(uuid, uuid, text[], jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_reveal_scores(uuid, uuid, text[], jsonb, jsonb, text) to service_role;

revoke execute on function public.override_answer_judgment(uuid, uuid, uuid, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.override_answer_judgment(uuid, uuid, uuid, boolean, integer, text) to service_role;
