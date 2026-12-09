/* =====================================================================
   customer/ui.js - tab switching, table builder, details dialog, success pop-up
   Small UI pieces shared by every customer tab.
   ===================================================================== */

import { okDlg } from './book.js';
import { setActiveNav } from '../shared/layout.js';
import { ASSETS } from '../config/paths.js';
import { $, $$, esc, reducedMotion } from '../shared/utils.js';
import { downloadIcs, googleCalendarUrl } from '../shared/calendar.js';

/* The top bar links use #home, #book, #rent, #my-bookings, #my-rentals and #contact.
   Home and Contact Us share one container (#home); #contact only shows its Contact section. */
const TABS = {
    'home': 'home',
    'contact': 'home',
    'book': 'c-book',
    'rent': 'c-rent',
    'my-bookings': 'c-bk',
    'my-rentals': 'c-rental'
};

const NAV_KEY = {
    'home': 'home',
    'contact': 'contact',
    'book': 'book',
    'rent': 'rent',
    'my-bookings': 'mybook',
    'my-rentals': 'myrent'
};

let firstTabDraw = true;

export function showTab() {
    const name = TABS[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
    const target = TABS[name], home = $('#home');
    const draw = () => {
        $$('.pg').forEach(p => p.classList.toggle('on', p.id === target));
        home.classList.toggle('on-contact', name === 'contact');
        // the hero's pull-up-behind-the-bar styles are keyed to data-active="home"; Contact Us gets normal page spacing like the other tabs
        document.body.dataset.active = name;
        setActiveNav(NAV_KEY[name]);
        scrollTo(0, 0);   // every tab opens at the top (no auto-scroll past the page header)
    };
    /* Moving to another tab cross-fades (View Transitions API). Skipped on the first draw, when the tab
       does not change, for visitors who prefer less motion, and in browsers without the API. */
    const changing = !firstTabDraw && document.body.dataset.active !== name;
    firstTabDraw = false;
    if (changing && document.startViewTransition && !reducedMotion() && !document.querySelector('dialog[open]'))
    {
        // Clicking tabs quickly starts a new transition and skips the old one; the browser then rejects the old
        // one's promises with an AbortError. The page is fine (draw() still runs), so swallow those.
        const vt = document.startViewTransition(draw);
        const quiet = e => { if (e && e.name !== 'AbortError') throw e; };   // real errors still surface
        vt.ready.catch(quiet);
        vt.updateCallbackDone.catch(quiet);
        vt.finished.catch(quiet);
    } else {
        draw();
    }
}

/* The staff's reason for a rejected booking or rental, shown on its own line under the row. */
export const whyRejected = (status, reason) =>
    status === 'Rejected' ? `<b>Reason for rejection:</b> ${esc(reason || 'No reason was given. Please contact the studio.')}` : '';

/* Like table(), but a row may also carry a note that is shown full width right under it. rows = [{ cells, note }] */
export const tableNotes = (head, rows) =>
    `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>` +
    rows.map(r => {
        const cells = r.cells, note = r.note;
        return `<tr class="${note ? 'has-why' : ''}">${cells.map(c => `<td>${c}</td>`).join('')}</tr>` +
            (note ? `<tr class="why-row"><td colspan="${head.length}">${note}</td></tr>` : '');
    }).join('')
    + '</tbody></table>';

/* A table split into titled groups (Upcoming, In progress, Past...). groups = [{ title, toggle, collapsed, rows }],
   rows = [{ cells, note, subs, dim }]. subs = HTML lines shown indented under the row (for example the add-ons of a booking).
   A group with a toggle name gets a button (data-toggle) that shows or hides its rows. */
export const tableGrouped = (head, groups) => {
    const n = head.length;
    const body = groups.map(g => {
        const label = `<span class="grp-t">${g.title}</span><span class="grp-n">${g.rows.length}</span>`;
        const top = `<tr class="grp-row"><td colspan="${n}">${g.toggle
            ? `<button type="button" class="grp-btn" data-toggle="${g.toggle}" aria-expanded="${!g.collapsed}">${label}<span class="grp-chev" aria-hidden="true">${g.collapsed ? '&#9656;' : '&#9662;'}</span></button>`
            : `<span class="grp-btn">${label}</span>`}</td></tr>`;
        if (g.collapsed)
            return top;
        return top + g.rows.map(r =>
            `<tr class="${[r.note ? 'has-why' : '', r.dim ? 'dim' : ''].join(' ').trim()}">${r.cells.map(c => `<td>${c}</td>`).join('')}</tr>`
            + (r.note ? `<tr class="why-row"><td colspan="${n}">${r.note}</td></tr>` : '')
            + (r.subs || []).map(s => {
                // a sub is HTML, or { text, strike, tail }: tail fills the last columns so status / actions line up with the row above
                const sub = typeof s === 'string' ? { text: s, tail: [] } : s, tail = sub.tail || [];
                return `<tr class="sub-row${sub.strike ? ' strike' : ''}"><td></td><td colspan="${n - 1 - tail.length}"><div class="subin">${sub.text}</div></td>`
                    + tail.map(c => `<td>${c}</td>`).join('') + '</tr>';
            }).join('')
        ).join('');
    }).join('');
    return `<table class="grouped"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
};

export const table = (head, rows) =>
    `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

/* Shared dialog for details, reschedule and cancel */
export const dlg = $('#dlg');

export function showDialog(html) {
    dlg.innerHTML = `<div class="in">${html}</div>`;
    dlg.showModal();
}

dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-close]'))
        dlg.close();   // backdrop or any [data-close] button
});

/* "Are you sure?" window. askConfirm({ title, message, ok, cancel }) resolves true (Yes) or false (cancel, Esc, click outside). */
const cf = document.createElement('dialog');
cf.className = 'dlg confirm';
cf.setAttribute('role', 'alertdialog');
cf.setAttribute('aria-label', 'Please confirm');
document.body.appendChild(cf);

let cfDone = null;

const cfClose = v => {
    if (!cfDone)
        return;
    const d = cfDone;
    cfDone = null;
    if (cf.open)
        cf.close();
    d(v);
};

cf.addEventListener('click', e => {
    if (e.target === cf)
        return cfClose(false);
    const b = e.target.closest('[data-cf]');
    if (b)
        cfClose(b.dataset.cf === 'yes');
});

cf.addEventListener('cancel', e => {
    e.preventDefault();
    cfClose(false);
});

export function askConfirm({ title = 'Are you sure?', message = '', ok = 'Yes, confirm', cancel = 'Cancel' } = {}) {
    cfClose(false);
    return new Promise(resolve => {
        cfDone = resolve;
        cf.innerHTML = `<div class="in"><h2 style="margin:0 0 8px">${esc(title)}</h2>${message ? `<p class="mut">${esc(message)}</p>` : ''}
      <div class="acts"><button type="button" class="btn line" data-cf="no">${esc(cancel)}</button><button type="button" class="btn gold" data-cf="yes">${esc(ok)}</button></div></div>`;
        cf.showModal();
        cf.querySelector('[data-cf="no"]').focus();
    });
}

/* Stock alert: shown when the customer tries to take more than the total stock.
   Tells them where the item's stock is held (Studio Add-ons / Outside Rent). */
const sa = document.createElement('dialog');
sa.className = 'dlg confirm';
sa.setAttribute('role', 'alertdialog');
sa.setAttribute('aria-label', 'Maximum stock reached');
document.body.appendChild(sa);
sa.addEventListener('click', e => {
    if (e.target === sa || e.target.closest('[data-sa-close]'))
        sa.close();
});

export function showStockAlert({ name, stock, addon, book = 0, out, text }) {
    sa.innerHTML = `<div class="in"><h2 style="margin:0 0 8px">Maximum stock reached</h2>
      <p><b>${esc(name)}</b></p>
      <p class="mut" style="margin-top:6px">${esc(text)}</p>
      <dl class="dl" style="margin-top:12px"><dt>Total stock</dt><dd>${stock}</dd><dt>In Studio Add-ons</dt><dd>${addon}</dd>${book ? `<dt>In booking form add-ons</dt><dd>${book}</dd>` : ''}<dt>In Outside Rent</dt><dd>${out}</dd></dl>
      <p class="mut" style="margin-top:8px">Remove some from one list if you want to move them to the other.</p>
      <div class="acts"><button type="button" class="btn gold" data-sa-close>OK</button></div></div>`;
    sa.showModal();
    sa.querySelector('[data-sa-close]').focus();
}

/* Larger view of a valid ID (the file just picked, or the one already sent with a rental). */
export function showIdViewer({ url, pdf, title }) {
    const u = esc(url);
    showDialog(`
    <h2>${esc(title || 'Valid ID')}</h2>
    ${pdf ? `<iframe class="idframe" src="${u}" title="Valid ID (PDF)"></iframe>`
            : `<img class="idfull" src="${u}" alt="Valid ID" loading="lazy" decoding="async">`}
    <div class="acts">
      <a class="btn line" href="${u}" target="_blank" rel="noopener">Open in new tab</a>
      <button type="button" class="btn gold" data-close>Close</button>
    </div>`);
}

export const stampLabel = ts => new Date(ts).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
});

const ICON_OK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

const ICON_COPY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

const ICON_CAL = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

const ICON_PRINT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8" rx="1"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>';

const ICON_CHEV = '<svg class="ok-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

/* Success pop-up and booking / rental receipt (layout: css/receipt.css, matching Rental_Receipt_Prototype_v7.html).
   Stays open until the customer presses the button (no timer).
   shot = the sentence shown after "Take a screenshot of this page." (it is a booking summary, not a BIR official receipt).
   lines = [[label, value, optionalElementId]]. Every row is a label/value pair in the detail list; the
   Pick-up / Return / Session rows are plain rows here, like the prototype's modal.
   calendar = an event from shared/calendar.js (calendarEvent) -> adds "Add to calendar" and "Google Calendar" buttons. extraActions = [{ label, className, onClick }] buttons shown before the closing button (for example "Cancel rental"). */
export function showSuccess({ title, label, ref, lines, note, shot, icon, status, doneLabel, extraActions = [], extraHtml = '', calendar = null }) {
    const rows = lines || [];
    const kind = /rental/i.test(`${title} ${label}`) ? 'rental' : 'booking';
    const isRequest = /request sent/i.test(title);
    const isEquipment = /equipment/i.test(title);
    const docLabel = isRequest
        ? (isEquipment ? 'Equipment request' : `${kind === 'rental' ? 'Rental' : 'Booking'} request`)
        : (isEquipment ? 'Equipment summary' : `${kind === 'rental' ? 'Rental' : 'Booking'} summary`);
    const leadText = kind === 'rental' ? 'Present this along with a valid ID when picking up your equipment.' : 'Show this to our staff upon arrival to verify your studio booking.';
    okDlg.innerHTML = `
    <div class="in ok rc">
      <div class="rc-hd">
        <img class="rc-logo" src="${ASSETS}img/logo.png" alt="" width="40" height="40">
        <div class="rc-who"><b>Tower of Dove Music Studio</b><span class="rc-kind">${esc(docLabel)}</span></div>
      </div>
      <div class="rc-tick" aria-hidden="true">${ICON_OK}</div>
      <h2 class="rc-title">${esc(title)}</h2>
      ${status ? `<div class="rc-status">${status}</div>` : ''}
      <p class="rc-rl">${esc(label)}</p>
      <div class="rc-rb">
        <strong class="rc-code">${esc(ref)}</strong>
        <button type="button" class="rc-copy" id="ok-copy" aria-label="Copy reference code" title="Copy code">${ICON_COPY}<span class="rc-copy-t">Copy</span></button>
      </div>
      <div class="rc-links">
        ${calendar ? `<button type="button" class="rc-lk" id="ok-calbtn" aria-expanded="false" aria-controls="ok-calmenu">${ICON_CAL}<span>Add to calendar</span>${ICON_CHEV}</button>` : ''}
        <button type="button" class="rc-lk" id="ok-print">${ICON_PRINT}<span>Print summary</span></button>
      </div>
      ${calendar ? `<div class="ok-calmenu" id="ok-calmenu" hidden>
        <a class="ok-calopt" id="ok-gcal" href="${esc(googleCalendarUrl(calendar))}" target="_blank" rel="noopener">Google Calendar</a>
        <button type="button" class="ok-calopt" id="ok-ics">Apple / Outlook (.ics file)</button>
        <p class="ok-cal-note mut">${calendar.pending ? 'Saved as tentative until staff confirm. ' : ''}If you reschedule, add it again and the old entry is replaced.</p>
      </div>` : ''}
      ${rows.length ? `<dl class="rc-dl">${rows.map(l => `<div><dt>${esc(l[0])}</dt><dd${l[2] ? ` id="${esc(l[2])}"` : ''} class="${/^(Equipment )?total$/i.test(l[0]) ? 'tot' : /^paid in full$/i.test(l[1]) ? 'paid' : ''}">${esc(l[1])}</dd></div>`).join('')}</dl>` : ''}
      ${extraHtml ? `<div class="rc-extra">${extraHtml}</div>` : ''}
      <div class="rc-note">
        <p><b>${kind === 'rental' ? 'Rental' : 'Booking'} Reference Only:</b> Take a screenshot of this page or check your email for your confirmation copy. ${leadText}</p>
        <p class="rc-bir">(Note: This summary is for ${kind} verification only and is not a BIR-registered Official Receipt or Invoice.)</p>
      </div>
      ${extraActions.length ? `<div class="rc-xacts">${extraActions.map((action, actionIndex) => `<button type="button" class="btn ${esc(action.className || 'line')}" data-extra-action="${actionIndex}">${esc(action.label)}</button>`).join('')}</div>` : ''}
      <button type="button" class="btn gold rc-done" id="ok-done">${esc(doneLabel || 'Done')}</button>
    </div>`;
    okDlg.querySelectorAll('[data-extra-action]').forEach(actionButton => {
        actionButton.onclick = () => extraActions[Number(actionButton.dataset.extraAction)].onClick();
    });
    $('#ok-done').onclick = () => okDlg.close();
    $('#ok-copy').onclick = async e => {
        const btn = e.currentTarget, label = btn.querySelector('.rc-copy-t');
        try {
            await navigator.clipboard.writeText(ref);
            label.textContent = 'Copied';
            btn.classList.add('done');
        }
        catch (err) {
            label.textContent = 'Press and hold the code';
        }
        setTimeout(() => { label.textContent = 'Copy'; btn.classList.remove('done'); }, 2000);
    };
    $('#ok-print').onclick = () => window.print();   // css/print.css prints only this window
    if (calendar && $('#ok-calbtn')) {
        const calBtn = $('#ok-calbtn'), calMenu = $('#ok-calmenu');
        calBtn.onclick = () => {
            const open = calMenu.hidden;
            calMenu.hidden = !open;
            calBtn.setAttribute('aria-expanded', String(open));
        };
        $('#ok-ics').onclick = e => {
            downloadIcs(calendar);
            e.currentTarget.textContent = 'Calendar file saved';
        };
    }
    okDlg.showModal();
    $('#ok-done').focus();
    // a short tick on phones that support it, only for a new confirmation (not when re-opening a receipt)
    if (icon !== 'receipt' && navigator.vibrate && !reducedMotion()) {
        try { navigator.vibrate(30); } catch (err) { /* not allowed: ignore */ }
    }
}

/* ---- booking form (modal) ---- */
export const bkDlg = $('#bkdlg');
