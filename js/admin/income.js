/* =====================================================================
   admin/income.js - shared rental line sales, fee and date formulas
   One source of truth for Reports, its drill-down panels, Analytics, Rentals and Transaction Records.
   It imports nothing from them, so none of them can end up waiting on each other at start-up.
   ===================================================================== */

import { dOf, num } from './helpers.js';

/* base equipment rental fee of one line (without late fee): outside rentals = price x hours / 8 (8 hours minimum) */
export function lineBase(l) {
    const f = l.rental_type === 'Outside' ? Math.max(8, Math.ceil(num(l.rental_hours) || 8)) / 8 : 1;
    return num(l.unit_price_at_request) * l.quantity * f;
}

/* paid late fee on a rental line (deferred "Not now" late fees without late_fee_paid_at are still unpaid) */
export function paidLateFee(l) {
    return num(l.late_fee) > 0 && (!l.late_fee_deferred || !!l.late_fee_paid_at) ? num(l.late_fee) : 0;
}

/* outside rentals = price x hours / 8 (8 hours minimum) + paid late fee */
export function lineIncome(l) {
    return lineBase(l) + paidLateFee(l);
}

/* Canonical Manila date ('YYYY-MM-DD') of a rental line:
   - Add-on rental: the date of its studio booking session (start_at)
   - Outside rental: its pickup_date (falling back to created_at) */
export function rentalDay(l, bkList = []) {
    if (l.rental_type === 'Add-on' && l.booking_ref) {
        const b = bkList.find(x => x.booking_ref === l.booking_ref);
        if (b && b.start_at)
            return dOf(b.start_at);
    }
    return dOf(l.pickup_date || l.created_at);
}

/* A rental line counted in Rental activity / Equipment usage (not Rejected or Cancelled, nor attached to a Rejected/Cancelled booking) */
export function isCountedRentalLine(l, bkList = []) {
    if (['Rejected', 'Cancelled'].includes(l.status))
        return false;
    if (l.rental_type === 'Add-on' && l.booking_ref) {
        const b = bkList.find(x => x.booking_ref === l.booking_ref);
        if (b && ['Rejected', 'Cancelled'].includes(b.status))
            return false;
    }
    return true;
}