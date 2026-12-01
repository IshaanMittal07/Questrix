-- Routine reminders and the lifted step cap (20261203000100): save_routine's
-- reminder parameters, duplicate_routine's copy (reminder off), the log table's
-- privileges, due_routine_reminders (window, weekdays, done, exclusions,
-- idempotency), export and log cleanup.
begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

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

-- Users: 1 Honolulu (main), 2 push off, 3 no device, 4 not onboarded.
create function pg_temp.u(n int) returns uuid language sql as $$
  select ('1700000' || n || '-0000-0000-0000-000000000000')::uuid $$;
-- User 1's habit n (1..14; 14 is archived), users 2 and 3's habit.
create function pg_temp.h(n int) returns uuid language sql as $$
  select ('17a00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.hx(n int) returns uuid language sql as $$
  select ('17b00000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.steps(variadic p_n int[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('habit_id', pg_temp.h(n)) order by o), '[]')
  from unnest(p_n) with ordinality as x(n, o) $$;

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select id from ids where k = p_k $$;

-- Rows due at p_now (calls due_routine_reminders, so it logs them).
create temp table got (k text, routine_id uuid, local_date date, reminder_time time, steps int);
create function pg_temp.run(p_k text, p_now timestamptz) returns int language sql as $$
  with r as (select * from public.due_routine_reminders(p_now))
  insert into got select p_k, r.routine_id, r.local_date, r.reminder_time, r.steps from r
  returning 1 $$;
create function pg_temp.has(p_k text, p_id uuid) returns boolean language sql as $$
  select exists (select 1 from got where k = p_k and routine_id = p_id) $$;

insert into auth.users (id, email) select pg_temp.u(g), 'rr' || g || '@example.com' from generate_series(1, 4) g;
update public.profiles set timezone = 'Pacific/Honolulu' where id in (select pg_temp.u(g) from generate_series(1, 4) g);
-- Habits are inserted before onboarding, so no real-date snapshot is taken.
insert into public.habits (id, user_id, title, category, created_at)
select pg_temp.h(g), pg_temp.u(1), 'Habit ' || g, 'health', '2026-10-01' from generate_series(1, 14) g;
insert into public.habits (id, user_id, title, category, created_at) values
  (pg_temp.hx(2), pg_temp.u(2), 'Two', 'mind', '2026-10-01'),
  (pg_temp.hx(3), pg_temp.u(3), 'Three', 'mind', '2026-10-01'),
  (pg_temp.hx(4), pg_temp.u(4), 'Four', 'mind', '2026-10-01');
update public.habits set archived_at = '2026-11-01' where id = pg_temp.h(14);
-- Habit 7 is never on a Tuesday.
update public.habits set days_of_week = '{0,1,3,4,5,6}' where id = pg_temp.h(7);
update public.profiles set onboarded_at = '2026-10-01 00:00+00'
  where id in (select pg_temp.u(g) from generate_series(1, 3) g);
update public.profiles set push_enabled = false where id = pg_temp.u(2);
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.u(g), 'https://fcm.googleapis.com/fcm/send/rr' || g, repeat('A', 87), repeat('a', 22)
from generate_series(1, 4) g where g <> 3;

-- ── Privileges ──────────────────────────────────────────────────────────────
select ok((select relrowsecurity from pg_class where oid = 'public.routine_reminder_log'::regclass),
  'routine_reminder_log has RLS on');
select ok(not has_table_privilege('authenticated', 'public.routine_reminder_log', 'select')
          and not has_table_privilege('authenticated', 'public.routine_reminder_log', 'insert')
          and not has_table_privilege('anon', 'public.routine_reminder_log', 'select'),
  'clients can''t read or write routine_reminder_log');
select function_privs_are('public', 'due_routine_reminders', array['timestamp with time zone', 'integer'],
  'authenticated', array[]::text[], 'clients can''t call due_routine_reminders');
select function_privs_are('public', 'due_routine_reminders', array['timestamp with time zone', 'integer'],
  'anon', array[]::text[], 'nor can anon');
select function_privs_are('public', 'due_routine_reminders', array['timestamp with time zone', 'integer'],
  'service_role', array['EXECUTE'], 'the service role can');
select hasnt_function('public', 'save_routine', array['text', 'text', 'jsonb', 'uuid', 'text'],
  'the old save_routine signature is gone');

-- ── save_routine: steps ─────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.u(1));
insert into ids select 'all13', public.save_routine('All', 'sun', pg_temp.steps(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13));
select is((select count(*)::int from public.routine_steps where routine_id = pg_temp.id('all13')), 13,
  '13 steps are accepted: steps have no cap of their own');
select is((select max(position)::int from public.routine_steps where routine_id = pg_temp.id('all13')), 12,
  'numbered from 0');

-- ── save_routine: reminders ─────────────────────────────────────────────────
select is((select row(reminder_time, reminder_days)::text from public.routines where id = pg_temp.id('all13')),
  row(null::time, '{0,1,2,3,4,5,6}'::smallint[])::text, 'by default a routine has no reminder');
insert into ids select 'r1', public.save_routine('Morning', 'sun', pg_temp.steps(1, 2), null, null,
  '07:30', '{5,1,3,1}');
select is((select row(reminder_time, reminder_days)::text from public.routines where id = pg_temp.id('r1')),
  row('07:30'::time, '{1,3,5}'::smallint[])::text, 'the reminder is stored, its days sorted and each once');
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L, null, %L, null)', 'Morning', 'sun',
                       pg_temp.steps(1, 2), pg_temp.id('r1'), '06:00'),
  'null days are accepted');
select is((select row(reminder_time, reminder_days)::text from public.routines where id = pg_temp.id('r1')),
  row('06:00'::time, '{0,1,2,3,4,5,6}'::smallint[])::text, 'and mean every day');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00', '{}')$$,
  '22023', null, 'no days are refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00', '{7}')$$,
  '22023', null, 'day 7 is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00', '{-1}')$$,
  '22023', null, 'a negative day is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00', '{1,null}')$$,
  '22023', null, 'a null day is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '24:00', null)$$,
  '22023', null, '24:00 is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00', '{{1},{2}}')$$,
  '22023', null, 'a nested array is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, null, '08:00:30', null)$$,
  '22023', null, 'a time with seconds is refused: reminders are whole minutes');
insert into ids select 'dup', public.duplicate_routine(pg_temp.id('r1'));
select is((select row(reminder_time, reminder_days)::text from public.routines where id = pg_temp.id('dup')),
  row(null::time, '{0,1,2,3,4,5,6}'::smallint[])::text,
  'a copy starts with its reminder off (no second push at the same minute), keeping the days');
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Copy', 'sun',
                       pg_temp.steps(1), pg_temp.id('dup')),
  'an edit without a reminder time');
select is((select reminder_time from public.routines where id = pg_temp.id('dup')), null,
  'clears the reminder');
create temp table ex as select public.export_my_data() as j;
select is((select r ->> 'reminder_time' from ex, jsonb_array_elements(j -> 'routines') r where r ->> 'name' = 'Morning'),
  '06:00:00', 'export_my_data includes the reminder');

-- ── due_routine_reminders ───────────────────────────────────────────────────
-- 2026-12-01 is a Tuesday (dow 2). Honolulu is UTC-10.
select pg_temp.as_postgres();
delete from public.routines where user_id = pg_temp.u(1);
insert into public.routines (id, user_id, name, icon, reminder_time, reminder_days) values
  ('17c00000-0000-0000-0000-000000000001', pg_temp.u(1), 'Due', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-000000000002', pg_temp.u(1), 'Not Tuesday', 'sun', '08:00', '{0,1,3,4,5,6}'),
  ('17c00000-0000-0000-0000-000000000003', pg_temp.u(1), 'Done', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-000000000004', pg_temp.u(1), 'Archived only', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-000000000005', pg_temp.u(1), 'No reminder', 'sun', null, '{2}'),
  ('17c00000-0000-0000-0000-000000000006', pg_temp.u(1), 'Later', 'sun', '08:05', '{2}'),
  ('17c00000-0000-0000-0000-000000000007', pg_temp.u(2), 'Push off', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-000000000008', pg_temp.u(3), 'No device', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-000000000009', pg_temp.u(1), 'Half', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-00000000000a', pg_temp.u(1), 'Off day', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-00000000000b', pg_temp.u(4), 'Not onboarded', 'sun', '08:00', '{2}'),
  ('17c00000-0000-0000-0000-00000000000c', pg_temp.u(1), 'Midnight', 'sun', '00:00', '{3}');
update public.profiles set onboarded_at = null where id = pg_temp.u(4);
insert into public.routine_steps (routine_id, user_id, habit_id, position) values
  ('17c00000-0000-0000-0000-000000000001', pg_temp.u(1), pg_temp.h(1), 0),
  ('17c00000-0000-0000-0000-000000000001', pg_temp.u(1), pg_temp.h(2), 1),
  ('17c00000-0000-0000-0000-000000000001', pg_temp.u(1), pg_temp.h(14), 2),
  ('17c00000-0000-0000-0000-000000000002', pg_temp.u(1), pg_temp.h(1), 0),
  ('17c00000-0000-0000-0000-000000000003', pg_temp.u(1), pg_temp.h(3), 0),
  ('17c00000-0000-0000-0000-000000000004', pg_temp.u(1), pg_temp.h(14), 0),
  ('17c00000-0000-0000-0000-000000000005', pg_temp.u(1), pg_temp.h(1), 0),
  ('17c00000-0000-0000-0000-000000000006', pg_temp.u(1), pg_temp.h(1), 0),
  ('17c00000-0000-0000-0000-000000000007', pg_temp.u(2), pg_temp.hx(2), 0),
  ('17c00000-0000-0000-0000-000000000008', pg_temp.u(3), pg_temp.hx(3), 0),
  ('17c00000-0000-0000-0000-000000000009', pg_temp.u(1), pg_temp.h(5), 0),
  ('17c00000-0000-0000-0000-000000000009', pg_temp.u(1), pg_temp.h(6), 1),
  ('17c00000-0000-0000-0000-00000000000a', pg_temp.u(1), pg_temp.h(7), 0),
  ('17c00000-0000-0000-0000-00000000000b', pg_temp.u(4), pg_temp.hx(4), 0),
  ('17c00000-0000-0000-0000-00000000000c', pg_temp.u(1), pg_temp.h(8), 0);
-- Habits 3 and 5 are done for the day; habit 1 is done the day before
-- (doesn't count).
insert into public.habit_completions (habit_id, user_id, local_date, occurrence, base_points, multiplier, points_awarded) values
  (pg_temp.h(3), pg_temp.u(1), '2026-12-01', 1, 10, 1, 10),
  (pg_temp.h(5), pg_temp.u(1), '2026-12-01', 1, 10, 1, 10),
  (pg_temp.h(1), pg_temp.u(1), '2026-11-30', 1, 10, 1, 10);

select is(pg_temp.run('early', '2026-12-01 07:57:59-10'), null, 'nothing is due before the window');
select pg_temp.run('at', '2026-12-01 08:00:30-10');
select ok(pg_temp.has('at', '17c00000-0000-0000-0000-000000000001'), 'a routine is due at its time on its day');
select is((select row(local_date, reminder_time, steps)::text from got
           where k = 'at' and routine_id = '17c00000-0000-0000-0000-000000000001'),
  row('2026-12-01'::date, '08:00'::time, 2)::text, 'with its local date, time and active step count');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000002'), 'not on a day it isn''t set for');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000003'), 'not when every step is done that day');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000004'), 'not with no active step');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000005'), 'not without a reminder time');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000006'), 'not before its time');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000007'), 'not with push off');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-000000000008'), 'not with no device');
select is((select steps from got where k = 'at' and routine_id = '17c00000-0000-0000-0000-000000000009'), 1,
  'a partly done routine is due, counting only the steps left');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-00000000000a'),
  'not when its only step isn''t scheduled that day');
select ok(not pg_temp.has('at', '17c00000-0000-0000-0000-00000000000b'), 'not for a user who isn''t onboarded');
select is((select count(*)::int from public.routine_reminder_log where user_id = pg_temp.u(3)), 0,
  'and a skipped one isn''t logged');
select pg_temp.run('again', '2026-12-01 08:01:30-10');
select ok(not pg_temp.has('again', '17c00000-0000-0000-0000-000000000001'),
  'an overlapping run doesn''t send it twice');
select pg_temp.run('later', '2026-12-01 08:05:00-10');
select ok(pg_temp.has('later', '17c00000-0000-0000-0000-000000000006'), 'a later time is due at its own minute');
-- 00:00 on Wednesday 2026-12-02 in Honolulu: the window starts the day before.
select pg_temp.run('midnight', '2026-12-02 00:01:00-10');
select is((select local_date from got where k = 'midnight' and routine_id = '17c00000-0000-0000-0000-00000000000c'),
  '2026-12-02'::date, 'a midnight reminder is due on its own (new) local date');
create temp table wk as select * from public.due_routine_reminders('2026-12-08 08:00:30-10');
select is((select subscriptions -> 0 ->> 'endpoint' from wk
           where routine_id = '17c00000-0000-0000-0000-000000000001'),
  'https://fcm.googleapis.com/fcm/send/rr1', 'a week later it''s due again, with the user''s devices');
select ok((select bool_and(jsonb_array_length(subscriptions) = 1
                           and subscriptions::text not like '%/rr4%' and subscriptions::text not like '%/rr2%')
           from wk where user_id = pg_temp.u(1)),
  'and only that user''s devices');

-- ── The day's snapshot decides when there is one ─────────────────────────────
-- 2026-12-15 (a Tuesday) has a snapshot that disagrees with the live habits:
-- habit 9 (live target 1, done once) has target 2 there, and habit 10 (on
-- Tuesdays live) isn't on it.
insert into public.routines (id, user_id, name, icon, reminder_time, reminder_days) values
  ('17c00000-0000-0000-0000-00000000000d', pg_temp.u(1), 'Snap target', 'sun', '09:00', '{2}'),
  ('17c00000-0000-0000-0000-00000000000e', pg_temp.u(1), 'Snap missing', 'sun', '09:00', '{2}');
insert into public.routine_steps (routine_id, user_id, habit_id, position) values
  ('17c00000-0000-0000-0000-00000000000d', pg_temp.u(1), pg_temp.h(9), 0),
  ('17c00000-0000-0000-0000-00000000000e', pg_temp.u(1), pg_temp.h(10), 0);
insert into public.daily_schedule (user_id, local_date, scheduled_count) values (pg_temp.u(1), '2026-12-15', 1);
insert into public.daily_schedule_habits (user_id, local_date, habit_id, difficulty, target_per_day, initial)
values (pg_temp.u(1), '2026-12-15', pg_temp.h(9), 'easy', 2, true);
insert into public.habit_completions (habit_id, user_id, local_date, occurrence, base_points, multiplier, points_awarded)
values (pg_temp.h(9), pg_temp.u(1), '2026-12-15', 1, 10, 1, 10);
select pg_temp.run('snap', '2026-12-15 09:00:30-10');
select is((select steps from got where k = 'snap' and routine_id = '17c00000-0000-0000-0000-00000000000d'), 1,
  'the snapshot''s target decides: one of two done is still a step left');
select ok(not pg_temp.has('snap', '17c00000-0000-0000-0000-00000000000e'),
  'a habit missing from the day''s snapshot isn''t a step left');

-- ── Live fallback: a habit created after the reminder's moment ───────────────
update public.habits set created_at = '2026-12-22 09:30-10' where id = pg_temp.h(11);
insert into public.routines (id, user_id, name, icon, reminder_time, reminder_days) values
  ('17c00000-0000-0000-0000-00000000000f', pg_temp.u(1), 'Too new', 'sun', '09:00', '{2}');
insert into public.routine_steps (routine_id, user_id, habit_id, position) values
  ('17c00000-0000-0000-0000-00000000000f', pg_temp.u(1), pg_temp.h(11), 0);
select pg_temp.run('new', '2026-12-22 09:00:30-10');
select ok(not pg_temp.has('new', '17c00000-0000-0000-0000-00000000000f'),
  'a habit created after the reminder''s moment isn''t a step left that day');

select throws_ok($$insert into public.routines (user_id, name, icon, reminder_time)
                   values (pg_temp.u(1), 'x', 'sun', '08:00:30')$$,
  '23514', null, 'the column refuses a reminder time with seconds');

-- ── Cleanup ─────────────────────────────────────────────────────────────────
update public.routine_reminder_log set sent_at = now() - interval '8 days'
  where routine_id = '17c00000-0000-0000-0000-000000000006';
select public.cleanup_push_logs();
select is((select count(*)::int from public.routine_reminder_log
           where routine_id = '17c00000-0000-0000-0000-000000000006'), 0,
  'cleanup_push_logs deletes routine reminder rows older than 7 days');
select ok((select count(*) from public.routine_reminder_log
           where routine_id = '17c00000-0000-0000-0000-000000000001') > 0, 'and keeps newer ones');

select * from finish();
rollback;
