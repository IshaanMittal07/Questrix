-- #121: routines. RLS (owners read and delete; no client writes), and
-- save_routine / duplicate_routine: validation, ownership, atomic
-- replacement of steps, the routine limit (50 since 20261203000100) and their SQLSTATEs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(103);

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
end $$;
create function pg_temp.as_no_sub() returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Users: A (main), B (another user), C (the limit).
create function pg_temp.a() returns uuid language sql as $$ select '16000001-0000-0000-0000-000000000000'::uuid $$;
create function pg_temp.b() returns uuid language sql as $$ select '16000002-0000-0000-0000-000000000000'::uuid $$;
create function pg_temp.c() returns uuid language sql as $$ select '16000003-0000-0000-0000-000000000000'::uuid $$;
-- A's habit n (1..14; 14 is archived), B's and C's one habit.
create function pg_temp.ha(n int) returns uuid language sql as $$
  select ('16a00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.hb() returns uuid language sql as $$ select '16b00000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.hc() returns uuid language sql as $$ select '16c00000-0000-0000-0000-000000000001'::uuid $$;
-- Steps of A's habits, in the given order, without timers.
create function pg_temp.steps(variadic p_n int[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('habit_id', pg_temp.ha(n)) order by o), '[]')
  from unnest(p_n) with ordinality as x(n, o) $$;
-- One step of A's habit 1 with the given timer (any JSON).
create function pg_temp.timed(p_dur jsonb) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('habit_id', pg_temp.ha(1), 'duration_seconds', p_dur)) $$;
-- A routine's steps as 'position:habit n:duration', for comparing order.
create function pg_temp.layout(p_id uuid) returns text[] language sql as $$
  select array_agg(s.position || ':' || right(s.habit_id::text, 2)::int || ':' || coalesce(s.duration_seconds::text, '-')
                   order by s.position)
  from public.routine_steps s where s.routine_id = p_id $$;

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated, anon;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select id from ids where k = p_k $$;

insert into auth.users (id, email) values
  (pg_temp.a(), 'routine-a@example.com'),
  (pg_temp.b(), 'routine-b@example.com'),
  (pg_temp.c(), 'routine-c@example.com');
insert into public.habits (id, user_id, title, category)
select pg_temp.ha(g), pg_temp.a(), 'Habit ' || g, 'health' from generate_series(1, 14) g;
insert into public.habits (id, user_id, title, category) values
  (pg_temp.hb(), pg_temp.b(), 'Bob habit', 'mind'),
  (pg_temp.hc(), pg_temp.c(), 'Carol habit', 'mind');
update public.habits set archived_at = now() where id = pg_temp.ha(14);

-- ── Table privileges and RLS ─────────────────────────────────────────────────
select ok((select bool_and(relrowsecurity) from pg_class
           where oid in ('public.routines'::regclass, 'public.routine_steps'::regclass)),
  'RLS is on for routines and routine_steps');
select ok(not has_table_privilege('authenticated', 'public.routines', 'INSERT')
          and not has_table_privilege('authenticated', 'public.routines', 'UPDATE')
          and has_table_privilege('authenticated', 'public.routines', 'SELECT')
          and has_table_privilege('authenticated', 'public.routines', 'DELETE'),
  'clients can read and delete routines, never insert or update them');
select ok(not has_table_privilege('authenticated', 'public.routine_steps', 'INSERT')
          and not has_table_privilege('authenticated', 'public.routine_steps', 'UPDATE')
          and not has_table_privilege('authenticated', 'public.routine_steps', 'DELETE')
          and has_table_privilege('authenticated', 'public.routine_steps', 'SELECT'),
  'clients can only read routine steps');
select ok(not has_table_privilege('anon', 'public.routines', 'SELECT')
          and not has_table_privilege('anon', 'public.routine_steps', 'SELECT'),
  'anon can''t read either table');
select ok(not has_function_privilege('anon', 'public.save_routine(text, text, jsonb, uuid, text, time, smallint[])', 'execute')
          and not has_function_privilege('anon', 'public.duplicate_routine(uuid)', 'execute'),
  'anon can''t run save_routine or duplicate_routine');
select ok(has_function_privilege('authenticated', 'public.save_routine(text, text, jsonb, uuid, text, time, smallint[])', 'execute')
          and has_function_privilege('authenticated', 'public.duplicate_routine(uuid)', 'execute'),
  'signed-in users can');

-- ── Create ──────────────────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.a());
insert into ids select 'r1', public.save_routine(
  U&'  Morning\200B  ', 'sun',
  jsonb_build_array(
    jsonb_build_object('habit_id', pg_temp.ha(1)),
    jsonb_build_object('habit_id', pg_temp.ha(2), 'duration_seconds', 300),
    jsonb_build_object('habit_id', pg_temp.ha(3), 'duration_seconds', null)),
  null, 'morning');
select ok(pg_temp.id('r1') is not null, 'save_routine creates a routine and returns its id');
select is((select row(name, icon, template_key, user_id)::text from public.routines where id = pg_temp.id('r1')),
  row('Morning', 'sun', 'morning', pg_temp.a())::text,
  'with the cleaned name, the icon and template key, for the caller');
select is(pg_temp.layout(pg_temp.id('r1')), array['0:1:-', '1:2:300', '2:3:-'],
  'its steps are stored in order, with their timers');
select is((select count(*)::int from public.routines), 1, 'the owner reads their routine');
select is((select count(*)::int from public.routine_steps), 3, 'and its steps');
select ok((select bool_and(user_id = pg_temp.a()) from public.routine_steps), 'steps carry the owner');

select pg_temp.as_user(pg_temp.b());
insert into ids select 'rb', public.save_routine('Bob', 'chat', jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hb())));
select is((select count(*)::int from public.routines), 1, 'another user reads only their own routine');
select is((select count(*)::int from public.routines where user_id = pg_temp.a()), 0,
  'and none of the first user''s');
select is((select count(*)::int from public.routine_steps where user_id = pg_temp.a()), 0,
  'nor their steps');

select pg_temp.as_anon();
select throws_ok($$select count(*) from public.routines$$, '42501', null, 'anon can''t read routines');
select throws_ok($$select count(*) from public.routine_steps$$, '42501', null, 'or routine steps');
select throws_ok($$select public.save_routine('x', 'sun', '[]'::jsonb)$$, '42501', null, 'or call save_routine');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('r1')), '42501', null,
  'or duplicate_routine');

-- ── No direct writes ────────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.a());
select throws_ok($$insert into public.routines (name, icon) values ('Direct', 'sun')$$, '42501', null,
  'a client can''t insert a routine directly');
select throws_ok(format('update public.routines set name = %L where id = %L', 'Renamed', pg_temp.id('r1')),
  '42501', null, 'or update one');
select throws_ok(format('insert into public.routine_steps (routine_id, user_id, habit_id, position) values (%L, %L, %L, 5)',
                        pg_temp.id('r1'), pg_temp.a(), pg_temp.ha(5)),
  '42501', null, 'or insert a step');
select throws_ok(format('update public.routine_steps set duration_seconds = 60 where routine_id = %L', pg_temp.id('r1')),
  '42501', null, 'or update a step');
select throws_ok(format('delete from public.routine_steps where routine_id = %L', pg_temp.id('r1')),
  '42501', null, 'or delete a step');

-- ── Update replaces everything, atomically ──────────────────────────────────
select is(public.save_routine('Evening', 'moon', pg_temp.steps(3, 1), pg_temp.id('r1')), pg_temp.id('r1'),
  'updating returns the same id');
select is((select row(name, icon, template_key)::text from public.routines where id = pg_temp.id('r1')),
  row('Evening', 'moon', null::text)::text, 'name, icon and template key are replaced');
select is(pg_temp.layout(pg_temp.id('r1')), array['0:3:-', '1:1:-'], 'the steps are replaced, in the new order');
select throws_ok(format('select public.save_routine(%L, %L, %s, %L)', 'Broken', 'sun',
                        quote_literal(pg_temp.steps(4, 14)) || '::jsonb', pg_temp.id('r1')),
  'QX311', null, 'an update with an archived habit fails');
select is((select name from public.routines where id = pg_temp.id('r1')) || ' ' || array_to_string(pg_temp.layout(pg_temp.id('r1')), ','),
  'Evening 0:3:-,1:1:-', 'and changes nothing');

-- ── Validation (22023) ──────────────────────────────────────────────────────
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'x', 'sun',
                        jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hb()))),
  'QX311', null, 'another user''s habit is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(14))$$, 'QX311', null, 'an archived habit is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1, 2, 1))$$, 'QX311', null, 'a habit twice is refused');
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'x', 'sun',
                        jsonb_build_array(jsonb_build_object('habit_id', '16a00000-0000-0000-0000-000000000099'))),
  'QX311', null, 'a habit that doesn''t exist is refused');
select throws_ok($$select public.save_routine('x', 'sun', '[{"habit_id": "not-a-uuid"}]'::jsonb)$$, 'QX311', null,
  'a habit id that isn''t a uuid is refused');
select throws_ok($$select public.save_routine('x', 'sun', '[{"duration_seconds": 60}]'::jsonb)$$, 'QX311', null,
  'a step with no habit is refused');
select throws_ok($$select public.save_routine('x', 'sun', '["16a00000-0000-0000-0000-000000000001"]'::jsonb)$$, '22023', null,
  'a step that isn''t an object is refused');
select throws_ok($$select public.save_routine('x', 'sun', '[]'::jsonb)$$, '22023', null, '0 steps are refused');
select throws_ok($$select public.save_routine('x', 'sun', '{}'::jsonb)$$, '22023', null, 'steps must be an array');
select throws_ok($$select public.save_routine('x', 'sun', null)$$, '22023', null, 'null steps are refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(variadic array(select generate_series(1, 101))))$$,
  '22023', null, 'over 100 steps are refused as bad input');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('5'))$$, 'QX311', null, 'a 5 s timer is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('9'))$$, 'QX311', null, 'a 9 s timer is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('3601'))$$, 'QX311', null, 'a 3601 s timer is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('1.5'))$$, 'QX311', null, 'a fractional timer is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('-60'))$$, 'QX311', null, 'a negative timer is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.timed('"60"'))$$, '22023', null, 'a timer as a string is refused');
select throws_ok($$select public.save_routine('x', 'nope', pg_temp.steps(1))$$, '22023', null, 'an icon outside the set is refused');
select throws_ok($$select public.save_routine('x', U&'\2600', pg_temp.steps(1))$$, '22023', null, 'an emoji icon is refused');
select throws_ok($$select public.save_routine('x', null, pg_temp.steps(1))$$, '22023', null, 'a null icon is refused');
select throws_ok($$select public.save_routine(U&' \200B ', 'sun', pg_temp.steps(1))$$, '22023', null, 'a blank name is refused');
select throws_ok($$select public.save_routine(null, 'sun', pg_temp.steps(1))$$, '22023', null, 'a null name is refused');
select throws_ok($$select public.save_routine(repeat('n', 41), 'sun', pg_temp.steps(1))$$, '22023', null, 'a 41-character name is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, 'Morning!')$$, '22023', null,
  'a template key that isn''t a slug is refused');
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1), null, repeat('a', 41))$$, '22023', null,
  'a 41-character template key is refused');
select is((select count(*)::int from public.routines where user_id = pg_temp.a()), 1, 'none of those made a routine');

-- The bounds are accepted.
insert into ids select 'r2', public.save_routine(repeat('n', 40), 'star',
  jsonb_build_array(jsonb_build_object('habit_id', pg_temp.ha(1), 'duration_seconds', 10),
                    jsonb_build_object('habit_id', pg_temp.ha(2), 'duration_seconds', 3600)),
  null, repeat('a', 40));
select is(pg_temp.layout(pg_temp.id('r2')), array['0:1:10', '1:2:3600'], 'timers of 10 s and 60 min are accepted');
select is((select char_length(name) from public.routines where id = pg_temp.id('r2')), 40, 'as is a 40-character name');
insert into ids select 'r3', public.save_routine('Twelve', 'check', pg_temp.steps(12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1));
select is(cardinality(pg_temp.layout(pg_temp.id('r3'))), 12, '12 steps are accepted');
select is((pg_temp.layout(pg_temp.id('r3')))[1], '0:12:-', 'in the order given');

-- ── Other users' routines ───────────────────────────────────────────────────
select throws_ok(format('select public.save_routine(%L, %L, %s, %L)', 'Mine now', 'sun',
                        quote_literal(pg_temp.steps(1)) || '::jsonb', pg_temp.id('rb')),
  'P0002', null, 'updating another user''s routine is P0002');
select throws_ok(format('select public.save_routine(%L, %L, %s, %L)', 'Ghost', 'sun',
                        quote_literal(pg_temp.steps(1)) || '::jsonb', '16ffffff-0000-0000-0000-000000000000'),
  'P0002', null, 'so is a routine that doesn''t exist');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('rb')), 'P0002', null,
  'duplicating another user''s routine is P0002');
delete from public.routines where id = pg_temp.id('rb');
select pg_temp.as_postgres();
select is((select row(name, user_id)::text from public.routines where id = pg_temp.id('rb')),
  row('Bob', pg_temp.b())::text, 'and none of that touched it, nor did a delete by another user');
select is(pg_temp.layout(pg_temp.id('rb')), array['0:1:-'], 'its step is intact');

-- ── Signed out ──────────────────────────────────────────────────────────────
select pg_temp.as_no_sub();
select throws_ok($$select public.save_routine('x', 'sun', pg_temp.steps(1))$$, '28000', null,
  'save_routine needs a signed-in user');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('r1')), '28000', null,
  'so does duplicate_routine');

-- ── Duplicate ───────────────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.a());
insert into ids select 'r1c', public.duplicate_routine(pg_temp.id('r1'));
select is((select row(name, icon, template_key)::text from public.routines where id = pg_temp.id('r1c')),
  row('Evening (copy)', 'moon', null::text)::text, 'a copy is named "(copy)" with the same icon');
select is(pg_temp.layout(pg_temp.id('r1c')), pg_temp.layout(pg_temp.id('r1')), 'with the same steps, in order');
select ok((select sort_order from public.routines where id = pg_temp.id('r1c'))
          > (select max(sort_order) from public.routines where id <> pg_temp.id('r1c')),
  'listed last');
insert into ids select 'r2c', public.duplicate_routine(pg_temp.id('r2'));
select is((select name from public.routines where id = pg_temp.id('r2c')), repeat('n', 33) || ' (copy)',
  'a 40-character name is cut to fit "(copy)" in 40');
select is((select template_key from public.routines where id = pg_temp.id('r2c')), repeat('a', 40),
  'and the template key is copied');
-- Editing the copy leaves the original alone.
select public.save_routine('Copy', 'moon', pg_temp.steps(5), pg_temp.id('r1c'));
select is(pg_temp.layout(pg_temp.id('r1')), array['0:3:-', '1:1:-'], 'editing a copy leaves the original''s steps');

-- ── Archiving and deleting habits ───────────────────────────────────────────
select pg_temp.as_postgres();
update public.habits set archived_at = now() where id = pg_temp.ha(3);
select is(pg_temp.layout(pg_temp.id('r1')), array['0:3:-', '1:1:-'],
  'archiving a habit keeps its step in the database (the app hides it)');
delete from public.habits where id = pg_temp.ha(5);
select is(pg_temp.layout(pg_temp.id('r1c')), null, 'deleting a habit removes its steps');

-- ── Owner delete cascades ───────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.a());
delete from public.routines where id = pg_temp.id('r3');
select is((select count(*)::int from public.routines where id = pg_temp.id('r3')), 0, 'the owner can delete a routine');
select pg_temp.as_postgres();
select is((select count(*)::int from public.routine_steps where routine_id = pg_temp.id('r3')), 0,
  'and its steps go with it');
select is((select count(*)::int from public.habits where user_id = pg_temp.a() and archived_at is null), 11,
  'but its habits stay');

-- ── The 50-routine limit ────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.c());
select public.save_routine('C' || g, 'chat', jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc())))
from generate_series(1, 49) g;
insert into ids select 'c10', public.save_routine('C50', 'chat', jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc())));
select is((select count(*)::int from public.routines), 50, 'a user can have 50 routines');
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'C51', 'chat',
                        jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc()))),
  'QX310', null, 'the 51st is QX310');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('c10')), 'QX310', null,
  'and so is duplicating at the limit');
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'C10 edited', 'chat',
                       jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc())), pg_temp.id('c10')),
  'editing at the limit still works');
delete from public.routines where id = pg_temp.id('c10');
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'C again', 'chat',
                       jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc()))),
  'deleting one makes room');
select is((select count(*)::int from public.routines), 50, 'back to 50');
select is((select array_agg(sort_order order by sort_order) from public.routines),
  (select array_agg(g order by g) from generate_series(0, 49) g),
  'sort_order counts up from 0, each new one after the last');

-- ── Export ──────────────────────────────────────────────────────────────────
select pg_temp.as_user(pg_temp.a());
create temp table ex as select public.export_my_data() as j;
select is((select jsonb_array_length(j -> 'routines') from ex), 4, 'export_my_data lists the user''s routines');
select is((select array_agg(r ->> 'name' order by o) from ex, jsonb_array_elements(j -> 'routines') with ordinality x(r, o)),
  array['Evening', repeat('n', 40), 'Copy', repeat('n', 33) || ' (copy)'], 'in list order, by their current names');
select is((select jsonb_path_query_array(r -> 'steps', '$[*].duration_seconds')
           from ex, jsonb_array_elements(j -> 'routines') r where r ->> 'name' = repeat('n', 40)),
  '[10, 3600]'::jsonb, 'with steps in order and their timers');
select ok((select not (j::text like '%Bob%') from ex), 'and nothing of another user''s');

-- ── Review fixes: id case and whole-number timers ───────────────────────────
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'Case', 'sun',
                        jsonb_build_array(jsonb_build_object('habit_id', pg_temp.ha(2)::text),
                                          jsonb_build_object('habit_id', upper(pg_temp.ha(2)::text)))),
  'QX311', null, 'the same habit in two letter cases is refused as bad input');
select lives_ok($$select public.save_routine('Decimal', 'sun', pg_temp.timed('600.0'))$$,
  'a whole-number timer written as 600.0 is accepted');

-- ── Write rate (routine_rate): 60 saves or copies an hour ────────────────────
select pg_temp.as_postgres();
select ok((select relrowsecurity from pg_class where oid = 'public.routine_rate'::regclass),
  'routine_rate has RLS on');
select ok(not has_table_privilege('authenticated', 'public.routine_rate', 'select')
          and not has_table_privilege('authenticated', 'public.routine_rate', 'insert')
          and not has_table_privilege('anon', 'public.routine_rate', 'select'),
  'clients can''t read or write routine_rate');
insert into public.routine_rate (user_id, window_start, calls)
values (pg_temp.c(), now(), 60)
on conflict (user_id) do update set window_start = now(), calls = 60;
select pg_temp.as_user(pg_temp.c());
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', 'Rate', 'sun',
                        jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc()))),
  'QX001', null, 'the 61st routine write in an hour is refused');
select pg_temp.as_postgres();
update public.routine_rate set window_start = now() - interval '61 minutes' where user_id = pg_temp.c();
select pg_temp.as_user(pg_temp.c());
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Rate', 'sun',
                       jsonb_build_array(jsonb_build_object('habit_id', pg_temp.hc())),
                       (select id from public.routines where user_id = pg_temp.c() order by created_at limit 1)),
  'a new hour starts a new budget (an edit of one of the 50)');

-- ── duplicate_routine copies active steps only; names and limits ────────────
select pg_temp.as_user(pg_temp.a());
insert into ids select 'd1', public.save_routine(repeat('n', 32) || ' tail', 'sun', pg_temp.steps(6, 7, 8));
insert into ids select 'd3', public.save_routine('Only nine', 'sun', pg_temp.steps(9));
select pg_temp.as_postgres();
update public.habits set archived_at = now() where id in (pg_temp.ha(7), pg_temp.ha(9));
select pg_temp.as_user(pg_temp.a());
insert into ids select 'd2', public.duplicate_routine(pg_temp.id('d1'));
select is(pg_temp.layout(pg_temp.id('d2')), array['0:6:-', '1:8:-'],
  'a copy skips steps whose habit is archived and renumbers the rest');
select is((select name from public.routines where id = pg_temp.id('d2')), repeat('n', 32) || ' (copy)',
  'the copy''s name is trimmed before " (copy)"');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('d3')), 'QX312', null,
  'a routine with no active step can''t be copied');
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb)', repeat('x', 401), 'sun', pg_temp.steps(1)),
  '22023', null, 'a raw name over 400 characters is refused before cleaning');

-- The write budget: the 60th write is fine, the 61st (save or copy) isn't,
-- and a refused write doesn't use any.
select pg_temp.as_postgres();
insert into public.routine_rate (user_id, window_start, calls) values (pg_temp.a(), now(), 59)
on conflict (user_id) do update set window_start = now(), calls = 59;
select pg_temp.as_user(pg_temp.a());
select lives_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Edit 60', 'sun', pg_temp.steps(1), pg_temp.id('d1')),
  'the 60th write in an hour is fine');
select throws_ok(format('select public.duplicate_routine(%L)', pg_temp.id('d1')), 'QX001', null,
  'the 61st is refused, a copy as well as a save');
select throws_ok(format('select public.save_routine(%L, %L, %L::jsonb, %L)', 'Edit 61', 'sun', pg_temp.steps(1), pg_temp.id('d1')),
  'QX001', null, 'and a save');
select pg_temp.as_postgres();
select is((select calls from public.routine_rate where user_id = pg_temp.a()), 60,
  'refused writes leave the count at 60');
select is((select name from public.routines where id = pg_temp.id('d1')), 'Edit 60',
  'and change nothing');

select * from finish();
rollback;
