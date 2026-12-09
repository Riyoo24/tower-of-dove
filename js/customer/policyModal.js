/* =====================================================================
   customer/policyModal.js - "Before you submit: please read our policies" pop-up
   The terms used to be a checkbox at the bottom of each payment form. Now the form's submit button opens this pop-up
   (after the form's fields pass their checks). The customer reads the policies, ticks the box and presses the agree
   button; only then is the request sent.
     const ok = await askPolicies({ kind, full, later, lead, ok, note, host });
       kind   'booking' | 'outside' | 'addon' | 'extend'      which terms are shown
       full   true when paying 100% now                        later  true when paying after the session
       lead   optional sentence shown first (what is about to be sent)
       ok     label of the agree button                        note   optional line under the heading
       host   the dialog the form lives in: if it closes (timeout, Esc) this pop-up closes too and resolves false
   Resolves true (agreed) or false (Not now, Esc, click outside, host closed).
   Pop-up styles: css/policy.css. Used by bookingForm.js, rent.js (outside rental + studio add-on), myBookings.js (extend).

   >>> THE POLICY WORDING IS IN THE BLOCK BELOW <<<
   ===================================================================== */

import { GRACE } from './noShow.js';
import { RULES } from '../shared/availability.js';
import { isMember } from '../shared/session.js';
import { esc } from '../shared/utils.js';

/* ---------- policy wording ----------
   Every rule below mirrors what the system really does (the SQL in /supabase and the rules on the My bookings page).
   Numbers are NOT typed here: the change/cancel cutoff comes from the database setting 'change_cutoff_hours' (RULES.cutoffHours,
   default 24, owner-changeable) and the no-show grace from 'no_show_grace_minutes' (GRACE, default 15), so this text can
   never disagree with what the database enforces. If you change a rule in the database, change the sentence here too. */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* "starts 10:00 AM Friday" -> the last moment to cancel, worded for the current cutoff */
const cutoffExample = n => {
    const when = n % 24 === 0 ? `10:00 AM on ${DAYS[(((5 - n / 24) % 7) + 7) % 7]}` : `${n} hours before that time`;
    return `If your session starts at 10:00 AM on Friday, you can cancel until ${when}.`;
};

const noShowText = (kind, full) => full ? '' : `<p>You pay the <b>remaining balance at the studio</b>${kind === 'outside' ? ' when you pick up the equipment' : ' when you arrive'}. If you have not arrived or contacted the studio within <b>${GRACE} minutes</b> of your ${kind === 'outside' ? 'pick-up' : 'start'} time, the ${kind === 'outside' ? 'rental is cancelled, the equipment is released' : 'booking is cancelled, the slot is released'} and your down payment is forfeited.</p>`
    + (kind === 'booking' && isMember() ? `<p>Logged-in customers can press <b>Hold my slot 15 min</b> in My bookings once, from 2 hours before the start time, to get 15 more minutes. Your session still ends at its booked time.</p>` : '');

function cancelSection(kind, full) {
    const n = RULES.cutoffHours, what = kind === 'outside' ? 'rental' : kind === 'addon' ? 'add-on equipment' : 'booking';
    const until = kind === 'outside' ? 'pick-up time' : kind === 'addon' ? 'start of your studio session' : 'start time';
    const how = isMember()
        ? `<p>You can cancel your ${what} yourself in My ${kind === 'booking' ? 'bookings' : 'rentals'} until <b>${n} hours before</b> the ${until}. After that, online cancelling is closed. Contact the studio and we will help.</p>`
        : `<p>To cancel, contact the studio at least <b>${n} hours before</b> the ${until}. Log in to manage your bookings online.</p>`;
    return sec('Schedule Cancellation Policy', how
        + `<p>Cancelling does <b>not</b> refund your payment: the ${full ? 'full' : 'down'} payment is <b>non-refundable</b>.`
        + (kind === 'booking' ? ' Add-on equipment is cancelled together with the booking.' : '') + '</p>'
        + (kind === 'outside' ? '' : `<p class="pol-ex"><b>Example:</b> ${cutoffExample(n)}</p>`));
}

function rescheduleSection() {
    const n = RULES.cutoffHours;
    return sec('Rescheduling Policy', isMember()
        ? `<p>You can move a booking to another open time in My bookings until <b>${n} hours before</b> its start time. The new time keeps the same length and must be free, together with any add-on equipment on the booking.</p>
           <p>Your payment stays with the booking. A booking cannot be moved while an extension request is waiting for staff to verify it.</p>`
        : `<p>To move a booking, contact the studio at least <b>${n} hours before</b> its start time. Log in to move your guest bookings to an account and manage them online.</p>`);
}

const RENTAL_TERMS = `
  <ul><li>The price covers <b>up to 8 hours</b> from pick-up. Returning earlier does not lower it.</li>
  <li>Every hour <b>beyond 8 hours</b> adds one-eighth of the item's price.</li>
  <li>You are <b>overdue</b> at the return time you chose, and late fees start then. The overdue point is never later than <b>10:00 PM</b> on the pick-up day.</li>
  <li>If it is not returned by 10:00 PM, the studio is closed and it can only be returned from <b>10:00 AM</b> the next day. Late fees keep adding hourly until it is returned.</li>
  <li>Outside rentals can be kept for <b>2 days (48 hours)</b> at most.</li>
  <li>Staff check your ID and verify your payment before the rental is approved. Bring the same ID when you pick up the equipment.</li>
  <li>Damage fees and unpaid late fees must be paid. Until they are, you cannot book or rent again.</li></ul>`;

const ADDON_TERMS = `
  <ul><li>Add-on equipment is added to your studio booking, and its cost is added to the booking's total.</li>
  <li>It is handed over at the studio. If your booking is moved, the equipment moves with it, only to times when it is free.</li>
  <li>If the booking is cancelled or released as a no-show, its add-on equipment is cancelled too.</li>
  <li>If your session has already started, pay in full now or pay after your session.</li></ul>`;

const EXTEND_TERMS = `
  <ul><li>The extra hours are reserved for you while staff verify your payment.</li>
  <li>Your end time and total change <b>only after staff verify</b> the payment. If it is rejected, nothing changes and the hours are released.</li></ul>`;

const AGREE = {
    booking: 'the <b>Schedule Cancellation Policy</b> and the <b>Rescheduling Policy</b>',
    outside: 'the <b>Schedule Cancellation Policy</b> and the <b>Rental Terms</b>',
    addon: 'the <b>Schedule Cancellation Policy</b> and the <b>Add-on Terms</b>',
    extend: 'the <b>Extension Terms</b>'
};

const sec = (title, body) => `<section class="pol-sec"><h3>${title}</h3>${body}</section>`;

function sections({ kind, full, later, lead }) {
    const out = [];
    if (lead)
        out.push(sec('Your request', `<p>${esc(lead)}</p>`));
    if (later) {
        out.push(sec('Payment', `<p>Nothing is paid now. The <b>cost is added to your balance</b>, which you pay at the studio (Cash or GCash) when your session ends. Your session is not closed until the balance is paid.</p>`));
    }
    else {
        const verify = kind === 'outside' ? 'Staff confirm your rental after they verify your payment.'
            : kind === 'extend' ? 'Staff verify your payment first.' : kind === 'booking' ? 'Staff confirm your booking after they verify your payment.' : 'Staff confirm your request after they verify your payment.';
        out.push(sec(kind === 'booking' || kind === 'outside' ? 'Payment and no-show' : 'Payment',
            `<p>${verify} Your <b>${full ? 'full payment' : '50% down payment'} is non-refundable</b>${kind === 'extend' ? '.' : ' if it is cancelled.'}${full || kind === 'addon' || kind === 'extend' ? ` ${full ? 'Nothing is left to pay at the studio.' : 'You pay the <b>remaining balance at the studio</b>.'}` : ''}</p>${kind === 'booking' || kind === 'outside' ? noShowText(kind, full) : ''}`));
    }
    if (!later && (kind === 'booking' || kind === 'outside' || kind === 'addon'))
        out.push(cancelSection(kind, full));
    if (!later && kind === 'booking')
        out.push(rescheduleSection());
    if (kind === 'outside')
        out.push(sec('Rental Terms', RENTAL_TERMS));
    if (kind === 'addon')
        out.push(sec('Add-on Terms', ADDON_TERMS));
    if (kind === 'extend' && !later)
        out.push(sec('Extension Terms', EXTEND_TERMS));
    return out.join('');
}

/* ---------- the pop-up ---------- */
let dlg = null, done = null, host = null, onHost = null;

const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v3h4"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M15 8h-5M15 12h-5"/></svg>';

function finish(v) {
    if (!done)
        return;
    const d = done;
    done = null;
    if (host && onHost)
        host.removeEventListener('close', onHost);
    host = onHost = null;
    if (dlg.open)
        dlg.close();
    d(v);
}

function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'pol-dlg';
    dlg.setAttribute('aria-labelledby', 'pol-t');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => {
        if (e.target === dlg)
            return finish(false);
        const b = e.target.closest('[data-pol]');
        if (!b)
            return;
        if (b.dataset.pol === 'no')
            return finish(false);
        const chk = dlg.querySelector('#pol-chk'), row = dlg.querySelector('#pol-ag');
        if (chk.checked)
            return finish(true);
        row.classList.remove('err');
        void row.offsetWidth;   // restart the nudge when pressed again
        row.classList.add('err');
        chk.focus();
    });
    dlg.addEventListener('change', e => {
        if (e.target.id !== 'pol-chk')
            return;
        dlg.querySelector('[data-pol="yes"]').setAttribute('aria-disabled', e.target.checked ? 'false' : 'true');
        if (e.target.checked)
            dlg.querySelector('#pol-ag').classList.remove('err');
    });
    dlg.addEventListener('cancel', e => {
        e.preventDefault();   // Esc
        finish(false);
    });
    dlg.addEventListener('close', () => finish(false));
}

export const policyOpen = () => !!dlg && dlg.open;
export const closePolicies = () => finish(false);

export function askPolicies({ kind = 'booking', full = false, later = false, lead = '', ok = 'I agree, continue', note = '', host: h = null } = {}) {
    if (!dlg)
        build();
    finish(false);
    return new Promise(resolve => {
        done = resolve;
        host = h;
        if (host) {
            onHost = () => finish(false);   // the form closed (hold ran out, Esc): the pop-up goes with it
            host.addEventListener('close', onHost);
        }
        dlg.innerHTML = `
          <div class="pol-h">
            <h2 id="pol-t" tabindex="-1">${ICON}Before you submit: please read our policies</h2>
            <p>${later ? '' : 'Cancelling or moving a booking has a deadline. '}${esc(note)}</p>
          </div>
          <div class="pol-body" tabindex="0" aria-label="Policies">${sections({ kind, full, later, lead })}</div>
          <div class="pol-f">
            <label class="pol-ag" id="pol-ag"><input type="checkbox" id="pol-chk"><span>I have read and agree to ${AGREE[kind]}.</span></label>
            <div class="acts">
              <button type="button" class="btn line" data-pol="no">Not now</button>
              <button type="button" class="btn gold" data-pol="yes" aria-disabled="true">${esc(ok)}</button>
            </div>
          </div>`;
        dlg.showModal();
        dlg.querySelector('#pol-t').focus({ preventScroll: true });
    });
}