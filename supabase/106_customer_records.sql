-- =====================================================================
-- 106_customer_records.sql  (safe to re-run)
-- CUSTOMER RECORDS: everything customers did (booked, arrived, add-ons, payments, extensions, reschedules,
-- cancellations, no-shows, late and damage fees). Only the Owner can read it. Retention: 24 months.
--
--   * public.customer_record is APPEND-ONLY, like public.audit_log (file 98): no insert / update / delete privilege,
--     no such policy, and a trigger refuses changes even for the service role. Rows are written only by the database
--     (AFTER triggers on booking, rental_order, rental_detail, payment, booking_event, late_fee_log, damage_charge_log,
--     rental_item_swap, damage_block_override). No browser code writes rows.
--   * UNLIKE audit_log, the actor can be anyone: a signed-in customer, a guest, pg_cron or a staff member. It is stored
--     as text in handled_by: 'Customer' | the staff member's name | 'System'.
--   * customer_id has NO foreign key on purpose: the log outlives the customer. Name, account type, username and phone are
--     copied into the row at event time (username and phone live in details, so the table keeps the agreed columns).
--   * Every trigger is an AFTER trigger and FAILS OPEN: an error while writing a record becomes a WARNING and the
--     booking / payment / rental still goes through.
--   * Every row carries details.src, a key made from the source row (for example booking:12:booked). A unique index on it
--     makes the backfill and a re-run of this file safe: nothing is written twice.
--   * Nothing existing is changed: the audit log (98), its flag tod.audit_purge, audit_purge_old(), the per-booking History
--     and every existing function behave as before.
--
-- Run it in the Supabase SQL Editor AFTER 105_studio_room_details.sql (files 01 to 105 must already be applied).
-- Paste it as one script, or block by block in this order (BLOCK 1 to BLOCK 7). BLOCK 7 must be last.
-- It needs no Edge Function change and no frontend secret.
-- =====================================================================


-- =====================================================================
-- BLOCK 1. The table, its indexes, the append-only guard, and who may read it
-- =====================================================================
create table if not exists public.customer_record (
  record_id      bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),          -- shown in Asia/Manila by the dashboard
  customer_id    bigint not null,                             -- customer.customer_id. No foreign key on purpose: the log must outlive the customer.
  customer_name  text not null,                               -- name AT THE TIME of the event
  account_type   text not null,                               -- 'Registered' | 'Guest' AT THE TIME of the event
  action         text not null,                               -- machine code, e.g. payment.verified
  category       text not null,                               -- Booking | Arrival | Add-ons | Payments | Problems
  description    text not null,                               -- readable sentence
  entity_ref     text,                                        -- booking or rental reference (TOD-..., OUT-..., RA-...)
  related_ref    text,                                        -- e.g. the booking an add-on rental belongs to
  studio         text,                                        -- studio name at the time (null for outside rentals)
  source         text,                                        -- Online | Onsite
  amount         numeric(10,2),                               -- money of the event, as it was at that moment
  handled_by     text not null,                               -- 'Customer' | staff name | 'System'
  old_values     jsonb,                                       -- BEFORE (reschedule, extension, fee change)
  new_values     jsonb,                                       -- AFTER
  details        jsonb not null default '{}'::jsonb,          -- facts for the Details row: src, username, phone, rates, items, lead_hours ...
  constraint customer_record_category_chk check (category in ('Booking', 'Arrival', 'Add-ons', 'Payments', 'Problems')),
  constraint customer_record_account_chk  check (account_type in ('Registered', 'Guest')),
  constraint customer_record_source_chk   check (source is null or source in ('Online', 'Onsite'))
);

-- filters of the Customer Records tab: newest first, customer, event type
create index if not exists customer_record_created_idx  on public.customer_record (created_at desc, record_id desc);
create index if not exists customer_record_customer_idx on public.customer_record (customer_id, created_at desc);
create index if not exists customer_record_action_idx   on public.customer_record (action, created_at desc);

-- one row per source event: the backfill and the live triggers share this key, so nothing is recorded twice
create unique index if not exists customer_record_src_uq on public.customer_record ((details ->> 'src')) where (details ->> 'src') is not null;

-- the reference search box ("contains"): trigram indexes when the extension is available, plain indexes otherwise
do $$
begin
  begin
    create schema if not exists extensions;
    create extension if not exists pg_trgm with schema extensions;
    execute 'create index if not exists customer_record_ref_trgm_idx on public.customer_record using gin (entity_ref extensions.gin_trgm_ops)';
    execute 'create index if not exists customer_record_related_trgm_idx on public.customer_record using gin (related_ref extensions.gin_trgm_ops)';
  exception when others then
    raise notice 'pg_trgm not available (%): using plain indexes for the reference search.', sqlerrm;
    create index if not exists customer_record_ref_idx     on public.customer_record (entity_ref);
    create index if not exists customer_record_related_idx on public.customer_record (related_ref);
  end;
end $$;

-- Append-only guard: nobody changes or deletes a row, not even the service role or the table owner.
-- The ONLY exception is public.customer_record_purge_old() (retention, BLOCK 5), which switches ITS OWN transaction-local flag
-- on (tod.customer_record_purge). The audit flag tod.audit_purge does not open this table.
create or replace function public.customer_record_block_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('tod.customer_record_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'Customer records are append-only: rows cannot be changed or deleted.' using errcode = '42501';
end $$;

drop trigger if exists trg_customer_record_no_change   on public.customer_record;
drop trigger if exists trg_customer_record_no_truncate on public.customer_record;
create trigger trg_customer_record_no_change   before update or delete on public.customer_record for each row       execute function public.customer_record_block_change();
create trigger trg_customer_record_no_truncate before truncate         on public.customer_record for each statement execute function public.customer_record_block_change();

-- Who can do what: the Owner can SELECT (RLS with the existing is_owner() helper). Nobody can write through the API.
alter table public.customer_record enable row level security;
drop policy if exists customer_record_owner_select on public.customer_record;
create policy customer_record_owner_select on public.customer_record for select to authenticated using (public.is_owner());
-- deliberately NO insert / update / delete policy

revoke all on public.customer_record from public, anon, authenticated;
grant select on public.customer_record to authenticated;      -- RLS above lets only the Owner's rows through
do $$
begin
  execute format('revoke all on sequence %s from public, anon, authenticated', pg_get_serial_sequence('public.customer_record', 'record_id'));
end $$;


-- =====================================================================
-- BLOCK 2. Helpers and the one writer
--   Every customer_record_* function is locked away from the API in BLOCK 7 (otherwise anyone could call the writer).
-- =====================================================================
create or replace function public.customer_record_money(p numeric) returns text
language sql stable as $$ select 'PHP ' || to_char(coalesce(p, 0), 'FM999,999,990.00') $$;

create or replace function public.customer_record_when(p timestamptz) returns text
language sql stable as $$
  select case when p is null then '-'
              else to_char(p at time zone 'Asia/Manila', 'Dy Mon FMDD, YYYY, FMHH12:MI AM') end
$$;

create or replace function public.customer_record_range(p_start timestamptz, p_end timestamptz) returns text
language sql stable as $$
  select case
    when p_start is null or p_end is null then public.customer_record_when(coalesce(p_start, p_end))
    when (p_start at time zone 'Asia/Manila')::date = (p_end at time zone 'Asia/Manila')::date
      then public.customer_record_when(p_start) || ' to ' || to_char(p_end at time zone 'Asia/Manila', 'FMHH12:MI AM')
    else public.customer_record_when(p_start) || ' to ' || public.customer_record_when(p_end)
  end
$$;

-- staff member's display name from app_user.user_id (null when unknown)
create or replace function public.customer_record_staff(p_user_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''), u.username)
    from public.app_user u where u.user_id = p_user_id
$$;

-- Who is acting right now: the staff member's name, 'Customer' (signed-in customer or guest through the API), or 'System'
-- (pg_cron, the SQL editor, the service role).
create or replace function public.customer_record_actor() returns text
language plpgsql stable security definer set search_path = public as $$
declare nm text;
begin
  if auth.uid() is not null then
    select coalesce(nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''), u.username) into nm
      from public.app_user u where u.auth_user_id = auth.uid() and u.status = 'Active';
    return coalesce(nm, 'Customer');
  end if;
  if coalesce(auth.role(), '') = 'anon' then return 'Customer'; end if;
  return 'System';
exception when others then
  return 'System';
end $$;

-- THE writer. Name, account type, username and phone of the customer are copied into the row. A row older than the retention
-- window is not written (so a backfill never inserts what the nightly purge would delete). A repeated src is ignored.
create or replace function public.customer_record_write(
  p_customer bigint, p_action text, p_category text, p_description text,
  p_ref text, p_related text, p_studio text, p_source text, p_amount numeric, p_by text,
  p_old jsonb, p_new jsonb, p_details jsonb, p_src text, p_at timestamptz default null
) returns void
language plpgsql security definer set search_path = public as $$
declare nm text; ty text; un text; ph text;
begin
  if p_customer is null then return; end if;
  if coalesce(p_at, now()) < now() - interval '24 months' then return; end if;
  select nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''),
         case when c.auth_user_id is null then 'Guest' else 'Registered' end,
         c.username, c.number
    into nm, ty, un, ph
    from public.customer c where c.customer_id = p_customer;

  insert into public.customer_record
    (created_at, customer_id, customer_name, account_type, action, category, description, entity_ref, related_ref, studio, source,
     amount, handled_by, old_values, new_values, details)
  values
    (coalesce(p_at, now()), p_customer, coalesce(nm, 'Unknown customer'), coalesce(ty, 'Guest'), p_action, p_category,
     coalesce(nullif(trim(p_description), ''), p_action),
     nullif(trim(coalesce(p_ref, '')), ''), nullif(trim(coalesce(p_related, '')), ''), nullif(trim(coalesce(p_studio, '')), ''), p_source,
     p_amount, coalesce(nullif(trim(coalesce(p_by, '')), ''), 'System'), p_old, p_new,
     coalesce(p_details, '{}'::jsonb)
       || jsonb_strip_nulls(jsonb_build_object('src', p_src, 'username', case when ty = 'Registered' then un end,
                                               'phone', ph, 'phone_digits', nullif(public.digits(ph), ''))))
  on conflict ((details ->> 'src')) where (details ->> 'src') is not null do nothing;
exception when others then
  raise warning 'customer_record: could not record % (%)', p_action, sqlerrm;   -- fails open: the real action is never blocked
end $$;


-- =====================================================================
-- BLOCK 3. One function per kind of event. The live triggers (BLOCK 4) and the backfill (BLOCK 6) both call these,
--   so a record looks the same whether it was written live or rebuilt from history.
-- =====================================================================

-- ---- studio bookings: booked, approved, rejected, cancelled, started, completed, rescheduled, extended, walk-in check-in ----
create or replace function public.customer_record_booking(
  p_id bigint, p_kind text, p_by text, p_at timestamptz default null, p_x jsonb default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.booking; studio text; hrs numeric; total numeric; act text; cat text := 'Booking'; descr text; amt numeric;
  old_j jsonb; new_j jsonb; det jsonb; src text; at_ timestamptz := p_at; extra numeric; old_end timestamptz;
begin
  select * into b from public.booking where booking_id = p_id;
  if not found then return; end if;
  select s.name into studio from public.studio s where s.studio_id = b.studio_id;
  hrs   := round(extract(epoch from (b.end_at - b.start_at)) / 3600.0, 2);
  total := round(b.hourly_rate_at_booking * hrs, 2);
  det := jsonb_build_object('studio', studio, 'start_at', b.start_at, 'end_at', b.end_at, 'hours', hrs,
                            'hourly_rate', b.hourly_rate_at_booking, 'total', total)
         || (coalesce(p_x, '{}'::jsonb) - 'old_start_at' - 'old_end_at');

  if p_kind = 'booked' then
    act := 'booking.booked'; amt := total; at_ := b.created_at; src := 'booking:' || p_id || ':booked';
    descr := 'Booked ' || coalesce(studio, 'a studio') || ', ' || public.customer_record_range(b.start_at, b.end_at) || ' (' || b.booking_ref || ')';
    det := det || jsonb_build_object('booked_at', b.created_at, 'lead_hours', greatest(0, round(extract(epoch from (b.start_at - b.created_at)) / 3600.0, 1)));
  elsif p_kind = 'approved' then
    act := 'booking.approved'; src := 'booking:' || p_id || ':approved';
    descr := 'Booking ' || b.booking_ref || ' approved (' || coalesce(studio, 'studio') || ', ' || public.customer_record_range(b.start_at, b.end_at) || ')';
    new_j := jsonb_build_object('status', 'Approved');
  elsif p_kind = 'rejected' then
    act := 'booking.rejected'; src := 'booking:' || p_id || ':rejected';
    descr := 'Booking ' || b.booking_ref || ' rejected' || coalesce('. Reason: ' || nullif(trim(coalesce(b.rejected_reason, '')), ''), '');
    new_j := jsonb_strip_nulls(jsonb_build_object('status', 'Rejected', 'reason', b.rejected_reason));
  elsif p_kind = 'cancelled' then
    act := 'booking.cancelled'; src := 'booking:' || p_id || ':cancelled';
    descr := 'Booking ' || b.booking_ref || ' cancelled' || coalesce('. Reason: ' || nullif(trim(coalesce(b.cancelled_reason, '')), ''), '');
    new_j := jsonb_strip_nulls(jsonb_build_object('status', 'Cancelled', 'reason', b.cancelled_reason));
  elsif p_kind = 'started' then
    act := 'booking.started'; src := 'booking:' || p_id || ':started'; at_ := coalesce(p_at, b.actual_start_at);
    descr := 'Session started for booking ' || b.booking_ref || ' (' || coalesce(studio, 'studio') || ')';
    det := det || jsonb_strip_nulls(jsonb_build_object('actual_start_at', b.actual_start_at));
  elsif p_kind = 'completed' then
    act := 'booking.completed'; src := 'booking:' || p_id || ':completed'; at_ := coalesce(p_at, b.actual_end_at);
    descr := 'Session completed for booking ' || b.booking_ref || ' (' || coalesce(studio, 'studio') || ')';
    det := det || jsonb_strip_nulls(jsonb_build_object('actual_start_at', b.actual_start_at, 'actual_end_at', b.actual_end_at));
  elsif p_kind = 'rescheduled' then
    act := 'booking.rescheduled';
    src := 'booking:' || p_id || ':resched:' || b.reschedule_count || ':' || extract(epoch from b.start_at)::bigint || ':' || extract(epoch from b.end_at)::bigint;
    descr := 'Rescheduled booking ' || b.booking_ref || ' (' || coalesce(studio, 'studio') || ') from '
             || public.customer_record_range((p_x ->> 'old_start_at')::timestamptz, (p_x ->> 'old_end_at')::timestamptz)
             || ' to ' || public.customer_record_range(b.start_at, b.end_at);
    old_j := jsonb_build_object('start_at', p_x ->> 'old_start_at', 'end_at', p_x ->> 'old_end_at');
    new_j := jsonb_build_object('start_at', b.start_at, 'end_at', b.end_at);
  elsif p_kind = 'extended' then
    act := 'booking.extended'; old_end := (p_x ->> 'old_end_at')::timestamptz;
    extra := round(extract(epoch from (b.end_at - old_end)) / 3600.0, 2);
    amt := round(b.hourly_rate_at_booking * extra, 2);          -- the rate the booking was made at, snapshotted
    src := 'booking:' || p_id || ':ext:' || extract(epoch from b.end_at)::bigint;
    descr := 'Extended booking ' || b.booking_ref || ' (' || coalesce(studio, 'studio') || ') by '
             || case when extra = trunc(extra) then trunc(extra)::text else extra::text end || ' hr. New time: ' || public.customer_record_range(b.start_at, b.end_at);
    old_j := jsonb_build_object('end_at', old_end);
    new_j := jsonb_build_object('end_at', b.end_at, 'extra_hours', extra);
    det := det || jsonb_build_object('extra_hours', extra, 'extra_cost', amt);
  elsif p_kind = 'walkin' then
    act := 'arrival.checked_in'; cat := 'Arrival'; src := 'booking:' || p_id || ':walkin'; at_ := coalesce(p_at, b.checked_in_at);
    descr := 'Walk-in arrived and was checked in for booking ' || b.booking_ref;
    det := det || jsonb_strip_nulls(jsonb_build_object('checked_in_at', b.checked_in_at, 'note', 'Walk-in'));
  else
    return;
  end if;

  perform public.customer_record_write(b.customer_id, act, cat, descr, b.booking_ref, null, studio, b.source, amt, p_by, old_j, new_j, det, src, at_);
end $$;

-- ---- rentals (add-ons and outside rentals): requested, approved, rejected, cancelled, issued ----------------------------
create or replace function public.customer_record_rental(
  p_id bigint, p_kind text, p_by text, p_at timestamptz default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  o public.rental_order; bref text; studio text; items text; items_j jsonb; total numeric; word text; act text; descr text;
  amt numeric; new_j jsonb; det jsonb; src text; at_ timestamptz := p_at;
begin
  select * into o from public.rental_order where rental_order_id = p_id;
  if not found then return; end if;
  select bk.booking_ref, s.name into bref, studio
    from public.booking bk left join public.studio s on s.studio_id = bk.studio_id where bk.booking_id = o.booking_id;
  select string_agg(e.name || ' x' || d.quantity, ', ' order by e.name),
         jsonb_agg(jsonb_build_object('name', e.name, 'quantity', d.quantity, 'unit_price', d.unit_price_at_request, 'hours', d.rental_hours) order by e.name)
    into items, items_j
    from public.rental_detail d join public.equipment e on e.equipment_id = d.equipment_id
   where d.rental_order_id = o.rental_order_id;
  total := public.rental_order_total(o.rental_order_id);
  word  := case when o.rental_type = 'Outside' then 'outside rental' else 'add-on rental' end;
  det := jsonb_strip_nulls(jsonb_build_object('rental_type', o.rental_type, 'items', items_j, 'total', total,
           'pickup_date', o.pickup_date, 'return_date', o.return_date));

  if p_kind = 'requested' then
    act := 'addon.requested'; amt := total; at_ := o.created_at; src := 'order:' || p_id || ':requested';
    descr := 'Requested ' || word || ' ' || o.rental_ref || coalesce(': ' || items, '') || ' (' || public.customer_record_money(total) || ')'
             || coalesce(' for booking ' || bref, '')
             || case when o.rental_type = 'Outside' and o.pickup_date is not null
                     then '. Pickup ' || public.customer_record_when(o.pickup_date) || ', return ' || public.customer_record_when(o.return_date) else '' end;
  elsif p_kind = 'approved' then
    act := 'addon.approved'; src := 'order:' || p_id || ':approved'; new_j := jsonb_build_object('status', 'Approved');
    descr := 'Approved ' || word || ' ' || o.rental_ref || coalesce(' (' || items || ')', '');
  elsif p_kind = 'rejected' then
    act := 'addon.rejected'; src := 'order:' || p_id || ':rejected';
    new_j := jsonb_strip_nulls(jsonb_build_object('status', 'Rejected', 'reason', o.rejected_reason));
    descr := 'Rejected ' || word || ' ' || o.rental_ref || coalesce('. Reason: ' || nullif(trim(coalesce(o.rejected_reason, '')), ''), '');
  elsif p_kind = 'cancelled' then
    act := 'addon.cancelled'; src := 'order:' || p_id || ':cancelled'; new_j := jsonb_build_object('status', 'Cancelled');
    descr := 'Cancelled ' || word || ' ' || o.rental_ref || coalesce(' (' || items || ')', '');
  elsif p_kind = 'issued' then
    act := 'addon.issued'; src := 'order:' || p_id || ':issued'; at_ := coalesce(p_at, o.issued_at);
    new_j := jsonb_strip_nulls(jsonb_build_object('status', 'Active', 'issued_at', o.issued_at));
    descr := 'Equipment issued for ' || word || ' ' || o.rental_ref || coalesce(': ' || items, '');
  else
    return;
  end if;

  perform public.customer_record_write(o.customer_id, act, 'Add-ons', descr, o.rental_ref, bref, studio, o.source, amt, p_by, null, new_j, det, src, at_);
end $$;

-- ---- rentals: one record per item returned ----------------------------------------------------------------------------------
create or replace function public.customer_record_detail_returned(p_id bigint, p_by text, p_at timestamptz default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d public.rental_detail; v jsonb; o public.rental_order; bref text; studio text; nm text;
begin
  select * into d from public.rental_detail where rental_detail_id = p_id;
  if not found or d.returned_at is null then return; end if;
  v := to_jsonb(d);
  select * into o from public.rental_order where rental_order_id = d.rental_order_id;
  if not found then return; end if;
  select bk.booking_ref, s.name into bref, studio
    from public.booking bk left join public.studio s on s.studio_id = bk.studio_id where bk.booking_id = o.booking_id;
  select e.name into nm from public.equipment e where e.equipment_id = d.equipment_id;
  perform public.customer_record_write(o.customer_id, 'addon.returned', 'Add-ons',
    'Returned ' || coalesce(nm, 'an item') || ' x' || d.quantity || ' of ' || o.rental_ref
      || coalesce(' (condition: ' || nullif(v ->> 'return_condition', '') || ')', ''),
    o.rental_ref, bref, studio, o.source, null, p_by, null,
    jsonb_strip_nulls(jsonb_build_object('returned_at', d.returned_at, 'condition', v ->> 'return_condition')),
    jsonb_strip_nulls(jsonb_build_object('item', nm, 'quantity', d.quantity, 'unit_price', d.unit_price_at_request,
      'condition', v ->> 'return_condition', 'notes', nullif(v ->> 'return_description', ''), 'late_fee', v ->> 'late_fee')),
    'detail:' || p_id || ':returned', coalesce(p_at, d.returned_at));
end $$;

-- ---- rentals: item swapped (existing log table rental_item_swap, file 61) ---------------------------------------------------
create or replace function public.customer_record_swap(p_id bigint, p_by text)
returns void
language plpgsql security definer set search_path = public as $$
declare s public.rental_item_swap; o public.rental_order; bref text; studio text;
begin
  select * into s from public.rental_item_swap where swap_id = p_id;
  if not found then return; end if;
  select * into o from public.rental_order where rental_order_id = s.rental_order_id;
  if not found then return; end if;
  select bk.booking_ref, st.name into bref, studio
    from public.booking bk left join public.studio st on st.studio_id = bk.studio_id where bk.booking_id = o.booking_id;
  perform public.customer_record_write(o.customer_id, 'addon.swapped', 'Add-ons',
    'Swapped ' || s.old_name || ' for ' || s.new_name || ' (x' || s.quantity || ') on ' || s.rental_ref
      || coalesce('. Reason: ' || nullif(trim(coalesce(s.reason, '')), ''), ''),
    s.rental_ref, bref, studio, o.source, null, p_by,
    jsonb_build_object('item', s.old_name), jsonb_strip_nulls(jsonb_build_object('item', s.new_name, 'quantity', s.quantity, 'reason', s.reason)),
    jsonb_build_object('swap', s.old_name || ' -> ' || s.new_name, 'quantity', s.quantity),
    'swap:' || p_id, s.created_at);
end $$;

-- ---- payments: sent, recorded, verified, rejected, balance collected -----------------------------------------------------
-- p_kind: sent (customer sent a payment, Pending) | recorded (Verified on insert, at the counter) | verified | rejected | balance
-- p_amount is only used by 'balance' (the part collected now). Works for booking, extension and rental payments.
create or replace function public.customer_record_payment(
  p_id bigint, p_kind text, p_by text, p_at timestamptz default null, p_amount numeric default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  p public.payment; v jsonb; cust bigint; ref text; rel text; studio text; srce text; pstatus text; what text;
  act text; descr text; amt numeric; refx text := ''; at_ timestamptz := p_at; m text; det jsonb; old_j jsonb; new_j jsonb; src text;
begin
  select * into p from public.payment where payment_id = p_id;
  if not found then return; end if;
  v := to_jsonb(p);

  if p.booking_id is not null then
    select b.customer_id, b.booking_ref, null::text, s.name, b.source, b.status into cust, ref, rel, studio, srce, pstatus
      from public.booking b left join public.studio s on s.studio_id = b.studio_id where b.booking_id = p.booking_id;
    what := 'booking payment';
  elsif nullif(v ->> 'extension_id', '') is not null then
    select b.customer_id, b.booking_ref, null::text, s.name, b.source, b.status into cust, ref, rel, studio, srce, pstatus
      from public.booking_extension x join public.booking b on b.booking_id = x.booking_id
      left join public.studio s on s.studio_id = b.studio_id where x.extension_id = (v ->> 'extension_id')::bigint;
    what := 'extension payment';
  else
    select o.customer_id, o.rental_ref, bk.booking_ref, s.name, o.source, o.status into cust, ref, rel, studio, srce, pstatus
      from public.rental_order o left join public.booking bk on bk.booking_id = o.booking_id
      left join public.studio s on s.studio_id = bk.studio_id where o.rental_order_id = p.rental_order_id;
    what := 'rental payment';
  end if;
  if cust is null then return; end if;

  m := case when p_kind = 'balance' then coalesce(v ->> 'balance_paid_method', p.method) else p.method end;
  if m = 'GCash' and p_kind = 'balance' and nullif(v ->> 'balance_paid_reference', '') is not null then
    refx := ' (GCash ref ' || (v ->> 'balance_paid_reference') || ')';
  elsif m = 'GCash' and p_kind <> 'balance' and p.gcash_reference is not null then
    refx := ' (GCash ref ' || p.gcash_reference || ')';
  elsif m = 'Cash' and p_kind = 'balance' and nullif(v ->> 'balance_tendered', '') is not null then
    refx := ' (cash received ' || public.customer_record_money((v ->> 'balance_tendered')::numeric) || ')';
  elsif m = 'Cash' and p_kind <> 'balance' and nullif(v ->> 'cash_tendered', '') is not null then
    refx := ' (cash received ' || public.customer_record_money((v ->> 'cash_tendered')::numeric) || ')';
  end if;

  amt := case when p_kind = 'balance' then p_amount else p.amount end;
  det := jsonb_strip_nulls(jsonb_build_object('method', m, 'payment_for', what, 'payment_option', v ->> 'payment_option',
           'gcash_reference', case when p_kind = 'balance' then v ->> 'balance_paid_reference' else p.gcash_reference end,
           'cash_tendered', case when p_kind = 'balance' then v ->> 'balance_tendered' else v ->> 'cash_tendered' end,
           'amount', amt, 'payment_total', p.amount));

  if p_kind = 'sent' then
    act := 'payment.sent'; at_ := coalesce(p_at, p.created_at); src := 'payment:' || p_id || ':sent';
    descr := 'Sent ' || m || ' ' || what || ' of ' || public.customer_record_money(amt) || refx || ' for ' || ref || ', waiting for verification';
    new_j := jsonb_build_object('status', 'Pending');
  elsif p_kind = 'recorded' then
    act := 'payment.recorded'; at_ := coalesce(p_at, p.created_at); src := 'payment:' || p_id || ':recorded';
    descr := 'Paid ' || public.customer_record_money(amt) || ' by ' || m || ' (' || what || ')' || refx || ' for ' || ref;
    new_j := jsonb_build_object('status', 'Verified');
  elsif p_kind = 'verified' then
    act := 'payment.verified'; src := 'payment:' || p_id || ':verified';
    descr := 'Payment verified: ' || m || ' ' || what || ' of ' || public.customer_record_money(amt) || refx || ' for ' || ref;
    old_j := jsonb_build_object('status', 'Pending'); new_j := jsonb_build_object('status', 'Verified');
  elsif p_kind = 'rejected' then
    act := 'payment.rejected'; src := 'payment:' || p_id || ':rejected';
    descr := case when pstatus = 'Cancelled'
                  then 'Pending ' || m || ' ' || what || ' of ' || public.customer_record_money(amt) || ' closed because ' || ref || ' was cancelled'
                  else 'Payment rejected: ' || m || ' ' || what || ' of ' || public.customer_record_money(amt) || refx || ' for ' || ref end;
    old_j := jsonb_build_object('status', 'Pending'); new_j := jsonb_build_object('status', 'Rejected');
  elsif p_kind = 'balance' then
    act := 'payment.balance_collected'; at_ := coalesce(p_at, p.balance_paid_at);
    src := 'payment:' || p_id || ':balance:' || p.balance_paid_amount::text;
    descr := 'Balance of ' || public.customer_record_money(amt) || ' collected by ' || coalesce(m, 'payment') || refx || ' for ' || ref;
    det := det || jsonb_build_object('balance_paid_total', p.balance_paid_amount);
  else
    return;
  end if;

  perform public.customer_record_write(cust, act, 'Payments', descr, ref, rel, studio, srce, amt, p_by, old_j, new_j, det, src, at_);
end $$;

-- ---- no-show, check-in, running late (existing log table booking_event, file 78 and 87) ------------------------------------
-- 'Held n more min' lines are staff decisions, not customer activity: skipped here (the Audit Trail has them).
create or replace function public.customer_record_booking_event(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.booking_event; b public.booking; studio text; act text; cat text := 'Arrival'; descr text; by_ text; amt numeric;
begin
  select * into e from public.booking_event where event_id = p_id;
  if not found then return; end if;
  select * into b from public.booking where booking_id = e.booking_id;
  if not found then return; end if;
  select s.name into studio from public.studio s where s.studio_id = b.studio_id;
  by_ := case when e.action = 'Customer running late' then 'Customer' else coalesce(nullif(trim(coalesce(e.by_name, '')), ''), 'System') end;

  if e.action = 'Checked in' then
    act := 'arrival.checked_in';
    descr := 'Checked in for booking ' || b.booking_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'Check-in undone' then
    act := 'arrival.checkin_undone';
    descr := 'Check-in undone for booking ' || b.booking_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'Customer running late' then
    act := 'arrival.running_late';
    descr := 'Told us they are running late for booking ' || b.booking_ref || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  elsif e.action = 'No-show' then
    act := 'booking.no_show'; cat := 'Problems';
    descr := 'No-show: booking ' || b.booking_ref || ' (' || coalesce(studio, 'studio') || ', ' || public.customer_record_range(b.start_at, b.end_at) || ') was released'
             || coalesce('. ' || nullif(trim(coalesce(e.note, '')), ''), '');
  else
    return;
  end if;

  perform public.customer_record_write(b.customer_id, act, cat, descr, b.booking_ref, null, studio, b.source, amt, by_, null,
    jsonb_strip_nulls(jsonb_build_object('event', e.action, 'note', e.note)),
    jsonb_strip_nulls(jsonb_build_object('studio', studio, 'start_at', b.start_at, 'end_at', b.end_at, 'event', e.action, 'note', e.note)),
    'bev:' || p_id, e.at);
end $$;

-- ---- late fee: charged, paid, payment sent / rejected, waived (existing log table late_fee_log, file 83) ----------------
create or replace function public.customer_record_late_fee(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.late_fee_log; o public.rental_order; bref text; studio text; by_ text; descr text; act text; cat text; det jsonb;
begin
  select * into l from public.late_fee_log where log_id = p_id;
  if not found then return; end if;
  select * into o from public.rental_order where rental_order_id = l.rental_order_id;
  if not found then return; end if;
  select bk.booking_ref, s.name into bref, studio
    from public.booking bk left join public.studio s on s.studio_id = bk.studio_id where bk.booking_id = o.booking_id;
  by_ := case when l.by_customer then 'Customer' else coalesce(public.customer_record_staff(l.by_user_id), 'System') end;
  det := jsonb_strip_nulls(jsonb_build_object('fee', 'Late fee', 'amount', l.amount, 'status', l.new_status, 'note', l.note));

  if l.action = 'Left unpaid' then
    act := 'fee.late'; cat := 'Problems';
    descr := 'Late fee of ' || public.customer_record_money(l.amount) || ' on ' || l.rental_ref || ', left unpaid at the return';
  elsif l.action = 'Collected' then
    -- paid at the return with no earlier "Left unpaid" line: the fee itself is recorded too, so it counts as one incident
    if not exists (select 1 from public.late_fee_log x where x.rental_order_id = l.rental_order_id and x.action = 'Left unpaid' and x.log_id < l.log_id) then
      perform public.customer_record_write(o.customer_id, 'fee.late', 'Problems',
        'Late fee of ' || public.customer_record_money(l.amount) || ' on ' || l.rental_ref || ', paid at the return',
        l.rental_ref, bref, studio, o.source, l.amount, by_, null, null, det, 'lfl:' || p_id || ':fee', l.created_at);
    end if;
    act := 'fee.late_paid'; cat := 'Payments';
    descr := 'Late fee of ' || public.customer_record_money(l.amount) || ' on ' || l.rental_ref || ' paid' || coalesce('. ' || nullif(trim(coalesce(l.note, '')), ''), '');
  elsif l.action = 'Payment sent' then
    act := 'payment.sent'; cat := 'Payments';
    descr := 'Sent payment of ' || public.customer_record_money(l.amount) || ' for the late fee on ' || l.rental_ref || ', waiting for verification';
  elsif l.action = 'Payment rejected' then
    act := 'payment.rejected'; cat := 'Payments';
    descr := 'Payment rejected for the late fee on ' || l.rental_ref || coalesce('. ' || nullif(trim(coalesce(l.note, '')), ''), '');
  elsif l.action = 'Waived' then
    act := 'fee.waived'; cat := 'Problems';
    descr := 'Late fee of ' || public.customer_record_money(l.amount) || ' on ' || l.rental_ref || ' waived' || coalesce('. ' || nullif(trim(coalesce(l.note, '')), ''), '');
  else
    return;
  end if;

  perform public.customer_record_write(o.customer_id, act, cat, descr, l.rental_ref, bref, studio, o.source, l.amount, by_,
    jsonb_strip_nulls(jsonb_build_object('status', l.old_status)), jsonb_strip_nulls(jsonb_build_object('status', l.new_status, 'amount', l.amount)),
    det, 'lfl:' || p_id, l.created_at);
end $$;

-- ---- damage fee: charged, changed, paid, payment sent / rejected, waived (existing log table damage_charge_log, file 58) ----
create or replace function public.customer_record_damage(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.damage_charge_log; c public.damage_charge; o public.rental_order; bref text; studio text; nm text; by_ text;
  descr text; act text; cat text; amt numeric; det jsonb; cond text;
begin
  select * into g from public.damage_charge_log where log_id = p_id;
  if not found then return; end if;
  select * into c from public.damage_charge where damage_charge_id = g.damage_charge_id;
  if not found then return; end if;
  select * into o from public.rental_order where rental_order_id = c.rental_order_id;
  if not found then return; end if;
  select bk.booking_ref, s.name into bref, studio
    from public.booking bk left join public.studio s on s.studio_id = bk.studio_id where bk.booking_id = o.booking_id;
  select e.name into nm
    from public.rental_detail d join public.equipment e on e.equipment_id = d.equipment_id where d.rental_detail_id = c.rental_detail_id;
  by_  := case when g.by_customer then 'Customer' else coalesce(public.customer_record_staff(g.by_user_id), 'System') end;
  amt  := coalesce(g.new_amount, c.amount);
  cond := c.condition;
  det  := jsonb_strip_nulls(jsonb_build_object('fee', 'Damage fee', 'item', nm, 'condition', cond, 'amount', amt, 'reason', c.reason, 'note', g.note));

  if g.action = 'Recorded' then
    act := 'fee.damage'; cat := 'Problems';
    descr := 'Damage fee of ' || public.customer_record_money(amt) || ' for ' || coalesce(nm, 'an item') || ' on ' || o.rental_ref
             || coalesce(' (' || nullif(cond, '') || ')', '') || coalesce('. ' || nullif(trim(coalesce(c.reason, '')), ''), '');
  elsif g.action = 'Amount changed' then
    act := 'fee.adjusted'; cat := 'Problems';
    descr := 'Damage fee for ' || coalesce(nm, 'an item') || ' on ' || o.rental_ref || ' changed from ' || public.customer_record_money(g.old_amount)
             || ' to ' || public.customer_record_money(g.new_amount) || coalesce('. ' || nullif(trim(coalesce(g.note, '')), ''), '');
  elsif g.action = 'Collected' then
    act := 'fee.damage_paid'; cat := 'Payments';
    descr := 'Damage fee of ' || public.customer_record_money(amt) || ' for ' || coalesce(nm, 'an item') || ' on ' || o.rental_ref || ' paid'
             || coalesce(' by ' || c.paid_method, '');
  elsif g.action = 'Payment sent' then
    act := 'payment.sent'; cat := 'Payments';
    descr := 'Sent payment of ' || public.customer_record_money(amt) || ' for the damage fee on ' || o.rental_ref || ', waiting for verification';
  elsif g.action = 'Payment rejected' then
    act := 'payment.rejected'; cat := 'Payments';
    descr := 'Payment rejected for the damage fee on ' || o.rental_ref || coalesce('. ' || nullif(trim(coalesce(g.note, '')), ''), '');
  elsif g.action = 'Waived' then
    if coalesce(g.old_amount, 0) <= 0 then return; end if;      -- "Waived" with no earlier amount = no damage found, not a waiver
    act := 'fee.waived'; cat := 'Problems'; amt := g.old_amount;
    descr := 'Damage fee of ' || public.customer_record_money(g.old_amount) || ' for ' || coalesce(nm, 'an item') || ' on ' || o.rental_ref || ' waived'
             || coalesce('. ' || nullif(trim(coalesce(g.note, '')), ''), '');
  else
    return;
  end if;

  perform public.customer_record_write(o.customer_id, act, cat, descr, o.rental_ref, bref, studio, o.source, amt, by_,
    jsonb_strip_nulls(jsonb_build_object('amount', g.old_amount, 'status', g.old_status)),
    jsonb_strip_nulls(jsonb_build_object('amount', g.new_amount, 'status', g.new_status)),
    det, 'dcl:' || p_id, g.created_at);
end $$;

-- ---- fee deferred by the Owner (damage_block_override, file 64). 'waive' is skipped: damage / late fee logs already record it. ----
create or replace function public.customer_record_override(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare x public.damage_block_override; o public.rental_order; bref text; srce text;
begin
  select * into x from public.damage_block_override where override_id = p_id;
  if not found or x.kind <> 'defer' then return; end if;
  select * into o from public.rental_order where rental_order_id = x.rental_order_id;
  if found then
    srce := o.source;
    select bk.booking_ref into bref from public.booking bk where bk.booking_id = o.booking_id;
  end if;
  perform public.customer_record_write(x.customer_id, 'fee.deferred', 'Problems',
    'Unpaid fees' || coalesce(' of ' || x.rental_ref, '') || ' deferred until ' || public.customer_record_when(x.until_at)
      || coalesce('. Reason: ' || nullif(trim(coalesce(x.reason, '')), ''), ''),
    x.rental_ref, bref, null, srce, x.amount, coalesce(nullif(trim(coalesce(x.by_name, '')), ''), public.customer_record_staff(x.by_user_id), 'System'),
    null, jsonb_strip_nulls(jsonb_build_object('until_at', x.until_at, 'amount', x.amount)),
    jsonb_strip_nulls(jsonb_build_object('fee', 'Deferred fees', 'until_at', x.until_at, 'reason', x.reason)),
    'dbo:' || p_id || ':defer', x.created_at);
end $$;


-- =====================================================================
-- BLOCK 4. Trigger functions and the triggers. All AFTER triggers, all fail open.
--   A table that does not exist yet (its migration was not run) is skipped with a notice.
-- =====================================================================
create or replace function public.customer_record_trg_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  by_ text := public.customer_record_actor(); hrs numeric;
begin
  if tg_op = 'INSERT' then
    perform public.customer_record_booking(new.booking_id, 'booked',
      case when new.source = 'Online' then 'Customer' else coalesce(public.customer_record_staff(new.created_by), by_) end);
    if new.checked_in_at is not null then        -- walk-in checked in by file 87 when the booking is created
      perform public.customer_record_booking(new.booking_id, 'walkin', by_);
    end if;
    return null;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'Approved' then
      perform public.customer_record_booking(new.booking_id, 'approved', by_);
    elsif new.status = 'Rejected' then
      perform public.customer_record_booking(new.booking_id, 'rejected', by_);
    elsif new.status = 'Cancelled' then
      if coalesce(new.cancelled_reason, '') not ilike 'No-show%' then      -- a no-show release is recorded from its booking_event line instead
        perform public.customer_record_booking(new.booking_id, 'cancelled', by_);
      end if;
    elsif new.status = 'In Progress' then
      perform public.customer_record_booking(new.booking_id, 'started', by_, now());
    elsif new.status = 'Completed' then
      perform public.customer_record_booking(new.booking_id, 'completed', by_, now());
    end if;
  end if;

  -- schedule changes: a new start = rescheduled, only a later end = extended
  if new.start_at is distinct from old.start_at then
    perform public.customer_record_booking(new.booking_id, 'rescheduled', by_, null, jsonb_build_object('old_start_at', old.start_at, 'old_end_at', old.end_at));
  elsif new.end_at is distinct from old.end_at then
    hrs := round(extract(epoch from (new.end_at - old.end_at)) / 3600.0, 2);
    if hrs > 0 then
      perform public.customer_record_booking(new.booking_id, 'extended', by_, null, jsonb_build_object('old_end_at', old.end_at));
    else
      perform public.customer_record_booking(new.booking_id, 'rescheduled', by_, null, jsonb_build_object('old_start_at', old.start_at, 'old_end_at', old.end_at));
    end if;
  end if;
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

-- rental order: status changes (requested is recorded by the deferred trigger below)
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
    perform public.customer_record_rental(new.rental_order_id, 'cancelled', by_);
  elsif new.status = 'Active' then
    perform public.customer_record_rental(new.rental_order_id, 'issued', by_, now());
  end if;                                   -- 'Returned' is recorded per item by customer_record_trg_rental_detail
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

-- rental order: "requested". DEFERRED to the end of the transaction on purpose: the order row is inserted first and its
-- equipment lines (rental_detail) after it, so only at COMMIT are the items and the total known.
create or replace function public.customer_record_trg_rental_new() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_rental(new.rental_order_id, 'requested',
    case when new.source = 'Online' then 'Customer' else coalesce(public.customer_record_staff(new.created_by), public.customer_record_actor()) end);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_rental_detail() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.returned_at is not null or new.returned_at is null then return null; end if;
  perform public.customer_record_detail_returned(new.rental_detail_id, public.customer_record_actor());
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_swap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_swap(new.swap_id, public.customer_record_actor());
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

-- payments: sent (Pending), recorded (Verified on insert), verified, rejected
create or replace function public.customer_record_trg_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_op = 'INSERT' then
    k := case new.status when 'Pending' then 'sent' when 'Verified' then 'recorded' else null end;
  else
    if new.status is not distinct from old.status then return null; end if;
    k := case new.status when 'Verified' then 'verified' when 'Rejected' then 'rejected' else null end;
  end if;
  if k is null then return null; end if;
  perform public.customer_record_payment(new.payment_id, k, public.customer_record_actor());
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

-- payments: balance collected. DEFERRED to the end of the transaction on purpose (same reason as audit_trg_payment_balance):
-- staff_collect_balance_proof() records the amount first and saves the GCash reference / cash tendered in a second UPDATE.
create or replace function public.customer_record_trg_payment_balance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_payment(new.payment_id, 'balance', public.customer_record_actor(), null,
                                         new.balance_paid_amount - old.balance_paid_amount);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_booking_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_booking_event(new.event_id);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_late_fee_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_late_fee(new.log_id);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_damage_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_damage(new.log_id);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

create or replace function public.customer_record_trg_override() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_record_override(new.override_id);
  return null;
exception when others then
  raise warning 'customer_record: trigger % failed: %', tg_name, sqlerrm;
  return null;
end $$;

do $$
declare r record;
begin
  for r in
    select * from (values
      ('booking',              'trg_customer_record_booking',      'after insert or update',      'customer_record_trg_booking'),
      ('rental_order',         'trg_customer_record_rental_order', 'after update',                'customer_record_trg_rental_order'),
      ('rental_detail',        'trg_customer_record_rental_detail','after update of returned_at', 'customer_record_trg_rental_detail'),
      ('rental_item_swap',     'trg_customer_record_swap',         'after insert',                'customer_record_trg_swap'),
      ('payment',              'trg_customer_record_payment',      'after insert or update',      'customer_record_trg_payment'),
      ('booking_event',        'trg_customer_record_booking_event','after insert',                'customer_record_trg_booking_event'),
      ('late_fee_log',         'trg_customer_record_late_fee_log', 'after insert',                'customer_record_trg_late_fee_log'),
      ('damage_charge_log',    'trg_customer_record_damage_log',   'after insert',                'customer_record_trg_damage_log'),
      ('damage_block_override','trg_customer_record_override',     'after insert',                'customer_record_trg_override')
    ) as t(tbl, trg, ev, fn)
  loop
    if to_regclass('public.' || r.tbl) is null then
      raise notice 'Skipped the customer record trigger on public.% (table not found). Run its migration, then run this file again.', r.tbl;
      continue;
    end if;
    execute format('drop trigger if exists %I on public.%I', r.trg, r.tbl);
    execute format('create trigger %I %s on public.%I for each row execute function public.%I()', r.trg, r.ev, r.tbl, r.fn);
  end loop;
end $$;

-- deferred to commit: a new rental order (items known), balance collected (reference / cash tendered known)
drop trigger if exists trg_customer_record_rental_new on public.rental_order;
create constraint trigger trg_customer_record_rental_new
  after insert on public.rental_order
  deferrable initially deferred
  for each row
  execute function public.customer_record_trg_rental_new();

drop trigger if exists trg_customer_record_payment_balance on public.payment;
create constraint trigger trg_customer_record_payment_balance
  after update of balance_paid_amount on public.payment
  deferrable initially deferred
  for each row
  when (new.balance_paid_amount > old.balance_paid_amount)
  execute function public.customer_record_trg_payment_balance();


-- =====================================================================
-- BLOCK 5. Retention: delete records older than 24 months, every night (pg_cron). Its own function, its own flag.
-- =====================================================================
create or replace function public.customer_record_purge_old(p_months integer default 24) returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if p_months is null or p_months < 1 then
    raise exception 'Keep at least 1 month of customer records.' using errcode = '22023';
  end if;
  perform set_config('tod.customer_record_purge', 'on', true);      -- lets customer_record_block_change() allow THIS delete only (transaction-local)
  delete from public.customer_record where created_at < now() - make_interval(months => p_months);
  get diagnostics n = row_count;
  perform set_config('tod.customer_record_purge', 'off', true);
  return n;
end $$;

-- 03:40 Manila time = 19:40 UTC. If pg_cron cannot be enabled the job is skipped with a notice (see "Dashboard steps").
do $$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice 'pg_cron could not be enabled (%). Enable it under Database > Extensions, then run BLOCK 5 again.', sqlerrm;
  end;
  begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'tod-customer-record-purge';      -- replace an older copy
    perform cron.schedule('tod-customer-record-purge', '40 19 * * *', 'select public.customer_record_purge_old(24)');
  exception when others then
    raise notice 'The retention job was not scheduled (%). You can run  select public.customer_record_purge_old(24);  by hand now and then.', sqlerrm;
  end;
end $$;


-- =====================================================================
-- BLOCK 6. Backfill existing history (safe to re-run: every record has a src key, a repeated key is ignored).
--   Rebuilt from: booking, rental_order, rental_detail, payment, booking_event, late_fee_log, damage_charge_log
--   (+ rental_item_swap and damage_block_override). Only events whose time was stored are rebuilt exactly. Three are estimated and
--   marked details.time_estimated = true: rejected and cancelled (time = last update of the booking / order) and booking approved
--   (time = when its payment was verified). Reschedules, staff extensions and holds left no timestamp, so they exist from now on only.
--   Who did an old action is not always stored: those rows say 'Not recorded' in handled_by.
-- =====================================================================
do $$
declare
  r record; by_ text; est jsonb := '{"time_estimated": true}'::jsonb; n_before bigint; n_after bigint; at_ timestamptz;
begin
  select count(*) into n_before from public.customer_record;

  -- ---- bookings ----
  for r in select b.* from public.booking b where b.created_at >= now() - interval '24 months' or b.updated_at >= now() - interval '24 months' order by b.booking_id loop
    begin
      perform public.customer_record_booking(r.booking_id, 'booked',
        case when r.source = 'Online' then 'Customer' else coalesce(public.customer_record_staff(r.created_by), 'Not recorded') end);
      if r.source = 'Online' and r.status in ('Approved', 'In Progress', 'Completed') then
        select min(p.verified_at) into at_ from public.payment p where p.booking_id = r.booking_id and p.status = 'Verified';
        if at_ is not null then
          perform public.customer_record_booking(r.booking_id, 'approved', coalesce(public.customer_record_staff(r.approved_by), 'Not recorded'), at_, est);
        end if;
      end if;
      if r.status = 'Rejected' then
        perform public.customer_record_booking(r.booking_id, 'rejected', coalesce(public.customer_record_staff(r.approved_by), 'Not recorded'), r.updated_at, est);
      elsif r.status = 'Cancelled' and coalesce(r.cancelled_reason, '') not ilike 'No-show%' then
        perform public.customer_record_booking(r.booking_id, 'cancelled', 'Not recorded', r.updated_at, est);
      end if;
      if r.actual_start_at is not null and r.status in ('In Progress', 'Completed') then
        perform public.customer_record_booking(r.booking_id, 'started', 'Not recorded', r.actual_start_at);
      end if;
      if r.status = 'Completed' and r.actual_end_at is not null then
        perform public.customer_record_booking(r.booking_id, 'completed', 'Not recorded', r.actual_end_at);
      end if;
      if r.checked_in_at is not null and r.checked_in_by_name = 'Walk-in' then
        perform public.customer_record_booking(r.booking_id, 'walkin', 'Walk-in', r.checked_in_at);
      end if;
    exception when others then
      raise warning 'customer_record backfill: booking % skipped (%)', r.booking_id, sqlerrm;
    end;
  end loop;

  -- ---- rental orders ----
  for r in select o.* from public.rental_order o where o.created_at >= now() - interval '24 months' or o.updated_at >= now() - interval '24 months' order by o.rental_order_id loop
    begin
      perform public.customer_record_rental(r.rental_order_id, 'requested',
        case when r.source = 'Online' then 'Customer' else coalesce(public.customer_record_staff(r.created_by), 'Not recorded') end);
      if r.issued_at is not null then
        perform public.customer_record_rental(r.rental_order_id, 'issued', 'Not recorded', r.issued_at);
      end if;
      if r.status = 'Rejected' then
        perform public.customer_record_rental(r.rental_order_id, 'rejected', coalesce(public.customer_record_staff(r.approved_by), 'Not recorded'), r.updated_at);
      elsif r.status = 'Cancelled' then
        perform public.customer_record_rental(r.rental_order_id, 'cancelled', 'Not recorded', r.updated_at);
      end if;
    exception when others then
      raise warning 'customer_record backfill: rental order % skipped (%)', r.rental_order_id, sqlerrm;
    end;
  end loop;

  -- ---- items returned ----
  for r in select d.rental_detail_id from public.rental_detail d where d.returned_at >= now() - interval '24 months' order by d.rental_detail_id loop
    begin
      perform public.customer_record_detail_returned(r.rental_detail_id, 'Not recorded');
    exception when others then
      raise warning 'customer_record backfill: rental line % skipped (%)', r.rental_detail_id, sqlerrm;
    end;
  end loop;

  -- ---- items swapped ----
  if to_regclass('public.rental_item_swap') is not null then
    for r in select s.swap_id, s.by_user_id from public.rental_item_swap s order by s.swap_id loop
      begin
        perform public.customer_record_swap(r.swap_id, coalesce(public.customer_record_staff(r.by_user_id), 'Not recorded'));
      exception when others then
        raise warning 'customer_record backfill: swap % skipped (%)', r.swap_id, sqlerrm;
      end;
    end loop;
  end if;

  -- ---- payments ----
  for r in select p.* from public.payment p where p.created_at >= now() - interval '24 months' or p.verified_at >= now() - interval '24 months' order by p.payment_id loop
    begin
      by_ := coalesce(public.customer_record_staff(r.verified_by), 'Not recorded');
      if r.status = 'Verified' and r.verified_at is not null and r.verified_by is not null and r.verified_at - r.created_at < interval '5 seconds' then
        perform public.customer_record_payment(r.payment_id, 'recorded', by_, r.created_at);           -- taken at the counter
      else
        perform public.customer_record_payment(r.payment_id, 'sent', case when r.method = 'Cash' then by_ else 'Customer' end, r.created_at);
        if r.status = 'Verified' and r.verified_at is not null then
          perform public.customer_record_payment(r.payment_id, 'verified', by_, r.verified_at);
        elsif r.status = 'Rejected' then
          perform public.customer_record_payment(r.payment_id, 'rejected', case when r.verified_by is null then 'System' else by_ end, coalesce(r.verified_at, r.created_at));
        end if;
      end if;
      if coalesce(r.balance_paid_amount, 0) > 0 and r.balance_paid_at is not null then
        perform public.customer_record_payment(r.payment_id, 'balance', coalesce(public.customer_record_staff(r.balance_paid_by), 'Not recorded'),
                                               r.balance_paid_at, r.balance_paid_amount);
      end if;
    exception when others then
      raise warning 'customer_record backfill: payment % skipped (%)', r.payment_id, sqlerrm;
    end;
  end loop;

  -- ---- booking_event (check-in, undo, running late, no-show) ----
  for r in select e.event_id from public.booking_event e where e.at >= now() - interval '24 months' order by e.event_id loop
    begin
      perform public.customer_record_booking_event(r.event_id);
    exception when others then
      raise warning 'customer_record backfill: booking event % skipped (%)', r.event_id, sqlerrm;
    end;
  end loop;

  -- ---- late fees, damage fees, deferred fees ----
  for r in select l.log_id from public.late_fee_log l where l.created_at >= now() - interval '24 months' order by l.log_id loop
    begin
      perform public.customer_record_late_fee(r.log_id);
    exception when others then
      raise warning 'customer_record backfill: late fee line % skipped (%)', r.log_id, sqlerrm;
    end;
  end loop;
  for r in select g.log_id from public.damage_charge_log g where g.created_at >= now() - interval '24 months' order by g.log_id loop
    begin
      perform public.customer_record_damage(r.log_id);
    exception when others then
      raise warning 'customer_record backfill: damage fee line % skipped (%)', r.log_id, sqlerrm;
    end;
  end loop;
  if to_regclass('public.damage_block_override') is not null then
    for r in select x.override_id from public.damage_block_override x where x.created_at >= now() - interval '24 months' order by x.override_id loop
      begin
        perform public.customer_record_override(r.override_id);
      exception when others then
        raise warning 'customer_record backfill: override % skipped (%)', r.override_id, sqlerrm;
      end;
    end loop;
  end if;

  select count(*) into n_after from public.customer_record;
  raise notice 'Customer records backfill: % new record(s) added (% in the table now).', n_after - n_before, n_after;
end $$;


-- =====================================================================
-- BLOCK 7. Lock every customer_record_* function away from the API (run LAST)
--   New functions in Supabase can be called by anon / authenticated by default. Without this the writer could be called
--   from the browser and a fake record could be made. Triggers and cron are not affected: they run as the function owner.
-- =====================================================================
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'customer\_record\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;


-- =====================================================================
-- CHECKS (optional, run by hand)
--   select count(*) from pg_trigger where tgname like 'trg_customer_record%' and not tgisinternal;   -- 9 + rental_new + payment_balance + 2 guards = 13
--   select * from cron.job where jobname = 'tod-customer-record-purge';                              -- the nightly job, 40 19 * * *
--   select policyname, cmd from pg_policies where tablename = 'customer_record';                     -- one policy: SELECT
--   select has_function_privilege('authenticated', 'public.customer_record_write(bigint,text,text,text,text,text,text,text,numeric,text,jsonb,jsonb,jsonb,text,timestamptz)', 'execute');   -- false
--   select action, count(*) from public.customer_record group by 1 order by 2 desc;                 -- what the backfill built
--   select details ->> 'src', count(*) from public.customer_record group by 1 having count(*) > 1;  -- no rows: nothing twice
--   select public.customer_record_purge_old(0);                                                      -- error: "Keep at least 1 month ..."
-- end of 106_customer_records.sql