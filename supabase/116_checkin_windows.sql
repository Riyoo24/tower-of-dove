-- =====================================================================
-- 116_checkin_windows.sql  (safe to re-run; run after 115_reschedule_rules.sql)
-- Check-in rules, enforced in the database (the admin page also hides / greys out the buttons):
--   * Studio booking: Check in is only available from 8:00 AM to 10:00 PM (Manila time); the admin page
--     hides it outside them. There is no "too early" limit.
--   * Equipment (outside rental): Mark arrived follows the same rule: 8:00 AM to 10:00 PM only, hidden outside them, no "too early" limit.
--   * The arrival note in History reads like the Arrived column: "Arrived 18 hrs 8 min early" (hours and minutes from
--     60 minutes on, minutes only below that, "Arrived on time" within 2 minutes).
-- Replaces staff_check_in (file 87) and staff_check_in_rental (file 111). Nothing else changes.
-- =====================================================================

-- 1. One text for "how far from the scheduled time" (diff in minutes: positive = late, negative = early) ----------
create or replace function public.arrival_offset_note(p_diff integer) returns text
language sql immutable as $$
  select case
    when abs(p_diff) < 2 then 'Arrived on time'
    when abs(p_diff) < 60 then 'Arrived ' || abs(p_diff) || ' min ' || case when p_diff > 0 then 'late' else 'early' end
    else 'Arrived ' || (abs(p_diff) / 60) || case when abs(p_diff) / 60 = 1 then ' hr' else ' hrs' end
         || case when abs(p_diff) % 60 > 0 then ' ' || (abs(p_diff) % 60) || ' min' else '' end
         || ' ' || case when p_diff > 0 then 'late' else 'early' end
  end
$$;

-- 2. Studio booking: Check in (8:00 AM to 10:00 PM only) ------------------------------------------
create or replace function public.staff_check_in(p_booking_ref text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare b public.booking; t timestamptz := now(); diff integer; note text; h integer;
begin
  if not public.is_staff() then raise exception 'Only staff can check a customer in.' using errcode = '42501'; end if;
  select * into b from public.booking where booking_ref = upper(trim(p_booking_ref)) for update;
  if not found then raise exception 'Booking not found.' using errcode = 'P0001'; end if;
  if b.checked_in_at is not null then return b.checked_in_at; end if;   -- already checked in: keep the first time
  if b.status not in ('Approved', 'In Progress') then
    raise exception 'Only a confirmed or running booking can be checked in.' using errcode = 'P0001';
  end if;
  h := extract(hour from (t at time zone 'Asia/Manila'))::integer;
  if h < 8 or h >= 22 then
    raise exception 'Check-in is only available from 8:00 AM to 10:00 PM.' using errcode = 'P0001';
  end if;
  diff := round(extract(epoch from (t - b.start_at)) / 60.0);
  note := public.arrival_offset_note(diff);
  update public.booking
     set checked_in_at = t, checked_in_by = public.current_app_user_id(), checked_in_by_name = public.staff_display_name()
   where booking_id = b.booking_id;
  insert into public.booking_event (booking_id, action, note, by_user_id, by_name)
  values (b.booking_id, 'Checked in', note, public.current_app_user_id(), public.staff_display_name());
  return t;
end $$;
revoke all on function public.staff_check_in(text) from public, anon;
grant execute on function public.staff_check_in(text) to authenticated;

-- 3. Equipment (outside rental): Mark arrived (8:00 AM to 10:00 PM only) ---------------------------------------------
create or replace function public.staff_check_in_rental(p_rental_ref text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare o public.rental_order; t timestamptz := now(); diff integer; note text; h integer;
begin
  if not public.is_staff() then raise exception 'Only staff can check a customer in.' using errcode = '42501'; end if;
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) and rental_type = 'Outside' for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if o.checked_in_at is not null then return o.checked_in_at; end if;   -- already checked in: keep the first time
  if o.status not in ('Approved', 'Active') then
    raise exception 'Only a confirmed or issued rental can be marked as arrived.' using errcode = 'P0001';
  end if;
  h := extract(hour from (t at time zone 'Asia/Manila'))::integer;
  if h < 8 or h >= 22 then
    raise exception 'Arrival can only be marked from 8:00 AM to 10:00 PM.' using errcode = 'P0001';
  end if;
  diff := round(extract(epoch from (t - o.pickup_date)) / 60.0);
  note := public.arrival_offset_note(diff);
  update public.rental_order
     set checked_in_at = t, checked_in_by = public.current_app_user_id(), checked_in_by_name = public.staff_display_name()
   where rental_order_id = o.rental_order_id;
  insert into public.rental_event (rental_order_id, action, note, by_user_id, by_name)
  values (o.rental_order_id, 'Arrived', note, public.current_app_user_id(), public.staff_display_name());
  return t;
end $$;
revoke all on function public.staff_check_in_rental(text) from public, anon;
grant execute on function public.staff_check_in_rental(text) to authenticated;