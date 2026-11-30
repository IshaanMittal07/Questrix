-- v1.3 (#121): Questrix's own icon set replaces emoji on habits, and
-- routines: ordered groups of the user's habits with a step-by-step player.
--
-- Icons: habits.icon holds a key from the set in lib/habits/icon-art.ts
-- (unit test icon-keys.test.ts keeps the two lists equal). It stays text
-- with a CHECK, not an enum, so a stale client that still sends an emoji is
-- mapped instead of refused (DECISIONS H15). Every habit has an icon: a
-- missing or unknown one becomes the category's default.
--
-- Routines add no points of their own: each step is a habit, completed with
-- complete_habit as on Today (DECISIONS H16).

-- ── Icon keys ────────────────────────────────────────────────────────────────
-- Append-only: CHECK constraints call this, and Postgres doesn't re-check
-- existing rows when an IMMUTABLE function changes. Removing a key needs a
-- re-map of those rows first, then `alter table ... validate constraint`.
create function public.habit_icon_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'run', 'dumbbell', 'bike', 'stretch', 'walk',
    'pill', 'heart', 'stethoscope', 'sleep',
    'lotus', 'journal', 'gratitude', 'brain',
    'book', 'flashcards', 'language', 'puzzle',
    'briefcase', 'target', 'inbox', 'laptop',
    'moon', 'skincare', 'tooth', 'phone_off',
    'salad', 'water', 'apple', 'no_soda',
    'coin', 'piggy', 'wallet', 'chart',
    'chat', 'call', 'people', 'gift',
    'broom', 'plant', 'check', 'star', 'sun'
  ]::text[];
$$;

create function public.habit_icon_default(p_category public.habit_category)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_category
    when 'fitness' then 'run'
    when 'health' then 'heart'
    when 'mind' then 'lotus'
    when 'learning' then 'book'
    when 'career' then 'briefcase'
    when 'self_care' then 'moon'
    when 'nutrition' then 'salad'
    when 'finance' then 'coin'
    when 'social' then 'chat'
    else 'star' end;
$$;

/**
 * An icon key for whatever a client or an old row holds: a key is kept, a
 * known emoji (the old templates' and those seen in production) maps to its
 * nearest key, anything else becomes the category default. Emoji are
 * written as U& escapes and compared without the variation selector U+FE0F.
 */
create function public.habit_icon_normalize(p_icon text, p_category public.habit_category)
returns text
language sql
immutable
set search_path = ''
as $$
  with v(icon) as (
    select pg_catalog.btrim(pg_catalog.replace(coalesce(p_icon, ''), pg_catalog.chr(65039), '')))
  select case
    when v.icon = any (public.habit_icon_keys()) then v.icon
    else coalesce((
      select m.key from (values
        (U&'\+01F319', 'moon'), (U&'\+01F9F4', 'skincare'), (U&'\+01F9B7', 'tooth'),
        (U&'\+01F4F5', 'phone_off'), (U&'\+01F48A', 'pill'), (U&'\+01F957', 'salad'),
        (U&'\+01F4A7', 'water'), (U&'\+01F4D2', 'journal'), (U&'\+01F964', 'no_soda'),
        (U&'\+01F4DA', 'book'), (U&'\+01F0CF', 'flashcards'), (U&'\+01F4D6', 'book'),
        (U&'\+01F524', 'language'), (U&'\+01F4BB', 'laptop'), (U&'\+01F9E9', 'puzzle'),
        (U&'\+01F3AF', 'target'), (U&'\+01F4E5', 'inbox'), (U&'\+01F4AA', 'dumbbell'),
        (U&'\+01F45F', 'run'), (U&'\+01F938', 'stretch'), (U&'\+01F6B6', 'walk'),
        (U&'\+01F9D8', 'lotus'), (U&'\+01F4D3', 'journal'), (U&'\+01F64F', 'gratitude'),
        (U&'\+01F634', 'sleep'), (U&'\+01FA7A', 'stethoscope'), (U&'\+01F6CC', 'sleep'),
        (U&'\+01F4B8', 'wallet'), (U&'\+01F437', 'piggy'), (U&'\+01F4AC', 'chat'),
        (U&'\+01F4F0', 'book'), (U&'\+01F3E2', 'briefcase'), (U&'\+01F5A5', 'laptop'),
        (U&'\+01F36B', 'no_soda'), (U&'\+01F913', 'book'), (U&'\+01F3C3', 'run'),
        (U&'\+01F6B4', 'bike'), (U&'\+002764', 'heart'), (U&'\+01F9E0', 'brain'),
        (U&'\+01F4BC', 'briefcase'), (U&'\+01F4B0', 'coin'), (U&'\+01F4B5', 'coin'),
        (U&'\+01F4C8', 'chart'), (U&'\+01F4DE', 'call'), (U&'\+01F381', 'gift'),
        (U&'\+01F9F9', 'broom'), (U&'\+01FAB4', 'plant'), (U&'\+002705', 'check'),
        (U&'\+002B50', 'star'), (U&'\+002600', 'sun'), (U&'\+01F34E', 'apple'),
        (U&'\+01F465', 'people')
      ) as m(emoji, key)
      where m.emoji = v.icon
      limit 1), public.habit_icon_default(p_category)) end
  from v;
$$;

-- The CHECK constraints call it as the writing role, so writers need it. It
-- only lists the key names.
revoke execute on function public.habit_icon_keys() from public, anon;
grant execute on function public.habit_icon_keys() to authenticated, service_role;
revoke execute on function public.habit_icon_default(public.habit_category) from public, anon, authenticated, service_role;
revoke execute on function public.habit_icon_normalize(text, public.habit_category) from public, anon, authenticated, service_role;

-- Map every existing row, then hold the column to the set.
alter table public.habits drop constraint habits_icon_length;
-- Only rows whose icon changes. habits_before_write only cleans the text
-- here, and no other trigger fires on an icon-only update.
update public.habits set icon = public.habit_icon_normalize(icon, category)
 where icon is distinct from public.habit_icon_normalize(icon, category);
alter table public.habits
  alter column icon set not null,
  add constraint habits_icon_key check (icon = any (public.habit_icon_keys()));

create function public.habits_icon_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.icon := public.habit_icon_normalize(new.icon, new.category);
  return new;
end;
$$;
revoke execute on function public.habits_icon_fill() from public, anon, authenticated, service_role;

-- Named to fire after habits_before_write (which cleans the text first).
create trigger habits_icon_fill
  before insert or update of icon, category on public.habits
  for each row execute function public.habits_icon_fill();

-- ── Routines ─────────────────────────────────────────────────────────────────
create table public.routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null constraint routines_name_length check (char_length(name) between 1 and 40),
  icon text not null constraint routines_icon_key check (icon = any (public.habit_icon_keys())),
  template_key text constraint routines_template_key_format check (template_key ~ '^[a-z0-9_]{1,40}$'),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint routines_id_user_unique unique (id, user_id)
);
create index routines_user_idx on public.routines (user_id, sort_order, created_at);
comment on table public.routines is
  'An ordered group of the owner''s habits (#121). Written only by save_routine and duplicate_routine; owners may delete.';

create table public.routine_steps (
  routine_id uuid not null,
  user_id uuid not null,
  habit_id uuid not null,
  position smallint not null constraint routine_steps_position_range check (position between 0 and 11),
  duration_seconds integer constraint routine_steps_duration_range check (duration_seconds between 10 and 3600),
  primary key (routine_id, position),
  constraint routine_steps_habit_once unique (routine_id, habit_id),
  foreign key (routine_id, user_id) references public.routines (id, user_id) on delete cascade,
  foreign key (habit_id, user_id) references public.habits (id, user_id) on delete cascade
);
create index routine_steps_habit_idx on public.routine_steps (habit_id);
create index routine_steps_user_idx on public.routine_steps (user_id);

alter table public.routines enable row level security;
alter table public.routine_steps enable row level security;
create policy "routines: owner reads" on public.routines for select to authenticated
  using (user_id = (select auth.uid()));
create policy "routines: owner deletes" on public.routines for delete to authenticated
  using (user_id = (select auth.uid()));
create policy "routine_steps: owner reads" on public.routine_steps for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.routines, public.routine_steps from anon, authenticated;
grant select, delete on public.routines to authenticated;
grant select on public.routine_steps to authenticated;

-- Routine writes per user per hour (save and duplicate), so a create/delete
-- or save loop can't churn rows or hold habits_lock. A fixed window, as
-- engine_rate. Internal only: RLS on, no grants to clients.
create table public.routine_rate (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  window_start timestamptz not null,
  calls int not null constraint routine_rate_calls_positive check (calls > 0)
);
alter table public.routine_rate enable row level security;
revoke all on table public.routine_rate from public, anon, authenticated, service_role;

create function public.routine_rate_limit(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls int;
begin
  insert into public.routine_rate as r (user_id, window_start, calls)
  values (p_uid, now(), 1)
  on conflict (user_id) do update
    set window_start = case when r.window_start <= now() - interval '1 hour'
                            then now() else r.window_start end,
        calls = case when r.window_start <= now() - interval '1 hour'
                     then 1 else r.calls + 1 end
  returning calls into v_calls;
  -- Raising rolls the increment back, so refused calls don't use the budget.
  if v_calls > 60 then
    raise exception 'Too many routine changes. Try again in an hour.' using errcode = 'QX001';
  end if;
end;
$$;
revoke all on function public.routine_rate_limit(uuid) from public, anon, authenticated, service_role;

/**
 * Create (p_id null) or replace a routine and its steps, for the caller.
 * p_steps: [{"habit_id": uuid, "duration_seconds": int|null}, ...] in order.
 * Steps must be the caller's active habits, 1 to 12 of them, each once. At
 * most 10 routines. Errors: 28000 not signed in, 22023 bad input, QX311 a
 * step isn't one of the caller's active habits (or repeats one, or has a bad
 * timer), P0002 no such routine, QX310 routine limit, QX001 too many writes
 * this hour.
 */
create function public.save_routine(
  p_name text, p_icon text, p_steps jsonb, p_id uuid default null, p_template_key text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_id uuid := p_id;
  v_count int;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_name is null or char_length(p_name) > 400 then
    raise exception 'Give the routine a name of up to 40 characters' using errcode = '22023';
  end if;
  v_name := public.habits_clean_text(p_name);
  if v_name is null or char_length(v_name) > 40 then
    raise exception 'Give the routine a name of up to 40 characters' using errcode = '22023';
  end if;
  if p_icon is null or not (p_icon = any (public.habit_icon_keys())) then
    raise exception 'Pick an icon from the set' using errcode = '22023';
  end if;
  if p_template_key is not null and p_template_key !~ '^[a-z0-9_]{1,40}$' then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array'
     or jsonb_array_length(p_steps) not between 1 and 12 then
    raise exception 'A routine has 1 to 12 steps' using errcode = '22023';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_steps) s
       where jsonb_typeof(s) <> 'object'
          or jsonb_typeof(s -> 'habit_id') <> 'string'
          or (s ? 'duration_seconds' and jsonb_typeof(s -> 'duration_seconds') not in ('number', 'null'))) then
    raise exception 'Each step needs a habit' using errcode = '22023';
  end if;

  -- Serialise with habit edits, so a step can't name a habit being archived.
  perform public.habits_lock(v_uid);
  perform public.routine_rate_limit(v_uid);

  if exists (
       select 1 from jsonb_array_elements(p_steps) s
       where (s ->> 'habit_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or not exists (
            select 1 from public.habits h
            where h.id = (s ->> 'habit_id')::uuid and h.user_id = v_uid and h.archived_at is null))
     -- As uuids, so letter-case variants of one id count once.
     or (select count(distinct (s ->> 'habit_id')::uuid) from jsonb_array_elements(p_steps) s)
        <> jsonb_array_length(p_steps)
     or exists (
       select 1 from jsonb_array_elements(p_steps) s
       where jsonb_typeof(s -> 'duration_seconds') = 'number'
         and ((s ->> 'duration_seconds')::numeric not between 10 and 3600
              or (s ->> 'duration_seconds')::numeric <> trunc((s ->> 'duration_seconds')::numeric))) then
    raise exception 'Steps must be your active habits, each once, with a timer of 10 s to 60 min'
      using errcode = 'QX311';
  end if;

  if v_id is null then
    select count(*) into v_count from public.routines where user_id = v_uid;
    if v_count >= 10 then
      raise exception 'You can have up to 10 routines' using errcode = 'QX310';
    end if;
    insert into public.routines (user_id, name, icon, template_key, sort_order)
    values (v_uid, v_name, p_icon, p_template_key,
            coalesce((select max(sort_order) + 1 from public.routines where user_id = v_uid), 0))
    returning id into v_id;
  else
    update public.routines
       set name = v_name, icon = p_icon, template_key = p_template_key, updated_at = now()
     where id = v_id and user_id = v_uid;
    if not found then
      raise exception 'Routine not found' using errcode = 'P0002';
    end if;
    delete from public.routine_steps where routine_id = v_id;
  end if;

  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds)
  -- Via numeric: a whole number may arrive as 600.0 (checked above).
  select v_id, v_uid, (s ->> 'habit_id')::uuid, (o - 1)::smallint,
         (s ->> 'duration_seconds')::numeric::int
  from jsonb_array_elements(p_steps) with ordinality as e(s, o);

  return v_id;
end;
$$;

/**
 * Copy one of the caller's routines with its active steps, renumbered; the
 * limit applies. Errors: P0002, QX310 routine limit, QX312 no active step to
 * copy, QX001 too many writes this hour.
 */
create function public.duplicate_routine(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.routines;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  perform public.habits_lock(v_uid);
  select * into v_src from public.routines where id = p_id and user_id = v_uid;
  if not found then
    raise exception 'Routine not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.routines where user_id = v_uid) >= 10 then
    raise exception 'You can have up to 10 routines' using errcode = 'QX310';
  end if;
  -- Only steps whose habit is still active, as save_routine would accept.
  if not exists (
       select 1 from public.routine_steps rs
       join public.habits h on h.id = rs.habit_id and h.archived_at is null
       where rs.routine_id = p_id) then
    raise exception 'This routine has no active steps to copy' using errcode = 'QX312';
  end if;
  perform public.routine_rate_limit(v_uid);
  insert into public.routines (user_id, name, icon, template_key, sort_order)
  values (v_uid, rtrim(left(v_src.name, 33)) || ' (copy)', v_src.icon, v_src.template_key,
          (select max(sort_order) + 1 from public.routines where user_id = v_uid))
  returning id into v_id;
  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds)
  select v_id, v_uid, rs.habit_id,
         (row_number() over (order by rs.position) - 1)::smallint, rs.duration_seconds
  from public.routine_steps rs
  join public.habits h on h.id = rs.habit_id and h.archived_at is null
  where rs.routine_id = p_id;
  return v_id;
end;
$$;

revoke execute on function public.save_routine(text, text, jsonb, uuid, text) from public, anon;
revoke execute on function public.duplicate_routine(uuid) from public, anon;
grant execute on function public.save_routine(text, text, jsonb, uuid, text) to authenticated;
grant execute on function public.duplicate_routine(uuid) to authenticated;

-- ── Export includes routines (H5) ────────────────────────────────────────────
create or replace function public.export_my_data()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select to_jsonb(p) - 'engine_floor_date' from public.profiles p where p.id = (select auth.uid())),
    'habits', (select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at), '[]') from public.habits h where h.user_id = (select auth.uid())),
    'routines', (select coalesce(jsonb_agg(jsonb_build_object(
        'name', r.name, 'icon', r.icon, 'template_key', r.template_key, 'created_at', r.created_at,
        'steps', (select coalesce(jsonb_agg(jsonb_build_object(
            'habit_id', s.habit_id, 'duration_seconds', s.duration_seconds) order by s.position), '[]')
          from public.routine_steps s where s.routine_id = r.id))
        order by r.sort_order, r.created_at), '[]')
      from public.routines r where r.user_id = (select auth.uid())),
    'completions', (select coalesce(jsonb_agg(jsonb_build_object(
        'habit_id', c.habit_id, 'local_date', c.local_date, 'occurrence', c.occurrence,
        'points_awarded', c.points_awarded, 'completed_at', c.completed_at) order by c.completed_at), '[]')
      from public.habit_completions c where c.user_id = (select auth.uid())),
    'daily_progress', (select coalesce(jsonb_agg(jsonb_build_object(
        'local_date', d.local_date, 'completed_count', d.completed_count,
        'counted_for_streak', d.counted_for_streak) order by d.local_date), '[]')
      from public.daily_progress d where d.user_id = (select auth.uid())),
    'streak_milestones', (select coalesce(jsonb_agg(jsonb_build_object(
        'milestone', m.milestone, 'points', m.points, 'awarded_on', m.awarded_on) order by m.awarded_on), '[]')
      from public.streak_milestones_awarded m where m.user_id = (select auth.uid())),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object(
        'delta', l.delta, 'reason', l.reason, 'created_at', l.created_at) order by l.id), '[]')
      from public.points_ledger l where l.user_id = (select auth.uid())),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('slug', i.slug, 'acquired_at', ui.acquired_at)
        order by ui.acquired_at, i.slug), '[]')
      from public.user_items ui join public.items i on i.id = ui.item_id where ui.user_id = (select auth.uid())),
    'equipped', (select jsonb_strip_nulls(jsonb_build_object(
        'avatar_base', (select i2.slug from public.items i2 where i2.id = e.avatar_base_id),
        'outfit', (select i2.slug from public.items i2 where i2.id = e.outfit_id),
        'accessory', (select i2.slug from public.items i2 where i2.id = e.accessory_id),
        'name_color', (select i2.slug from public.items i2 where i2.id = e.name_color_id),
        'name_style', (select i2.slug from public.items i2 where i2.id = e.name_style_id),
        'title', (select i2.slug from public.items i2 where i2.id = e.title_id),
        'background', (select i2.slug from public.items i2 where i2.id = e.background_id),
        'border', (select i2.slug from public.items i2 where i2.id = e.border_id)))
      from public.equipped_cosmetics e where e.user_id = (select auth.uid())),
    'posts', (select coalesce(jsonb_agg(jsonb_build_object(
        'body', p.body, 'attachment', p.attachment, 'created_at', p.created_at, 'deleted_at', p.deleted_at)
        order by p.created_at), '[]')
      from public.posts p where p.author_id = (select auth.uid())),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object(
        'post_id', c.post_id, 'body', c.body, 'created_at', c.created_at, 'deleted_at', c.deleted_at)
        order by c.created_at), '[]')
      from public.comments c where c.author_id = (select auth.uid())),
    'likes', (select coalesce(jsonb_agg(jsonb_build_object('post_id', l.post_id, 'created_at', l.created_at)
        order by l.created_at), '[]')
      from public.post_likes l where l.user_id = (select auth.uid())),
    'following', (select coalesce(jsonb_agg(pr.username), '[]')
      from public.follows f join public.profiles pr on pr.id = f.followee_id
      where f.follower_id = (select auth.uid())),
    'blocked', (select coalesce(jsonb_agg(pr.username), '[]')
      from public.blocks b join public.profiles pr on pr.id = b.blocked_id
      where b.blocker_id = (select auth.uid())))
  where (select auth.uid()) is not null;
$$;
