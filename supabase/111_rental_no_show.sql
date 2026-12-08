-- =====================================================================
-- 111_rental_no_show.sql  (safe to re-run)
-- No-show release for OUTSIDE rentals that still owe a balance. Same rules as the studio-booking version (files 78, 79, 81, 82, 87).
--
--   * An Approved OUTSIDE rental with a balance due (rental_balance_due() > 0) is held for a grace period after its pick-up time
--     (the same app_setting 'no_show_grace_minutes' as bookings, default 15 minutes: no new setting).
--   * If the balance is not paid and the gear not issued by then, the database cancels the rental by itself (status 'Cancelled',
--     cancelled_reason 'No-show: ...'), its Pending payment is Rejected, and its equipment is free for other customers.
--     An open "choose a replacement" offer of that rental is closed too (like file 108), so the units it was holding are freed.
--   * The payments already made are NOT refunded (the outside-rental terms say the down payment is non-refundable).
--   * The return time and the price do NOT change when the customer is late: return_date stays fixed.
--   * Only rental_type = 'Outside'. Add-on rentals are not touched: they already release with their booking (file 78).
--   * A fully paid rental (no balance due) is never released, exactly like a fully paid booking. A rental that is already
--     Active, Returned or Completed is never touched: the release only moves an Approved rental to Cancelled.
--   * Release time = pick-up time (or, for a last-minute rental, when its payment was verified, whichever is later) + grace,
--     or the staff hold if that is later (same formula as booking_release_at).
--   * Staff can hold a rental longer (staff_hold_rental: staff once, owner up to 3 times, a note is required) and release it
--     at once (staff_release_rental). Check in (staff_check_in_rental) records that the customer ARRIVED: it stops the
--     countdown and the Hold / Release choices disappear. Only the owner can undo an arrival, with a note.
--   * Every hold / release / arrival is written to rental_event, which feeds the rental's History on the admin page.
--   * The no-show counter is the SAME one as for bookings: staff_no_show_counts() counts both (12 months, people sharing a
--     phone number count together). Staff can add a note to a rental no-show and dismiss it, like a booking no-show
--     (incident_review kind 'rentalnoshow'; the id of a rental_event is not the id of a booking_event, so it has its own kind).
--   * Customer side: customer_running_late_rental(ref) gives the signed-in customer ONE extra 15 minutes (from 2 hours before the
--     pick-up until the release time); my_rental_release() gives them the release time of their confirmed outside rentals with a
--     balance due and tells which cancelled rentals were no-shows (for "Slot released at 3:15 PM" and "Rent again").
--   * Emails: the send-receipt Edge Function (kind "noshow", file 79) now also sends the reminder (2 hours before the pick-up) and the
--     forfeit email of a rental. The markers below make each email go out once. The pg_cron job of file 79 is unchanged.
--
-- Run once in the Supabase SQL Editor, after 110_staff_studio_edit.sql (it needs files 78, 79, 82, 87, 98 and 106).
-- start_due_sessions() (pg_cron, file 49) calls the release every 30 seconds: no new cron job.
-- Then redeploy the Edge Function functions/send-receipt/index.ts (nothing else to set up: CRON_SECRET already exists).
-- =====================================================================

-- 1. Rental columns: staff hold, customer's one "I'm running late", check-in, email markers ----------------------------
alter table public.rental_order add column if not exists hold_until              timestamptz;
alter table public.rental_order add column if not exists hold_count              smallint not null default 0;
alter table public.rental_order add column if not exists hold_note               text;
alter table public.rental_order add column if not exists customer_late_used      boolean not null default false;   -- the customer's one "I'm running late"
alter table public.rental_order add column if not exists checked_in_at           timestamptz;
alter table public.rental_order add column if not exists checked_in_by           bigint references public.app_user (user_id) on delete set null;
alter table public.rental_order add column if not exists checked_in_by_name      text;
alter table public.rental_order add column if not exists no_show_reminder_sent_at timestamptz;
alter table public.rental_order add column if not exists forfeit_email_sent_at   timestamptz;
-- a rental had no cancelled_reason before (a booking has had one since file 01): the no-show text goes here
alter table public.rental_order add column if not exists cancelled_reason        text;

-- 1b. Rental events (audit log shown in the rental's History) -------------------------------------------------------
create table if not exists public.rental_event (
  event_id        bigint generated always as identity primary key,
  rental_order_id bigint not null references public.rental_order (rental_order_id) on delete cascade,
  at              timestamptz not null default now(),
  action          text not null,
  note            text,
  by_user_id      bigint references public.app_user (user_id) on delete set null,
  by_name         text
);
create index if not exists rental_event_rental_idx on public.rental_event (rental_order_id, at);
create index if not exists rental_event_noshow_idx on public.rental_event (at) where action = 'No-show';
alter table public.rental_event enable row level security;
drop policy if exists rental_event_staff_read on public.rental_event;
create policy rental_event_staff_read on public.rental_event for select to authenticated using (public.is_staff());
-- no insert / update / delete policy: rows are written only by the functions below

-- 2. Guard: a customer can never change the hold or the check-in of a rental -------------------------------------------
--    (RLS already allows only staff to update rental_order; this is a second lock, like file 87 for bookings.)
--    The database itself (pg_cron: auth.uid() is null) and staff are allowed. The customer's own "I'm running late" runs
--    inside customer_running_late_rental(), which sets the flag app.rental_late for its own statement only.
create or replace function public.guard_rental_no_show() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_staff() then
    if new.checked_in_at is distinct from old.checked_in_at
       or new.checked_in_by is distinct from old.checked_in_by
       or new.checked_in_by_name is distinct from old.checked_in_by_name then
      raise exception 'Only staff can change the arrival.' using errcode = '42501';
    end if;
    if (new.hold_until is distinct from old.hold_until
        or new.hold_count is distinct from old.hold_count
        or new.hold_note is distinct from old.hold_note
        or new.customer_late_used is distinct from old.customer_late_used)
       and coalesce(current_setting('app.rental_late', true), '') <> '1' then
      raise exception 'Only staff can change the hold.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_rental_no_show_guard on public.rental_order;
create trigger trg_rental_no_show_guard before update on public.rental_order
  for each row execute function public.guard_rental_no_show();

-- 3. When is an outside rental released? -----------------------------------------------------------------------------
--    pick-up time (or, for a last-minute rental, when its payment was verified, whichever is later) + grace,
--    or the staff hold if that is later.
create or replace function public.rental_release_at(p_rental_order_id bigint) returns timestamptz
language sql stable security definer set search_path = public as $$
  select greatest(
           base.v + make_interval(mins => public.no_show_grace_minutes()),
           coalesce(o.hold_until, base.v))
    from public.rental_order o
    cross join lateral (
      select greatest(o.pickup_date,
                      coalesce((select max(coalesce(p.verified_at, p.created_at)) from public.payment p
                                 where p.rental_order_id = o.rental_order_id and p.status = 'Verified'), o.pickup_date)) as v) base
   where o.rental_order_id = p_rental_order_id and o.pickup_date is not null;
$$;
revoke all on function public.rental_release_at(bigint) from public, anon, authenticated;

-- 4. The release itself (used by the automatic sweep and by "Release now") ------------------------------------------------
--    The balance, the check-in and the hold are re-checked INSIDE the cancel statement (like files 81 and 87), so a rental that
--    was paid, arrived or held a moment ago is never released. Active / Returned / Completed rentals never match.
create or replace function public.rental_cancel_no_show(
  p_order_id bigint, p_reason text, p_note text, p_by_user bigint, p_by_name text, p_auto boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
declare k integer;
begin
  update public.rental_order
     set status = 'Cancelled', cancelled_reason = p_reason
   where rental_order_id = p_order_id and rental_type = 'Outside' and status = 'Approved'
     and (checked_in_at is null or return_date <= now())
     and public.rental_balance_due(rental_order_id) > 0.005
     and (not p_auto or public.rental_release_at(rental_order_id) <= now());   -- re-checked here: paid, arrived or held a moment ago
  get diagnostics k = row_count;
  if k = 0 then return false; end if;

  -- an unpaid (still Pending) payment is closed; a verified payment is NOT refunded
  update public.payment set status = 'Rejected' where rental_order_id = p_order_id and status = 'Pending';
  -- release the units held for an open replacement offer (like file 108)
  update public.rental_swap_offer
     set status = 'Cancelled', resolved_by = case when p_auto then 'system' else 'staff' end, resolved_at = now(),
         note = 'The rental was released as a no-show.'
   where rental_order_id = p_order_id and status = 'Open';
  insert into public.rental_event (rental_order_id, action, note, by_user_id, by_name)
  values (p_order_id, 'No-show', p_note, p_by_user, p_by_name);
  return true;
end $$;
revoke all on function public.rental_cancel_no_show(bigint, text, text, bigint, text, boolean) from public, anon, authenticated;

create or replace function public.release_no_show_rentals() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record;
begin
  for r in
    select o.rental_order_id from public.rental_order o
     where o.rental_type = 'Outside' and o.status = 'Approved' and o.pickup_date <= now()
       and (o.checked_in_at is null or o.return_date <= now())
       and public.rental_balance_due(o.rental_order_id) > 0.005
       and public.rental_release_at(o.rental_order_id) <= now()
  loop
    begin
      if public.rental_cancel_no_show(
           r.rental_order_id,
           'No-show: balance not paid within ' || public.no_show_grace_minutes() || ' minutes of the pick-up time (released automatically). Payments made are non-refundable.',
           'Balance not paid within ' || public.no_show_grace_minutes() || ' minutes of the pick-up time. Equipment released automatically. Payments made are non-refundable.',
           null, 'System', true) then
        n := n + 1;
      end if;
    exception when others then null;   -- leave it for staff, try again on the next run
    end;
  end loop;
  return n;
end $$;
revoke all on function public.release_no_show_rentals() from public, anon;
grant execute on function public.release_no_show_rentals() to authenticated;

-- 5. Staff: hold a rental longer (the customer called) -----------------------------------------------------------------
--    Staff can hold once, the owner up to 3 times. The note is required: it is shown in the rental's History.
create or replace function public.staff_hold_rental(p_rental_ref text, p_minutes integer default 15, p_note text default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare o public.rental_order; m integer := greatest(5, least(60, coalesce(p_minutes, 15))); t timestamptz; max_holds integer;
begin
  if not public.is_staff() then raise exception 'Only staff can hold a rental.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Add a short note (for example: customer called, 10 minutes away).' using errcode = 'P0001'; end if;
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if o.status <> 'Approved' or o.checked_in_at is not null then
    raise exception 'Only a confirmed rental that has not been picked up can be held.' using errcode = 'P0001';
  end if;
  max_holds := case when public.is_owner() then 3 else 1 end;
  if o.hold_count >= max_holds then
    raise exception 'This rental was already held%.', case when public.is_owner() then '' else '. Ask the owner to hold it again' end using errcode = 'P0001';
  end if;
  if public.rental_release_at(o.rental_order_id) <= now() then
    raise exception 'The release time has already passed.' using errcode = 'P0001';
  end if;
  t := public.rental_release_at(o.rental_order_id) + make_interval(mins => m);
  update public.rental_order set hold_until = t, hold_count = hold_count + 1, hold_note = trim(p_note)
   where rental_order_id = o.rental_order_id;
  insert into public.rental_event (rental_order_id, action, note, by_user_id, by_name)
  values (o.rental_order_id, 'Held ' || m || ' more min',
          'Release moved to ' || to_char(t at time zone 'Asia/Manila', 'FMHH12:MI AM') || '. ' || trim(p_note),
          public.current_app_user_id(), public.staff_display_name());
  return t;
end $$;
revoke all on function public.staff_hold_rental(text, integer, text) from public, anon;
grant execute on function public.staff_hold_rental(text, integer, text) to authenticated;

-- 5b. Staff: release a rental now (the customer did not come) -----------------------------------------------------------
create or replace function public.staff_release_rental(p_rental_ref text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.rental_order;
begin
  if not public.is_staff() then raise exception 'Only staff can release a rental.' using errcode = '42501'; end if;
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if o.status <> 'Approved' or o.pickup_date > now() then
    raise exception 'Only a confirmed rental whose pick-up time has come can be released as a no-show.' using errcode = 'P0001';
  end if;
  if o.checked_in_at is not null then
    raise exception 'This customer has already arrived, so it is not a no-show. Collect the balance and issue the gear, or cancel it from Rentals.' using errcode = 'P0001';
  end if;
  if public.rental_balance_due(o.rental_order_id) <= 0.005 then
    raise exception 'This rental has no balance due. Issue the gear or cancel it from Rentals.' using errcode = 'P0001';
  end if;
  if not public.rental_cancel_no_show(
       o.rental_order_id, 'No-show: released by staff. Payments made are non-refundable.',
       'Released by staff. Equipment released. Payments made are non-refundable.' || coalesce(' ' || nullif(trim(p_note), ''), ''),
       public.current_app_user_id(), public.staff_display_name(), false) then
    raise exception 'This rental changed a moment ago (it may have been paid). Close this window and open it again.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.staff_release_rental(text, text) from public, anon;
grant execute on function public.staff_release_rental(text, text) to authenticated;

-- 6. Arrival at an outside rental ("Mark arrived"): staff record the time the customer ARRIVED -----------------------------------------
--    Stops the release countdown and hides Hold / Release. It does not issue the gear (staff still use "Collect balance & issue").
create or replace function public.staff_check_in_rental(p_rental_ref text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare o public.rental_order; t timestamptz := now(); diff integer; note text;
begin
  if not public.is_staff() then raise exception 'Only staff can check a customer in.' using errcode = '42501'; end if;
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if o.checked_in_at is not null then return o.checked_in_at; end if;   -- already checked in: keep the first time
  if o.status not in ('Approved', 'Active') then
    raise exception 'Only a confirmed or issued rental can be marked as arrived.' using errcode = 'P0001';
  end if;
  diff := round(extract(epoch from (t - o.pickup_date)) / 60.0);
  note := case when diff >= 2 then 'Arrived ' || diff || ' min late'
               when diff <= -2 then 'Arrived ' || (-diff) || ' min early'
               else 'Arrived on time' end;
  update public.rental_order
     set checked_in_at = t, checked_in_by = public.current_app_user_id(), checked_in_by_name = public.staff_display_name()
   where rental_order_id = o.rental_order_id;
  insert into public.rental_event (rental_order_id, action, note, by_user_id, by_name)
  values (o.rental_order_id, 'Arrived', note, public.current_app_user_id(), public.staff_display_name());
  return t;
end $$;
revoke all on function public.staff_check_in_rental(text) from public, anon;
grant execute on function public.staff_check_in_rental(text) to authenticated;

-- 6b. Owner: undo an arrival (a note is required) ------------------------------------------------------------------------
create or replace function public.staff_undo_check_in_rental(p_rental_ref text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.rental_order;
begin
  if not public.is_owner() then raise exception 'Only the owner can undo an arrival.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Add a short note (for example: marked arrived by mistake).' using errcode = 'P0001'; end if;
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if o.checked_in_at is null then return; end if;
  if o.status not in ('Approved', 'Active') then
    raise exception 'The arrival of a finished rental cannot be undone.' using errcode = 'P0001';
  end if;
  update public.rental_order set checked_in_at = null, checked_in_by = null, checked_in_by_name = null where rental_order_id = o.rental_order_id;
  insert into public.rental_event (rental_order_id, action, note, by_user_id, by_name)
  values (o.rental_order_id, 'Arrival undone', trim(p_note), public.current_app_user_id(), public.staff_display_name());
end $$;
revoke all on function public.staff_undo_check_in_rental(text, text) from public, anon;
grant execute on function public.staff_undo_check_in_rental(text, text) to authenticated;

-- 6c. For the admin page: who arrived when (the last 120 days) -------------------------------------------------------------
create or replace function public.staff_rental_check_in_times()
returns table (rental_ref text, checked_in_at timestamptz, by_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  return query
    select o.rental_ref::text, o.checked_in_at, o.checked_in_by_name
      from public.rental_order o
     where o.rental_type = 'Outside' and o.checked_in_at is not null and o.checked_in_at > now() - interval '120 days';
end $$;
revoke all on function public.staff_rental_check_in_times() from public, anon;
grant execute on function public.staff_rental_check_in_times() to authenticated;

-- 6d. For the admin page: release time of every confirmed outside rental that still owes a balance (and has not arrived) -----
create or replace function public.staff_rental_release_times()
returns table (rental_ref text, release_at timestamptz, hold_count smallint, hold_note text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  return query
    select o.rental_ref::text, public.rental_release_at(o.rental_order_id), o.hold_count, o.hold_note
      from public.rental_order o
     where o.rental_type = 'Outside' and o.status = 'Approved' and o.checked_in_at is null
       and public.rental_balance_due(o.rental_order_id) > 0.005;
end $$;
revoke all on function public.staff_rental_release_times() from public, anon;
grant execute on function public.staff_rental_release_times() to authenticated;

-- 7. Customer: "I'm running late" (one time, +15 minutes, the return time stays the same) -----------------------------------
--    Allowed from 2 hours before the pick-up until the release time, on the customer's own confirmed outside rental with a balance due.
create or replace function public.customer_running_late_rental(p_rental_ref text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare o public.rental_order; t timestamptz;
begin
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found or o.customer_id is distinct from public.current_customer_id() then
    raise exception 'That is not your rental.' using errcode = '42501';
  end if;
  if o.status <> 'Approved' or o.checked_in_at is not null or public.rental_balance_due(o.rental_order_id) <= 0.005 then
    raise exception 'This rental does not need this. It is not waiting for a balance.' using errcode = 'P0001';
  end if;
  if o.customer_late_used then
    raise exception 'You already used your extra 15 minutes. Please call the studio.' using errcode = 'P0001';
  end if;
  if now() < o.pickup_date - interval '2 hours' then
    raise exception 'You can tell us you are running late from 2 hours before your pick-up time.' using errcode = 'P0001';
  end if;
  if public.rental_release_at(o.rental_order_id) <= now() then
    raise exception 'Your rental has already been released. Please call the studio.' using errcode = 'P0001';
  end if;
  t := public.rental_release_at(o.rental_order_id) + interval '15 minutes';
  perform set_config('app.rental_late', '1', true);   -- lets the guard (section 2) pass this one statement
  update public.rental_order set hold_until = t, customer_late_used = true where rental_order_id = o.rental_order_id;
  perform set_config('app.rental_late', '', true);
  insert into public.rental_event (rental_order_id, action, note, by_name)
  values (o.rental_order_id, 'Customer running late',
          'The customer pressed "I''m running late". Release moved to ' || to_char(t at time zone 'Asia/Manila', 'FMHH12:MI AM') || '. The return time stays the same.',
          'Customer');
  return t;
end $$;
revoke all on function public.customer_running_late_rental(text) from public, anon;
grant execute on function public.customer_running_late_rental(text) to authenticated;

-- 7b. Customer: release time of my confirmed outside rentals with a balance due, and which cancelled ones were no-shows ----------
create or replace function public.my_rental_release()
returns table (rental_ref text, release_at timestamptz, late_used boolean, no_show boolean, grace_minutes integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
    select o.rental_ref::text,
           case when o.status = 'Approved' and o.checked_in_at is null and public.rental_balance_due(o.rental_order_id) > 0.005
                then public.rental_release_at(o.rental_order_id) end,
           o.customer_late_used,
           (o.status = 'Cancelled' and exists (select 1 from public.rental_event e where e.rental_order_id = o.rental_order_id and e.action = 'No-show')),
           public.no_show_grace_minutes()
      from public.rental_order o
     where o.customer_id = public.current_customer_id() and o.rental_type = 'Outside'
       and (o.status = 'Approved'
            or (o.status = 'Cancelled' and exists (select 1 from public.rental_event e where e.rental_order_id = o.rental_order_id and e.action = 'No-show')));
end $$;
revoke all on function public.my_rental_release() from public, anon;
grant execute on function public.my_rental_release() to authenticated;

-- 8. The same no-show counter and flag for rentals (file 82) -------------------------------------------------------------------
alter table public.incident_review drop constraint if exists incident_review_kind_chk;
alter table public.incident_review add constraint incident_review_kind_chk
  check (incident_kind in ('late', 'damage', 'noshow', 'rentalnoshow'));

-- the counter: booking no-shows + rental no-shows (dismissed ones skipped), one count per customer / phone number
create or replace function public.staff_no_show_counts()
returns table (customer_id bigint, no_shows integer, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  return query
  with cust as (
    select c.customer_id as cid, coalesce(public.phone_key(c.number), 'c' || c.customer_id::text) as gk from public.customer c
  ), ev as (
    select cu.gk, e.at from public.booking_event e
      join public.booking b on b.booking_id = e.booking_id
      join cust cu on cu.cid = b.customer_id
     where e.action = 'No-show' and e.at >= now() - interval '12 months'
       and not exists (select 1 from public.incident_review r where r.incident_kind = 'noshow' and r.ref_id = e.event_id and r.dismissed)
    union all
    select cu.gk, e.at from public.rental_event e
      join public.rental_order o on o.rental_order_id = e.rental_order_id
      join cust cu on cu.cid = o.customer_id
     where e.action = 'No-show' and e.at >= now() - interval '12 months'
       and not exists (select 1 from public.incident_review r where r.incident_kind = 'rentalnoshow' and r.ref_id = e.event_id and r.dismissed)
  ), g as (
    select ev.gk, count(*)::int as n, max(ev.at) as last_at from ev group by ev.gk
  )
  select cu.cid, g.n, g.last_at from cust cu join g on g.gk = cu.gk;
end $$;

-- note / dismiss: file 82's function, now also for 'rentalnoshow' (ref_id = rental_event.event_id)
drop function if exists public.staff_review_incident(text, bigint, text, boolean);
create function public.staff_review_incident(p_kind text, p_ref_id bigint, p_note text default null, p_dismiss boolean default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  cid bigint; st text; cur public.incident_review; note_new text; dis_new boolean;
  uid bigint := public.current_app_user_id(); nm text := public.staff_display_name();
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  if p_kind not in ('late', 'damage', 'noshow', 'rentalnoshow') then raise exception 'Unknown incident type.' using errcode = 'P0001'; end if;
  if p_note is null and p_dismiss is null then raise exception 'Write a note or choose to dismiss the incident.' using errcode = 'P0001'; end if;

  if p_kind = 'late' then
    select o.customer_id into cid from public.rental_order o
     where o.rental_order_id = p_ref_id and o.rental_type = 'Outside'
       and exists (select 1 from public.rental_detail d where d.rental_order_id = o.rental_order_id and d.returned_at is not null
                      and d.returned_at > public.rental_due_at(o.pickup_date, o.return_date));
  elsif p_kind = 'noshow' then
    select b.customer_id into cid from public.booking_event e join public.booking b on b.booking_id = e.booking_id
     where e.event_id = p_ref_id and e.action = 'No-show';
  elsif p_kind = 'rentalnoshow' then
    select o.customer_id into cid from public.rental_event e join public.rental_order o on o.rental_order_id = e.rental_order_id
     where e.event_id = p_ref_id and e.action = 'No-show';
  else
    select o.customer_id, dc.status into cid, st from public.damage_charge dc
      join public.rental_order o on o.rental_order_id = dc.rental_order_id where dc.damage_charge_id = p_ref_id;
  end if;
  if cid is null then raise exception 'Incident not found.' using errcode = 'P0001'; end if;

  select * into cur from public.incident_review where incident_kind = p_kind and ref_id = p_ref_id for update;
  note_new := case when p_note is null then cur.note else nullif(trim(p_note), '') end;
  dis_new  := coalesce(p_dismiss, coalesce(cur.dismissed, false));

  if dis_new and not coalesce(cur.dismissed, false) then
    if p_kind = 'damage' and st in ('Unpaid', 'Pending') then
      raise exception 'This damage fee is still unpaid, so it cannot be dismissed. Ask the owner to waive it or lift the block.' using errcode = 'P0001';
    end if;
    if note_new is null then raise exception 'Write a note saying why you are dismissing this incident.' using errcode = 'P0001'; end if;
  end if;

  insert into public.incident_review (incident_kind, ref_id, note, dismissed, dismissed_at, updated_by, updated_by_name, updated_at)
  values (p_kind, p_ref_id, note_new, dis_new, case when dis_new then now() end, uid, nm, now())
  on conflict (incident_kind, ref_id) do update
    set note = excluded.note, dismissed = excluded.dismissed,
        dismissed_at = case when excluded.dismissed then coalesce(public.incident_review.dismissed_at, now()) end,
        updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = now();

  if p_note is not null and note_new is distinct from cur.note then
    insert into public.incident_review_log (incident_kind, ref_id, customer_id, action, note, by_user_id, by_name)
    values (p_kind, p_ref_id, cid, 'Note', note_new, uid, nm);
  end if;
  if dis_new is distinct from coalesce(cur.dismissed, false) then
    insert into public.incident_review_log (incident_kind, ref_id, customer_id, action, note, by_user_id, by_name)
    values (p_kind, p_ref_id, cid, case when dis_new then 'Dismissed' else 'Restored' end, note_new, uid, nm);
  end if;
end $$;
revoke all on function public.staff_review_incident(text, bigint, text, boolean) from public, anon;
grant execute on function public.staff_review_incident(text, bigint, text, boolean) to authenticated;

-- the flag window's no-show list: booking no-shows + rental no-shows. NEW column "kind": 'noshow' (booking) or 'rentalnoshow' (rental);
-- booking_ref holds the rental reference for a rental, and the rental_event id is NOT a booking_event id, so the page must send kind back
-- to staff_review_incident.
drop function if exists public.staff_no_show_list(bigint);
create function public.staff_no_show_list(p_customer_id bigint)
returns table (event_id bigint, booking_ref text, customer_name text, occurred_at timestamptz, what text, by_name text,
               dismissed boolean, review_note text, reviewed_by text, reviewed_at timestamptz, kind text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = '42501'; end if;
  return query
  select * from (
    select e.event_id, b.booking_ref::text, trim(c.first_name || ' ' || coalesce(c.last_name, ''))::text, e.at, e.note::text, e.by_name::text,
           coalesce(r.dismissed, false), r.note::text, r.updated_by_name::text, r.updated_at, 'noshow'::text
      from public.booking_event e
      join public.booking b  on b.booking_id  = e.booking_id
      join public.customer c on c.customer_id = b.customer_id
      left join public.incident_review r on r.incident_kind = 'noshow' and r.ref_id = e.event_id
     where e.action = 'No-show' and e.at >= now() - interval '12 months'
       and coalesce(public.phone_key(c.number), 'c' || c.customer_id::text)
         = (select coalesce(public.phone_key(x.number), 'c' || x.customer_id::text)
              from public.customer x where x.customer_id = p_customer_id)
    union all
    select e.event_id, o.rental_ref::text, trim(c.first_name || ' ' || coalesce(c.last_name, ''))::text, e.at,
           ('Outside rental: ' || coalesce(e.note, 'Released as a no-show'))::text, e.by_name::text,
           coalesce(r.dismissed, false), r.note::text, r.updated_by_name::text, r.updated_at, 'rentalnoshow'::text
      from public.rental_event e
      join public.rental_order o on o.rental_order_id = e.rental_order_id
      join public.customer c on c.customer_id = o.customer_id
      left join public.incident_review r on r.incident_kind = 'rentalnoshow' and r.ref_id = e.event_id
     where e.action = 'No-show' and e.at >= now() - interval '12 months'
       and coalesce(public.phone_key(c.number), 'c' || c.customer_id::text)
         = (select coalesce(public.phone_key(x.number), 'c' || x.customer_id::text)
              from public.customer x where x.customer_id = p_customer_id)
  ) t order by 4 desc;
end $$;
revoke all on function public.staff_no_show_list(bigint) from public, anon;
grant execute on function public.staff_no_show_list(bigint) to authenticated;

-- 9. Audit trail (file 98) and customer record (file 106) -----------------------------------------------------------------------
--    (a) a no-show release is recorded from its rental_event line, not from the status change (as for bookings)
create or replace function public.audit_trg_rental_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  bref text; items text; ref text := new.rental_ref;
  kind text := case when new.rental_type = 'Outside' then 'outside rental' else 'add-on rental' end;
begin
  if auth.uid() is null or not public.is_staff() then return null; end if;
  select bk.booking_ref into bref from public.booking bk where bk.booking_id = new.booking_id;
  select string_agg(e.name || ' x' || d.quantity, ', ' order by e.name) into items
    from public.rental_detail d join public.equipment e on e.equipment_id = d.equipment_id
   where d.rental_order_id = new.rental_order_id;

  if tg_op = 'INSERT' then
    perform public.audit_write('rental.created', 'Rentals',
      'Recorded ' || lower(coalesce(new.source, 'onsite')) || ' ' || kind || ' ' || ref || coalesce(' for booking ' || bref, ''),
      'rental', ref, bref, items, null, jsonb_strip_nulls(jsonb_build_object('status', new.status, 'source', new.source, 'type', new.rental_type)));
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'Approved' then
    perform public.audit_write('rental.approved', 'Rentals', 'Approved ' || kind || ' ' || ref || coalesce(' (' || items || ')', ''),
      'rental', ref, bref, items, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status));
  elsif new.status = 'Rejected' then
    perform public.audit_write('rental.rejected', 'Rentals',
      'Rejected ' || kind || ' ' || ref || coalesce('. Reason: ' || nullif(trim(coalesce(new.rejected_reason, '')), ''), ''),
      'rental', ref, bref, items, jsonb_build_object('status', old.status),
      jsonb_strip_nulls(jsonb_build_object('status', new.status, 'reason', new.rejected_reason)));
  elsif new.status = 'Cancelled' then
    if coalesce(new.cancelled_reason, '') not ilike 'No-show%' then      -- a no-show release is recorded from its rental_event line instead
      perform public.audit_write('rental.cancelled', 'Rentals', 'Cancelled ' || kind || ' ' || ref,
        'rental', ref, bref, items, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status));
    end if;
  elsif new.status = 'Active' then
    perform public.audit_write('rental.issued', 'Rentals', 'Issued equipment of ' || kind || ' ' || ref || coalesce(': ' || items, ''),
      'rental', ref, bref, items, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status, 'issued_at', new.issued_at));
  end if;                                   -- 'Returned' is recorded per item by audit_trg_rental_detail
  return null;
exception when others then
  raise warning 'audit_log: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

--    (b) rental held / released / arrived (only lines written by a staff member; 'System' and 'Customer' lines are not staff actions)
create or replace function public.audit_trg_rental_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare rref text; act text; cat text; items text;
begin
  if new.by_user_id is null or auth.uid() is null or not public.is_staff() then return null; end if;
  select o.rental_ref into rref from public.rental_order o where o.rental_order_id = new.rental_order_id;
  select string_agg(e.name || ' x' || d.quantity, ', ' order by e.name) into items
    from public.rental_detail d join public.equipment e on e.equipment_id = d.equipment_id
   where d.rental_order_id = new.rental_order_id;
  act := case when new.action = 'No-show' then 'noshow.rental_released'
              when new.action like 'Held % more min' then 'noshow.rental_held'
              when new.action = 'Arrived' then 'rental.checked_in'
              when new.action = 'Arrival undone' then 'rental.checkin_undone'
              else 'rental.event' end;
  cat := case when act like 'noshow.%' then 'Money overrides' else 'Rentals' end;
  perform public.audit_write(act, cat,
    case act when 'noshow.rental_released' then 'Released rental ' || coalesce(rref, '') || ' as a no-show'
             when 'noshow.rental_held' then 'Held rental ' || coalesce(rref, '') || ' longer (' || new.action || ')'
             when 'rental.checked_in' then 'Marked the customer of rental ' || coalesce(rref, '') || ' as arrived'
             when 'rental.checkin_undone' then 'Undid the arrival of rental ' || coalesce(rref, '')
             else new.action || ' on rental ' || coalesce(rref, '') end
      || coalesce('. ' || nullif(trim(coalesce(new.note, '')), ''), ''),
    'rental', rref, null, items, null, jsonb_strip_nulls(jsonb_build_object('event', new.action, 'note', new.note)));
  return null;
exception when others then
  raise warning 'audit_log: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;
drop trigger if exists trg_audit_rental_event on public.rental_event;
create trigger trg_audit_rental_event after insert on public.rental_event
  for each row execute function public.audit_trg_rental_event();

--    (c) the flag note / dismiss log (file 98) knows the new kind
create or replace function public.audit_trg_flag_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare rref text; act text; cust text; kind_label text;
begin
  if new.by_user_id is null or auth.uid() is null or not public.is_staff() then return null; end if;
  if new.incident_kind = 'late' then
    select ro.rental_ref into rref from public.rental_order ro where ro.rental_order_id = new.ref_id;
  elsif new.incident_kind = 'damage' then
    select ro.rental_ref into rref
      from public.damage_charge c join public.rental_order ro on ro.rental_order_id = c.rental_order_id
     where c.damage_charge_id = new.ref_id;
  elsif new.incident_kind = 'noshow' then
    select b.booking_ref into rref
      from public.booking_event e join public.booking b on b.booking_id = e.booking_id
     where e.event_id = new.ref_id;
  elsif new.incident_kind = 'rentalnoshow' then
    select ro.rental_ref into rref
      from public.rental_event e join public.rental_order ro on ro.rental_order_id = e.rental_order_id
     where e.event_id = new.ref_id;
  end if;
  kind_label := case new.incident_kind when 'rentalnoshow' then 'rental no-show' else new.incident_kind end;
  select nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), '') into cust
    from public.customer c where c.customer_id = new.customer_id;
  act := 'flag.' || regexp_replace(lower(trim(new.action)), '[^a-z0-9]+', '_', 'g');
  perform public.audit_write(act, 'Customers',
    case new.action when 'Note' then 'Added a note to the ' || kind_label || ' flag'
                    when 'Dismissed' then 'Dismissed the ' || kind_label || ' flag'
                    when 'Restored' then 'Counted the ' || kind_label || ' flag again'
                    else new.action || ' (' || kind_label || ' flag)' end
      || coalesce(' of ' || cust, '') || coalesce(' (' || rref || ')', '')
      || coalesce('. ' || nullif(trim(coalesce(new.note, '')), ''), ''),
    'flag', rref, null, cust, null, jsonb_strip_nulls(jsonb_build_object('kind', new.incident_kind, 'note', new.note)));
  return null;
exception when others then
  raise warning 'audit_log: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

--    (d) customer record (file 106): a no-show cancel is recorded from its rental_event line, not as an "add-on cancelled" line
create or replace function public.customer_record_trg_rental_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare by_ text := public.customer_record_actor();
begin
  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'Approved' then
    perform public.customer_record_rental(new.rental_order_id, 'approved', by_);
  elsif new.status = 'Rejected' then
    perform public.customer_record_rental(new.rental_order_id, 'rejected', by_);
  elsif new.status = 'Cancelled' then
    if coalesce(new.cancelled_reason, '') not ilike 'No-show%' then      -- a no-show release is recorded from its rental_event line instead
      perform public.customer_record_rental(new.rental_order_id, 'cancelled', by_);
    end if;
  elsif new.status = 'Active' then
    perform public.customer_record_rental(new.rental_order_id, 'issued', by_, now());
  end if;                                   -- 'Returned' is recorded per item by customer_record_trg_rental_detail
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

--    (e) customer record: arrival, undo, running late and no-show of an outside rental ('Held n more min' lines are staff decisions: skipped)
create or replace function public.customer_record_rental_event(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.rental_event; o public.rental_order; act text; cat text := 'Arrival'; descr text; by_ text;
begin
  select * into e from public.rental_event where event_id = p_id;
  if not found then return; end if;
  select * into o from public.rental_order where rental_order_id = e.rental_order_id;
  if not found then return; end if;
  by_ := case when e.action = 'Customer running late' then 'Customer' else coalesce(nullif(trim(coalesce(e.by_name, '')), ''), 'System') end;

  if e.action = 'Arrived' then
    act := 'arrival.rental_checked_in';
    descr := 'Arrived for outside rental ' || o.rental_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'Arrival undone' then
    act := 'arrival.rental_checkin_undone';
    descr := 'Arrival undone for outside rental ' || o.rental_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'Customer running late' then
    act := 'arrival.rental_running_late';
    descr := 'Told us they are running late for outside rental ' || o.rental_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'No-show' then
    act := 'rental.no_show'; cat := 'Problems';
    descr := 'No-show: outside rental ' || o.rental_ref || ' (pick-up ' || public.customer_record_range(o.pickup_date, o.return_date) || ') was released'
             || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  else
    return;
  end if;

  perform public.customer_record_write(o.customer_id, act, cat, descr, o.rental_ref, null, null, o.source, null, by_, null,
    jsonb_strip_nulls(jsonb_build_object('event', e.action, 'note', e.note)),
    jsonb_strip_nulls(jsonb_build_object('pickup_date', o.pickup_date, 'return_date', o.return_date, 'event', e.action, 'note', e.note)),
    'rev:' || p_id, e.at);
end $$;

create or replace function public.customer_record_trg_rental_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_rental_event(new.event_id);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;
drop trigger if exists trg_customer_record_rental_event on public.rental_event;
create trigger trg_customer_record_rental_event after insert on public.rental_event
  for each row execute function public.customer_record_trg_rental_event();

-- 10. start_due_sessions(): file 86 (which is file 78 + the balance rule) + the rental no-show release --------------------------------
create or replace function public.start_due_sessions() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; k integer;
begin
  -- confirmed studio sessions whose time has begun and that have no balance left to collect
  update public.booking set status = 'In Progress'
   where status = 'Approved' and start_at <= now() and end_at > now()
     and public.booking_balance_due(booking_id) <= 0.005;
  get diagnostics k = row_count; n := n + k;

  -- sessions that reached their end time are completed (not while an extension is waiting to be verified)
  -- NEW (86): and not while a balance is still owed (for example the extra hours of an extension): staff collect it with
  -- Mark completed, which saves the payment and then completes the session. Such a session stays In Progress, over time.
  update public.booking b set status = 'Completed'
   where b.status = 'In Progress' and b.end_at <= now()
     and not exists (select 1 from public.booking_extension x where x.booking_id = b.booking_id and x.status = 'Pending')
     and public.booking_balance_due(b.booking_id) <= 0.005;
  get diagnostics k = row_count; n := n + k;

  -- NEW: bookings that still owe a balance after the grace period are released (add-ons with them)
  begin
    n := n + public.release_no_show_bookings();
  exception when others then null;
  end;

  -- NEW (111): outside rentals that still owe a balance after the grace period are released (their equipment is free again)
  begin
    n := n + public.release_no_show_rentals();
  exception when others then null;
  end;

  -- outside rentals are NOT started here: staff issue them on the admin page (before photos + handover proof)

  -- add-ons follow their session (issued while it runs, returned when it is completed)
  perform public.sync_addon_orders(null);
  return n;
end $$;
revoke all on function public.start_due_sessions() from public, anon;
grant execute on function public.start_due_sessions() to authenticated;

-- 11. Catch-up now --------------------------------------------------------------------------------------------------------------------
select public.start_due_sessions();

-- end of 111_rental_no_show.sql