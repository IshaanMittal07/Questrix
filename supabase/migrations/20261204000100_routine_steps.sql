-- Routine steps: sub-steps and step reminders (owner request, 2026-12-01).
--
-- 1. Sub-steps: a step may hold up to 10 short text guides (e.g. Skincare:
--    Cleanse, Tone, Moisturise), ticked off in the player. They are guides
--    only: nothing is saved per day, and they earn no points.
-- 2. Step reminders: a habit's own reminder times are its step reminders.
--    due_reminders now also returns the first routine (in list order) that
--    holds the habit as an active step, with the step's number and the
--    routine's active step count, so the push can say "Step 2 of 4 in
--    Morning" and open the player there. The new columns are null for a
--    habit in no routine, and an older client ignores them.
--
-- due_reminders' return type changes, so it is dropped and re-created (with
-- the same grants). save_routine keeps its signature.

-- ── Column ──────────────────────────────────────────────────────────────────
create function public.routine_substeps_valid(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select cardinality(p) <= 10
     and coalesce(array_ndims(p), 1) = 1
     and not exists (select 1 from unnest(p) x where x is null or char_length(x) not between 1 and 60);
$$;
revoke all on function public.routine_substeps_valid(text[]) from public, anon, authenticated;

alter table public.routine_steps
  add column substeps text[] not null default '{}'
    constraint routine_steps_substeps_valid check (public.routine_substeps_valid(substeps));
comment on column public.routine_steps.substeps is
  'Up to 10 short guides shown in the player for this step (no points).';

-- ── save_routine: sub-steps ─────────────────────────────────────────────────
/**
 * Create (p_id null) or replace a routine and its steps, for the caller.
 * p_steps: [{"habit_id": uuid, "duration_seconds": int|null,
 *            "substeps": [text, ...]}, ...] in order. substeps is optional:
 *            up to 10 short guides (1 to 60 characters each, cleaned).
 * Steps must be the caller's active habits, each once (so at most 20). At
 * most 50 routines. p_reminder_time null means no reminder; p_reminder_days
 * null means every day. Errors: 28000 not signed in, 22023 bad input, QX311
 * a step isn't one of the caller's active habits (or repeats one, or has a
 * bad timer), P0002 no such routine, QX310 routine limit, QX001 too many
 * writes this hour.
 */
create or replace function public.save_routine(
  p_name text, p_icon text, p_steps jsonb, p_id uuid default null, p_template_key text default null,
  p_reminder_time time default null, p_reminder_days smallint[] default null)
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
  v_days smallint[];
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
     or jsonb_array_length(p_steps) not between 1 and 100 then
    raise exception 'A routine needs at least one step' using errcode = '22023';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_steps) s
       where jsonb_typeof(s) <> 'object'
          or jsonb_typeof(s -> 'habit_id') <> 'string'
          or (s ? 'duration_seconds' and jsonb_typeof(s -> 'duration_seconds') not in ('number', 'null'))) then
    raise exception 'Each step needs a habit' using errcode = '22023';
  end if;
  -- Sub-steps: an array of at most 10 strings, each 1 to 60 characters once
  -- cleaned (the raw text is capped first, as the name is).
  if exists (
       select 1 from jsonb_array_elements(p_steps) s
       where s ? 'substeps' and jsonb_typeof(s -> 'substeps') <> 'null'
         and (jsonb_typeof(s -> 'substeps') <> 'array'
              or jsonb_array_length(s -> 'substeps') > 10
              or exists (
                select 1 from jsonb_array_elements(s -> 'substeps') x
                where jsonb_typeof(x) <> 'string'
                   or char_length(x #>> '{}') > 600
                   or char_length(coalesce(public.habits_clean_text(x #>> '{}'), '')) not between 1 and 60))) then
    raise exception 'Each sub-step needs 1 to 60 characters, at most 10 per step' using errcode = '22023';
  end if;
  if p_reminder_time = '24:00'::time
     or p_reminder_time <> date_trunc('minute', p_reminder_time)::time then
    raise exception 'Pick a reminder time in whole minutes' using errcode = '22023';
  end if;
  if p_reminder_days is not null
     and (cardinality(p_reminder_days) not between 1 and 7
          or coalesce(array_ndims(p_reminder_days), 1) <> 1
          or array_position(p_reminder_days, null) is not null
          or not (p_reminder_days <@ '{0,1,2,3,4,5,6}'::smallint[])) then
    raise exception 'Pick at least one reminder day' using errcode = '22023';
  end if;
  -- Sorted, each day once.
  v_days := coalesce(
    (select array_agg(distinct d order by d) from unnest(p_reminder_days) d),
    '{0,1,2,3,4,5,6}'::smallint[]);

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
    if v_count >= 50 then
      raise exception 'You can have up to 50 routines' using errcode = 'QX310';
    end if;
    insert into public.routines (user_id, name, icon, template_key, sort_order, reminder_time, reminder_days)
    values (v_uid, v_name, p_icon, p_template_key,
            coalesce((select max(sort_order) + 1 from public.routines where user_id = v_uid), 0),
            p_reminder_time, v_days)
    returning id into v_id;
  else
    update public.routines
       set name = v_name, icon = p_icon, template_key = p_template_key,
           reminder_time = p_reminder_time, reminder_days = v_days, updated_at = now()
     where id = v_id and user_id = v_uid;
    if not found then
      raise exception 'Routine not found' using errcode = 'P0002';
    end if;
    delete from public.routine_steps where routine_id = v_id;
  end if;

  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds, substeps)
  -- Via numeric: a whole number may arrive as 600.0 (checked above).
  select v_id, v_uid, (s ->> 'habit_id')::uuid, (o - 1)::smallint,
         (s ->> 'duration_seconds')::numeric::int,
         coalesce((select array_agg(public.habits_clean_text(x #>> '{}') order by xo)
                   from jsonb_array_elements(
                          case when jsonb_typeof(s -> 'substeps') = 'array' then s -> 'substeps'
                               else '[]'::jsonb end) with ordinality as y(x, xo)),
                  '{}')
  from jsonb_array_elements(p_steps) with ordinality as e(s, o);

  return v_id;
end;
$$;

-- Same signature: create or replace keeps its grants.

-- ── duplicate_routine: copies sub-steps ─────────────────────────────────────
create or replace function public.duplicate_routine(p_id uuid)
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
  if (select count(*) from public.routines where user_id = v_uid) >= 50 then
    raise exception 'You can have up to 50 routines' using errcode = 'QX310';
  end if;
  -- Only steps whose habit is still active, as save_routine would accept.
  if not exists (
       select 1 from public.routine_steps rs
       join public.habits h on h.id = rs.habit_id and h.archived_at is null
       where rs.routine_id = p_id) then
    raise exception 'This routine has no active steps to copy' using errcode = 'QX312';
  end if;
  perform public.routine_rate_limit(v_uid);
  insert into public.routines (user_id, name, icon, template_key, sort_order, reminder_time, reminder_days)
  values (v_uid, rtrim(left(v_src.name, 33)) || ' (copy)', v_src.icon, v_src.template_key,
          (select max(sort_order) + 1 from public.routines where user_id = v_uid),
          -- Off, so a copy doesn't push at the same minute as its source.
          null, v_src.reminder_days)
  returning id into v_id;
  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds, substeps)
  select v_id, v_uid, rs.habit_id,
         (row_number() over (order by rs.position) - 1)::smallint, rs.duration_seconds, rs.substeps
  from public.routine_steps rs
  join public.habits h on h.id = rs.habit_id and h.archived_at is null
  where rs.routine_id = p_id;
  return v_id;
end;
$$;

-- ── due_reminders: routine context ──────────────────────────────────────────
drop function public.due_reminders(timestamptz, int);

/**
 * Habit reminders due in (now - 2 min, now] (20261123000300, unchanged),
 * plus the routine context of each: the first routine in the user's list
 * order holding the habit as an active step, the step's number among the
 * routine's active steps, and their count. All three are null for a habit
 * in no routine.
 */
create function public.due_reminders(p_now timestamptz, p_limit int default 500)
returns table (user_id uuid, habit_id uuid, local_date date, reminder_time time, title text,
               icon text, category text, points int, streak int, subscriptions jsonb,
               routine_id uuid, routine_name text, step_no int, step_count int)
language sql
volatile
security definer
set search_path = ''
as $$
  with win as (
    select date_trunc('minute', p_now) as hi,
           date_trunc('minute', p_now) - interval '2 minutes' as lo,
           public.economy_value('base_points') as bp
  ),
  -- Materialized so the window cuts first: the snapshot, completion and log
  -- lookups below run only for reminders actually due (review of PR #96).
  cand as materialized (
    select h.id as habit_id, h.user_id, h.title, h.icon, h.category::text as category,
           h.difficulty, h.target_per_day, h.days_of_week, h.created_at, rt.t, d.local_date,
           ((d.local_date + rt.t) at time zone p.timezone) as at,
           p.current_streak, p.last_streak_date, p.engine_floor_date
    from win
    join public.profiles p
      on p.push_enabled and p.onboarded_at is not null
     and exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
    -- habits_reminders_idx's predicate, repeated literally (P5).
    join public.habits h
      on h.user_id = p.id and h.archived_at is null and h.reminders_enabled
     and cardinality(h.reminder_times) > 0
    cross join lateral unnest(h.reminder_times) as rt(t)
    -- The local dates of now and now - 2 min (the window can cross
    -- midnight), and of 2 hours earlier: a late-evening DST jump can move a
    -- skipped time onto the next date.
    cross join lateral (
      select distinct x as local_date
      from unnest(array[(win.hi at time zone p.timezone)::date,
                        (win.lo at time zone p.timezone)::date,
                        ((win.lo - interval '2 hours') at time zone p.timezone)::date]) as x
    ) d
    where ((d.local_date + rt.t) at time zone p.timezone) > win.lo
      and ((d.local_date + rt.t) at time zone p.timezone) <= win.hi
  ),
  due as (
    select c.*, coalesce(sh.difficulty, c.difficulty) as eff_difficulty
    from cand c
    left join public.daily_schedule s
      on s.user_id = c.user_id and s.local_date = c.local_date
    left join public.daily_schedule_habits sh
      on sh.user_id = c.user_id and sh.local_date = c.local_date and sh.habit_id = c.habit_id
    where case when s.local_date is not null then sh.habit_id is not null
               -- The live fallback: scheduled that weekday, and the habit
               -- existed at the reminder's moment.
               else extract(dow from c.local_date)::smallint = any (c.days_of_week)
                    and c.at >= c.created_at end
      and (select count(*) from public.habit_completions hc
           where hc.habit_id = c.habit_id and hc.local_date = c.local_date)
          < case when s.local_date is not null then sh.target_per_day else c.target_per_day end
      -- Already sent: skipped before the limit, so repeated calls page.
      and not exists (select 1 from public.reminder_log rl
                      where rl.habit_id = c.habit_id and rl.local_date = c.local_date
                        and rl.reminder_time = c.t)
    order by c.user_id, c.habit_id, c.local_date, c.t
    -- At most PostgREST's max-rows (1000), or rows past it would be logged
    -- but cut from the response.
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ),
  logged as (
    insert into public.reminder_log (habit_id, local_date, reminder_time, user_id)
    select d.habit_id, d.local_date, d.t, d.user_id from due d
    on conflict do nothing
    returning reminder_log.habit_id, reminder_log.local_date, reminder_log.reminder_time
  )
  select d.user_id, d.habit_id, d.local_date, d.t, d.title, d.icon, d.category,
         (win.bp ->> d.eff_difficulty::text)::int,
         -- Live and extendable only: counted yesterday or today, and not a
         -- relived day (#81), where completions can't extend it.
         case when d.last_streak_date >= d.local_date - 1
                   and not d.local_date < coalesce(d.engine_floor_date, '-infinity'::date)
              then d.current_streak else 0 end,
         (select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint,
                                              'p256dh', s.p256dh, 'auth', s.auth) order by s.id)
          from public.push_subscriptions s where s.user_id = d.user_id),
         rc.routine_id, rc.routine_name, rc.step_no, rc.step_count
  from due d
  cross join win
  join logged l on l.habit_id = d.habit_id and l.local_date = d.local_date and l.reminder_time = d.t
  -- From the habit's own steps (routine_steps_habit_idx), the first routine
  -- in list order; then its active steps up to this one, and in all. The
  -- habit itself is active (it's due), so it counts itself.
  left join lateral (
    select r.id as routine_id, r.name as routine_name,
           (select count(*) from public.routine_steps s
            join public.habits h on h.id = s.habit_id and h.archived_at is null
            where s.routine_id = r.id and s.position <= rs.position)::int as step_no,
           (select count(*) from public.routine_steps s
            join public.habits h on h.id = s.habit_id and h.archived_at is null
            where s.routine_id = r.id)::int as step_count
    from public.routine_steps rs
    join public.routines r on r.id = rs.routine_id
    where rs.habit_id = d.habit_id and rs.user_id = d.user_id
    order by r.sort_order, r.created_at, r.id
    limit 1
  ) rc on true;
$$;



revoke all on function public.due_reminders(timestamptz, int) from public, anon, authenticated;
grant execute on function public.due_reminders(timestamptz, int) to service_role;

-- ── Export includes sub-steps ───────────────────────────────────────────────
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
        'reminder_time', r.reminder_time, 'reminder_days', r.reminder_days,
        'steps', (select coalesce(jsonb_agg(jsonb_build_object(
            'habit_id', s.habit_id, 'duration_seconds', s.duration_seconds,
            'substeps', s.substeps) order by s.position), '[]')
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
