-- Routine limits and reminders (owner request, 2026-12-01).
--
-- 1. Limits: a routine may hold any number of steps (each must be one of the
--    owner's active habits, at most 20, so that is the real bound), and a
--    user may have 50 routines, up from 10. A payload over 100 steps is
--    refused before any lock as plainly bad input.
-- 2. Reminders: each routine may have one reminder time and the weekdays it
--    fires on (0 = Sunday, as habits.days_of_week). due_routine_reminders
--    returns those due now, the same way due_reminders does for habits, and
--    skips a routine with no step left to do that day. A copy starts with
--    its reminder off.
--
-- save_routine gains two parameters, so the old signature is dropped and
-- replaced (create or replace would add an overload).

-- ── Columns ─────────────────────────────────────────────────────────────────
alter table public.routines
  add column reminder_time time
    constraint routines_reminder_time_valid check (
      reminder_time <> '24:00'::time and reminder_time = date_trunc('minute', reminder_time)::time),
  add column reminder_days smallint[] not null default '{0,1,2,3,4,5,6}'
    constraint routines_reminder_days_valid check (
      cardinality(reminder_days) between 1 and 7
      and array_ndims(reminder_days) = 1
      and array_position(reminder_days, null) is null
      and reminder_days <@ '{0,1,2,3,4,5,6}'::smallint[]);
comment on column public.routines.reminder_time is
  'Local time of the routine''s daily reminder, or null for none.';
comment on column public.routines.reminder_days is
  'Weekdays the reminder fires on (0 = Sunday).';

-- Candidates for due_routine_reminders.
create index routines_reminder_idx on public.routines (user_id) where reminder_time is not null;

-- Steps: no own cap; positions follow the 100-step payload bound.
alter table public.routine_steps drop constraint routine_steps_position_range;
alter table public.routine_steps add constraint routine_steps_position_range check (position between 0 and 99);

-- ── Reminder log ────────────────────────────────────────────────────────────
-- Each (routine, local date, time) is sent at most once.
create table public.routine_reminder_log (
  routine_id uuid not null references public.routines (id) on delete cascade,
  local_date date not null,
  reminder_time time not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (routine_id, local_date, reminder_time)
);
create index routine_reminder_log_user_id_idx on public.routine_reminder_log (user_id);
create index routine_reminder_log_sent_at_idx on public.routine_reminder_log (sent_at);
alter table public.routine_reminder_log enable row level security;
revoke all on public.routine_reminder_log from anon, authenticated;
revoke truncate, trigger, references on public.routine_reminder_log from service_role;

-- ── save_routine ────────────────────────────────────────────────────────────
drop function public.save_routine(text, text, jsonb, uuid, text);

/**
 * Create (p_id null) or replace a routine and its steps, for the caller.
 * p_steps: [{"habit_id": uuid, "duration_seconds": int|null}, ...] in order.
 * Steps must be the caller's active habits, each once (so at most 20). At
 * most 50 routines. p_reminder_time null means no reminder; p_reminder_days
 * null means every day. Errors: 28000 not signed in, 22023 bad input, QX311
 * a step isn't one of the caller's active habits (or repeats one, or has a
 * bad timer), P0002 no such routine, QX310 routine limit, QX001 too many
 * writes this hour.
 */
create function public.save_routine(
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

  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds)
  -- Via numeric: a whole number may arrive as 600.0 (checked above).
  select v_id, v_uid, (s ->> 'habit_id')::uuid, (o - 1)::smallint,
         (s ->> 'duration_seconds')::numeric::int
  from jsonb_array_elements(p_steps) with ordinality as e(s, o);

  return v_id;
end;
$$;

revoke execute on function public.save_routine(text, text, jsonb, uuid, text, time, smallint[]) from public, anon;
grant execute on function public.save_routine(text, text, jsonb, uuid, text, time, smallint[]) to authenticated;

-- ── duplicate_routine: the new limit; the copy's reminder starts off ───────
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
  insert into public.routine_steps (routine_id, user_id, habit_id, position, duration_seconds)
  select v_id, v_uid, rs.habit_id,
         (row_number() over (order by rs.position) - 1)::smallint, rs.duration_seconds
  from public.routine_steps rs
  join public.habits h on h.id = rs.habit_id and h.archived_at is null
  where rs.routine_id = p_id;
  return v_id;
end;
$$;

-- ── due_routine_reminders ───────────────────────────────────────────────────
/**
 * Routine reminders whose local instant falls in (now − 2 min, now], both
 * truncated to the minute, in each user's timezone, as due_reminders. Logs
 * each one (routine_reminder_log) and returns the logged rows only.
 *
 * - Fires only on the routine's reminder_days (the local date's weekday).
 * - Skipped: no step left to do that day, push_enabled off, not onboarded,
 *   no subscription (and then not logged). A step is left to do if its
 *   habit is active, on the day's list (the snapshot, else the live
 *   weekdays, as due_reminders) and short of its target.
 * - steps is the number left to do, for the push copy.
 */
create function public.due_routine_reminders(p_now timestamptz, p_limit int default 500)
returns table (user_id uuid, routine_id uuid, local_date date, reminder_time time,
               name text, steps int, subscriptions jsonb)
language sql
volatile
security definer
set search_path = ''
as $$
  with win as (
    select date_trunc('minute', p_now) as hi,
           date_trunc('minute', p_now) - interval '2 minutes' as lo
  ),
  cand as materialized (
    select r.id as routine_id, r.user_id, r.name, r.reminder_time as t, d.local_date,
           (d.local_date + r.reminder_time) at time zone p.timezone as at
    from win
    join public.profiles p
      on p.push_enabled and p.onboarded_at is not null
     and exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
    join public.routines r
      on r.user_id = p.id and r.reminder_time is not null
    -- The local dates of now and now - 2 min, and of 2 hours earlier (a
    -- late-evening DST jump), as due_reminders.
    cross join lateral (
      select distinct x as local_date
      from unnest(array[(win.hi at time zone p.timezone)::date,
                        (win.lo at time zone p.timezone)::date,
                        ((win.lo - interval '2 hours') at time zone p.timezone)::date]) as x
    ) d
    where ((d.local_date + r.reminder_time) at time zone p.timezone) > win.lo
      and ((d.local_date + r.reminder_time) at time zone p.timezone) <= win.hi
      and extract(dow from d.local_date)::smallint = any (r.reminder_days)
  ),
  -- Steps still to do that day: an active habit on the day's list (the
  -- snapshot if the day has one, else the live weekdays, as due_reminders)
  -- and short of its target.
  todo as (
    select c.*,
           (select count(*)::int
            from public.routine_steps rs
            join public.habits h on h.id = rs.habit_id and h.archived_at is null
            left join public.daily_schedule s
              on s.user_id = c.user_id and s.local_date = c.local_date
            left join public.daily_schedule_habits sh
              on sh.user_id = c.user_id and sh.local_date = c.local_date and sh.habit_id = h.id
            where rs.routine_id = c.routine_id
              and case when s.local_date is not null then sh.habit_id is not null
                       -- The live fallback: scheduled that weekday, and
                       -- the habit existed at the reminder's moment.
                       else extract(dow from c.local_date)::smallint = any (h.days_of_week)
                            and c.at >= h.created_at end
              and (select count(*) from public.habit_completions hc
                   where hc.habit_id = h.id and hc.local_date = c.local_date)
                  < case when s.local_date is not null then sh.target_per_day else h.target_per_day end
           ) as n_steps
    from cand c
  ),
  due as (
    select c.*
    from todo c
    where c.n_steps > 0
      -- Already sent: skipped before the limit, so repeated calls page.
      and not exists (select 1 from public.routine_reminder_log rl
                      where rl.routine_id = c.routine_id and rl.local_date = c.local_date
                        and rl.reminder_time = c.t)
    order by c.user_id, c.routine_id, c.local_date
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ),
  logged as (
    insert into public.routine_reminder_log (routine_id, local_date, reminder_time, user_id)
    select d.routine_id, d.local_date, d.t, d.user_id from due d
    on conflict do nothing
    returning routine_reminder_log.routine_id, routine_reminder_log.local_date,
              routine_reminder_log.reminder_time
  )
  select d.user_id, d.routine_id, d.local_date, d.t, d.name, d.n_steps,
         (select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint,
                                              'p256dh', s.p256dh, 'auth', s.auth) order by s.id)
          from public.push_subscriptions s where s.user_id = d.user_id)
  from due d
  join logged l on l.routine_id = d.routine_id and l.local_date = d.local_date and l.reminder_time = d.t;
$$;

revoke all on function public.due_routine_reminders(timestamptz, int) from public, anon, authenticated;
grant execute on function public.due_routine_reminders(timestamptz, int) to service_role;

-- ── Log cleanup includes routine reminders ──────────────────────────────────
create or replace function public.cleanup_push_logs()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.reminder_log where sent_at < now() - interval '7 days';
  delete from public.routine_reminder_log where sent_at < now() - interval '7 days';
  delete from public.streak_saver_log where sent_at < now() - interval '7 days';
  delete from cron.job_run_details
   where coalesce(end_time, start_time) < now() - interval '7 days';
$$;

-- ── Export includes each routine's reminder ─────────────────────────────────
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
