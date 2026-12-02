-- Routine steps (20261204000100): the substeps column and its check,
-- save_routine's sub-step validation and cleaning, duplicate_routine's copy,
-- due_reminders' routine context (first routine in list order, step number
-- and count among active steps), its grants, and export.
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Users: 1 Honolulu (main), 2 Honolulu (another user).
create function pg_temp.u(n int) returns uuid language sql as $$
  select ('1800000' || n || '-0000-0000-0000-000000000000')::uuid $$;
-- User 1's habit n (1..9; 8 is archived); user 2's one habit.
create function pg_temp.h(n int) returns uuid language sql as $$
  select ('18a00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.hx() returns uuid language sql as $$
  select '18b00000-0000-0000-0000-000000000001'::uuid $$;
-- Routine n's fixed id (for the due_reminders fixtures).
create function pg_temp.r(n int) returns uuid language sql as $$
  select ('18c00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
-- One step of habit 1 with the given substeps (any JSON).
create function pg_temp.sub1(p_sub jsonb) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('habit_id', pg_temp.h(1), 'substeps', p_sub)) $$;
-- A routine's substeps per step, in step order, as text.
create function pg_temp.subs(p_id uuid) returns text[] language sql as $$
  select array_agg(s.substeps::text order by s.position)
  from public.routine_steps s where s.routine_id = p_id $$;

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select id from ids where k = p_k $$;

insert into auth.users (id, email) select pg_temp.u(g), 'rs' || g || '@example.com' from generate_series(1, 2) g;
update public.profiles set timezone = 'Pacific/Honolulu' where id in (pg_temp.u(1), pg_temp.u(2));
-- Habits are inserted (and 8 archived) before onboarding, so no snapshot of
-- the real date is taken: due_reminders below uses the live fallback.
insert into public.habits (id, user_id, title, category, reminder_times, created_at)
select pg_temp.h(g), pg_temp.u(1), 'Habit ' || g, 'health', '{08:00}', '2026-10-01' from generate_series(1, 9) g;
insert into public.habits (id, user_id, title, category, reminder_times, created_at)
values (pg_temp.hx(), pg_temp.u(2), 'Theirs', 'mind', '{08:00}', '2026-10-01');
update public.habits set archived_at = '2026-11-01' where id = pg_temp.h(8);
update public.profiles set onboarded_at = '2026-10-01 00:00+00' where id in (pg_temp.u(1), pg_temp.u(2));
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.u(g), 'https://fcm.googleapis.com/fcm/send/rs' || g, repeat('A', 87), repeat('a', 22)
from generate_series(1, 2) g;

-- ── The column ──────────────────────────────────────────────────────────────
select col_type_is('public', 'routine_steps', 'substeps', 'text[]', 'routine_steps.substeps is text[]');
select col_not_null('public', 'routine_steps', 'substeps', 'and not null');
select col_default_is('public', 'routine_steps', 'substeps', '{}'::text, 'defaulting to none');
select ok(not has_function_privilege('authenticated', 'public.routine_substeps_valid(text[])', 'execute')
          and not has_function_privilege('anon', 'public.routine_substeps_valid(text[])', 'execute'),
  'clients can''t call routine_substeps_valid');

insert into public.routines (id, user_id, name, icon) values (pg_temp.r(99), pg_temp.u(1), 'Direct', 'sun');
insert into public.routine_steps (routine_id, user_id, habit_id, position)
values (pg_temp.r(99), pg_temp.u(1), pg_temp.h(1), 0);
select is((select substeps from public.routine_steps where routine_id = pg_temp.r(99)), '{}'::text[],
  'a step inserted without substeps has none');
select lives_ok(format('update public.routine_steps set substeps = %L where routine_id = %L',
                       array(select repeat('x', 60) from generate_series(1, 10)), pg_temp.r(99)),
  'the column takes 10 substeps of 60 characters');
select throws_ok(format('update public.routine_steps set substeps = %L where routine_id = %L',
                        array(select 'x' from generate_series(1, 11)), pg_temp.r(99)),
  '23514', null, 'the column refuses 11 substeps');
select throws_ok(format('update public.routine_steps set substeps = %L where routine_id = %L',
                        array[repeat('x', 61)], pg_temp.r(99)),
  '23514', null, 'or one of 61 characters');
select throws_ok(format('update public.routine_steps set substeps = %L where routine_id = %L', '{""}', pg_temp.r(99)),
  '23514', null, 'or an empty one');
select throws_ok(format('update public.routine_steps set substeps = array[''a'', null] where routine_id = %L', pg_temp.r(99)),
  '23514', null, 'or a null one');
select throws_ok(format('update public.routine_steps set substeps = %L where routine_id = %L', '{{a},{b}}', pg_temp.r(99)),
  '23514', null, 'or a two-dimensional array');
select throws_ok(format('update public.routine_steps set substeps = null where routine_id = %L', pg_temp.r(99)),
  '23502', null, 'or null');
delete from public.routines where id = pg_temp.r(99);

-- ── No client writes ────────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.u(1));
insert into ids select 'base', public.save_routine('Base', 'sun', pg_temp.sub1('["Cleanse"]'));
select throws_ok(format('update public.routine_steps set substeps = %L where routine_id = %L', '{Hacked}', pg_temp.id('base')),
  '42501', null, 'a client can''t write substeps directly');
select is(pg_temp.subs(pg_temp.id('base')), array['{Cleanse}'], 'and they stay as saved');

-- ── save_routine: substeps stored, cleaned, in order ────────────────────────
insert into ids select 'clean', public.save_routine('Skincare', 'sun',
  jsonb_build_array(
    jsonb_build_object('habit_id', pg_temp.h(1), 'substeps', jsonb_build_array('  Cleanse  ', U&'Tone\200B', 'Moisturise')),
    jsonb_build_object('habit_id', pg_temp.h(2)),
    jsonb_build_object('habit_id', pg_temp.h(3), 'substeps', null),
    jsonb_build_object('habit_id', pg_temp.h(4), 'substeps', '[]'::jsonb),
    jsonb_build_object('habit_id', pg_temp.h(5), 'duration_seconds', 60, 'substeps', '["b", "a"]'::jsonb)));
select is(pg_temp.subs(pg_temp.id('clean')),
  array['{Cleanse,Tone,Moisturise}', '{}', '{}', '{}', '{b,a}'],
  'substeps are cleaned and kept in order; absent, null and [] all mean none');
select is((select duration_seconds from public.routine_steps where routine_id = pg_temp.id('clean') and position = 4), 60,
  'a step''s timer is kept alongside its substeps');

-- Bounds that are accepted.
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Skincare', 'sun',
                       pg_temp.sub1(to_jsonb(array(select 'Step ' || g from generate_series(1, 10) g))), pg_temp.id('clean')),
  '10 substeps are accepted');
select is((select cardinality(substeps) from public.routine_steps where routine_id = pg_temp.id('clean')), 10,
  'and an edit replaces the steps, with their substeps');
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'x', 'sun', pg_temp.sub1(to_jsonb(array[repeat('y', 60)]))),
  'a 60-character substep is accepted');
insert into ids select 'pad', public.save_routine('Pad', 'sun',
  pg_temp.sub1(to_jsonb(array[repeat(' ', 297) || 'abc' || repeat(' ', 300)])));
select is(pg_temp.subs(pg_temp.id('pad')), array['{abc}'],
  'a 600-character raw substep is accepted when it cleans to 1 to 60');

-- Refused (22023), and nothing is written.
select is((select count(*)::int from public.routines where user_id = pg_temp.u(1)), 4, 'premise: four routines so far');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1(to_jsonb(array(select 'S' || g from generate_series(1, 11) g))))$$,
  '22023', null, '11 substeps are refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1(to_jsonb(array[repeat('y', 61)])))$$,
  '22023', null, 'a 61-character substep is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('[""]'))$$, '22023', null, 'an empty substep is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('["   "]'))$$, '22023', null, 'a blank substep is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1(to_jsonb(array[U&'\200B\FEFF'])))$$,
  '22023', null, 'a substep of invisible characters only is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1(to_jsonb(array[repeat(' ', 598) || 'abc'])))$$,
  '22023', null, 'a raw substep over 600 characters is refused, even if it cleans short');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('["ok", 5]'))$$, '22023', null, 'a number is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('["ok", null]'))$$, '22023', null, 'a null substep is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('[["nested"]]'))$$, '22023', null, 'a nested array is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('"Cleanse"'))$$, '22023', null,
  'substeps as a string are refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.sub1('{"0": "Cleanse"}'))$$, '22023', null,
  'substeps as an object are refused');
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Base', 'sun',
                        pg_temp.sub1('["ok", ""]'), pg_temp.id('base')),
  '22023', null, 'an edit with a bad substep is refused');
select is((select count(*)::int from public.routines where user_id = pg_temp.u(1)), 4, 'none of those made a routine');
select is(pg_temp.subs(pg_temp.id('base')), array['{Cleanse}'], 'nor changed one');
select pg_temp.as_postgres();
select is((select calls from public.routine_rate where user_id = pg_temp.u(1)), 5,
  'nor used the hourly budget (only the five saves count)');
select pg_temp.as_user(pg_temp.u(1));

-- ── duplicate_routine copies substeps ───────────────────────────────────────
insert into ids select 'src', public.save_routine('Source', 'sun',
  jsonb_build_array(
    jsonb_build_object('habit_id', pg_temp.h(6), 'substeps', '["First a", "First b"]'::jsonb),
    jsonb_build_object('habit_id', pg_temp.h(7)),
    jsonb_build_object('habit_id', pg_temp.h(9), 'substeps', '["Last"]'::jsonb)));
-- Habit 7 is archived after saving: the copy skips its step.
select pg_temp.as_postgres();
update public.habits set archived_at = now() where id = pg_temp.h(7);
select pg_temp.as_user(pg_temp.u(1));
insert into ids select 'copy', public.duplicate_routine(pg_temp.id('src'));
select is(pg_temp.subs(pg_temp.id('copy')), array['{"First a","First b"}', '{Last}'],
  'a copy keeps each active step''s substeps, in order');
select is((select array_agg(habit_id order by position) from public.routine_steps where routine_id = pg_temp.id('copy')),
  array[pg_temp.h(6), pg_temp.h(9)], 'on the right steps');
select is(pg_temp.subs(pg_temp.id('src')), array['{"First a","First b"}', '{}', '{Last}'], 'the source is unchanged');
select pg_temp.as_postgres();
update public.habits set archived_at = null where id = pg_temp.h(7);
select pg_temp.as_user(pg_temp.u(1));

-- ── export_my_data includes substeps ────────────────────────────────────────
create temp table ex as select public.export_my_data() as j;
select is((select r -> 'steps' from ex, jsonb_array_elements(j -> 'routines') r where r ->> 'name' = 'Source'),
  jsonb_build_array(
    jsonb_build_object('habit_id', pg_temp.h(6), 'duration_seconds', null, 'substeps', '["First a", "First b"]'::jsonb),
    jsonb_build_object('habit_id', pg_temp.h(7), 'duration_seconds', null, 'substeps', '[]'::jsonb),
    jsonb_build_object('habit_id', pg_temp.h(9), 'duration_seconds', null, 'substeps', '["Last"]'::jsonb)),
  'export_my_data lists each step''s substeps, [] for none');

-- ── due_reminders: grants ───────────────────────────────────────────────────
select pg_temp.as_postgres();
select function_privs_are('public', 'due_reminders', array['timestamp with time zone', 'integer'],
  'authenticated', array[]::text[], 'clients can''t call the new due_reminders');
select function_privs_are('public', 'due_reminders', array['timestamp with time zone', 'integer'],
  'anon', array[]::text[], 'nor can anon');
select function_privs_are('public', 'due_reminders', array['timestamp with time zone', 'integer'],
  'service_role', array['EXECUTE'], 'the service role can');
select ok(not has_function_privilege('public', 'public.due_reminders(timestamptz, int)', 'execute'),
  'and PUBLIC can''t');
select is((select array_agg(a order by o) from unnest(
             (select proargnames from pg_proc where oid = 'public.due_reminders(timestamptz, int)'::regprocedure))
           with ordinality x(a, o) where o > 2),
  array['user_id', 'habit_id', 'local_date', 'reminder_time', 'title', 'icon', 'category', 'points', 'streak',
        'subscriptions', 'routine_id', 'routine_name', 'step_no', 'step_count'],
  'due_reminders returns the old columns, then the routine context');

-- ── due_reminders: routine context ──────────────────────────────────────────
-- 2026-11-10 (a Tuesday) at 08:00 in Honolulu (UTC-10); every habit is
-- reminded at 08:00 every day. The date is past, so it's never the real date.
delete from public.routines where user_id = pg_temp.u(1);
-- Premise: no snapshot of the day, so every active habit is due (live).
select is((select count(*)::int from public.daily_schedule where user_id = pg_temp.u(1) and local_date = '2026-11-10'), 0,
  'premise: no snapshot of the fixture date');
-- 1 "Second" (sort 1): archived 8, then 1, 2, 3.
-- 2 "First" (sort 0): 3, 4.
-- 3 "Later" and 4 "Earlier" tie on sort 5; 4 was created first. Both hold 5.
-- 5 and 6 tie on sort 7 and creation; 5 has the lower id. Both hold 7.
-- 7 "Gaps" (sort -3): 1, archived 8, 9 at positions 3, 10, 40.
-- 8 is user 2's (sort -9), holding their habit.
insert into public.routines (id, user_id, name, icon, sort_order, created_at) values
  (pg_temp.r(1), pg_temp.u(1), 'Second', 'sun', 1, '2026-10-02'),
  (pg_temp.r(2), pg_temp.u(1), 'First', 'moon', 0, '2026-10-03'),
  (pg_temp.r(3), pg_temp.u(1), 'Later', 'sun', 5, '2026-10-05'),
  (pg_temp.r(4), pg_temp.u(1), 'Earlier', 'sun', 5, '2026-10-04'),
  (pg_temp.r(6), pg_temp.u(1), 'Tie B', 'sun', 7, '2026-10-04'),
  (pg_temp.r(5), pg_temp.u(1), 'Tie A', 'sun', 7, '2026-10-04'),
  (pg_temp.r(7), pg_temp.u(1), 'Gaps', 'sun', -3, '2026-10-04'),
  (pg_temp.r(8), pg_temp.u(2), 'Theirs', 'sun', -9, '2026-10-04');
insert into public.routine_steps (routine_id, user_id, habit_id, position, substeps) values
  (pg_temp.r(1), pg_temp.u(1), pg_temp.h(8), 0, '{}'),
  (pg_temp.r(1), pg_temp.u(1), pg_temp.h(1), 1, '{a,b}'),
  (pg_temp.r(1), pg_temp.u(1), pg_temp.h(2), 2, '{}'),
  (pg_temp.r(1), pg_temp.u(1), pg_temp.h(3), 3, '{}'),
  (pg_temp.r(2), pg_temp.u(1), pg_temp.h(3), 0, '{}'),
  (pg_temp.r(2), pg_temp.u(1), pg_temp.h(4), 1, '{}'),
  (pg_temp.r(3), pg_temp.u(1), pg_temp.h(5), 0, '{}'),
  (pg_temp.r(4), pg_temp.u(1), pg_temp.h(4), 0, '{}'),
  (pg_temp.r(4), pg_temp.u(1), pg_temp.h(5), 1, '{}'),
  (pg_temp.r(6), pg_temp.u(1), pg_temp.h(7), 0, '{}'),
  (pg_temp.r(5), pg_temp.u(1), pg_temp.h(7), 0, '{}'),
  -- Positions with gaps and an archived step between: 9 is step 2 of 2.
  (pg_temp.r(7), pg_temp.u(1), pg_temp.h(1), 3, '{}'),
  (pg_temp.r(7), pg_temp.u(1), pg_temp.h(8), 10, '{}'),
  (pg_temp.r(7), pg_temp.u(1), pg_temp.h(9), 40, '{}'),
  (pg_temp.r(8), pg_temp.u(2), pg_temp.hx(), 0, '{}');

create temp table got as
  select * from public.due_reminders('2026-11-10 08:00:30-10');
create function pg_temp.ctx(p_habit uuid) returns text language sql as $$
  select row(routine_id, routine_name, step_no, step_count)::text from got where habit_id = p_habit $$;

select is((select count(*)::int from got where user_id = pg_temp.u(1)), 8,
  'every active habit of user 1 is due (the archived one isn''t)');
select is(pg_temp.ctx(pg_temp.h(2)), row(pg_temp.r(1), 'Second', 2, 3)::text,
  'a step''s number and count skip an archived step');
select is(pg_temp.ctx(pg_temp.h(3)), row(pg_temp.r(2), 'First', 1, 2)::text,
  'a habit in two routines gets the first in list order (sort order, not creation)');
select is(pg_temp.ctx(pg_temp.h(5)), row(pg_temp.r(4), 'Earlier', 2, 2)::text,
  'on a sort-order tie, the routine created first');
select is(pg_temp.ctx(pg_temp.h(7)), row(pg_temp.r(5), 'Tie A', 1, 1)::text,
  'on a full tie, the lower id');
select is(pg_temp.ctx(pg_temp.h(1)), row(pg_temp.r(7), 'Gaps', 1, 2)::text,
  'the lowest sort order wins, even below 0; numbering ignores gaps in positions');
select is(pg_temp.ctx(pg_temp.h(9)), row(pg_temp.r(7), 'Gaps', 2, 2)::text,
  'and an archived step between doesn''t count');
select is(pg_temp.ctx(pg_temp.h(4)), row(pg_temp.r(2), 'First', 2, 2)::text,
  'a habit at the end of the first routine');
select is(pg_temp.ctx(pg_temp.h(6)), row(null::uuid, null::text, null::int, null::int)::text,
  'a habit in no routine has no routine context');
select is(pg_temp.ctx(pg_temp.hx()), row(pg_temp.r(8), 'Theirs', 1, 1)::text,
  'another user''s habit gets their own routine');
select ok(not exists (select 1 from got where user_id = pg_temp.u(1) and routine_id = pg_temp.r(8)),
  'and no habit of user 1 gets another user''s routine');
select is((select count(*)::int from got), (select count(distinct habit_id)::int from got),
  'one row per reminder, however many routines hold the habit');
select is((select count(*)::int from public.reminder_log where local_date = '2026-11-10'
             and user_id in (pg_temp.u(1), pg_temp.u(2))), 9,
  'each sent reminder is logged once');
select is((select count(*)::int from public.due_reminders('2026-11-10 08:01:30-10') d
           where d.user_id in (pg_temp.u(1), pg_temp.u(2))), 0,
  'and an overlapping run doesn''t send them again');

-- Archiving the step before moves the number (the context is live).
update public.habits set archived_at = '2026-11-12' where id = pg_temp.h(1);
create temp table got2 as select * from public.due_reminders('2026-11-11 08:00:30-10');
select is((select row(routine_id, routine_name, step_no, step_count)::text from got2 where habit_id = pg_temp.h(2)),
  row(pg_temp.r(1), 'Second', 1, 2)::text,
  'once an earlier step''s habit is archived, the step is renumbered');
select is((select row(routine_id, step_no, step_count)::text from got2 where habit_id = pg_temp.h(9)),
  row(pg_temp.r(7), 1, 1)::text, 'in every routine holding it');

select * from finish();
rollback;
