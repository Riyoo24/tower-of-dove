-- 107_addon_block_ended_booking.sql  (safe to re-run)
-- An add-on can only be attached to a booking that is Pending / Approved (not yet over) or In Progress.
-- Completed, Cancelled, Rejected, or a booking whose end time has passed and never started: refused.
-- Staff are not blocked.
create or replace function public.guard_addon_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare bk public.booking;
begin
  if new.rental_type = 'Add-on' and new.booking_id is not null and not public.is_staff() then
    select * into bk from public.booking where booking_id = new.booking_id;
    if found and (bk.status not in ('Pending', 'Approved', 'In Progress')
                  or (bk.status <> 'In Progress' and bk.end_at <= now())) then
      raise exception 'This booking is already over, so equipment can''t be added to it.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_addon_booking on public.rental_order;
create trigger trg_addon_booking before insert on public.rental_order
  for each row execute function public.guard_addon_booking();