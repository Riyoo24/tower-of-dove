-- =====================================================================
-- 115_reschedule_rules.sql  (safe to re-run; run after 94_qa_hardening.sql)
-- Two customer rules for rescheduling a studio booking (test cases TC-RES-01 and TC-RES-03):
--   1. A Pending booking (the GCash payment is not verified yet) cannot be rescheduled.
--        message: "Rescheduling is available once your payment is verified."
--   2. A booking can be rescheduled by the customer only ONCE (reschedule_count must still be 0).
--        message: "Reschedule limit reached (1 per booking). Contact the studio for further changes."
-- Staff are not limited by either rule (they move a booking for the customer, and the studio can
-- always make "further changes" for the customer).
--
-- WHAT IT DOES (no table or view is changed, so nothing that reads v_booking_summary can break):
--   1. reschedule_booking()          = file 94 definition + the two rules above (same signature).
--   2. my_booking_reschedule_counts() = NEW. The signed-in customer's bookings that were already
--                                       rescheduled, so My bookings can show the limit before the click.
-- The pages (js/customer/rescheduleRules.js) show the same two messages as a tooltip and a toast;
-- these checks make the database refuse the same thing if the page is bypassed.
-- No Edge Function change.
--
-- CHECK AFTER RUNNING:
--   select proname from pg_proc where proname in ('reschedule_booking', 'my_booking_reschedule_counts');   -- 2 rows
-- =====================================================================

-- 1. reschedule_booking (file 94 + the two rules) -----------------------------------------------------------------
create or replace function public.reschedule_booking(p_booking_ref text, p_start_at timestamptz, p_end_at timestamptz, p_token text default null)
returns void language plpgsql security definer set search_path = public as $$
declare b public.booking; staff boolean := public.is_staff();
begin
  select * into b from public.booking where booking_ref = upper(trim(p_booking_ref)) for update;
  if not found then raise exception 'Booking not found.' using errcode = 'P0001'; end if;
  if not staff and b.customer_id is distinct from public.current_customer_id() then
    raise exception 'That is not your booking.' using errcode = '42501';
  end if;
  if b.status not in ('Pending', 'Approved') then
    raise exception 'A % booking cannot be rescheduled.', b.status using errcode = 'P0001';
  end if;
  -- NEW (TC-RES-01): the down payment must be verified by staff first (Pending -> Approved)
  if not staff and b.status = 'Pending' then
    raise exception 'Rescheduling is available once your payment is verified.' using errcode = 'P0001';
  end if;
  if not staff and now() > b.start_at - make_interval(hours => public.change_cutoff_hours()) then
    raise exception 'Changes and cancellations close % hours before your session.',
      public.change_cutoff_hours() using errcode = 'P0001';
  end if;
  -- NEW (TC-RES-03): one reschedule per booking for the customer (staff can always move it)
  if not staff and b.reschedule_count >= 1 then
    raise exception 'Reschedule limit reached (1 per booking). Contact the studio for further changes.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.booking_extension e where e.booking_id = b.booking_id and e.status = 'Pending') then
    raise exception 'This booking has an extension request waiting for payment verification. Please wait until staff verify or reject it.' using errcode = 'P0001';
  end if;
  if p_start_at = b.start_at and p_end_at = b.end_at then
    raise exception 'That is your current time. Pick a different start time.' using errcode = 'P0001';
  end if;
  perform public.validate_slot(p_start_at, p_end_at, staff);

  perform pg_advisory_xact_lock(hashtextextended('studio:' || b.studio_id, 0));
  -- the customer's own hold (same token) does not count as "someone else"
  if public.slot_held_by_other(b.studio_id, p_start_at, p_end_at, p_token) then
    raise exception 'Those hours were just taken by another customer.' using errcode = 'P0001';
  end if;
  begin
    update public.booking
       set start_at = p_start_at, end_at = p_end_at, reschedule_count = reschedule_count + 1
     where booking_id = b.booking_id;
  exception when exclusion_violation then
    raise exception 'That time is no longer available. Please pick another slot.' using errcode = 'P0001';
  end;

  if p_token is not null then
    delete from public.slot_hold where token = p_token;
  end if;
end $$;
revoke all on function public.reschedule_booking(text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.reschedule_booking(text, timestamptz, timestamptz, text) to authenticated;

-- 2. my_booking_reschedule_counts: which of my bookings were already rescheduled ---------------------------------
--    Only bookings with a count above 0 are returned; a booking that is not listed has not been rescheduled.
create or replace function public.my_booking_reschedule_counts()
returns table (booking_ref text, reschedule_count integer)
language sql stable security definer set search_path = public as $$
  select b.booking_ref::text, b.reschedule_count::integer
    from public.booking b
   where b.customer_id = public.current_customer_id()
     and b.reschedule_count > 0;
$$;
revoke all on function public.my_booking_reschedule_counts() from public, anon;
grant execute on function public.my_booking_reschedule_counts() to authenticated;

-- end of 115_reschedule_rules.sql
