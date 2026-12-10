/* =====================================================================
   admin/todayQueue.js - the floating "Today" dock, on every dashboard tab
   One card fixed at the bottom right (the alert bell in alerts.js is at the top right). It counts what needs doing today and
   shows the most urgent open row with its button. Clicking the header opens a list above the card. The minimize button turns
   the card into a 48px tile with a count badge; the minimized state lives in memory only (kept across tab switches, lost on
   reload, so the card always starts expanded).
   Rows are STATE, worked out again on every call from data the dashboard already loaded (no queries):
     1. Overdue return : an Active rental line, not returned, past its due time. One row per rental. Button: Open rental.
     2. Arrival        : an Approved booking starting today, within 2 hours (or already late) whose customer is not checked in.
                         Button: Check in (ACT 'bk-checkin'). Only when 87_booking_check_in.sql is installed (CHK_OK).
     3. Ending soon    : an In Progress session ending within 30 minutes (or over time). Button: Extend 1 hr, which opens the
                         existing Extend window (ACT 'bk-ext', staff_extend_session) with its payment choice. Never one-tap.
     4. Unpaid balance : a booking balance (Approved starting today or earlier / In Progress), unpaid damage fees and unpaid late fees. Button: Collect,
                         which opens the existing balance / collect windows. Never one-tap.
   2b. Rental to issue: an Approved outside rental whose pick-up day is today or earlier (counted with Arrivals). Button: Issue / Collect balance & issue.
   Order: overdue returns (oldest first), then arrivals and ending sessions together by time, then unpaid (oldest first).
   Buttons use data-act, so helpers.js runs the same "Are you sure?" questions and busy lock as everywhere else, and
   checkIn.js / bookings.js show the toast through afterAction().
   renderToday() is called by the render pipeline (index.js renderAll) and every 15 seconds so the countdowns stay current.
   ===================================================================== */

import { BK, CHK_OK, DMG, RL } from './data.js';
import { dmgOwed, dmgStatus } from './damage.js';
import { balanceOf } from './bookings.js';
import { checkInWindow, needsCheckIn } from './checkInInfo.js';
import { money, tOf, who } from './helpers.js';
import { openLateFees } from './overview.js';
import { arrivalButtonOpen, groups, issueLabel, rentalBalance, setRentalFilter, waitingArrival } from './rentals.js';
import { replacementPending } from './swapOffer.js';
import { esc, manilaDay, manilaParts } from '../shared/utils.js';

const MIN = 60000;
const ARRIVE_WINDOW = 120 * MIN;   // a booking arrival shows up 2 hours before the booking starts (the check-in window)
const END_WINDOW = 30 * MIN;       // a running session shows up 30 minutes before it ends
const EPS = 0.005;

const CLOCK = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const CHEV = '<svg class="icon td-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
const MINUS = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>';
const CLOSE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const FILTERS = [['all', 'All'], ['arrive', 'Arrivals'], ['end', 'Ending'], ['over', 'Overdue'], ['unpaid', 'Unpaid']];

/* kept in memory only: survives tab switches, not a reload */
let minimized = false, open = false, filter = 'all';
let dock, card, tile, trig, minBtn, panel, listEl, lastCard = '', lastList = '', rows = [];

const ms = v => {
    const n = v ? new Date(v).getTime() : NaN;
    return Number.isFinite(n) ? n : null;
};

const span = m => m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim() : `${Math.floor(m / 1440)} d`;

/* "in 25 min" / "10 min late" / "now" */
const when = (ts, now, late = 'late') => {
    const m = Math.round(Math.abs(ts - now) / MIN);
    if (m < 1)
        return 'now';
    return ts > now ? `in ${span(m)}` : `${span(m)} ${late}`;
};

/* ---------- the rows: built only from the loaded data ---------- */
function collect(now) {
    const over = [], timed = [], unpaid = [];

    // 1. overdue returns: one row per rental_ref, due the longest ago
    const byRef = new Map();
    RL.forEach(l => {
        const due = ms(l.due_at);
        if (l.status !== 'Active' || l.line_returned_at || due === null || due >= now)
            return;
        const cur = byRef.get(l.rental_ref);
        if (!cur || due < cur.ts)
            byRef.set(l.rental_ref, { l, ts: due });
    });
    byRef.forEach(({ l, ts }, ref) => over.push({
        type: 'over', key: `o:${ref}`, ts, tone: 'bad', title: l.customer_name || ref,
        sub: `${ref}, due ${tOf(l.due_at)}`, chip: when(ts, now), cta: 'Open rental', go: ref
    }));
    over.sort((a, b) => a.ts - b.ts);

    const today = manilaDay(0);
    BK.forEach(b => {
        const start = ms(b.start_at), end = ms(b.end_at);
        if (start === null || end === null)
            return;
        const startsByToday = manilaParts(start).date <= today;   // Manila day; a booking on a later day is not today's job
        // 2. arrivals
        if (CHK_OK && b.status === 'Approved' && startsByToday && start - now <= ARRIVE_WINDOW && end > now && needsCheckIn(b.booking_ref) && checkInWindow(b, now).ok)
            timed.push({
                type: 'arrive', key: `a:${b.booking_ref}`, ts: start, tone: start <= now ? 'warn' : 'info', title: b.customer_name,
                sub: `${b.booking_ref}, ${b.studio_name}, starts ${tOf(b.start_at)}`, chip: when(start, now),
                cta: 'Check in', act: 'bk-checkin', id: b.booking_ref
            });
        // 3. ending sessions (also one that is over time)
        if (b.status === 'In Progress' && end - now <= END_WINDOW)
            timed.push({
                type: 'end', key: `e:${b.booking_ref}`, ts: end, tone: end <= now ? 'bad' : 'warn', title: b.customer_name,
                sub: `${b.booking_ref}, ${b.studio_name}, ends ${tOf(b.end_at)}`, chip: end <= now ? `${when(end, now, 'over')}` : `ends ${when(end, now)}`,
                cta: 'Extend 1 hr', act: 'bk-ext', id: b.booking_ref
            });
        // 4a. booking balance. An Approved booking only counts on the day it starts (or later): one on a future date is not today's job.
        if (['Approved', 'In Progress'].includes(b.status) && balanceOf(b) > EPS
            && (b.status === 'In Progress' || startsByToday))
            unpaid.push({
                type: 'unpaid', key: `b:${b.booking_ref}`, ts: start, tone: 'warn', title: b.customer_name,
                sub: `${b.booking_ref}, balance ${money(balanceOf(b))}`, chip: 'Balance',
                cta: 'Collect', act: b.status === 'Approved' ? 'bk-go' : 'bk-done', id: b.booking_ref
            });
    });
    // 2b. rentals to hand over: an Approved (verified) outside rental whose pick-up day is today or earlier, or an add-on whose
    //     booking is already running. Its own unpaid balance is collected in the same step ("Collect balance & issue").
    //     An add-on still waiting for its booking to start is NOT listed: the booking row (Check in / Start) covers it.
    groups().forEach(g => {
        if (g.status !== 'Approved' || !g.lines.some(l => !l.line_returned_at) || replacementPending(g.ref))
            return;
        const bk = g.type === 'Add-on' && g.booking ? BK.find(x => x.booking_ref === g.booking) : null;
        if (g.type === 'Add-on' && (!bk || bk.status === 'Approved'))
            return;
        const at = ms(g.type === 'Outside' ? g.lines[0].pickup_date : bk.start_at);
        if (at === null || manilaParts(at).date > today)
            return;
        if (waitingArrival(g) && !arrivalButtonOpen(g))
            return;   // Mark arrived is hidden outside 8:00 AM to 10:00 PM
        const bal = rentalBalance(g);
        timed.push({
            type: 'arrive', key: `r:${g.ref}`, ts: at, tone: at <= now ? 'warn' : 'info', title: g.customer || g.ref,
            sub: `${g.ref}, ${g.type === 'Outside' ? 'outside rental' : 'add-on'} to issue${bal > EPS ? `, balance ${money(bal)}` : ''}`,
            chip: when(at, now), cta: waitingArrival(g) ? 'Mark arrived' : issueLabel(g), act: waitingArrival(g) ? 'rn-checkin' : 'rn-issue', id: g.ref
        });
    });
    timed.sort((a, b) => a.ts - b.ts);

    // 4b. unpaid damage fees
    [...new Set(DMG.filter(d => Number(d.amount) > 0).map(d => d.rental_ref))].filter(ref => dmgStatus(ref) === 'Unpaid').forEach(ref => {
        const list = DMG.filter(d => d.rental_ref === ref && Number(d.amount) > 0);
        unpaid.push({
            type: 'unpaid', key: `d:${ref}`, ts: Math.min(...list.map(d => ms(d.created_at) ?? now)), tone: 'warn',
            title: (list[0] || {}).customer_name || ref, sub: `${ref}, damage fee ${money(dmgOwed(ref))}`, chip: 'Damage fee',
            cta: 'Collect', act: 'dmg-open', id: ref
        });
    });
    // 4c. unpaid late fees
    const late = openLateFees();
    late.unpaid.forEach(ref => {
        const list = RL.filter(l => l.rental_ref === ref && l.late_fee_deferred && !l.late_fee_paid_at && Number(l.late_fee) > 0);
        unpaid.push({
            type: 'unpaid', key: `l:${ref}`, ts: Math.min(...list.map(l => ms(l.line_returned_at) ?? ms(l.due_at) ?? now)), tone: 'warn',
            title: (list[0] || {}).customer_name || ref, sub: `${ref}, late fee ${money(list.reduce((n, l) => n + Number(l.late_fee), 0))}`,
            chip: 'Late fee', cta: 'Collect', act: 'rn-latepay', id: ref
        });
    });
    unpaid.sort((a, b) => a.ts - b.ts);

    return [...over, ...timed, ...unpaid];
}

/* ---------- the DOM: built once, on document.body like the alert bell ---------- */
function ensure() {
    if (dock)
        return true;
    if (!who || (who.role !== 'owner' && who.role !== 'staff') || !document.body)
        return false;
    dock = document.createElement('div');
    dock.className = 'td-dock no-print';
    dock.innerHTML = `<section class="td-panel" id="td-panel" role="dialog" aria-labelledby="td-h" inert>
        <header class="td-phead"><h3 id="td-h">Today</h3><button type="button" class="td-x" id="td-close"><span>Close</span></button></header>
        <div class="td-filters" id="td-filters" role="group" aria-label="Filter"></div>
        <ul class="td-list" id="td-list"></ul>
        <footer class="td-foot">Updates every 15 seconds.</footer>
      </section>
      <section class="td-card" id="td-card" aria-label="Today">
        <div class="td-top">
          <button type="button" class="td-trig" id="td-trig" aria-expanded="false" aria-controls="td-panel">${CLOCK}<b>Today</b>${CHEV}</button>
          <button type="button" class="td-min" id="td-min" aria-label="Minimize Today" title="Minimize">${MINUS}</button>
        </div>
        <div class="td-chips" id="td-chips" role="group" aria-label="Counts"></div>
        <div class="td-next" id="td-next"></div>
      </section>
      <button type="button" class="td-tile" id="td-tile" aria-label="Show Today" title="Show Today" hidden>${CLOCK}<span class="td-badge" id="td-badge">0</span></button>`;
    document.body.appendChild(dock);
    card = dock.querySelector('#td-card');
    tile = dock.querySelector('#td-tile');
    trig = dock.querySelector('#td-trig');
    minBtn = dock.querySelector('#td-min');
    panel = dock.querySelector('#td-panel');
    listEl = dock.querySelector('#td-list');

    trig.addEventListener('click', () => setOpen(!open));
    dock.querySelector('#td-close').addEventListener('click', () => setOpen(false));
    minBtn.addEventListener('click', () => setMin(true));
    tile.addEventListener('click', () => setMin(false));
    dock.querySelector('#td-filters').addEventListener('click', e => {
        const f = e.target.closest('[data-flt]');
        if (!f)
            return;
        filter = f.dataset.flt;
        draw(true);
        dock.querySelector(`[data-flt="${filter}"]`)?.focus({ preventScroll: true });
    });
    // a row button: "Open rental" is ours; the others carry data-act and run through helpers.js. Either way the list closes.
    dock.addEventListener('click', e => {
        const g = e.target.closest('[data-td-open]');
        if (g) {
            setOpen(false, false);
            setRentalFilter('Overdue');
            location.hash = 'a-rent';
            return;
        }
        if (e.target.closest('[data-act]') && open)
            setOpen(false, false);
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && open)
            setOpen(false);
    });
    document.addEventListener('pointerdown', e => {
        if (open && !dock.contains(e.target))
            setOpen(false, false);
    });
    return true;
}

/* setOpen(next, refocus): open or close the list. On close, refocus = true gives the focus back to the header (Esc, Close). */
function setOpen(next, refocus = true) {
    if (!dock)
        return;
    open = !!next;
    dock.dataset.open = open;
    trig.setAttribute('aria-expanded', open);
    if (open) {
        panel.removeAttribute('inert');
        draw(true);
        dock.querySelector('#td-close').focus({ preventScroll: true });
    } else {
        const had = panel.contains(document.activeElement);
        panel.setAttribute('inert', '');
        if (had && refocus)
            (minimized ? tile : trig).focus({ preventScroll: true });
    }
}

function setMin(next) {
    minimized = next;
    if (next && open)
        setOpen(false, false);   // minimizing also closes the list
    draw();
    (next ? tile : minBtn).focus({ preventScroll: true });
}

/* ---------- drawing ---------- */
const rowHtml = (r, cls = '') => `<li class="td-row ${r.tone}${cls}" data-k="${esc(r.key)}"><div class="td-r1"><b>${esc(r.title)}</b><span class="td-pill ${r.tone}">${esc(r.chip)}</span></div>
    <p class="mut">${esc(r.sub)}</p>
    <div class="td-r3">${button(r)}</div></li>`;

const button = r => r.go
    ? `<button type="button" class="btn sm gold" data-td-open="${esc(r.go)}" data-f="b:${esc(r.key)}">${esc(r.cta)}</button>`
    : `<button type="button" class="btn sm ${r.type === 'unpaid' ? 'line' : 'gold'}" data-act="${r.act}" data-id="${esc(r.id)}" data-f="b:${esc(r.key)}">${esc(r.cta)}</button>`;

const matches = (r, f) => f === 'all' || r.type === f;

/* the "Now" line goes before the first upcoming arrival / ending row; with only late timed rows, before the first unpaid row */
function withNow(list, now) {
    let at = list.findIndex(r => (r.type === 'arrive' || r.type === 'end') && r.ts > now);
    if (at < 0)
        at = list.findIndex(r => r.type === 'unpaid');
    if (at < 0)
        at = list.length;
    return at;
}

export function renderToday() {
    if (!ensure())
        return;
    draw();
}

function draw(force) {
    const now = Date.now();
    rows = collect(now);
    const n = t => rows.filter(r => r.type === t).length;
    const c = { over: n('over'), arrive: n('arrive'), end: n('end'), unpaid: n('unpaid') };
    const tone = c.over ? 'bad' : rows.length ? 'warn' : 'ok';

    dock.dataset.min = minimized;
    card.hidden = minimized;
    tile.hidden = !minimized;
    card.dataset.tone = tone;
    card.dataset.over = c.over ? '1' : '0';
    tile.dataset.tone = tone;
    tile.dataset.over = c.over ? '1' : '0';
    document.body.classList.toggle('td-on', !minimized);
    dock.querySelector('#td-badge').textContent = rows.length > 99 ? '99+' : rows.length;
    tile.title = rows.length ? `Show Today: ${rows.length} to do${c.over ? `, ${c.over} overdue` : ''}` : 'Show Today: all clear';

    // card: chips + the most urgent row (the first row, since a finished row is gone from the data)
    const chip = (k, label, cls) => `<span class="td-chip ${cls}${c[k] ? '' : ' z'}"><b>${c[k]}</b>${label}</span>`;
    const next = rows[0];
    const cardHtml = chip('over', 'overdue', 'bad') + chip('arrive', 'arriving', 'info') + chip('end', 'ending', 'warn') + chip('unpaid', 'unpaid', 'warn')
        + '\u0001' + (next
            ? `<div class="td-r1"><b>${esc(next.title)}</b><span class="td-pill ${next.tone}">${esc(next.chip)}</span></div><p class="mut">${esc(next.sub)}</p><div class="td-r3">${button(next)}</div>`
            : '<p class="td-clear"><b>All clear.</b> Nothing to do right now.</p>');
    if (cardHtml !== lastCard || force) {
        lastCard = cardHtml;
        const [chips, nx] = cardHtml.split('\u0001');
        keepFocus(card, () => {
            dock.querySelector('#td-chips').innerHTML = chips;
            dock.querySelector('#td-next').innerHTML = nx;
        });
    }

    // list panel
    const fb = FILTERS.map(([id, label]) => {
        const k = id === 'all' ? rows.length : c[id];
        return `<button type="button" class="td-f${id === filter ? ' on' : ''}${id === 'over' && k ? ' bad' : ''}" data-flt="${id}" aria-pressed="${id === filter}"><b>${k}</b><span>${label}</span></button>`;
    }).join('');
    const shown = rows.filter(r => matches(r, filter));
    const at = withNow(shown, now);
    const listHtml = (shown.length
        ? shown.map((r, i) => (i === at ? '<li class="td-now" role="separator" aria-label="Now"><span>Now</span></li>' : '') + rowHtml(r)).join('') + (at >= shown.length ? '<li class="td-now" role="separator" aria-label="Now"><span>Now</span></li>' : '')
        : `<li class="td-empty">${filter === 'all' ? '<b>All clear.</b> Nothing to do right now.' : 'Nothing here right now.'}</li>`);
    const full = fb + '\u0001' + listHtml;
    if (full !== lastList || force) {
        lastList = full;
        keepFocus(panel, () => {
            dock.querySelector('#td-filters').innerHTML = fb;
            const st = listEl.scrollTop;
            listEl.innerHTML = listHtml;
            listEl.scrollTop = st;
        });
    }
    dock.querySelector('.td-foot').hidden = false;
}

/* redraw without losing the focused button */
function keepFocus(root, fn) {
    const a = document.activeElement, f = a && root.contains(a) ? (a.dataset.f || (a.dataset.flt ? 'f:' + a.dataset.flt : null)) : null;
    fn();
    if (f)
        [...root.querySelectorAll('[data-f],[data-flt]')].find(x => (x.dataset.f || 'f:' + x.dataset.flt) === f)?.focus({ preventScroll: true });
}