-- #119 (owner request 2026-11-27, v1.2): checklist (anytime) habits, and
-- public/private habits in posts. DECISIONS H14.
--
-- Anytime habits are listed on Today every day but are never required:
-- they're snapshotted with anytime = true and kept out of scheduled_count,
-- so they can't make a day missed. Completing one earns the base points
-- (no multiplier) under the daily cap (#116), and never counts the day for
-- the global streak, spends freezes, reaches a milestone or advances a
-- habit streak. Undo never treats one as counting a day.
--
-- is_public lets a habit be named on the weekly summary card a post can
-- attach. Private (the default) habits only count in its totals. The card is
-- built on the server when the post is made (as before), so it's a snapshot.
--
-- The engine functions are redefined from their live definitions
-- (20261130000100, 20261123000100, 20261117000200, 20261126000100).

-- ── Columns ──────────────────────────────────────────────────────────────────
alter table public.habits
  add column kind text not null default 'scheduled'
    constraint habits_kind_valid check (kind in ('scheduled', 'anytime')),
  add column is_public boolean not null default false;
comment on column public.habits.kind is
  'scheduled: on its days_of_week, counts for streaks. anytime: a checklist habit, every day, never required (#119).';
comment on column public.habits.is_public is
  'Named on the weekly summary card of posts (#119). Private habits only count in its totals.';
grant insert (kind, is_public) on public.habits to authenticated;
grant update (kind, is_public) on public.habits to authenticated;

alter table public.daily_schedule_habits
  add column anytime boolean not null default false;
comment on column public.daily_schedule_habits.anytime is
  'An anytime (checklist) habit that day (#119): not in scheduled_count, never counts the day.';

-- ── Kind: anytime runs every day; snapshot today before a kind change ───────
-- Its own trigger: habits_before_write fires on its column list only (and
-- runs first, by name), so a kind change snapshots today here, before the
-- edit, as D1 requires. A habit already in today's snapshot keeps today's
-- kind; the change applies from tomorrow (or today, if it joins late).
create function public.habits_kind_normalize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'anytime' then
    new.days_of_week := '{0,1,2,3,4,5,6}'::smallint[];
  end if;
  if tg_op = 'UPDATE' and new.kind is distinct from old.kind then
    perform public.ensure_daily_schedule(new.user_id, now());
  end if;
  return new;
end;
$$;
revoke all on function public.habits_kind_normalize() from public, anon, authenticated, service_role;
create trigger habits_kind_normalize
  before insert or update of kind, days_of_week
  on public.habits
  for each row execute function public.habits_kind_normalize();

-- ── Snapshots ────────────────────────────────────────────────────────────────
create or replace function public.ensure_daily_schedule(p_uid uuid, p_now timestamptz)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_onboarded timestamptz;
  v_today date;
  v_first date;
  v_day date;
  v_max int;
  v_lookback int;
  v_count int;
begin
  select p.timezone, p.onboarded_at into v_tz, v_onboarded
  from public.profiles p where p.id = p_uid;
  if v_tz is null then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  v_today := public.local_date_in(v_tz, p_now);
  if v_onboarded is null then
    return v_today;
  end if;
  -- Fast path: a call that claims today has walked the window before it.
  -- After a move west the window can reach a day or two further back than
  -- any earlier call did; those days stay missing. That's deliberate: they
  -- were never snapshotted, so only an edited schedule could fill them now,
  -- and a missing day counts as missed (fail closed, D2).
  if exists (select 1 from public.daily_schedule s
             where s.user_id = p_uid and s.local_date = v_today) then
    return v_today;
  end if;

  v_max := (public.economy_value('schedule_max_habits'))::int;
  v_lookback := (public.economy_value('streak_lookback_days'))::int;
  v_first := greatest(v_today - v_lookback, public.local_date_in(v_tz, v_onboarded));
  -- Integer steps over dates: generate_series(date, date, interval) works in
  -- the session timezone and can skip a day where DST changes at midnight.
  for i in 0 .. (v_today - v_first) loop
    v_day := v_first + i;
    continue when exists (
      select 1 from public.daily_schedule s
      where s.user_id = p_uid and s.local_date = v_day);

    -- Claim the day first. If another transaction is snapshotting it, this
    -- waits on the primary key, then does nothing.
    insert into public.daily_schedule (user_id, local_date, scheduled_count)
    values (p_uid, v_day, 0)
    on conflict (user_id, local_date) do nothing;
    continue when not found;

    insert into public.daily_schedule_habits
      (user_id, local_date, habit_id, difficulty, target_per_day, initial)
    select p_uid, v_day, h.id, h.difficulty, h.target_per_day, true
    from public.habits h
    where h.user_id = p_uid
      and public.local_date_in(v_tz, h.created_at) <= v_day
      and (h.archived_at is null or public.local_date_in(v_tz, h.archived_at) >= v_day)
      and extract(dow from v_day)::smallint = any (h.days_of_week)
      and h.kind = 'scheduled'
    order by h.sort_order, h.created_at, h.id
    limit v_max;
    get diagnostics v_count = row_count;

    -- #119: anytime (checklist) habits are listed every day but never
    -- required, so they stay out of scheduled_count: a day with only
    -- anytime habits is a rest day, and skipping them never breaks a streak.
    insert into public.daily_schedule_habits
      (user_id, local_date, habit_id, difficulty, target_per_day, initial, anytime)
    select p_uid, v_day, h.id, h.difficulty, h.target_per_day, true, true
    from public.habits h
    where h.user_id = p_uid
      and public.local_date_in(v_tz, h.created_at) <= v_day
      and (h.archived_at is null or public.local_date_in(v_tz, h.archived_at) >= v_day)
      and h.kind = 'anytime'
    order by h.sort_order, h.created_at, h.id
    -- One cap for the whole day, as snapshot_add_habit counts it.
    limit greatest(v_max - v_count, 0);

    update public.daily_schedule s
       set scheduled_count = v_count
     where s.user_id = p_uid and s.local_date = v_day;
  end loop;
  return v_today;
end;
$$;

create or replace function public.snapshot_add_habit(p_uid uuid, p_habit_id uuid, p_now timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_today date;
  v_max int := (public.economy_value('schedule_max_habits'))::int;
begin
  select p.timezone into v_tz from public.profiles p where p.id = p_uid;
  v_today := public.local_date_in(v_tz, p_now);
  -- Lock the day row so concurrent additions count one at a time and can't
  -- pass the cap together. NO KEY UPDATE: it doesn't block the snapshot
  -- FK checks (KEY SHARE).
  perform 1 from public.daily_schedule s
   where s.user_id = p_uid and s.local_date = v_today
   for no key update;
  if not found then
    return;
  end if;
  if (select count(*) from public.daily_schedule_habits sh
      where sh.user_id = p_uid and sh.local_date = v_today) >= v_max then
    return;
  end if;
  insert into public.daily_schedule_habits
    (user_id, local_date, habit_id, difficulty, target_per_day, anytime)
  select p_uid, v_today, h.id, h.difficulty, h.target_per_day, h.kind = 'anytime'
  from public.habits h
  where h.id = p_habit_id and h.user_id = p_uid
    and h.archived_at is null
    and extract(dow from v_today)::smallint = any (h.days_of_week)
  on conflict (user_id, local_date, habit_id) do nothing;
end;
$$;

create or replace function public.habits_after_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.archived_at is null
     and (tg_op = 'INSERT'
          or old.archived_at is not null
          or new.days_of_week is distinct from old.days_of_week
          or new.kind is distinct from old.kind) then
    perform public.snapshot_add_habit(new.user_id, new.id, now());
  end if;
  return null;
end;
$$;

-- habits_after_write now also fires on kind (UPDATE OF lists the columns).
drop trigger habits_after_write on public.habits;
create trigger habits_after_write
  after insert or update of days_of_week, archived_at, kind
  on public.habits
  for each row execute function public.habits_after_write();

-- ── Engine ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.complete_habit_at(p_uid uuid, p_habit_id uuid, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.profiles%rowtype;
  v_today date;
  v_archived timestamptz;
  v_difficulty public.habit_difficulty;
  v_target smallint;
  v_occurrence smallint;
  v_progress public.daily_progress%rowtype;
  v_first_today boolean;
  v_lookback int := (public.economy_value('streak_lookback_days'))::int;
  v_missed int;
  v_streak int;
  v_longest int;
  v_freezes int;
  v_run date;
  v_last date;
  v_base int;
  v_mult numeric(4, 2);
  v_points int;
  v_formula int;
  v_cap int := (public.economy_value('daily_points_cap'))::int;
  v_earned int;
  v_completion uuid := gen_random_uuid();
  hs public.habit_streaks%rowtype;
  v_done_after int;
  v_hcur int;
  v_hlong int;
  v_hlast date;
  v_milestone int;
  v_bonus int;
  v_milestone_id uuid;
  -- The streak was set this call (first ever, increment, freeze or reset),
  -- as opposed to rules 0/1, which leave it alone. Milestones key off this.
  v_streak_set boolean := false;
  v_relived boolean := false;
  -- The streak reported on a relived day: judged as of the floor day, as
  -- get_today does (#81).
  v_report int;
  -- In the day's first snapshot, rather than joined later (#82).
  v_initial boolean;
  v_late boolean := false;
  -- An anytime (checklist) habit (#119): base points, nothing else.
  v_anytime boolean;
begin
  if p_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  -- 1. Profile first, NO KEY UPDATE (D5): serialises this user's engine calls
  --    without blocking foreign-key checks.
  select * into p from public.profiles where id = p_uid for no key update;
  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  -- #116 review: counted per call (a capped-out call writes no ledger row).
  perform public.engine_rate_limit(p_uid);
  if p.onboarded_at is null then
    raise exception 'Finish onboarding first' using errcode = 'QX107';
  end if;

  -- 2. Snapshot today before locking the habit row (D5).
  v_today := public.ensure_daily_schedule(p_uid, p_now);

  -- 3. The habit, read under a row lock (not from client values).
  select h.archived_at into v_archived
  from public.habits h
  where h.id = p_habit_id and h.user_id = p_uid
  for share;
  if not found then
    raise exception 'Habit not found' using errcode = 'P0002';
  end if;
  if v_archived is not null then
    raise exception 'This habit is archived' using errcode = 'QX102';
  end if;

  -- 4. Scheduled today means in today's snapshot, with its snapshotted
  --    difficulty and target (D1). The day row is read unlocked (D5).
  select sh.difficulty, sh.target_per_day, sh.initial, sh.anytime
    into v_difficulty, v_target, v_initial, v_anytime
  from public.daily_schedule_habits sh
  where sh.user_id = p_uid and sh.local_date = v_today and sh.habit_id = p_habit_id;
  if not found then
    raise exception 'This habit isn''t scheduled today' using errcode = 'QX101';
  end if;

  -- 5. The lowest unused occurrence (undo frees one for reuse).
  select min(g.i)::smallint into v_occurrence
  from generate_series(1, v_target) as g(i)
  where not exists (
    select 1 from public.habit_completions c
    where c.habit_id = p_habit_id and c.local_date = v_today and c.occurrence = g.i);
  if v_occurrence is null then
    raise exception 'Already done % of % today', v_target, v_target using errcode = 'QX103';
  end if;

  -- 6. Global streak, on the day's first counted completion (plan §6.2).
  select * into v_progress from public.daily_progress
  where user_id = p_uid and local_date = v_today;
  v_first_today := not coalesce(v_progress.counted_for_streak, false);
  v_streak := p.current_streak;
  v_longest := p.longest_streak;
  v_freezes := p.streak_freezes;
  v_run := p.streak_run_started;
  v_last := p.last_streak_date;
  if v_anytime then
    -- #119: an anytime habit is never required, so it never counts the day,
    -- spends freezes or reaches a milestone. It reports the streak as
    -- get_today shows it (judged as of the floor on a relived day).
    v_report := public.streak_as_of(p_uid, v_streak, v_last, v_freezes,
                  case when v_today < p.engine_floor_date and (v_last is null or v_today > v_last)
                       then p.engine_floor_date else v_today end);
  elsif v_first_today and v_today < p.engine_floor_date
     and (v_last is null or v_today > v_last) then
    -- A relived day that was never counted (#81): points, but no streak
    -- change, and the day stays uncounted. Counting it would let a user who
    -- missed it move west and complete it after the fact; left uncounted,
    -- it's still a missed day when the reached day comes. Undo has nothing
    -- to restore.
    v_relived := true;
    v_report := public.streak_as_of(p_uid, v_streak, v_last, v_freezes, p.engine_floor_date);
  elsif v_first_today and not v_initial
        and public.streak_as_of(p_uid, v_streak, v_last, v_freezes, v_today) > 0 then
    -- A habit that joined the day after its first snapshot (added,
    -- unarchived or rescheduled today, #82), while a live streak stands:
    -- points, but no streak change, and the day stays uncounted. Otherwise
    -- a user could keep everything archived, so every day is a rest day,
    -- and unarchive one habit on the days they choose to grow the streak.
    -- The multiplier and the reported streak are the streak as judged
    -- today, as get_today shows it.
    --
    -- With no live streak there's nothing to protect, so the completion
    -- counts as usual and can only start a run at 1. That keeps a new
    -- user's first day: onboarding snapshots today before any habit
    -- exists, so every first-day habit joins late (review of PR #94).
    v_late := true;
    v_report := v_streak;
  elsif v_first_today then
    if v_last is null then
      -- First completion ever: rule 5.
      v_streak := 1;
      v_run := v_today;
      v_last := v_today;
      v_streak_set := true;
    elsif v_today <= v_last then
      -- Rules 0 (moved west: an already-counted day) and 1 share this
      -- branch: no change. Uncounted relived days took the branch above.
      null;
    else
      -- null = broken: a gap longer than the lookback, freezes untouched.
      v_missed := case when v_today - v_last - 1 > v_lookback then null
                       else public.streak_missed_days(p_uid, v_last, v_today) end;
      if v_missed = 0 then
        v_streak := v_streak + 1;
      elsif v_missed <= v_freezes then
        v_freezes := v_freezes - v_missed;
        v_streak := v_streak + 1;
      else
        v_streak := 1;
        v_run := v_today;
      end if;
      -- A run date is always set by now; defend against hand-edited rows.
      v_run := coalesce(v_run, v_today);
      v_last := v_today;
      v_streak_set := true;
    end if;
    v_longest := greatest(v_longest, v_streak);

    insert into public.daily_progress as d
      (user_id, local_date, completed_count, counted_for_streak,
       streak_before, longest_streak_before, last_streak_date_before,
       streak_freezes_before, streak_run_started_before, streak_freezes_used)
    values (p_uid, v_today, 0, true,
            p.current_streak, p.longest_streak, p.last_streak_date,
            p.streak_freezes, p.streak_run_started, p.streak_freezes - v_freezes)
    on conflict (user_id, local_date) do update
      set counted_for_streak = true,
          streak_before = excluded.streak_before,
          longest_streak_before = excluded.longest_streak_before,
          last_streak_date_before = excluded.last_streak_date_before,
          streak_freezes_before = excluded.streak_freezes_before,
          streak_run_started_before = excluded.streak_run_started_before,
          streak_freezes_used = excluded.streak_freezes_used;
  end if;

  -- 7. Points: floor(base × multiplier), the multiplier rounded to 2 dp so
  --    the stored value reproduces the award (plan §6.1).
  v_base := (public.economy_value('base_points') ->> v_difficulty::text)::int;
  --    A relived day pays the base multiplier: the stored streak may already
  --    be lost as of the reached day, and must not pay more than it (#81).
  --    An anytime habit pays the base with no multiplier (#119).
  v_mult := case when v_anytime then 1.00 else
            round(1 + (public.economy_value('multiplier_step'))::numeric
                      * least(case when v_relived then 1
                                   when v_late then greatest(v_report, 1)
                                   else greatest(v_streak, 1) end,
                              (public.economy_value('multiplier_cap'))::int), 2) end;
  v_formula := floor(v_base * v_mult)::int;
  -- 7b. Daily cap (#116): completion points for this local day never pass
  --     daily_points_cap. Past it a completion still counts for streaks
  --     and milestones (milestones aren't capped), it just earns 0. The
  --     profile lock above serializes this user's completions.
  select coalesce(sum(c.points_awarded), 0)::int into v_earned
  from public.habit_completions c
  where c.user_id = p_uid and c.local_date = v_today;
  v_points := least(v_formula, greatest(v_cap - v_earned, 0));

  -- 8. Per-habit streak: advances when the day's count first reaches the
  --    snapshotted target. Every completion of the day stores the pre-day
  --    state (the pin below is a backstop; relived days no longer advance it, #85), so undoing
  --    any one of them restores it exactly.
  select * into hs from public.habit_streaks where habit_id = p_habit_id;
  -- Unless the target is reached below, reported as get_today shows it: 0
  -- when a missed scheduled day already broke it. A relived day (#85) never
  -- advances it, so otherwise the event would echo a stale stored value.
  v_hcur := case
              when v_anytime then 0
              when hs.last_date is null then 0
              when hs.last_date >= v_today - 1 then hs.current
              when v_today - hs.last_date - 1 > v_lookback then 0
              when public.habit_missed_days(p_uid, p_habit_id, hs.last_date, v_today) > 0 then 0
              else hs.current
            end;
  v_hlong := coalesce(hs.longest, 0);
  v_hlast := hs.last_date;

  -- The profile lock makes a clash unreachable for one user; on conflict
  -- is the backstop, reported as the same "already done" refusal.
  insert into public.habit_completions
    (id, habit_id, user_id, local_date, occurrence, base_points, multiplier,
     points_awarded, habit_current_before, habit_longest_before, habit_last_date_before,
     completed_at)
  values (v_completion, p_habit_id, p_uid, v_today, v_occurrence, v_base, v_mult,
          v_points, hs.current, hs.longest, hs.last_date, p_now)
  on conflict on constraint habit_completions_occurrence_unique do nothing;
  if not found then
    raise exception 'Already done % of % today', v_target, v_target using errcode = 'QX103';
  end if;

  select count(*) into v_done_after from public.habit_completions c
  where c.habit_id = p_habit_id and c.local_date = v_today;
  -- #85: a relived day never advances the habit streak either, as it
  -- doesn't advance the global one: it's still a missed day when the
  -- reached day comes, so it mustn't bridge one for the habit.
  if not v_relived and not v_anytime and v_done_after = v_target and (v_hlast is null or v_today > v_hlast) then
    if v_hlast is null
       or v_today - v_hlast - 1 > v_lookback
       or public.habit_missed_days(p_uid, p_habit_id, v_hlast, v_today) > 0 then
      v_hcur := 1;
    else
      v_hcur := hs.current + 1;
    end if;
    insert into public.habit_streaks as t (habit_id, user_id, current, longest, last_date)
    values (p_habit_id, p_uid, v_hcur, greatest(v_hlong, v_hcur), v_today)
    on conflict (habit_id) do update
      set current = excluded.current, longest = excluded.longest, last_date = excluded.last_date;
    -- Completions of this day saved the streak as it stood at their insert;
    -- since #85 a relived day can't advance it, so this is only a backstop.
    -- Pin them all to the pre-advance state, which is what undo restores.
    update public.habit_completions
       set habit_current_before = hs.current,
           habit_longest_before = hs.longest,
           habit_last_date_before = hs.last_date
     where habit_id = p_habit_id and local_date = v_today;
  end if;

  -- A capped-out completion earns 0, and ledger deltas are never 0.
  if v_points > 0 then
    insert into public.points_ledger (user_id, delta, reason, ref_id)
    values (p_uid, v_points, 'completion', v_completion);
  end if;

  insert into public.daily_progress as d (user_id, local_date, completed_count)
  values (p_uid, v_today, 1)
  on conflict (user_id, local_date) do update
    set completed_count = d.completed_count + 1;

  -- 9. Milestone: once per streak run, on the day the streak reaches it.
  if v_streak_set then
    v_bonus := (public.economy_value('milestones') ->> v_streak::text)::int;
    if v_bonus is not null then
      insert into public.streak_milestones_awarded
        (user_id, streak_run_started, milestone, points, awarded_on)
      values (p_uid, v_run, v_streak, v_bonus, v_today)
      on conflict (user_id, streak_run_started, milestone) do nothing
      returning id into v_milestone_id;
      if v_milestone_id is not null then
        v_milestone := v_streak;
        insert into public.points_ledger (user_id, delta, reason, ref_id)
        values (p_uid, v_bonus, 'streak_milestone', v_milestone_id);
      else
        v_bonus := null;
      end if;
    end if;
  end if;

  update public.profiles
     set points_balance = points_balance + v_points + coalesce(v_bonus, 0),
         lifetime_points = lifetime_points + v_points + coalesce(v_bonus, 0),
         current_streak = v_streak,
         longest_streak = v_longest,
         streak_freezes = v_freezes,
         streak_run_started = v_run,
         last_streak_date = v_last
   where id = p_uid
  returning * into p;

  return jsonb_build_object(
    'completion_id', v_completion,
    'local_date', v_today,
    'occurrence', v_occurrence,
    'target', v_target,
    'points_awarded', v_points,
    'multiplier', v_mult,
    'points_capped', v_points < v_formula,
    'points_today', v_earned + v_points,
    'daily_points_cap', v_cap,
    'current_streak', case when v_relived or v_late or v_anytime then v_report else p.current_streak end,
    'anytime', v_anytime,
    'habit_streak', v_hcur,
    'milestone', v_milestone,
    'milestone_points', case when v_milestone is null then null else v_bonus end,
    'new_balance', p.points_balance,
    'lifetime_points', p.lifetime_points,
    'level', public.level_for(p.lifetime_points)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.undo_completion_at(p_uid uuid, p_completion_id uuid, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.profiles%rowtype;
  c public.habit_completions%rowtype;
  d public.daily_progress%rowtype;
  v_today date;
  v_window int := (public.economy_value('undo_window_minutes'))::int;
  v_remaining int;
  v_restore_day boolean;
  v_late_counts boolean;
  v_milestone_points int := 0;
  v_cost int;
  v_target smallint;
  v_habit_done int;
  v_drops boolean;
  v_anytime boolean;
  hs public.habit_streaks%rowtype;
  m record;
  v_revoked int[] := '{}';
begin
  if p_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  -- Profile first, NO KEY UPDATE (D5).
  select * into p from public.profiles where id = p_uid for no key update;
  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  -- #116 review: counted per call (a capped-out call writes no ledger row).
  perform public.engine_rate_limit(p_uid);

  select * into c from public.habit_completions
  where id = p_completion_id and user_id = p_uid
  for update;
  if not found then
    raise exception 'Completion not found' using errcode = 'P0002';
  end if;

  v_today := public.local_date_in(p.timezone, p_now);
  if c.local_date <> v_today then
    raise exception 'You can only undo today''s completions' using errcode = 'QX105';
  end if;
  if p_now > c.completed_at + make_interval(mins => v_window) then
    raise exception 'Undo is only possible for % minutes', v_window using errcode = 'QX104';
  end if;

  select * into d from public.daily_progress
  where user_id = p_uid and local_date = c.local_date;
  select count(*) - 1 into v_remaining from public.habit_completions
  where user_id = p_uid and local_date = c.local_date;
  -- #82: restore the day once no remaining completion could count it. With
  -- a live streak before the day, only initial habits' completions count
  -- one; late joiners' completions may remain and keep their points. With
  -- no live streak (judged from the day's saved before-state), any
  -- completion counted it, so it takes an empty day, as before.
  v_late_counts := public.streak_as_of(p_uid, d.streak_before, d.last_streak_date_before,
                                       d.streak_freezes_before, c.local_date) = 0;
  v_restore_day := coalesce(d.counted_for_streak, false) and not exists (
    select 1 from public.habit_completions hc
    join public.daily_schedule_habits sh
      on sh.user_id = hc.user_id and sh.local_date = hc.local_date and sh.habit_id = hc.habit_id
    where hc.user_id = p_uid and hc.local_date = c.local_date and hc.id <> c.id
      -- #119: an anytime habit's completion never counts a day.
      and not sh.anytime
      and (sh.initial or v_late_counts));

  -- Only the latest counted day can be emptied; fail closed otherwise.
  if v_restore_day and p.last_streak_date is distinct from c.local_date then
    raise exception 'A later day already counts on this one' using errcode = 'QX108';
  end if;

  -- Per-habit: does this undo take the day below its target?
  select sh.target_per_day, sh.anytime into v_target, v_anytime from public.daily_schedule_habits sh
  where sh.user_id = p_uid and sh.local_date = c.local_date and sh.habit_id = c.habit_id;
  select count(*) into v_habit_done from public.habit_completions hc
  where hc.habit_id = c.habit_id and hc.local_date = c.local_date;
  -- A missing snapshot row is unreachable (they're deleted together); a
  -- null target counts as dropping, so the guard below fails closed.
  v_drops := coalesce(v_habit_done >= v_target, true);
  -- #85: a relived day (before the floor, uncounted, after the streak's
  -- last day) never advanced the habit streak, so undoing one of its
  -- completions has nothing to restore, and no later day built on it.
  -- The floor can move after a completion (a move west past midnight), so
  -- also require that this day really didn't advance it: a relived day
  -- never sets the habit's last_date to itself.
  if c.local_date < p.engine_floor_date
     and not coalesce(d.counted_for_streak, false)
     and (p.last_streak_date is null or c.local_date > p.last_streak_date)
     and (select s.last_date from public.habit_streaks s where s.habit_id = c.habit_id)
         is distinct from c.local_date then
    v_drops := false;
  end if;
  -- #119: an anytime habit has no habit streak to restore.
  if v_anytime then
    v_drops := false;
  end if;
  select * into hs from public.habit_streaks where habit_id = c.habit_id;
  if v_drops and hs.last_date is distinct from c.local_date then
    raise exception 'A later day already counts on this one' using errcode = 'QX108';
  end if;

  if v_restore_day then
    select coalesce(sum(sm.points), 0) into v_milestone_points
    from public.streak_milestones_awarded sm
    where sm.user_id = p_uid and sm.awarded_on = c.local_date;
  end if;

  v_cost := c.points_awarded + v_milestone_points;
  if p.points_balance < v_cost then
    raise exception 'Those points were already spent' using errcode = 'QX106';
  end if;

  -- The completion and its points.
  delete from public.habit_completions where id = c.id;
  -- A capped-out completion earned 0 and has no ledger entry (#116).
  if c.points_awarded > 0 then
    insert into public.points_ledger (user_id, delta, reason, ref_id)
    values (p_uid, -c.points_awarded, 'undo', c.id);
  end if;

  -- Per-habit streak.
  if v_drops then
    if c.habit_current_before is null then
      delete from public.habit_streaks where habit_id = c.habit_id;
    else
      update public.habit_streaks
         set current = c.habit_current_before,
             longest = c.habit_longest_before,
             last_date = c.habit_last_date_before
       where habit_id = c.habit_id;
    end if;
    -- Later days' completions saved this day's streak; give them the restored one.
    update public.habit_completions
       set habit_current_before = c.habit_current_before,
           habit_longest_before = c.habit_longest_before,
           habit_last_date_before = c.habit_last_date_before
     where habit_id = c.habit_id and local_date > c.local_date;
  end if;

  -- The day: one fewer completion; a restored day can count again.
  update public.daily_progress
     set completed_count = completed_count - 1,
         counted_for_streak = case when v_restore_day or v_remaining = 0 then false
                                   else counted_for_streak end
   where user_id = p_uid and local_date = c.local_date;

  if v_restore_day then
    for m in
      delete from public.streak_milestones_awarded sm
       where sm.user_id = p_uid and sm.awarded_on = c.local_date
      returning sm.id, sm.points, sm.milestone
    loop
      insert into public.points_ledger (user_id, delta, reason, ref_id)
      values (p_uid, -m.points, 'undo', m.id);
      v_revoked := v_revoked || m.milestone;
    end loop;

    update public.profiles
       set current_streak = d.streak_before,
           longest_streak = d.longest_streak_before,
           last_streak_date = d.last_streak_date_before,
           -- A delta, capped: a freeze gained since the count survives.
           streak_freezes = least(streak_freezes + d.streak_freezes_used,
                                  (public.economy_value('streak_freezes_max'))::int),
           streak_run_started = d.streak_run_started_before
     where id = p_uid;
  end if;

  update public.profiles
     set points_balance = points_balance - v_cost,
         lifetime_points = lifetime_points - v_cost
   where id = p_uid
  returning * into p;

  return jsonb_build_object(
    'undone_id', c.id,
    'local_date', c.local_date,
    'habit_id', c.habit_id,
    'points_removed', c.points_awarded,
    'milestones_revoked', to_jsonb(v_revoked),
    'milestone_points_removed', v_milestone_points,
    'current_streak', p.current_streak,
    'habit_streak', coalesce((select current from public.habit_streaks where habit_id = c.habit_id), 0),
    'new_balance', p.points_balance,
    'lifetime_points', p.lifetime_points,
    'level', public.level_for(p.lifetime_points)
  );
end;
$function$;

create or replace function public.get_today_at(p_uid uuid, p_now timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p public.profiles%rowtype;
  v_today date;
  v_hour int;
  v_lookback int := (public.economy_value('streak_lookback_days'))::int;
  v_window int := (public.economy_value('undo_window_minutes'))::int;
  v_missed int := 0;
  v_streak int;
  v_scheduled int;
  v_done int;
  v_counted boolean;
  v_habits jsonb;
  v_midnight timestamptz;
  v_floor date;
  v_relived boolean;
  v_ref date;
begin
  if p_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  -- FOR SHARE: the response reads one consistent state (no engine call or
  -- timezone change commits mid-way). It conflicts only with the engine's
  -- FOR NO KEY UPDATE and profile updates, keeps profile-first order (D5),
  -- and allows the FOR KEY SHARE that ensure_daily_schedule's inserts take.
  select * into p from public.profiles where id = p_uid for share;
  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  if p.onboarded_at is null then
    raise exception 'Finish onboarding first' using errcode = 'QX107';
  end if;

  v_today := public.ensure_daily_schedule(p_uid, p_now);
  v_hour := extract(hour from (p_now at time zone p.timezone))::int;
  -- The first instant of tomorrow. Where midnight happens twice (a fall-back
  -- at 01:00, e.g. Atlantic/Azores) Postgres picks the later 00:00; step back
  -- to the earlier one, when the date really changes.
  v_midnight := (v_today + 1)::timestamp at time zone p.timezone;
  if public.local_date_in(p.timezone, v_midnight - interval '1 hour') > v_today then
    v_midnight := v_midnight - interval '1 hour';
  end if;

  -- A relived day that was never counted (#81, as in complete_habit_at):
  -- completions earn points but don't touch the streak, so nothing is at
  -- risk and no freezes are needed. The streak is judged as of the floor.
  v_floor := p.engine_floor_date;
  v_relived := coalesce(v_today < v_floor
               and (p.last_streak_date is null or v_today > p.last_streak_date), false);
  v_ref := case when v_relived then v_floor else v_today end;

  -- The global streak as the next completion would see it (plan §6.2).
  v_streak := p.current_streak;
  if p.last_streak_date is null then
    v_streak := 0;
  elsif p.last_streak_date < v_ref - 1 then
    if v_ref - p.last_streak_date - 1 > v_lookback then
      v_streak := 0;
    else
      v_missed := public.streak_missed_days(p_uid, p.last_streak_date, v_ref);
      if v_missed > p.streak_freezes then
        v_streak := 0;
        v_missed := 0;
      end if;
    end if;
  end if;
  if v_relived then
    v_missed := 0;
  end if;

  select s.scheduled_count into v_scheduled
  from public.daily_schedule s where s.user_id = p_uid and s.local_date = v_today;
  select count(*)::int into v_done
  from public.habit_completions c where c.user_id = p_uid and c.local_date = v_today;
  select coalesce(d.counted_for_streak, false) into v_counted
  from public.daily_progress d where d.user_id = p_uid and d.local_date = v_today;

  -- Today's snapshot, minus habits archived since; in list order.
  select coalesce(jsonb_agg(x.habit order by x.sort_order, x.created_at, x.id), '[]'::jsonb)
  into v_habits
  from (
    select h.sort_order, h.created_at, h.id,
      jsonb_build_object(
        'id', h.id,
        'title', h.title,
        'category', h.category,
        'icon', h.icon,
        'color', h.color,
        'difficulty', sh.difficulty,
        -- #82: joined today after the first snapshot; completing it
        -- earns points but doesn't count the day for the streak.
        'joined_late', not sh.initial,
        -- #119: a checklist habit: never required, no streak, base points.
        'anytime', sh.anytime,
        'target', sh.target_per_day,
        'done', coalesce(cc.n, 0),
        'completions', coalesce(cc.items, '[]'::jsonb),
        'habit_streak',
          case
            when sh.anytime then 0
            when hs.last_date is null then 0
            when hs.last_date >= v_today - 1 then hs.current
            when v_today - hs.last_date - 1 > v_lookback then 0
            when public.habit_missed_days(p_uid, h.id, hs.last_date, v_today) > 0 then 0
            else hs.current
          end
      ) as habit
    from public.daily_schedule_habits sh
    join public.habits h on h.id = sh.habit_id and h.user_id = p_uid
    left join public.habit_streaks hs on hs.habit_id = h.id and hs.user_id = p_uid
    left join lateral (
      select count(*)::int as n,
             jsonb_agg(jsonb_build_object(
               'id', c.id,
               'occurrence', c.occurrence,
               'points_awarded', c.points_awarded,
               'completed_at', c.completed_at,
               -- Undo only works on today's completions (QX105), so the
               -- deadline stops at the end of the local day.
               'undoable_until', least(c.completed_at + make_interval(mins => v_window), v_midnight)
             ) order by c.occurrence) as items
      from public.habit_completions c
      where c.habit_id = h.id and c.user_id = p_uid and c.local_date = v_today
    ) cc on true
    where sh.user_id = p_uid and sh.local_date = v_today and h.archived_at is null
  ) x;

  return jsonb_build_object(
    'local_date', v_today,
    'local_hour', v_hour,
    'timezone', p.timezone,
    'username', p.username,
    'display_name', p.display_name,
    'points_balance', p.points_balance,
    'lifetime_points', p.lifetime_points,
    'level', public.level_for(p.lifetime_points),
    'current_streak', v_streak,
    'longest_streak', p.longest_streak,
    'streak_freezes', p.streak_freezes,
    -- Freezes the next completion will spend to keep the streak (0 if none).
    'freezes_needed', v_missed,
    'counted_today', coalesce(v_counted, false),
    -- #81: a day already passed in an earlier timezone; completions here
    -- earn points but don't change the streak.
    'relived', v_relived,
    'scheduled_count', coalesce(v_scheduled, 0),
    'completed_count', v_done,
    -- D7: a required day, a streak to lose, nothing done, 18:00 or later.
    'at_risk', coalesce(v_scheduled, 0) > 0
               and v_streak > 0
               and not coalesce(v_counted, false)
               and coalesce(p.last_streak_date < v_today, true)
               and v_hour >= 18
               and not v_relived,
    'undo_window_minutes', v_window,
    -- #116: completion points earned on this local day, and the cap.
    'points_today', (select coalesce(sum(c.points_awarded), 0)::int
                     from public.habit_completions c
                     where c.user_id = p_uid and c.local_date = v_today),
    'daily_points_cap', (public.economy_value('daily_points_cap'))::int,
    'habits', v_habits
  );
end;
$$;

-- ── Posts ────────────────────────────────────────────────────────────────────
create or replace function public.weekly_summary(p_uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'type', 'weekly_summary',
    'streak', p.current_streak,
    'completions', (select count(*) from public.habit_completions c
                    where c.user_id = p.id
                      and c.local_date > (now() at time zone p.timezone)::date - 7),
    'points', (select coalesce(sum(l.delta), 0) from public.points_ledger l
               where l.user_id = p.id
                 and l.reason in ('completion', 'streak_milestone', 'undo')
                 and l.created_at > now() - interval '7 days'),
    'level', public.level_for(p.lifetime_points),
    -- #119: only habits the owner marked public are named, with the days
    -- they were done this week (and, for scheduled ones, the streak shown on
    -- Today). Private habits only count in the totals above.
    'habits', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'title', h.title,
               'anytime', h.kind = 'anytime',
               'days_done', (select count(distinct c.local_date)::int from public.habit_completions c
                             where c.habit_id = h.id
                               and c.local_date > (now() at time zone p.timezone)::date - 7),
               -- As get_today judges it (lookback, missed scheduled days).
               'streak', case when h.kind = 'anytime' then null
                              when hs.last_date is null then 0
                              when hs.last_date >= public.local_date_in(p.timezone, now()) - 1 then hs.current
                              when public.local_date_in(p.timezone, now()) - hs.last_date - 1
                                   > (public.economy_value('streak_lookback_days'))::int then 0
                              when public.habit_missed_days(p.id, h.id, hs.last_date,
                                     public.local_date_in(p.timezone, now())) > 0 then 0
                              else hs.current end)
             order by h.sort_order, h.created_at, h.id), '[]'::jsonb)
      from (select * from public.habits h0
            where h0.user_id = p.id and h0.is_public and h0.archived_at is null
              -- Titles were private until #119: a post names one only if it
              -- passes the same word filter as the post body.
              and public.text_is_clean(h0.title)
            order by h0.sort_order, h0.created_at, h0.id
            limit 10) h
      left join public.habit_streaks hs on hs.habit_id = h.id))
  from public.profiles p where p.id = p_uid;
$$;

/**
 * #119: a day a habit spent as a checklist (anytime) habit is a rest day for
 * its own streak, not a missed one, so switching scheduled -> checklist ->
 * scheduled keeps the habit streak. Days with no snapshot still fail closed.
 */
create or replace function public.habit_missed_days(p_uid uuid, p_habit_id uuid, p_from date, p_to date)
returns int
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::int
  from generate_series(1, p_to - p_from - 1) as g(i)
  left join public.daily_schedule s
    on s.user_id = p_uid and s.local_date = p_from + g.i
  left join public.daily_schedule_habits sh
    on sh.user_id = p_uid and sh.local_date = s.local_date and sh.habit_id = p_habit_id
  where s.local_date is null or (sh.habit_id is not null and not sh.anytime);
$$;

/**
 * #119: the east-move inheritance for habit streaks repeats habit_missed_days
 * inline; it skips checklist days the same way, so a move can't bridge one
 * the engine already treats as a rest day for the habit. Otherwise unchanged
 * from 20261119000100_relived_days.sql.
 */
create or replace function public.profiles_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_today date;
  v_new_today date;
  v_cooldown int;
  v_lookback int;
begin
  -- Only validate when it changes: profiles are updated on every completion.
  if (tg_op = 'INSERT' or new.timezone is distinct from old.timezone)
     and not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown timezone: %', new.timezone using errcode = '22023';
  end if;

  -- After onboarding, a timezone change is limited and must not gain a
  -- streak day. During onboarding (old.onboarded_at null) it's free: step 1
  -- sets username and timezone in one update, which takes FOR UPDATE on the
  -- profile, so it mustn't snapshot either (D5).
  if tg_op = 'UPDATE' and new.timezone is distinct from old.timezone
     and old.onboarded_at is not null then
    -- A username change takes FOR UPDATE on this row, which blocks the FK
    -- checks a concurrent snapshot makes; doing both here could deadlock (D5).
    if new.username is distinct from old.username then
      raise exception 'Change your username and timezone separately'
        using errcode = 'QX002';
    end if;
    v_cooldown := (public.economy_value('timezone_change_cooldown_days'))::int;
    if old.timezone_changed_at is not null
       and old.timezone_changed_at > now() - make_interval(days => v_cooldown) then
      raise exception 'You can change your timezone once every % days', v_cooldown
        using errcode = 'QX001',
              -- In the user's (old) timezone, rounded up to the minute so
              -- a retry at that time succeeds.
              hint = 'Try again on or after '
                || to_char(date_trunc('minute',
                             (old.timezone_changed_at + make_interval(days => v_cooldown)
                              + interval '1 minute' - interval '1 microsecond')
                             at time zone old.timezone),
                           'YYYY-MM-DD HH24:MI')
                || ' (' || old.timezone || ').';
    end if;
    -- Snapshot the old timezone's days first; the profile row still holds
    -- the old timezone until this statement finishes.
    v_lookback := (public.economy_value('streak_lookback_days'))::int;
    v_old_today := public.ensure_daily_schedule(old.id, now());
    v_new_today := public.local_date_in(new.timezone, now());
    -- Moving east: the new timezone's days up to its today are the same real
    -- day as the old today. If nothing was required there (today already
    -- counted, or every day since the last counted one was a rest day), the
    -- new today inherits the counted day, so the jump can't count an extra
    -- streak day. If a scheduled day is pending, it stays pending and
    -- becomes a missed day (fail closed).
    if v_new_today > v_old_today
       and old.last_streak_date is not null
       and old.last_streak_date >= v_old_today - v_lookback
       and not exists (
         select 1 from generate_series(1, v_old_today - old.last_streak_date) as g(i)
         left join public.daily_schedule s
           on s.user_id = old.id and s.local_date = old.last_streak_date + g.i
         where s.scheduled_count is distinct from 0) then
      new.last_streak_date := greatest(old.last_streak_date, v_new_today);
    end if;
    -- Per-habit streaks, each on its own schedule: a habit inherits if it has
    -- nothing pending in the old zone (counted today, or not in any day's
    -- snapshot since its last count; a missing day fails closed).
    if v_new_today > v_old_today then
      update public.habit_streaks hs
         set last_date = greatest(hs.last_date, v_new_today)
       where hs.user_id = old.id
         and hs.last_date >= v_old_today - v_lookback
         and not exists (
           select 1 from generate_series(1, v_old_today - hs.last_date) as g(i)
           left join public.daily_schedule s
             on s.user_id = old.id and s.local_date = hs.last_date + g.i
           left join public.daily_schedule_habits sh
             on sh.user_id = old.id and sh.local_date = s.local_date
            and sh.habit_id = hs.habit_id
           -- #119: a day the habit spent as a checklist habit is a rest
           -- day for it, as habit_missed_days counts it.
           where s.local_date is null or (sh.habit_id is not null and not sh.anytime));
    end if;
    -- Moving west (#81): days before the old today are relived. Record the
    -- furthest day reached; greatest() ignores a null old floor.
    if v_new_today < v_old_today then
      new.engine_floor_date := greatest(old.engine_floor_date, v_old_today);
    end if;
    new.timezone_changed_at := now();
  end if;

  if tg_op = 'UPDATE' and new.username is distinct from old.username then
    if public.is_reserved_username(new.username::text) then
      raise exception 'That username is reserved' using errcode = '23514';
    end if;
    if new.onboarded_at is null then
      new.onboarded_at := now();
    end if;
  end if;
  return new;
end;
$$;
