/* =====================================================================
   admin/rentalNoShow.js - no-show release of a confirmed OUTSIDE rental that still owes a balance (needs 111_rental_no_show.sql)
   The rental version of noShow.js. A confirmed outside rental whose balance is not paid is released by the database a few minutes
   after its pick-up time (the same grace period as bookings, default 15 minutes; its equipment is free for other customers).
   The return time and the price do not change when the customer is late.
   This file adds, to the Status cell and the Actions menu of an Approved outside rental in the Rentals tab:
     - a short live chip ("12 min left", from the pick-up time; the release time and the hold note are in its tooltip),
     - "Mark arrived" in the Actions menu (rpc staff_check_in_rental): the customer arrived, so the countdown stops and Hold / Release
       are hidden. Only the owner can undo it ("Undo arrival", rpc staff_undo_check_in_rental, a note is required),
     - "Hold 15 more min" in the Actions menu (rpc staff_hold_rental: staff once, owner up to 3 times, a note is required),
     - "Release now (no-show)" in the Actions menu (rpc staff_release_rental).
   Every action is written to the rental's History (rental_event) and a release counts as a no-show of the customer, in the same
   12-month counter and flag as booking no-shows.
   If 111_rental_no_show.sql has not been run yet, RREL is empty and RCHK_OK is false: nothing here is shown.
   ===================================================================== */

import { afterAction } from './bookings.js';
import { RCHK, RCHK_OK, RREL } from './data.js';
import { ACT, CONFIRM, OWNER, dlg, money, offsetText, run, showDlg, tExact } from './helpers.js';
import { groups, renderRentals, rentalBalance } from './rentals.js';
import { sb } from '../config/supabaseClient.js';
import { btnBusy, btnReset, btnSuccess } from '../shared/btnState.js';
import { $, esc, manilaParts, shortDate, toast } from '../shared/utils.js';

const HOLD_MIN = 15;
const MAX_HOLDS = () => OWNER ? 3 : 1;

const clock = ts => new Date(ts).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });

const findRn = ref => groups().find(g => g.ref === ref) || null;

export const rentalReleaseOf = ref => RREL.find(r => r.rental_ref === ref) || null;
export const rentalCheckInOf = ref => RCHK.find(c => c.rental_ref === ref) || null;

/* true once 111_rental_no_show.sql has been run: until then no rental Mark arrived / Hold / Release choices are shown */
export const rentalCheckInReady = () => RCHK_OK;

/* the pick-up time has come (like a booking: the countdown starts at the start time, not before) */
const started = (g, now = Date.now()) => !!(g.lines[0] && g.lines[0].pickup_date && new Date(g.lines[0].pickup_date).getTime() <= now);

/* only an Approved OUTSIDE rental can be released (add-ons release with their booking) */
const isOutsideApproved = g => !!g && g.type === 'Outside' && g.status === 'Approved';

const who = g => `${g.ref} (${g.customer}${g.lines[0] && g.lines[0].pickup_date ? ', pick-up ' + shortDate(new Date(g.lines[0].pickup_date)) + ' ' + clock(g.lines[0].pickup_date) : ''})`;

/* Mark arrived is only offered from 8:00 AM to 10:00 PM (Manila); outside them it is hidden.
   There is no "too early" limit (116_checkin_windows.sql). */
export function rentalArrivalOpen(g, now = Date.now()) {
    const h = manilaParts(now).hour;
    return h >= 8 && h < 22;
}

/* "12:07 PM · 7 min late" / "9:45 AM · 15 min early" / "2:52 AM · 18 hrs 8 min early" / "10:00 AM · On time" */
export function rentalArrivalText(g) {
    const c = rentalCheckInOf(g.ref), l = g.lines[0];
    if (!c || !l || !l.pickup_date)
        return '';
    const diff = Math.round((new Date(c.checked_in_at) - new Date(l.pickup_date)) / 6e4);
    return `${tExact(c.checked_in_at)} · ${offsetText(diff)}`;
}

/* The chip shown in the Status cell of an Approved outside rental, in place of the Balance badge. ONE short chip, never stacked,
   so the table keeps its width:
   - "12 min left" once the pick-up time has come (like a booking): amber, red in the last 5 minutes, ticks every minute.
     The release time and the hold note are in its tooltip,
   Nothing once the customer has arrived (the countdown has stopped, the Balance badge shows again).
   Empty before the pick-up time, when nothing is due, or when the migration is not installed. */
const leftText = ms => ms <= 0 ? 'Releasing' : ms <= 6e4 ? '< 1 min left' : `${Math.ceil(ms / 6e4)} min left`;

/* The release record of an Approved outside rental whose customer has not arrived yet (null otherwise). */
function openRelease(g) {
    if (!rentalCheckInReady() || !isOutsideApproved(g) || rentalCheckInOf(g.ref))   // arrived: the countdown has stopped
        return null;
    return rentalReleaseOf(g.ref);
}

/* The countdown chip REPLACES the Balance badge in the Status cell (the balance is in the chip's tooltip).
   Once the customer is marked as arrived the chip is gone and the Balance badge shows again. */
export function rentalReleaseLine(g, now = Date.now()) {
    const r = openRelease(g);
    if (!r || !started(g, now))   // nothing before the pick-up time: the release is not near yet
        return '';
    const ms = new Date(r.release_at).getTime() - now;
    const bal = rentalBalance(g);
    const tip = `${bal > 0.005 ? `Balance ${money(bal)} to collect. ` : ''}Released at ${clock(r.release_at)} unless the balance is paid.${r.hold_count > 0 ? ` Held${r.hold_note ? ': ' + r.hold_note : ''}.` : ''}`;
    return ` <span class="b ${ms <= 5 * 6e4 ? 'rejected' : 'pending'}" style="white-space:nowrap" data-rn-rel="${esc(r.release_at)}" title="${esc(tip)}">${leftText(ms)}</span>`;
}

/* The pick-up time of a rental whose countdown chip has not started yet ('' otherwise). The Balance badge carries it
   (data-rn-pick), so the table is redrawn by itself when the pick-up time comes and the chip takes the badge's place. */
export function rentalPickupPending(g, now = Date.now()) {
    return openRelease(g) && !started(g, now) ? g.lines[0].pickup_date : '';
}

/* The Mark arrived, Hold and Release choices of the Actions menu (empty when there is nothing to release). */
export function rentalReleaseMenuItems(g, now = Date.now()) {
    if (!rentalCheckInReady() || !isOutsideApproved(g))
        return [];
    const id = g.ref, c = rentalCheckInOf(id), r = rentalReleaseOf(id);
    if (c)
        return OWNER ? [{ act: 'rn-uncheckin', id, label: 'Undo arrival' }] : [];
    const items = [];
    // a rental that is fully paid has no release time: it can still be marked as arrived (a record only)
    if (rentalArrivalOpen(g, now))
        items.push({ act: 'rn-checkin', id, label: 'Mark arrived' });
    if (!r || !started(g, now))   // Hold and Release only once the pick-up time has come
        return items;
    const left = new Date(r.release_at).getTime() - now;
    if (r.hold_count < MAX_HOLDS() && left > 0)
        items.push({ act: 'rn-hold', id, label: r.hold_count > 0 ? `Hold ${HOLD_MIN} more min (owner)` : `Hold ${HOLD_MIN} more min` });
    else if (r.hold_count >= MAX_HOLDS())
        items.push({ label: 'Already held (only the owner can hold again)', disabled: true });
    items.push({ act: 'rn-release', id, label: 'Release now (no-show)', danger: true });
    return items;
}

/* The countdown ticks every minute: only the text of the tags is updated, nothing is redrawn. */
setInterval(() => {
    const now = Date.now();
    document.querySelectorAll('[data-rn-rel]').forEach(el => {
        const ms = new Date(el.dataset.rnRel).getTime() - now;
        el.textContent = leftText(ms);
        el.classList.toggle('rejected', ms <= 5 * 6e4);
        el.classList.toggle('pending', ms > 5 * 6e4);
    });
    // a pick-up time has come: redraw so the countdown chip replaces the Balance badge
    if ([...document.querySelectorAll('[data-rn-pick]')].some(el => new Date(el.dataset.rnPick).getTime() <= now))
        renderRentals();
}, 60000);

/* ---- Mark arrived ---- */
ACT['rn-checkin'] = async ref => {
    const done = await run(sb.rpc('staff_check_in_rental', { p_rental_ref: ref }));
    if (done)
        afterAction(`${ref} marked as arrived at ${tExact(done.data)}. The release countdown is stopped.`);
};

ACT['rn-uncheckin'] = ref => {
    const g = findRn(ref), c = rentalCheckInOf(ref);
    if (!g || !c)
        return;
    showDlg(`<h2 style="margin:0 0 8px">Undo this arrival?</h2>
      <p class="mut">${esc(g.ref)} (${esc(g.customer)}) was marked as arrived at <b>${esc(tExact(c.checked_in_at))}</b>. Undoing it removes the arrival time and the release countdown starts again.
      The undo is written to the rental's History.</p>
      <label for="ruc-note" class="mut">Note (required)</label>
      <textarea id="ruc-note" rows="2" maxlength="200" style="width:100%;resize:vertical" placeholder="For example: marked arrived by mistake"></textarea>
      <div class="acts"><button type="button" class="btn line" data-close>Cancel</button><button type="button" class="btn gold" id="ruc-go">Undo arrival</button></div>`);
    const note = $('#ruc-note'), go = $('#ruc-go');
    note.focus();
    go.onclick = async () => {
        const text = note.value.trim();
        if (text.length < 3) {
            note.focus();
            return toast('Add a short note, for example: marked arrived by mistake.');
        }
        btnBusy(go, 'Saving…');
        const done = await run(sb.rpc('staff_undo_check_in_rental', { p_rental_ref: ref, p_note: text }));
        if (!done) {
            btnReset(go);
            return;
        }
        await btnSuccess(go, 'Undone');
        dlg.close();
        afterAction(`The arrival of ${ref} was undone.`);
    };
};

/* ---- Release now ---- */
CONFIRM['rn-release'] = ref => ({
    title: 'Release this rental as a no-show?',
    message: `${who(findRn(ref))} will be cancelled and its equipment is free for other customers. `
        + 'The payments already made are kept (not refunded). This can\'t be undone.',
    ok: 'Yes, release it',
    cancel: 'No, keep waiting',
    danger: true
});

ACT['rn-release'] = async ref => {
    if (await run(sb.rpc('staff_release_rental', { p_rental_ref: ref })))
        afterAction(`${ref} released as a no-show. Its equipment is free again.`);
};

/* ---- Customer called: hold longer ---- */
ACT['rn-hold'] = ref => {
    const g = findRn(ref), r = rentalReleaseOf(ref);
    if (!g || !r)
        return;
    const next = new Date(new Date(r.release_at).getTime() + HOLD_MIN * 6e4);
    showDlg(`<h2 style="margin:0 0 8px">Hold this rental for ${HOLD_MIN} more minutes?</h2>
      <p class="mut">${esc(who(g))}. The release moves from <b>${esc(clock(r.release_at))}</b> to <b>${esc(clock(next))}</b>.
      The return time stays the same. ${OWNER ? '' : 'Staff can hold a rental once.'}</p>
      <label for="rhold-note" class="mut">Note (required, shown in the rental's History)</label>
      <textarea id="rhold-note" rows="2" maxlength="200" style="width:100%;resize:vertical" placeholder="For example: customer called, 10 minutes away"></textarea>
      <div class="acts"><button type="button" class="btn line" data-close>Cancel</button><button type="button" class="btn gold" id="rhold-go">Hold ${HOLD_MIN} minutes</button></div>`);
    const note = $('#rhold-note'), go = $('#rhold-go');
    note.focus();
    go.onclick = async () => {
        const text = note.value.trim();
        if (text.length < 3) {
            note.focus();
            return toast('Add a short note, for example: customer called, 10 minutes away.');
        }
        btnBusy(go, 'Saving…');
        const done = await run(sb.rpc('staff_hold_rental', { p_rental_ref: ref, p_minutes: HOLD_MIN, p_note: text }));
        if (!done) {
            btnReset(go);
            return;
        }
        await btnSuccess(go, 'Held');
        dlg.close();
        afterAction(`${ref} held until ${clock(done.data)}.`);
    };
};