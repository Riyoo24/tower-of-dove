/* =====================================================================
   admin/income.js - estimated income of one rental line
   One formula for Reports, its records panels and Analytics. It imports nothing from them, so none of them can end up
   waiting on each other at start-up.
   ===================================================================== */

import { num } from './helpers.js';

/* outside rentals = price x hours / 8 (8 hours minimum) */
export function lineIncome(l) {
    const f = l.rental_type === 'Outside' ? Math.max(8, Math.ceil(num(l.rental_hours) || 8)) / 8 : 1;
    return num(l.unit_price_at_request) * l.quantity * f + num(l.late_fee);
}