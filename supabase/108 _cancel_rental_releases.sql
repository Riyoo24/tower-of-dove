-- =====================================================================
-- 108  Cancel rental releases its equipment (same as cancel booking)
--   * A Pending / Approved rental can be cancelled by its owner (until the cut-off) or by staff (any time).
--   * Cancelled orders are not counted by equipment_in_use_between, so the slot / stock is free again at once.
--   * NEW: an open "choose a replacement" offer of that rental is closed, so the units it was holding are released too.
--   * Payments are NOT refunded (an unverified Pending payment is closed as Rejected).
-- Run once in the Supabase SQL Editor (after 107_addon_block_ended_booking.sql). Safe to re-run.
-- =====================================================================
create or replace function public.cancel_rental(p_rental_ref text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.rental_order; staff boolean := public.is_staff(); due timestamptz;
begin
  select * into o from public.rental_order where rental_ref = upper(trim(p_rental_ref)) for update;
  if not found then raise exception 'Rental not found.' using errcode = 'P0001'; end if;
  if not staff and o.customer_id is distinct from public.current_customer_id() then
    raise exception 'That is not your rental.' using errcode = '42501';
  end if;
  if o.status not in ('Pending', 'Approved') then
    raise exception 'A % rental cannot be cancelled.', o.status using errcode = 'P0001';
  end if;

  if o.rental_type = 'Outside' then
    due := o.pickup_date;
  else
    select b.start_at into due from public.booking b where b.booking_id = o.booking_id;
  end if;
  if not staff and due is not null and now() > due - make_interval(hours => public.change_cutoff_hours()) then
    raise exception 'Changes and cancellations close % hours before %.',
      public.change_cutoff_hours(),
      case when o.rental_type = 'Outside' then 'pick-up' else 'your session' end using errcode = 'P0001';
  end if;

  update public.rental_order set status = 'Cancelled' where rental_order_id = o.rental_order_id;
  -- an unpaid (still Pending) payment is closed; a verified payment is NOT refunded
  update public.payment set status = 'Rejected' where rental_order_id = o.rental_order_id and status = 'Pending';
  -- NEW: release the units held for an open replacement offer
  update public.rental_swap_offer
     set status = 'Cancelled', resolved_by = case when staff then 'staff' else 'customer' end, resolved_at = now(),
         note = 'The rental was cancelled.'
   where rental_order_id = o.rental_order_id and status = 'Open';
end $$;

revoke all on function public.cancel_rental(text, text) from public, anon;
grant execute on function public.cancel_rental(text, text) to authenticated;