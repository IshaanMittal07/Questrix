-- #121: habit icons are keys from the Questrix set (lib/habits/icon-art.ts).
-- Old emoji (with or without U+FE0F) map to their key, anything else to the
-- category's default; the CHECK holds the column to the set.
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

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
create function pg_temp.icon(p_id uuid) returns text language sql as $$
  select icon from public.habits where id = p_id $$;

insert into auth.users (id, email) values
  ('15000001-0000-0000-0000-000000000000', 'icon1@example.com'),
  ('15000002-0000-0000-0000-000000000000', 'icon2@example.com');

-- ── The set ──────────────────────────────────────────────────────────────────
select is(cardinality(public.habit_icon_keys()), 42, 'the set has 42 icons');
select is((select count(distinct k)::int from unnest(public.habit_icon_keys()) k), 42,
  'with no duplicates');
select ok((select bool_and(public.habit_icon_default(c) = any (public.habit_icon_keys()))
           from unnest(enum_range(null::public.habit_category)) c),
  'every category''s default icon is in the set');
select ok(has_function_privilege('authenticated', 'public.habit_icon_keys()', 'execute'),
  'authenticated can run habit_icon_keys (the CHECK calls it as the writer)');
select ok(not has_function_privilege('anon', 'public.habit_icon_keys()', 'execute'),
  'anon can''t');
select ok(not has_function_privilege('authenticated', 'public.habit_icon_normalize(text, public.habit_category)', 'execute')
          and not has_function_privilege('authenticated', 'public.habit_icon_default(public.habit_category)', 'execute')
          and not has_function_privilege('authenticated', 'public.habits_icon_fill()', 'execute'),
  'the helpers and trigger function aren''t callable by clients');

-- ── Every old template emoji maps to the template's new key ──────────────────
-- (From lib/habits/templates.ts on main, before #121, against the keys now.)
create temp table tpl (emoji text, key text);
insert into tpl values
  (U&'\+01F319', 'moon'), (U&'\+01F9F4', 'skincare'), (U&'\+01F9B7', 'tooth'),
  (U&'\+01F4F5', 'phone_off'), (U&'\+01F48A', 'pill'), (U&'\+01F957', 'salad'),
  (U&'\+01F4A7', 'water'), (U&'\+01F4D2', 'journal'), (U&'\+01F964', 'no_soda'),
  (U&'\+01F4DA', 'book'), (U&'\+01F0CF', 'flashcards'), (U&'\+01F4D6', 'book'),
  (U&'\+01F524', 'language'), (U&'\+01F4BB', 'laptop'), (U&'\+01F9E9', 'puzzle'),
  (U&'\+01F3AF', 'target'), (U&'\+01F4E5', 'inbox'), (U&'\+01F4AA', 'dumbbell'),
  (U&'\+01F45F', 'run'), (U&'\+01F938', 'stretch'), (U&'\+01F6B6', 'walk'),
  (U&'\+01F9D8', 'lotus'), (U&'\+01F4D3', 'journal'), (U&'\+01F64F', 'gratitude'),
  (U&'\+01F634', 'sleep'), (U&'\+01FA7A', 'stethoscope'), (U&'\+01F6CC', 'sleep'),
  (U&'\+01F4B8', 'wallet'), (U&'\+01F437', 'piggy'), (U&'\+01F4AC', 'chat');
select is((select count(*)::int from tpl), 30, 'all 30 old template emoji are listed');
-- 'other' is the category so a miss would show as 'star', never a near key.
select is((select array_agg(emoji || ' -> ' || public.habit_icon_normalize(emoji, 'other') order by emoji)
           from tpl),
          (select array_agg(emoji || ' -> ' || key order by emoji) from tpl),
  'each old template emoji maps to its template''s key');
select is((select array_agg(public.habit_icon_normalize(emoji || chr(65039), 'other') order by emoji) from tpl),
          (select array_agg(key order by emoji) from tpl),
  'and the same with a trailing variation selector (U+FE0F)');
select is(public.habit_icon_normalize(U&'\2764\FE0F', 'other'), 'heart',
  'a red heart (U+2764 U+FE0F) maps to heart');
select is(public.habit_icon_normalize(U&'\2B50', 'other'), 'star', 'a star emoji maps to star');
select is(public.habit_icon_normalize(U&' \+01F4A7 ', 'other'), 'water', 'surrounding spaces are trimmed');

-- ── Unknown values become the category default ──────────────────────────────
select is((select array_agg(public.habit_icon_normalize('nope', c) order by c)
           from unnest(enum_range(null::public.habit_category)) c),
          (select array_agg(public.habit_icon_default(c) order by c)
           from unnest(enum_range(null::public.habit_category)) c),
  'an unknown icon becomes each category''s default');
select is(public.habit_icon_normalize(null, 'fitness'), 'run', 'null becomes the default');
select is(public.habit_icon_normalize('', 'finance'), 'coin', 'an empty string becomes the default');
select is(public.habit_icon_normalize('Run', 'mind'), 'lotus', 'keys are case-sensitive: Run is unknown');
select is(public.habit_icon_normalize(U&'\+01F9D8\200D\2640\FE0F', 'mind'), 'lotus',
  'an unmapped ZWJ sequence becomes the default');
select is(public.habit_icon_normalize(U&'\+01F600', 'social'), 'chat', 'an unmapped emoji becomes the default');
select is(public.habit_icon_normalize('water', 'mind'), 'water',
  'a key from another category is kept');

-- ── Through the table, as a user ────────────────────────────────────────────
select pg_temp.as_user('15000001-0000-0000-0000-000000000000');
insert into public.habits (title, category) values ('No icon', 'nutrition');
insert into public.habits (title, category, icon) values
  ('Null icon', 'career', null),
  ('Old emoji', 'other', U&'\+01F9D8\FE0F'),
  ('Unknown', 'social', 'gamepad'),
  ('Key', 'mind', 'water');
-- Fixed ids, so later statements can name them.
select pg_temp.as_postgres();
update public.habits set id = ('15a00000-0000-0000-0000-00000000000' || case title
    when 'No icon' then '1' when 'Null icon' then '2' when 'Old emoji' then '3'
    when 'Unknown' then '4' else '5' end)::uuid
  where user_id = '15000001-0000-0000-0000-000000000000';
select pg_temp.as_user('15000001-0000-0000-0000-000000000000');
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'salad', 'an insert with no icon gets the category default');
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000002'), 'briefcase', 'an insert with a null icon gets the default');
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000003'), 'lotus', 'an old emoji (with FE0F) is stored as its key');
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000004'), 'chat', 'an unknown icon is stored as the default');
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000005'), 'water', 'a key is stored as is');

update public.habits set category = 'fitness' where id = '15a00000-0000-0000-0000-000000000005';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000005'), 'water',
  'changing the category keeps a valid key');
update public.habits set category = 'finance' where id = '15a00000-0000-0000-0000-000000000001';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'salad',
  'even one that was the old category''s default');
update public.habits set icon = null where id = '15a00000-0000-0000-0000-000000000001';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'coin',
  'clearing the icon gives the current category''s default');
update public.habits set icon = U&'\+01F4B0' where id = '15a00000-0000-0000-0000-000000000001';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'coin', 'an emoji update is mapped');
update public.habits set icon = 'plant', title = 'Renamed' where id = '15a00000-0000-0000-0000-000000000001';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'plant', 'a key update is kept');
update public.habits set title = 'Renamed again' where id = '15a00000-0000-0000-0000-000000000001';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000001'), 'plant', 'an update that doesn''t touch the icon keeps it');
select ok(not exists (select 1 from public.habits where not (icon = any (public.habit_icon_keys()))),
  'every habit the user sees has an icon from the set');

-- ── The CHECK and NOT NULL, with the trigger bypassed ───────────────────────
select pg_temp.as_postgres();
alter table public.habits disable trigger habits_icon_fill;
select throws_ok($$update public.habits set icon = 'nope' where id = '15a00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'the CHECK refuses a value outside the set');
select throws_ok($$update public.habits set icon = U&'\+01F4A7' where id = '15a00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'and an emoji');
select throws_ok($$update public.habits set icon = null where id = '15a00000-0000-0000-0000-000000000005'$$,
  '23502', null, 'and null (the column is NOT NULL)');
alter table public.habits enable trigger habits_icon_fill;
select col_not_null('public', 'habits', 'icon', 'habits.icon is NOT NULL');

-- ── The trigger runs after the text cleaner ─────────────────────────────────
select pg_temp.as_user('15000001-0000-0000-0000-000000000000');
update public.habits set icon = U&'\200Bwater\200B' where id = '15a00000-0000-0000-0000-000000000005';
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000005'), 'water',
  'zero-width characters around a key are cleaned before it is checked');

-- ── Reminders still carry the icon (as a key) ────────────────────────────────
-- Habits are made before onboarding, so no real-date snapshot exists and
-- due_reminders uses the live schedule for the fixed date.
select pg_temp.as_postgres();
update public.profiles set timezone = 'UTC' where id = '15000002-0000-0000-0000-000000000000';
insert into public.habits (id, user_id, title, category, icon, reminder_times, created_at) values
  ('15b00000-0000-0000-0000-000000000001', '15000002-0000-0000-0000-000000000000', 'Drink', 'nutrition', 'water', '{08:00}', '2026-10-01'),
  ('15b00000-0000-0000-0000-000000000002', '15000002-0000-0000-0000-000000000000', 'Move', 'fitness', null, '{08:00}', '2026-10-01');
update public.profiles set onboarded_at = '2026-10-01 00:00+00' where id = '15000002-0000-0000-0000-000000000000';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values ('15000002-0000-0000-0000-000000000000', 'https://fcm.googleapis.com/fcm/send/icon2', repeat('A', 87), repeat('a', 22));
create temp table rem as select habit_id, icon from public.due_reminders('2026-12-01 08:00+00')
  where user_id = '15000002-0000-0000-0000-000000000000';
select is((select icon from rem where habit_id = '15b00000-0000-0000-0000-000000000001'), 'water',
  'due_reminders returns the icon key as text');
select is((select icon from rem where habit_id = '15b00000-0000-0000-0000-000000000002'), 'run',
  'including a filled-in default');
select is(pg_typeof((select icon from rem limit 1))::text, 'text', 'the icon column is still text');

-- ── Other users ─────────────────────────────────────────────────────────────
select pg_temp.as_user('15000002-0000-0000-0000-000000000000');
select is((select count(*)::int from public.habits where user_id = '15000001-0000-0000-0000-000000000000'), 0,
  'icons don''t widen what another user can see');
update public.habits set icon = 'nope' where id = '15a00000-0000-0000-0000-000000000005';
select pg_temp.as_postgres();
select is(pg_temp.icon('15a00000-0000-0000-0000-000000000005'), 'water', 'or change');

select * from finish();
rollback;
