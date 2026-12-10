/* =====================================================================
   admin/checkInInfo.js - read-only helpers for the check-in record (when the customer arrived)
   The data comes from staff_check_in_times() (87_booking_check_in.sql) and is held in CHK (data.js).
   The buttons and the owner's undo live in checkIn.js.
   ===================================================================== */

import { CHK, CHK_OK } from './data.js';
import { btn, offsetText, tExact } from './helpers.js';
import { esc, manilaParts } from '../shared/utils.js';

export const checkInOf = ref => CHK.find(c => c.booking_ref === ref) || null;

/* true once 87_booking_check_in.sql has been run: until then no Check in buttons are shown */
export const checkInReady = () => CHK_OK;

/* true when this booking must be checked in before its session can be started (and its balance collected): the customer
   has not arrived yet. Always false until 87_booking_check_in.sql has been run, so a site without it works as before. */
export const needsCheckIn = ref => CHK_OK && !checkInOf(ref);

/* Check-in window of a studio booking (116_checkin_windows.sql): only from 8:00 AM to 10:00 PM (Manila).
   Outside them the Check in choice is hidden. There is no "too early" limit. */
export const OPEN_HOUR = 8, CLOSE_HOUR = 22;

/* { ok, reason }: may a booking be checked in right now? */
export function checkInWindow(b, now = Date.now()) {
    const h = manilaParts(now).hour;
    if (h < OPEN_HOUR || h >= CLOSE_HOUR)
        return { ok: false, reason: 'Check-in is only available from 8:00 AM to 10:00 PM' };
    return { ok: true, reason: '' };
}

/* the Check in choice of a menu: the item from 8:00 AM to 10:00 PM, null (hidden) outside them */
export const checkInItem = (b, act = 'bk-checkin', label = 'Check in') =>
    checkInWindow(b).ok ? { act, id: b.booking_ref, label } : null;

/* "12:07 PM · 7 min late" / "9:45 AM · 15 min early" / "2:52 AM · 18 hrs 8 min early" / "10:00 AM · On time" */
export function arrivalText(b) {
    const c = checkInOf(b.booking_ref);
    if (!c)
        return '';
    const diff = Math.round((new Date(c.checked_in_at) - new Date(b.start_at)) / 6e4);
    return `${tExact(c.checked_in_at)} · ${offsetText(diff)}`;
}

/* The line on a Sessions card: "Checked in  12:07 PM, 7 min late", or "Not checked in" (with a Check in button when asked).
   Empty until the migration is installed, so nothing changes for a site that has not run it yet. */
export function arrivalLine(b, withButton) {
    if (!CHK_OK)
        return '';
    const c = checkInOf(b.booking_ref);
    if (c)
        return `<p style="margin:6px 0 0"><span class="b verified">Checked in</span> <span class="mut" title="${c.by_name ? 'Checked in by ' + esc(c.by_name) : ''}">${esc(arrivalText(b))}</span></p>`;
    return `<p style="margin:6px 0 0"><span class="b pending">Not checked in</span>${withButton && checkInWindow(b).ok ? ' ' + btn('bk-checkin', b.booking_ref, 'Check in') : ''}</p>`;
}

/* The same information as arrivalLine, as bare tags for the Sessions card's status row (no <p>, no button):
   "Not checked in", or "Checked in" with the arrival time. Empty until the migration is installed. */
export function arrivalTag(b) {
    if (!CHK_OK)
        return '';
    const c = checkInOf(b.booking_ref);
    if (c)
        return `<span class="b verified" title="${c.by_name ? 'Checked in by ' + esc(c.by_name) : ''}">Checked in</span><span class="mut">${esc(arrivalText(b))}</span>`;
    return '<span class="b">Not checked in</span>';
}