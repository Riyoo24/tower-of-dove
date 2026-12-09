-- =====================================================================
-- 113_outside_due_cap.sql  (safe to re-run; run after 112_restore_balance_views.sql)
-- OUTSIDE RENTAL overdue rule:
--   * A rental is overdue at the return time the customer chose. The 8-hour minimum is capped at closing:
--     overdue point = greatest(chosen return, least(pick-up + 8 h, 10:00 PM Manila on the pick-up day)).
--   * Not back by 10 PM: the studio is closed overnight, the gear can be returned from 10:00 AM. Late fees keep adding hourly;
--     a hand-in between 10 PM and 10 AM is charged through 10:00 AM.
--   * Pricing, totals, 8-hour minimum, 48-hour maximum and the 4-week window are NOT changed.
--   * Rentals created before this file keep their old due time (rental_order.rule_version = 1); new ones get 2.
-- =====================================================================

-- 1. rule version (existing rows = 1, new rows = 2) -----------------------------------------------------------------
alter table public.rental_order add column if not exists rule_version smallint not null default 1;
alter table public.rental_order alter column rule_version set default 2;

-- 2. the due time: NEW rule (2 arguments) and version-aware (3 arguments) ---------------------------------------------
create or replace function public.rental_due_at(p_pickup timestamptz, p_return timestamptz) returns timestamptz
language sql immutable as $$
  select case when p_pickup is null or p_return is null then p_return
              else greatest(p_return, least(p_pickup + interval '8 hours',
                   (((p_pickup at time zone 'Asia/Manila')::date + time '22:00') at time zone 'Asia/Manila'))) end;
$$;

create or replace function public.rental_due_at(p_pickup timestamptz, p_return timestamptz, p_version smallint) returns timestamptz
language sql immutable as $$
  select case when coalesce(p_version, 1) >= 2 then public.rental_due_at(p_pickup, p_return)
              when p_pickup is null or p_return is null then p_return
              else greatest(p_return, p_pickup + interval '8 hours') end;   -- old rule, rentals made before this file
$$;

-- the moment late hours are counted up to when gear is handed in: 10 PM - 10 AM (studio closed) counts as 10:00 AM
create or replace function public.rental_late_end(p_at timestamptz, p_version smallint default 2) returns timestamptz
language sql immutable as $$
  select case when p_at is null or coalesce(p_version, 1) < 2 then p_at
              when (p_at at time zone 'Asia/Manila')::time >= time '22:00'
                then (((p_at at time zone 'Asia/Manila')::date + 1 + time '10:00') at time zone 'Asia/Manila')
              when (p_at at time zone 'Asia/Manila')::time < time '10:00'
                then (((p_at at time zone 'Asia/Manila')::date + time '10:00') at time zone 'Asia/Manila')
              else p_at end;
$$;
grant execute on function public.rental_due_at(timestamptz, timestamptz, smallint) to authenticated, anon;
grant execute on function public.rental_late_end(timestamptz, smallint) to authenticated, anon;

-- 3. every consumer goes through the version-aware due time --------------------------------------------------------------
-- Rewrites, in place, each function / view that calls rental_due_at(x.pickup_date, x.return_date): v_rental_lines (overdue status,
-- hours_overdue, due_at), staff_return_rental, staff_return_rental_with_fees, staff_late_fee_preview and the late-return /
-- reputation functions. The three late-fee functions also count a hand-in between 10 PM and 10 AM up to 10:00 AM.
-- Nothing is hardcoded to "+ 8 hours" outside rental_due_at. Re-running does nothing (the old call text is gone after the first run).
do $$
declare
  r record; def text; opts text;
  pat constant text := 'rental_due_at\(\s*(\w+)\.pickup_date\s*,\s*\1\.return_date\s*\)';
begin
  for r in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f' and p.proname not in ('rental_due_at', 'rental_late_end') and p.prosrc ~ pat
  loop
    def := regexp_replace(pg_get_functiondef(r.oid), pat, 'rental_due_at(\1.pickup_date, \1.return_date, \1.rule_version)', 'g');
    def := replace(def, '(now() - due)', '(public.rental_late_end(now(), o.rule_version) - due)');
    execute def;
  end loop;

  for r in
    select c.oid, n.nspname, c.relname, c.reloptions from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind = 'v' and n.nspname = 'public' and pg_get_viewdef(c.oid) ~ pat
  loop
    def := regexp_replace(pg_get_viewdef(r.oid), pat, 'rental_due_at(\1.pickup_date, \1.return_date, \1.rule_version)', 'g');
    opts := case when r.reloptions is null then '' else ' with (' || array_to_string(r.reloptions, ', ') || ')' end;
    execute format('create or replace view %I.%I%s as %s', r.nspname, r.relname, opts, rtrim(def, E'; \n'));
  end loop;
end $$;

-- 4. online outside rentals: the return time may not be later than 10:00 PM (Manila) on the return date ------------------
create or replace function public.guard_rental_window() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rental_type = 'Outside' and new.source = 'Online' and not public.is_staff() then
    -- the 4-week booking window (unchanged from file 94)
    if (new.pickup_date at time zone 'Asia/Manila')::date
         > (now() at time zone 'Asia/Manila')::date + public.booking_window_days()
       or (new.return_date at time zone 'Asia/Manila')::date
         > (now() at time zone 'Asia/Manila')::date + public.booking_window_days() then
      raise exception 'Equipment can only be rented up to % days ahead. Please choose an earlier date.',
        public.booking_window_days() using errcode = 'P0001';
    end if;

    -- the 2-day (48-hour) maximum rental length (unchanged from file 96)
    if new.pickup_date is not null and new.return_date is not null
       and new.return_date > new.pickup_date + interval '48 hours' then
      raise exception 'Outside rentals can be kept for 2 days (48 hours) at most. Please choose a return time within 48 hours of the pick-up.'
        using errcode = 'P0001';
    end if;

    -- NEW: the studio closes at 10:00 PM, so the chosen return time cannot be later than that on the return date
    if new.return_date is not null
       and (new.return_date at time zone 'Asia/Manila')::time > time '22:00' then
      raise exception 'The return time cannot be later than 10:00 PM (closing time). Please choose an earlier return time.'
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_rental_window on public.rental_order;
create trigger trg_rental_window before insert or update of pickup_date, return_date on public.rental_order
  for each row execute function public.guard_rental_window();

-- ---------------------------------------------------------------------
-- Self-check (optional): 3 PM -> 10 PM and 9 PM -> 10 PM must both be due 10 PM on the same day
-- select public.rental_due_at('2026-12-10 15:00+08', '2026-12-10 22:00+08') as due_3pm,
--        public.rental_due_at('2026-12-10 21:00+08', '2026-12-10 22:00+08') as due_9pm;
-- select count(*) from pg_proc where prosrc like '%rental_due_at(o.pickup_date, o.return_date)%';   -- expect 0
-- end of 113_outside_due_cap.sql