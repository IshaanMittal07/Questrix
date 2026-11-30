-- #119: checklist (anytime) habits and public/private habits in posts.
-- Anytime habits are listed every day and never required: base points (no
-- multiplier, still under the daily cap), no global or habit streak, never a
-- missed day. is_public decides which habits the weekly summary card names.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

create function pg_temp.t(k int, m numeric default 0) returns timestamptz language sql as $$
  select (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
         + k * interval '1 day' + interval '12 hours' + m * interval '1 minute' $$;
create function pg_temp.day(k int) returns date language sql as $$
  select (pg_temp.t(k) at time zone 'UTC')::date $$;
create function pg_temp.done(p_uid uuid, p_habit uuid, k int, m numeric default 0)
returns jsonb language sql as $$
  select public.complete_habit_at(p_uid, p_habit, pg_temp.t(k, m)) $$;
create function pg_temp.prof(p_uid uuid) returns public.profiles language sql as $$
  select * from public.profiles where id = p_uid $$;
create function pg_temp.listed(p_today jsonb, p_title text) returns jsonb language sql as $$
  select h from jsonb_array_elements(p_today -> 'habits') h where h ->> 'title' = p_title $$;
create function pg_temp.ledger_ok(p_uid uuid) returns boolean language sql as $$
  select (select points_balance from public.profiles where id = p_uid)
       = (select coalesce(sum(delta), 0) from public.points_ledger where user_id = p_uid) $$;

-- A: Walk (scheduled, daily, medium) and Journal (anytime, medium; given
-- Mondays only, which the trigger widens to every day).
-- C: kind changes and the cap. Onboarding is set after the inserts, so no
-- snapshot exists yet and every habit is initial on every day.
insert into auth.users (id, email) values
  ('80000001-0000-0000-0000-000000000000', 'any1@example.com'),
  ('80000003-0000-0000-0000-000000000000', 'any3@example.com');
insert into public.habits (id, user_id, title, category, difficulty, days_of_week, target_per_day, kind, created_at) values
  ('8a000000-0000-0000-0000-000000000001', '80000001-0000-0000-0000-000000000000',
   'Walk', 'fitness', 'medium', '{0,1,2,3,4,5,6}', 1, 'scheduled', now() - interval '30 days'),
  ('8a000000-0000-0000-0000-000000000002', '80000001-0000-0000-0000-000000000000',
   'Journal', 'mind', 'medium', '{1}', 1, 'anytime', now() - interval '30 days'),
  ('8c000000-0000-0000-0000-000000000001', '80000003-0000-0000-0000-000000000000',
   'Stretch', 'fitness', 'easy', '{0,1,2,3,4,5,6}', 1, 'scheduled', now() - interval '30 days'),
  ('8c000000-0000-0000-0000-000000000002', '80000003-0000-0000-0000-000000000000',
   'Floss', 'health', 'hard',
   array[((extract(dow from now() at time zone 'UTC')::int + 1) % 7)]::smallint[], 1, 'scheduled',
   now() - interval '30 days');
update public.profiles set onboarded_at = now() - interval '30 days' where id::text like '8000000%';

-- ── The habit row ────────────────────────────────────────────────────────────
select is((select days_of_week from public.habits where id = '8a000000-0000-0000-0000-000000000002'),
  '{0,1,2,3,4,5,6}'::smallint[], 'an anytime habit runs every day, whatever days it was given');
select throws_ok($$update public.habits set kind = 'weekly' where id = '8a000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'kind is scheduled or anytime');
select ok(not (select is_public from public.habits where id = '8a000000-0000-0000-0000-000000000001'),
  'habits are private by default');
select ok(has_column_privilege('authenticated', 'public.habits', 'kind', 'UPDATE')
          and has_column_privilege('authenticated', 'public.habits', 'is_public', 'UPDATE')
          and has_column_privilege('authenticated', 'public.habits', 'kind', 'INSERT')
          and has_column_privilege('authenticated', 'public.habits', 'is_public', 'INSERT'),
  'users can set kind and is_public on their habits');
select ok(not has_function_privilege('authenticated', 'public.habits_kind_normalize()', 'execute'),
  'the kind trigger function isn''t callable');

-- ── Day 0: listed, not required ──────────────────────────────────────────────
create temp table g0 as select public.get_today_at('80000001-0000-0000-0000-000000000000', pg_temp.t(0)) as j;
select is((select (j ->> 'scheduled_count')::int from g0), 1,
  'an anytime habit is listed but not in scheduled_count');
select ok((select (pg_temp.listed(j, 'Journal') ->> 'anytime')::boolean
                  and not (pg_temp.listed(j, 'Walk') ->> 'anytime')::boolean from g0),
  'get_today marks which habits are anytime');
create temp table a0 as select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000002', 0) as j;
select ok((select (j ->> 'points_awarded')::int = 20 and (j ->> 'multiplier')::numeric = 1.00
                  and (j ->> 'anytime')::boolean and (j ->> 'habit_streak')::int = 0
                  and (j ->> 'current_streak')::int = 0 from a0),
  'completing it pays the base (20), with no streak');
select ok((pg_temp.prof('80000001-0000-0000-0000-000000000000')).last_streak_date is null
          and not coalesce((select counted_for_streak from public.daily_progress
                            where user_id = '80000001-0000-0000-0000-000000000000' and local_date = pg_temp.day(0)), false)
          and not exists (select 1 from public.habit_streaks where habit_id = '8a000000-0000-0000-0000-000000000002'),
  'and it doesn''t count the day, start a streak or keep a habit streak');
select is((pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000001', 0) ->> 'current_streak')::int, 1,
  'the scheduled habit still counts the day');

-- ── Days 1 to 3: no multiplier; skipping it never breaks a streak ───────────
select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000001', 1);
create temp table a1 as select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000002', 1) as j;
select ok((select (j ->> 'points_awarded')::int = 20 and (j ->> 'multiplier')::numeric = 1.00
                  and (j ->> 'current_streak')::int = 2 from a1),
  'on a 2-day streak it still pays the base, and reports the streak');
select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000001', 2);
select is((pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000001', 3) ->> 'current_streak')::int, 4,
  'skipping it on day 2 didn''t break the streak');
select is((pg_temp.prof('80000001-0000-0000-0000-000000000000')).streak_freezes, 0,
  'and spent no freeze');

-- ── Undo ─────────────────────────────────────────────────────────────────────
-- Day 3 is counted by Walk; Journal is done after it. Undoing Walk empties
-- the day, because an anytime completion never keeps a day counted.
create temp table a3 as select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000002', 3, 1) as j;
select lives_ok($$select public.undo_completion_at('80000001-0000-0000-0000-000000000000',
    (select c.id from public.habit_completions c
     where c.habit_id = '8a000000-0000-0000-0000-000000000001' and c.local_date = pg_temp.day(3)), pg_temp.t(3, 2))$$,
  'undo the scheduled completion of day 3');
select ok((pg_temp.prof('80000001-0000-0000-0000-000000000000')).current_streak = 3
          and (pg_temp.prof('80000001-0000-0000-0000-000000000000')).last_streak_date = pg_temp.day(2)
          and not (select counted_for_streak from public.daily_progress
                   where user_id = '80000001-0000-0000-0000-000000000000' and local_date = pg_temp.day(3)),
  'the day is uncounted again, though the anytime completion remains');
select lives_ok($$select public.undo_completion_at('80000001-0000-0000-0000-000000000000',
    ((select j from a3) ->> 'completion_id')::uuid, pg_temp.t(3, 3))$$,
  'an anytime completion can be undone (no habit streak, no QX108)');
select ok(pg_temp.ledger_ok('80000001-0000-0000-0000-000000000000')
          and (select completed_count from public.daily_progress
               where user_id = '80000001-0000-0000-0000-000000000000' and local_date = pg_temp.day(3)) = 0,
  'and the ledger and the day''s count are back');
-- Redo day 3: Walk then Journal; undoing Journal leaves the day counted.
select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000001', 3, 4);
create temp table a4 as select pg_temp.done('80000001-0000-0000-0000-000000000000', '8a000000-0000-0000-0000-000000000002', 3, 5) as j;
select public.undo_completion_at('80000001-0000-0000-0000-000000000000', ((select j from a4) ->> 'completion_id')::uuid, pg_temp.t(3, 6));
select ok((pg_temp.prof('80000001-0000-0000-0000-000000000000')).current_streak = 4
          and (select counted_for_streak from public.daily_progress
               where user_id = '80000001-0000-0000-0000-000000000000' and local_date = pg_temp.day(3)),
  'undoing an anytime completion leaves a counted day counted');

-- ── Kind changes ─────────────────────────────────────────────────────────────
-- Today's snapshot keeps the kind it had; from tomorrow the new kind applies.
select public.get_today_at('80000003-0000-0000-0000-000000000000', now());
update public.habits set kind = 'anytime' where id = '8c000000-0000-0000-0000-000000000001';
select ok(not (select anytime from public.daily_schedule_habits
               where habit_id = '8c000000-0000-0000-0000-000000000001'
                 and local_date = public.local_date_in('UTC', now())),
  'switching to anytime leaves today''s snapshot as it was (D1)');
-- Floss isn't scheduled today; as anytime it joins today, late.
update public.habits set kind = 'anytime' where id = '8c000000-0000-0000-0000-000000000002';
select ok((select anytime and not initial from public.daily_schedule_habits
           where habit_id = '8c000000-0000-0000-0000-000000000002'
             and local_date = public.local_date_in('UTC', now())),
  'a habit that wasn''t on today joins today as anytime');
select is((select days_of_week from public.habits where id = '8c000000-0000-0000-0000-000000000002'),
  '{0,1,2,3,4,5,6}'::smallint[], 'and runs every day from now on');
create temp table c1 as select public.get_today_at('80000003-0000-0000-0000-000000000000', now() + interval '1 day') as j;
select ok((select (j ->> 'scheduled_count')::int = 0
                  and (pg_temp.listed(j, 'Stretch') ->> 'anytime')::boolean from c1),
  'tomorrow it''s anytime, and the day has nothing required');
update public.habits set kind = 'scheduled', days_of_week = '{1,3}' where id = '8c000000-0000-0000-0000-000000000002';
select is((select days_of_week from public.habits where id = '8c000000-0000-0000-0000-000000000002'),
  '{1,3}'::smallint[], 'switched back to scheduled, it takes its days again');

-- ── The daily cap applies ────────────────────────────────────────────────────
update public.economy_config set value = '5' where key = 'daily_points_cap';
create temp table c2 as
  select public.complete_habit_at('80000003-0000-0000-0000-000000000000', '8c000000-0000-0000-0000-000000000001',
                                  now() + interval '1 day') as j;
select ok((select (j ->> 'points_awarded')::int = 5 and (j ->> 'points_capped')::boolean from c2),
  'an anytime habit counts toward the daily cap');
update public.economy_config set value = '200' where key = 'daily_points_cap';
select ok(pg_temp.ledger_ok('80000003-0000-0000-0000-000000000000'), 'and the ledger matches');

-- ── Public habits in the weekly summary ──────────────────────────────────────
update public.habits set is_public = true where id = '8a000000-0000-0000-0000-000000000002';
create temp table w1 as select public.weekly_summary('80000001-0000-0000-0000-000000000000') as j;
select is((select jsonb_array_length(j -> 'habits') from w1), 1, 'the summary names public habits only');
select ok((select j -> 'habits' -> 0 = jsonb_build_object('title', 'Journal', 'anytime', true, 'days_done', 2, 'streak', null) from w1),
  'with the days done this week, and no streak for an anytime habit');
select ok((select position('Walk' in j::text) = 0 from w1), 'a private habit is never named');
select ok((select (j ->> 'completions')::int >= 4 from w1), 'but it still counts in the totals');
update public.habits set is_public = true where id = '8a000000-0000-0000-0000-000000000001';
select ok((select (h ->> 'streak')::int = 4 and not (h ->> 'anytime')::boolean
           from jsonb_array_elements(public.weekly_summary('80000001-0000-0000-0000-000000000000') -> 'habits') h
           where h ->> 'title' = 'Walk'),
  'a public scheduled habit shows its habit streak');
-- Archived habits drop off.
update public.habits set archived_at = now() where id = '8a000000-0000-0000-0000-000000000001';
select ok((select position('Walk' in public.weekly_summary('80000001-0000-0000-0000-000000000000')::text) = 0),
  'an archived habit isn''t named, even if public');
update public.habits set archived_at = null where id = '8a000000-0000-0000-0000-000000000001';

-- A real post, as the user: the attachment is built on the server.
update public.habits set is_public = false where id = '8a000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"sub":"80000001-0000-0000-0000-000000000000","role":"authenticated"}', true);
select set_config('role', 'authenticated', true);
select public.create_post('Week one!', true);
select set_config('role', 'postgres', true);
select set_config('request.jwt.claims', '', true);
select ok((select position('Walk' in p.attachment::text) = 0 and position('Journal' in p.attachment::text) > 0
           from public.posts p where p.author_id = '80000001-0000-0000-0000-000000000000'),
  'a post''s summary names the public habit and not the private one');

-- ── Review fixes ─────────────────────────────────────────────────────────────
-- D: a public habit whose title fails the word filter, and a habit that
-- spends two days as a checklist habit and comes back.
insert into auth.users (id, email) values ('80000004-0000-0000-0000-000000000000', 'any4@example.com');
insert into public.habits (id, user_id, title, category, difficulty, days_of_week, target_per_day, kind, is_public, created_at) values
  ('8d000000-0000-0000-0000-000000000001', '80000004-0000-0000-0000-000000000000',
   'Shitty run', 'fitness', 'easy', '{0,1,2,3,4,5,6}', 1, 'scheduled', true, now() - interval '30 days'),
  ('8d000000-0000-0000-0000-000000000002', '80000004-0000-0000-0000-000000000000',
   'Read', 'learning', 'easy', '{0,1,2,3,4,5,6}', 1, 'scheduled', true, now() - interval '30 days');
update public.profiles set onboarded_at = now() - interval '30 days' where id = '80000004-0000-0000-0000-000000000000';
select ok((select position('Shitty' in j::text) = 0 and position('Read' in j::text) > 0
           from (select public.weekly_summary('80000004-0000-0000-0000-000000000000') as j) w),
  'a public habit whose title fails the word filter isn''t named');

select pg_temp.done('80000004-0000-0000-0000-000000000000', '8d000000-0000-0000-0000-000000000002', 0);
update public.habits set kind = 'anytime' where id = '8d000000-0000-0000-0000-000000000002';
select public.get_today_at('80000004-0000-0000-0000-000000000000', pg_temp.t(2));
update public.habits set kind = 'scheduled' where id = '8d000000-0000-0000-0000-000000000002';
select is((pg_temp.done('80000004-0000-0000-0000-000000000000', '8d000000-0000-0000-0000-000000000002', 3) ->> 'habit_streak')::int, 2,
  'days spent as a checklist habit are rest days for its own streak, not missed ones');

select ok(not has_function_privilege('authenticated', 'public.weekly_summary(uuid)', 'execute'),
  'weekly_summary is still reached only through create_post');

-- Another user can't flip someone's habit public or change its kind.
select set_config('request.jwt.claims', '{"sub":"80000003-0000-0000-0000-000000000000","role":"authenticated"}', true);
select set_config('role', 'authenticated', true);
update public.habits set is_public = true, kind = 'anytime' where id = '8a000000-0000-0000-0000-000000000001';
select set_config('role', 'postgres', true);
select set_config('request.jwt.claims', '', true);
select ok((select not is_public and kind = 'scheduled' from public.habits where id = '8a000000-0000-0000-0000-000000000001'),
  'RLS: another user can''t change kind or is_public');

-- One snapshot cap for the whole day, scheduled and anytime together.
update public.economy_config set value = '1' where key = 'schedule_max_habits';
insert into auth.users (id, email) values ('80000005-0000-0000-0000-000000000000', 'any5@example.com');
insert into public.habits (user_id, title, category, difficulty, days_of_week, target_per_day, kind, created_at) values
  ('80000005-0000-0000-0000-000000000000', 'One', 'fitness', 'easy', '{0,1,2,3,4,5,6}', 1, 'scheduled', now() - interval '30 days'),
  ('80000005-0000-0000-0000-000000000000', 'Two', 'fitness', 'easy', '{0,1,2,3,4,5,6}', 1, 'anytime', now() - interval '30 days');
update public.profiles set onboarded_at = now() - interval '2 days' where id = '80000005-0000-0000-0000-000000000000';
select is((select jsonb_array_length(public.get_today_at('80000005-0000-0000-0000-000000000000', now()) -> 'habits')), 1,
  'schedule_max_habits caps scheduled and anytime habits together');

-- An east move inherits a habit streak across a checklist day, as the engine
-- would (UTC-12 to UTC+14 always reaches a later date).
insert into auth.users (id, email) values ('80000006-0000-0000-0000-000000000000', 'any6@example.com');
update public.profiles set timezone = 'Etc/GMT+12', onboarded_at = now() - interval '30 days'
 where id = '80000006-0000-0000-0000-000000000000';
insert into public.habits (id, user_id, title, category, difficulty, days_of_week, target_per_day, kind, created_at) values
  ('8f000000-0000-0000-0000-000000000001', '80000006-0000-0000-0000-000000000000',
   'Tidy', 'other', 'easy', '{0,1,2,3,4,5,6}', 1, 'anytime', now() - interval '30 days');
select public.get_today_at('80000006-0000-0000-0000-000000000000', now());
insert into public.habit_streaks (habit_id, user_id, current, longest, last_date) values
  ('8f000000-0000-0000-0000-000000000001', '80000006-0000-0000-0000-000000000000', 3, 3,
   public.local_date_in('Etc/GMT+12', now()) - 1);
update public.profiles set timezone = 'Pacific/Kiritimati' where id = '80000006-0000-0000-0000-000000000000';
select is((select last_date from public.habit_streaks where habit_id = '8f000000-0000-0000-0000-000000000001'),
  public.local_date_in('Pacific/Kiritimati', now()),
  'an east move carries a habit streak over a day it spent as a checklist habit');

select * from finish();
rollback;
