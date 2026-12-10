-- =====================================================================
-- 117_handled_by.sql  (safe to re-run; run after 116_checkin_windows.sql)
-- "Handled by" on the customer's confirmed Booking Summary and Rental receipt.
--
-- WHAT IT DOES (nothing is changed in any table):
--   1. staff_display_name(user_id)  a small function that returns ONLY a staff member's name (customers may call it;
--                                   the older customer_record_staff() is not executable by customers).
--   2. v_booking_summary  = file 112 definition + handled_by (who approved the booking, else who verified its payment).
--   3. v_rental_lines     = file 112 definition + handled_by (who approved the rental, else who verified its payment).
--   4. v_dashboard_counts = file 112 definition (it reads v_rental_lines, so it is dropped and recreated with it).
--   Everything runs in one transaction: if a statement fails, nothing is applied.
-- Old bookings / rentals nobody approved (approved by the system) have no name, so no "Handled by" row is shown for them.
-- =====================================================================

begin;

-- 1. name only -----------------------------------------------------------------------------------------------------------
create or replace function public.staff_display_name(p_user_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''), u.username)
    from public.app_user u where u.user_id = p_user_id
$$;
revoke all on function public.staff_display_name(bigint) from public;
grant execute on function public.staff_display_name(bigint) to anon, authenticated;

drop view if exists public.v_dashboard_counts;
drop view if exists public.v_rental_lines;
drop view if exists public.v_booking_summary;

-- 2. v_booking_summary (file 112 + handled_by) ----------------------------------------------------------------------------
create view public.v_booking_summary with (security_invoker = true) as
select
  b.booking_id, b.booking_ref, b.status, b.source,
  b.studio_id, s.name as studio_name,
  b.customer_id, trim(c.first_name || ' ' || c.last_name) as customer_name, c.number as customer_number,
  (c.auth_user_id is null) as is_guest,
  b.start_at, b.end_at,
  extract(epoch from (b.end_at - b.start_at)) / 3600.0 as hours,
  b.actual_start_at, b.actual_end_at,
  b.hourly_rate_at_booking,
  round(b.hourly_rate_at_booking * extract(epoch from (b.end_at - b.start_at)) / 3600.0, 2) as total_amount,
  p.payment_id, p.method as payment_method, p.gcash_reference, p.status as payment_status,
  b.approved_by, b.created_at,
  b.rejected_reason,
  b.down_payment,
  p.payment_option,
  p.balance_paid_amount, p.balance_paid_at, p.balance_paid_method,
  public.booking_balance_due(b.booking_id) as balance_due,
  public.staff_display_name(coalesce(b.approved_by, p.verified_by)) as handled_by
from public.booking b
join public.studio s   on s.studio_id = b.studio_id
join public.customer c on c.customer_id = b.customer_id
left join lateral (
  select * from public.payment p where p.booking_id = b.booking_id order by p.payment_id desc limit 1
) p on true;
grant select on public.v_booking_summary to authenticated;

-- 3. v_rental_lines (file 112 + handled_by) -------------------------------------------------------------------------------
create view public.v_rental_lines with (security_invoker = true) as
select
  o.rental_order_id, o.rental_ref, o.rental_type, o.status, o.source,
  o.customer_id, trim(c.first_name || ' ' || c.last_name) as customer_name, c.number as customer_number,
  bk.booking_ref,
  d.rental_detail_id, d.equipment_id, e.name as equipment_name, d.quantity,
  d.unit_price_at_request, d.rental_hours, d.returned_at as line_returned_at,
  o.pickup_date, o.return_date,
  case when o.rental_type = 'Outside' then public.rental_due_at(o.pickup_date, o.return_date) else bk.end_at end as due_at,
  case
    when o.status = 'Active' and d.returned_at is null
         and now() > case when o.rental_type = 'Outside' then public.rental_due_at(o.pickup_date, o.return_date) else bk.end_at end
    then greatest(1,
      (now() at time zone 'Asia/Manila')::date
      - ((case when o.rental_type = 'Outside' then public.rental_due_at(o.pickup_date, o.return_date) else bk.end_at end) at time zone 'Asia/Manila')::date)
    else 0
  end as days_overdue,
  o.rejected_reason, o.issued_at, o.returned_at, o.created_at,
  d.late_fee, o.down_payment,
  case
    when o.status = 'Active' and d.returned_at is null
         and now() > case when o.rental_type = 'Outside' then public.rental_due_at(o.pickup_date, o.return_date) else bk.end_at end
    then greatest(1, ceil(extract(epoch from (now() - (case when o.rental_type = 'Outside' then public.rental_due_at(o.pickup_date, o.return_date) else bk.end_at end))) / 3600.0))::int
    else 0
  end as hours_overdue,
  pb.balance_paid_amount, pb.balance_paid_at,
  public.rental_balance_due(o.rental_order_id) as balance_due,
  d.before_photo_path,
  d.return_condition,
  d.return_description,
  d.after_photo_path,
  o.handover_photo_path,
  d.late_fee_paid_method,
  d.late_fee_reference,
  d.late_fee_paid_at,
  d.late_fee_tendered,
  d.late_fee_deferred,
  d.late_fee_pending_reference,
  d.late_fee_customer_paid_at,
  d.late_fee_reject_reason,
  -- NEW (117): the staff member who handled this order
  public.staff_display_name(coalesce(o.approved_by, pb.verified_by)) as handled_by
from public.rental_order o
join public.rental_detail d on d.rental_order_id = o.rental_order_id
join public.equipment e on e.equipment_id = d.equipment_id
join public.customer c on c.customer_id = o.customer_id
left join public.booking bk on bk.booking_id = o.booking_id
left join lateral (
  select p.balance_paid_amount, p.balance_paid_at, p.verified_by from public.payment p
   where p.rental_order_id = o.rental_order_id and p.status <> 'Rejected'
   order by p.payment_id desc limit 1
) pb on true;

grant select on public.v_rental_lines to authenticated;

-- 4. v_dashboard_counts (file 112) ----------------------------------------------------------------------------------------
create view public.v_dashboard_counts with (security_invoker = true) as
select
  (select count(*) from public.booking) as total_bookings,
  (select count(*) from public.booking where (start_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date
                                         and status not in ('Cancelled', 'Rejected')) as todays_bookings,
  (select count(*) from public.booking where status = 'Approved') as confirmed_bookings,
  (select count(*) from public.booking where status = 'Pending') as pending_bookings,
  (select count(*) from public.payment where status = 'Pending') as pending_payments,
  (select count(*) from public.rental_order where status = 'Pending') as rental_requests,
  (select count(*) from public.booking where status = 'In Progress') as active_sessions,
  (select count(distinct rental_order_id) from public.v_rental_lines where days_overdue > 0) as overdue_rentals;
grant select on public.v_dashboard_counts to authenticated;

commit;

-- CHECK AFTER RUNNING (must return both rows):
--   select table_name from information_schema.columns
--    where table_schema = 'public' and column_name = 'handled_by'
--      and table_name in ('v_booking_summary', 'v_rental_lines');
-- end of 117_handled_by.sql