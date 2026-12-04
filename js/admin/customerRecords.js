/* =====================================================================
   admin/customerRecords.js - Customer Records tab (OWNER ONLY)
   Everything customers did: booked, arrived, add-ons, payments, extensions, reschedules, cancellations, no-shows, fees.
   Reads public.customer_record (supabase/106_customer_records.sql).
   - The rows are written by the database only. This file only READS them (select), nothing here can add, edit or delete one.
   - Row Level Security lets only the Owner read the table, so even if someone unhides the tab, staff get an empty list.
   - Filters: customer / username / phone / reference, event type, account type, source, date range. Newest first, 25 rows per page,
     Details per row (facts and the Booking journey), CSV of everything that matches the filters.
   - When the search matches exactly one customer, a summary strip shows their 24 months (spent, visits, no-shows, usual lead time,
     fee incidents). It is computed from all of that customer's rows, not from the 25 on screen.
   - The table sits in a box of fixed height and every row has a fixed height, so filtering and paging never move the page.
   ===================================================================== */

import { sb } from '../config/supabaseClient.js';
import { ACT, OWNER, btn, emptyState, money, num } from './helpers.js';
import { csvDownload } from './export.js';
import { btnBusy, btnReset } from '../shared/btnState.js';
import { $, dayOffset, esc, reducedMotion, toast } from '../shared/utils.js';

const SEC = $('#a-custrec');

/* Staff never get this tab: it is taken out of the page, so there is nothing to show even with an edited URL or cache. */
if (!OWNER && SEC)
    SEC.remove();

const PAGE = 25;
const CSV_CAP = 20000;      // most rows one CSV holds (the table keeps 24 months)
const SUM_CAP = 5000;       // most rows read for one customer's summary strip

/* action code -> label, grouped by category. The database stores the code; unknown codes are shown as they are. */
const CATALOG = [
    ['Booking', [
        ['booking.booked', 'Booked'], ['booking.approved', 'Booking approved'], ['booking.rejected', 'Booking rejected'],
        ['booking.rescheduled', 'Rescheduled'], ['booking.extended', 'Extended'], ['booking.cancelled', 'Cancelled'],
        ['booking.started', 'Session started'], ['booking.completed', 'Session completed']]],
    ['Arrival', [
        ['arrival.checked_in', 'Checked in'], ['arrival.checkin_undone', 'Check-in undone'], ['arrival.running_late', 'Running late']]],
    ['Add-ons', [
        ['addon.requested', 'Add-on requested'], ['addon.approved', 'Add-on approved'], ['addon.rejected', 'Add-on rejected'],
        ['addon.cancelled', 'Add-on cancelled'], ['addon.issued', 'Add-on issued'], ['addon.returned', 'Add-on returned'],
        ['addon.swapped', 'Add-on swapped']]],
    ['Payments', [
        ['payment.sent', 'Payment sent'], ['payment.recorded', 'Payment recorded'], ['payment.verified', 'Payment verified'],
        ['payment.rejected', 'Payment rejected'], ['payment.balance_collected', 'Balance collected'],
        ['fee.late_paid', 'Late fee paid'], ['fee.damage_paid', 'Damage fee paid']]],
    ['Problems', [
        ['booking.no_show', 'No-show'], ['fee.late', 'Late fee'], ['fee.damage', 'Damage fee'], ['fee.adjusted', 'Fee changed'],
        ['fee.waived', 'Fee waived'], ['fee.deferred', 'Fee deferred']]]
];
const LABEL = new Map(CATALOG.flatMap(([, list]) => list));
const labelOf = code => LABEL.get(code) || code;

/* Outside rentals (OUT-...) share the add-on codes in the database. Only the wording changes: "Add-on requested" -> "Outside rental requested". */
const isOutside = r => !!r && ((r.details && r.details.rental_type === 'Outside') || /^OUT-/i.test(r.entity_ref || ''));
const labelFor = r => {
    const t = labelOf(r.action);
    return r.category === 'Add-ons' && isOutside(r) ? t.replace(/^Add-on/, 'Outside rental') : t;
};

/* what the person actually paid: these add up to "Spent" in the summary strip */
const SPENT = new Set(['payment.verified', 'payment.recorded', 'payment.balance_collected', 'fee.late_paid', 'fee.damage_paid']);

/* order of steps that share the same second (one transaction writes several), so the journey reads in the order things happen */
const STEP = ['booking.booked', 'addon.requested', 'payment.sent', 'payment.recorded', 'payment.verified', 'booking.approved', 'addon.approved',
    'arrival.running_late', 'arrival.checked_in', 'arrival.checkin_undone', 'booking.started', 'addon.issued', 'booking.extended', 'booking.rescheduled',
    'addon.swapped', 'addon.returned', 'payment.balance_collected', 'booking.completed', 'fee.late', 'fee.damage', 'fee.adjusted', 'fee.waived',
    'fee.deferred', 'fee.late_paid', 'fee.damage_paid', 'payment.rejected', 'booking.no_show', 'booking.cancelled', 'booking.rejected',
    'addon.rejected', 'addon.cancelled'];
const stepOf = code => {
    const i = STEP.indexOf(code);
    return i < 0 ? STEP.length : i;
};

const st = { page: 0, total: 0, rows: [], seq: 0, sumSeq: 0, ready: false, started: false, error: false };
const journeys = new Map();   // booking / rental reference -> rows already read for the Booking journey

/* ---------------------------------------------------------------- formatting (all in Manila time) */

const manila = (ts, o) => new Date(ts).toLocaleString('en-US', { timeZone: 'Asia/Manila', ...o });
const dateOf = ts => manila(ts, { month: 'short', day: 'numeric', year: 'numeric' });
const timeOf = ts => manila(ts, { hour: 'numeric', minute: '2-digit' });
const fullOf = ts => manila(ts, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) + ' (Manila)';
const shortOf = ts => manila(ts, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const csvTime = ts => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ts)).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};

const nextDay = iso => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
};

/* "3 days", "5 hr", "Same hour": the usual time between booking and the session */
function leadText(hours) {
    if (hours === null || !Number.isFinite(hours))
        return '-';
    if (hours < 1)
        return 'Same hour';
    if (hours < 24)
        return `${Math.round(hours)} hr`;
    const d = hours / 24;
    return `${(d < 10 ? d.toFixed(1) : String(Math.round(d))).replace(/\.0$/, '')} ${Math.round(d * 10) / 10 === 1 ? 'day' : 'days'}`;
}

/* staff names read "Rhea (Staff)", like the prototype; Customer, System and old unknowns stay as they are */
const byText = by => !by ? 'System' : ['Customer', 'System', 'Not recorded', 'Walk-in'].includes(by) ? by : `${by} (Staff)`;

const amountText = r => r.amount === null || r.amount === undefined || r.amount === '' ? '' : money(num(r.amount));

/* a Guest has no username: show the Guest tag instead */
const tagHtml = r => r.account_type === 'Guest'
    ? '<span class="cr-tag guest">Guest</span>'
    : (r.details && r.details.username ? `<span class="cr-tag user" title="Username">@${esc(r.details.username)}</span>` : '<span class="cr-tag user">Registered</span>');

/* the label and value pairs of the Details row (same set as the prototype: reference, studio, source, handled by, then what the event adds) */
const fact = (label, html, attrs = '') => `<div${attrs ? ' ' + attrs : ''}><dt>${esc(label)}</dt><dd>${html}</dd></div>`;

const rangeText = v => {
    if (!v || (!v.start_at && !v.end_at))
        return '';
    const t = x => manila(x, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return [v.start_at ? t(v.start_at) : '', v.end_at ? t(v.end_at) : ''].filter(Boolean).join(' to ');
};

function factsFor(r) {
    const d = r.details || {};
    const out = [
        fact('Reference', esc(r.entity_ref || '-')),
        fact('Studio', esc(r.studio || '-')),
        fact('Source', esc(r.source || '-')),
        fact('Handled by', esc(byText(r.handled_by)))
    ];
    if (d.method)
        out.push(fact('Method', esc(d.method)));
    if (d.gcash_reference)
        out.push(fact('GCash ref', esc(d.gcash_reference)));
    if (d.cash_tendered)
        out.push(fact('Cash received', esc(money(num(d.cash_tendered)))));
    if ((r.entity_ref || '').startsWith('TOD-'))
        out.push(fact('Paid so far', '', 'data-paid hidden'));      // filled in when the journey is read
    if (Array.isArray(d.items) && d.items.length)
        out.push(fact('Items', d.items.map(i => `${esc(i.name)} x${esc(i.quantity)}`).join(', ')));
    if (d.condition)
        out.push(fact('Condition', esc(d.condition)));
    if (d.reason || d.note)
        out.push(fact('Note', esc(d.reason || d.note)));
    if (d.until_at)
        out.push(fact('Deferred until', esc(manila(d.until_at, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }))));
    const before = rangeText(r.old_values), after = rangeText(r.new_values);
    if (before)
        out.push(fact('Before', esc(before)));
    if (after && before)
        out.push(fact('After', esc(after)));
    return out.join('');
}

/* ---------------------------------------------------------------- filters and query */

const val = id => ($('#' + id) ? $('#' + id).value : '');

const filters = () => ({ q: val('cr-q').trim(), act: val('cr-act'), acct: val('cr-acct'), src: val('cr-src'), from: val('cr-from'), to: val('cr-to') });

const isFiltered = f => !!(f.q || f.act || f.acct || f.src || f.from || f.to);

function applyFilters(query, f) {
    if (f.acct)
        query = query.eq('account_type', f.acct);
    if (f.src)
        query = query.eq('source', f.src);
    if (f.from)
        query = query.gte('created_at', f.from + 'T00:00:00+08:00');
    if (f.to)
        query = query.lt('created_at', nextDay(f.to) + 'T00:00:00+08:00');
    if (f.act)
        query = f.act.startsWith('cat:') ? query.eq('category', f.act.slice(4)) : query.eq('action', f.act);
    // customer name, username, phone digits or a reference. Only letters, digits and a few safe signs reach the filter.
    const q = f.q.replace(/[^\p{L}\p{N} .'@_-]/gu, '').trim();
    if (q) {
        const parts = [`customer_name.ilike.*${q}*`, `details->>username.ilike.*${q}*`, `entity_ref.ilike.*${q}*`, `related_ref.ilike.*${q}*`];
        const digits = q.replace(/\D/g, '');
        if (digits.length >= 4)
            parts.push(`details->>phone_digits.ilike.*${digits}*`);
        query = query.or(parts.join(','));
    }
    return query;
}

const COLS = 'record_id,created_at,customer_id,customer_name,account_type,action,category,description,entity_ref,related_ref,studio,source,amount,handled_by,old_values,new_values,details';

/* ---------------------------------------------------------------- drawing */

const box = () => $('#crb');

const bar = (w, cls) => `<i class="sk-b${cls ? ' ' + cls : ''}" style="width:${w}"></i>`;

/* the same placeholder markup as shared/skeleton.js (table), with the same number of rows as a page */
function skeleton() {
    const W = ['62%', '78%', '48%', '70%', '56%', '84%', '44%', '66%'];
    const rows = Array.from({ length: PAGE }, (_, r) =>
        `<div class="sk-tr" aria-hidden="true">${Array.from({ length: 6 }, (__, c) => bar(W[(r * 3 + c * 5) % W.length])).join('')}</div>`).join('');
    return `<div class="sk sk-table cr-sk" role="status" aria-label="Loading customer records"><span class="sk-sr">Loading</span>`
        + `<div class="sk-tr sk-th" aria-hidden="true">${Array.from({ length: 6 }, () => bar('52%')).join('')}</div>${rows}</div>`;
}

function stateBox(html) {
    box().innerHTML = `<div class="cr-state">${html}</div>`;
}

function setPager() {
    const pages = Math.max(1, Math.ceil(st.total / PAGE));
    $('#cr-prev').disabled = st.page <= 0;
    $('#cr-next').disabled = st.page >= pages - 1;
    $('#cr-page').textContent = st.total ? `Page ${st.page + 1} of ${pages}` : 'Page 1';
    const from = st.total ? st.page * PAGE + 1 : 0;
    $('#cr-meta').textContent = st.total ? `Showing ${from} to ${from + st.rows.length - 1} of ${st.total} ${st.total === 1 ? 'record' : 'records'}, newest first.` : '\u00a0';
}

function rowHtml(r, i) {
    const amt = amountText(r);
    return `<tr class="cr-r row-in" style="--ri-d:${Math.min(i, 12) * 28}ms" data-cat="${esc(r.category)}">
      <td class="c-time" data-l="When"><time datetime="${esc(r.created_at)}" title="${esc(fullOf(r.created_at))}"><b>${esc(dateOf(r.created_at))}</b><span class="mut">${esc(timeOf(r.created_at))}</span></time></td>
      <td class="c-who" data-l="Customer"><span class="cr-name" title="${esc(r.customer_name)}">${esc(r.customer_name)}</span>${tagHtml(r)}</td>
      <td class="c-act" data-l="Event"><span class="cr-chip" title="${esc(r.action)}">${esc(labelFor(r))}</span></td>
      <td class="c-desc" data-l="What happened"><span class="cr-clamp" title="${esc(r.description)}">${esc(r.description)}</span></td>
      <td class="c-amt" data-l="Amount">${amt ? `<b>${esc(amt)}</b>` : '<span class="mut">-</span>'}</td>
      <td class="c-det"><button type="button" class="btn sm line" data-act="cr-det" data-id="${r.record_id}" aria-expanded="false" aria-controls="cr-d-${r.record_id}">Details</button></td>
    </tr>
    <tr class="cr-d" id="cr-d-${r.record_id}" hidden><td colspan="6"><div class="cr-det-in">
      <dl class="cr-facts">${factsFor(r)}</dl>
      <div class="cr-jwrap">
        <h3 class="cr-jt">Booking journey</h3>
        <div class="cr-journey" data-ref="${esc(journeyRef(r))}" data-cur="${r.record_id}"><p class="mut cr-jmsg">Loading…</p></div>
      </div>
    </div></td></tr>`;
}

function drawRows() {
    const f = filters();
    if (!st.rows.length) {
        const filtered = isFiltered(f);
        return stateBox(emptyState({
            title: filtered ? 'No customer activity matches these filters' : 'No customer activity recorded yet',
            hint: filtered ? 'Try a different date range, event type, account type or search.' : 'Bookings, arrivals, add-ons, payments and fees appear here as customers act.',
            action: filtered ? btn('cr-clear', '', 'Clear filters', 1) : ''
        }));
    }
    box().innerHTML = `<div class="cr-scroll"><table class="cr-tbl"><thead><tr>
      <th class="c-time">When</th><th class="c-who">Customer</th><th class="c-act">Event</th><th class="c-desc">What happened</th><th class="c-amt">Amount</th><th class="c-det"><span class="cr-sr">Details</span></th>
      </tr></thead><tbody>${st.rows.map(rowHtml).join('')}</tbody></table></div>`;
}

function drawError(msg) {
    st.rows = [];
    st.total = 0;
    setPager();
    stateBox(`<div class="sk-fail" role="alert"><span>${esc(msg || 'Could not load customer records. Check your connection.')}</span>${btn('cr-retry', '', 'Try again', 1)}</div>`);
}

/* ---------------------------------------------------------------- Booking journey (read when Details is opened) */

/* the booking the row belongs to: its own reference, the booking an add-on belongs to, or the rental reference of an outside rental */
function journeyRef(r) {
    if (r.entity_ref && r.entity_ref.startsWith('TOD-'))
        return r.entity_ref;
    return r.related_ref || r.entity_ref || '';
}

/* plain words for each step, like the prototype ("Booked online", "Down payment verified", "Arrived") */
function stepLabel(x) {
    const d = x.details || {};
    switch (x.action) {
        case 'booking.booked': return x.source === 'Onsite' ? 'Booked onsite' : 'Booked online';
        case 'payment.verified': return d.payment_for === 'booking payment' && d.payment_option === 'down' ? 'Down payment verified' : 'Payment verified';
        case 'payment.sent': return d.payment_for === 'booking payment' && d.payment_option === 'down' ? 'Down payment sent' : 'Payment sent';
        case 'booking.approved': return 'Approved';
        case 'arrival.checked_in': return 'Arrived';
        default: return labelFor(x);
    }
}

function journeyHtml(rows, cur) {
    if (!rows.length)
        return '<p class="mut cr-jmsg">No other steps were recorded for this reference.</p>';
    const list = [...rows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || stepOf(a.action) - stepOf(b.action) || a.record_id - b.record_id);
    return `<ol class="cr-jlist">${list.map(x => `<li class="cr-j${x.record_id === cur ? ' cur' : ''}"${x.record_id === cur ? ' aria-current="step"' : ''}>
      <span class="cr-jdot" aria-hidden="true"></span><b>${esc(stepLabel(x))}</b> <time datetime="${esc(x.created_at)}" class="mut" title="${esc(fullOf(x.created_at))}">${esc(shortOf(x.created_at))}</time></li>`).join('')}</ol>`;
}

/* "Paid so far: PHP 1,050.00 of 1,750.00" from the booking's own records (payments, balance, fees paid; total = booking + extensions) */
function fillPaid(host, rows, ref) {
    const el = host.closest('.cr-det-in') && host.closest('.cr-det-in').querySelector('[data-paid]');
    if (!el)
        return;
    const mine = rows.filter(x => x.entity_ref === ref);
    const booked = mine.find(x => x.action === 'booking.booked');
    if (!booked || !booked.details || booked.details.total === undefined)
        return;
    const total = num(booked.details.total) + mine.filter(x => x.action === 'booking.extended').reduce((t, x) => t + num(x.amount), 0);
    const paid = mine.filter(x => SPENT.has(x.action)).reduce((t, x) => t + num(x.amount), 0);
    el.querySelector('dd').textContent = `${money(paid)} of ${money(total)}`;
    el.hidden = false;
}

async function loadJourney(host) {
    const ref = (host.dataset.ref || '').replace(/[^A-Za-z0-9_-]/g, '');
    const cur = +host.dataset.cur;
    if (!ref) {
        host.innerHTML = '<p class="mut cr-jmsg">This record has no reference.</p>';
        return;
    }
    if (journeys.has(ref)) {
        host.innerHTML = journeyHtml(journeys.get(ref), cur);
        fillPaid(host, journeys.get(ref), ref);
        return;
    }
    host.innerHTML = '<p class="mut cr-jmsg">Loading the journey…</p>';
    try {
        const res = await sb.from('customer_record').select(COLS).or(`entity_ref.eq.${ref},related_ref.eq.${ref}`)
            .order('created_at', { ascending: true }).order('record_id', { ascending: true }).limit(200);
        if (res.error)
            throw res.error;
        journeys.set(ref, res.data);
        host.innerHTML = journeyHtml(res.data, cur);
        fillPaid(host, res.data, ref);
    } catch (err) {
        console.error(err);
        host.innerHTML = '<p class="mut cr-jmsg">Could not load the journey. Close and open Details to try again.</p>';
    }
}

/* ---------------------------------------------------------------- summary strip (one customer) */

const sumBox = () => $('#cr-sum');

function hideSummary() {
    st.sumSeq++;
    const s = sumBox();
    s.hidden = true;
    s.innerHTML = '';
}

/* the customer id when every matching row belongs to the same customer, otherwise null */
async function singleCustomer(f) {
    if (!f.q)
        return null;
    const base = () => applyFilters(sb.from('customer_record').select('customer_id'), f);
    const [lo, hi] = await Promise.all([
        base().order('customer_id', { ascending: true }).limit(1),
        base().order('customer_id', { ascending: false }).limit(1)
    ]);
    if (lo.error || hi.error || !lo.data.length || !hi.data.length)
        return null;
    return lo.data[0].customer_id === hi.data[0].customer_id ? lo.data[0].customer_id : null;
}

function median(list) {
    if (!list.length)
        return null;
    const s = [...list].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function loadSummary(f) {
    const my = ++st.sumSeq;
    try {
        const id = await singleCustomer(f);
        if (my !== st.sumSeq)
            return;
        if (!id)
            return hideSummary();
        const rows = [];
        for (let from = 0; from < SUM_CAP; from += 1000) {
            const res = await sb.from('customer_record').select('created_at,customer_name,account_type,action,amount,entity_ref,details')
                .eq('customer_id', id).order('created_at', { ascending: false }).order('record_id', { ascending: false }).range(from, from + 999);
            if (res.error)
                throw res.error;
            rows.push(...res.data);
            if (res.data.length < 1000)
                break;
        }
        if (my !== st.sumSeq)
            return;
        if (!rows.length)
            return hideSummary();
        const spent = rows.filter(r => SPENT.has(r.action)).reduce((t, r) => t + num(r.amount), 0);
        const visits = new Set(rows.filter(r => r.action === 'booking.completed').map(r => r.entity_ref)).size;
        const noShows = rows.filter(r => r.action === 'booking.no_show').length;
        const lead = median(rows.filter(r => r.action === 'booking.booked' && r.details && r.details.lead_hours !== undefined).map(r => num(r.details.lead_hours)));
        const fees = rows.filter(r => r.action === 'fee.late' || r.action === 'fee.damage').length;
        const first = rows[0];
        const s = sumBox();
        s.innerHTML = `<div class="cr-sum-head"><b>${esc(first.customer_name)}</b>${first.account_type === 'Guest' ? '<span class="cr-tag guest">Guest</span>' : (first.details && first.details.username ? `<span class="cr-tag user">@${esc(first.details.username)}</span>` : '')}
          <span class="mut">All records of this customer in the last 24 months${rows.length >= SUM_CAP ? ` (the latest ${SUM_CAP})` : ''}.</span></div>
          <dl class="cr-sum-grid">
            <div><dt>Spent in 24 months</dt><dd>${esc(money(spent))}</dd></div>
            <div><dt>Visits</dt><dd>${visits}</dd></div>
            <div><dt>No-shows</dt><dd class="${noShows ? 'bad' : ''}">${noShows}</dd></div>
            <div><dt>Usual lead time</dt><dd>${esc(leadText(lead))}</dd></div>
            <div><dt>Fee incidents</dt><dd class="${fees ? 'warn' : ''}">${fees}</dd></div>
          </dl>`;
        s.hidden = false;
    } catch (err) {
        console.error(err);
        if (my === st.sumSeq)
            hideSummary();   // the strip is an extra: a failure here never blocks the list
    }
}

/* ---------------------------------------------------------------- loading */

async function load() {
    const my = ++st.seq;
    box().innerHTML = skeleton();
    box().setAttribute('aria-busy', 'true');
    $('#cr-prev').disabled = true;
    $('#cr-next').disabled = true;
    try {
        const f = filters();
        const from = st.page * PAGE;
        const res = await applyFilters(sb.from('customer_record').select(COLS, { count: 'exact' }), f)
            .order('created_at', { ascending: false }).order('record_id', { ascending: false }).range(from, from + PAGE - 1);
        if (my !== st.seq)
            return;   // a newer request replaced this one
        if (res.error)
            throw res.error;
        st.total = res.count || 0;
        // a page that no longer exists (the filters changed): go to the last one
        if (!res.data.length && st.total > 0 && st.page > 0) {
            st.page = Math.max(0, Math.ceil(st.total / PAGE) - 1);
            return load();
        }
        st.rows = res.data;
        journeys.clear();
        drawRows();
        setPager();
        loadSummary(f);
    } catch (err) {
        if (my !== st.seq)
            return;
        console.error(err);
        hideSummary();
        drawError(/42P01|does not exist/i.test(`${err.code} ${err.message}`) ? 'Customer Records is not set up yet. Run supabase/106_customer_records.sql first.' : '');
    } finally {
        if (my === st.seq)
            box().removeAttribute('aria-busy');
    }
}

function goFirstPage() {
    st.page = 0;
    return load();
}

/* ---------------------------------------------------------------- CSV */

async function exportCsv() {
    const b = $('#cr-csv');
    btnBusy(b, 'Preparing…');
    try {
        const f = filters();
        const out = [];
        for (let from = 0; from < CSV_CAP; from += 1000) {
            const res = await applyFilters(sb.from('customer_record').select(COLS), f)
                .order('created_at', { ascending: false }).order('record_id', { ascending: false }).range(from, from + 999);
            if (res.error)
                throw res.error;
            out.push(...res.data);
            if (res.data.length < 1000)
                break;
        }
        const label = f.from || f.to ? `${f.from || 'start'} to ${f.to || 'today'}` : 'All dates';
        const rows = out.map(r => [csvTime(r.created_at), r.customer_name, r.account_type, (r.details && r.details.username) || '', (r.details && r.details.phone) || '',
            r.category, labelFor(r), r.description, r.entity_ref || '', r.related_ref || '', r.studio || '', r.source || '',
            r.amount === null || r.amount === undefined ? '' : num(r.amount).toFixed(2), r.handled_by || '',
            r.old_values ? JSON.stringify(r.old_values) : '', r.new_values ? JSON.stringify(r.new_values) : '']);
        csvDownload(`tower-of-dove-customer-records-${f.from || f.to ? (f.from || 'start') + '_to_' + (f.to || dayOffset(0)) : dayOffset(0)}.csv`, [{
            head: ['Time (Manila)', 'Customer', 'Account type', 'Username', 'Phone', 'Category', 'Event', 'Description', 'Reference', 'Booking reference', 'Studio', 'Source', 'Amount (PHP)', 'Handled by', 'Before', 'After'],
            rows
        }], [['Tower of Dove Music Studio'], ['Customer records'], ['Dates', label], ['Records', rows.length + (out.length >= CSV_CAP ? ` (first ${CSV_CAP} only: narrow the dates for the rest)` : '')],
            ['Created', new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' })]]);
    } catch (err) {
        console.error(err);
        toast('Could not download the customer records: ' + (err.message || 'try again.'));
    } finally {
        btnReset(b);
    }
}

/* ---------------------------------------------------------------- setup (once, the first time the tab opens) */

const IDS = ['cr-q', 'cr-act', 'cr-acct', 'cr-src', 'cr-from', 'cr-to'];

function wire() {
    $('#cr-act').innerHTML = '<option value="">All events</option>'
        + CATALOG.map(([cat, list]) => `<optgroup label="${esc(cat)}"><option value="cat:${esc(cat)}">All ${esc(cat.toLowerCase())}</option>`
            + list.map(([code, label]) => `<option value="${esc(code)}">${esc(label)}</option>`).join('') + '</optgroup>').join('');

    ['cr-acct', 'cr-src', 'cr-from', 'cr-to', 'cr-act'].forEach(id => $('#' + id).addEventListener('change', goFirstPage));
    let t = 0;
    $('#cr-q').addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(goFirstPage, 350);
    });
    $('#cr-q').addEventListener('keydown', e => {
        if (e.key === 'Enter') {
            clearTimeout(t);
            goFirstPage();
        }
    });
    $('#cr-prev').addEventListener('click', () => {
        if (st.page > 0) {
            st.page--;
            load();
        }
    });
    $('#cr-next').addEventListener('click', () => {
        if (st.page < Math.ceil(st.total / PAGE) - 1) {
            st.page++;
            load();
        }
    });
    $('#cr-clear').addEventListener('click', () => ACT['cr-clear']());
    $('#cr-refresh').addEventListener('click', load);
    $('#cr-csv').addEventListener('click', exportCsv);
}

ACT['cr-clear'] = () => {
    IDS.forEach(id => {
        $('#' + id).value = '';
    });
    return goFirstPage();
};

ACT['cr-retry'] = () => load();

ACT['cr-det'] = (id, button) => {
    const row = $('#cr-d-' + id);
    if (!row)
        return;
    const open = row.hidden;
    row.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Hide' : 'Details';
    if (open) {
        const host = row.querySelector('.cr-journey');
        if (host)
            loadJourney(host);
        if (!reducedMotion())
            row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
};

/* called by index.js every time the Customer Records tab is opened */
export async function renderCustomerRecords() {
    if (!OWNER || !SEC)
        return;
    if (!st.started) {
        st.started = true;
        wire();
    }
    box().innerHTML = skeleton();
    // the database is the judge of who is the Owner (the cached role in the browser can be edited)
    const { data: isOwner, error } = await sb.rpc('is_owner');
    if (error || !isOwner) {
        [...IDS, 'cr-csv', 'cr-refresh', 'cr-clear', 'cr-prev', 'cr-next'].forEach(id => {
            $('#' + id).disabled = true;
        });
        return error ? drawError('') : stateBox(emptyState({ title: 'Only the owner can see customer records', hint: 'Ask the owner if you need something from it.' }));
    }
    return load();
}