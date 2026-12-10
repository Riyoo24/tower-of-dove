/* =====================================================================
   customer/rescheduleRules.js - who may reschedule a studio booking, and why not (needs 115_reschedule_rules.sql)
   Two rules, besides the 24-hour cut-off that myBookings.js already has:
     - a Pending booking (payment not verified yet) cannot be rescheduled          (TC-RES-01)
     - a booking can be rescheduled once (reschedule_count 1 = used up)            (TC-RES-03)
   Each rule returns the message shown as the button's floating tooltip AND as a toast, or '' when it does not apply.
   Without the migration the Pending rule still shows (it only needs the status); the limit rule needs the counts.
   RPC: my_booking_reschedule_counts
   ===================================================================== */

import { sb } from '../config/supabaseClient.js';
import { isMember } from '../shared/session.js';

export const RESCHEDULE_LIMIT = 1;
export const MSG_PAYMENT_PENDING = 'Rescheduling is available once your payment is verified.';
export const MSG_LIMIT_REACHED = 'Reschedule limit reached (1 per booking). Contact the studio for further changes.';

export const RESCHED = {};   // booking reference -> how many times it was rescheduled (only those above 0)

export async function loadRescheduleCounts() {
    Object.keys(RESCHED).forEach(k => delete RESCHED[k]);
    if (!isMember())
        return;
    try {
        const { data, error } = await sb.rpc('my_booking_reschedule_counts');
        if (error || !Array.isArray(data))
            return;
        data.forEach(r => {
            RESCHED[r.booking_ref] = Number(r.reschedule_count) || 0;
        });
    } catch (e) {
        /* migration not run: no counts, the database check is not there either */
    }
}

/* b = a BOOKINGS entry */
export const paymentPendingBlock = b => b.status === 'Pending' ? MSG_PAYMENT_PENDING : '';

export const limitBlock = b => (RESCHED[b.ref] || 0) >= RESCHEDULE_LIMIT ? MSG_LIMIT_REACHED : '';
