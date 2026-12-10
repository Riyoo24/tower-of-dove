/* =====================================================================
   admin/reports.js - Reports tab (owner only)
   Period + type selector, income table, bars.
   ===================================================================== */

import { BK, CUS, DMG, FIRST_LOAD, RL, STK, STU } from './data.js';
import { KPI, bkStatus, dOf, money2, num, tOf, tb, tbl } from './helpers.js';
import { buildAnalytics } from './analytics.js';
import { isCountedRentalLine, rentalDay } from './income.js';
import { addDays, buckets, delta, donut, hbars, pair, panel, trendCard } from './charts.js';
import { bkTbl, closeDrill, drill, lnTbl, openDrill, resetDrill, trTbl, traceRef } from './reportDrill.js';
import { mountRevenueChart } from './revenueChart.js';
import { csvDownload, plain, printSection, slug } from './export.js';
import { goFromCard, openLines } from './overview.js';
import { revealBooking } from './bookings.js';
import { dueB, dueLabel, lateDays, revealRental } from './rentals.js';
import { ledgerIn, revealTransaction } from './transactionRecords.js';
import { openActionMenu } from '../shared/actionMenu.js';
import { $, TODAY, badge, esc, manilaParts, pl, shortDate, sum, toast } from '../shared/utils.js';

/* ============================ 11. REPORTS ============================ */

const monthRange = iso => {
    const d = new Date(iso + 'T00:00:00Z');
    return [
        new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10),
        new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
    ];
};

const presetRange = p => p === 'Today' ? [TODAY, TODAY] : p === 'Week' ? [addDays(TODAY, -6), TODAY] : monthRange(TODAY);

let rp = 'Month', rt = 'Analytics', [cFrom, cTo] = presetRange('Month'), hc = null, cur = null, cmp = null, barSig = '';

const RT = {   // [full description under the report title, short hint in the Report dropdown]
    Analytics: ['Sales trend, busy times, studio utilisation, repeat customers and equipment usage. Days that have not happened yet are left out.', 'Sales, busy times, utilisation'],
    Booking: ['Total bookings, how many are confirmed, pending, completed or cancelled, bookings per day, per studio and per source.', 'Bookings by status and day'],
    Sales: ['Completed and returned transaction sales for studio bookings, equipment rentals and paid late or damage fees, matching Transaction Records.', 'Studio, equipment and fee sales'],
    Rental: ['How often each item was rented in this period and the sales earned from completed and returned rentals, by type and by category.', 'Items rented and sales'],
    Customer: ['Customers with completed or returned transactions in this period and how much they spent. Use View history for the details.', 'Who spent and how much'],
    Inventory: ['Current stock for each item: available, in use and low stock. This is a snapshot, so the period filter does not apply.', 'Stock now, ignores the period'],
    Returns: ['Rentals returned on time or late, and equipment that is overdue right now.', 'On time, late and overdue']
};

const GROUPS = [
    ['Overview', ['Analytics']],
    ['Activity', ['Booking', 'Sales', 'Rental', 'Customer', 'Returns']],
    ['Stock', ['Inventory']]
];

const RI = {
    chart: '<path d="M3 3v18h18"/><path d="M8 16v-5M13 16V7M18 16v-8"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'
};

const ico = n => `<svg class="rf-ic" viewBox="0 0 24 24" aria-hidden="true">${RI[n]}</svg>`;
const ck = on => `<span class="eq-ck" aria-hidden="true">${on ? '\u2713' : ''}</span>`;
const fmtD = iso => shortDate(iso) + ', ' + iso.slice(0, 4);

function rangeOf() {
    return [cFrom <= cTo ? cFrom : cTo, cFrom <= cTo ? cTo : cFrom];
}

function rangeText(lo, hi) {
    if (lo === hi)
        return fmtD(lo);
    if (lo.slice(0, 4) !== hi.slice(0, 4))
        return fmtD(lo) + ' to ' + fmtD(hi);
    return shortDate(lo) + ' to ' + shortDate(hi) + ', ' + hi.slice(0, 4);
}

const periodHint = p => {
    const [a, b] = presetRange(p);
    return a === b ? shortDate(a) : shortDate(a) + ' to ' + shortDate(b);
};

const atEnd = () => rangeOf()[1] >= TODAY;

const isDef = () => {
    const [mLo, mHi] = presetRange('Month');
    return rt === 'Analytics' && rp === 'Month' && cFrom === mLo && cTo === mHi;
};

const reportItems = () => GROUPS.flatMap(([g, list]) => [
    { label: esc(g), disabled: true, cls: 'rf-h' },
    ...list.map(n => ({
        act: n,
        label: `${ck(rt === n)}${esc(n)} <span class="mut">${esc(RT[n][1])}</span>`
    }))
]);

const periodItems = () => [
    { label: 'Quick', disabled: true, cls: 'rf-h' },
    ...['Today', 'Week', 'Month'].map(p => ({
        act: p,
        label: `${ck(rp === p)}${esc(p)} <span class="mut">${esc(periodHint(p))}</span>`
    })),
    { label: 'Other', disabled: true, cls: 'rf-h' },
    {
        act: 'Custom',
        label: `${ck(rp === 'Custom')}Custom range <span class="mut">Pick two dates</span>`
    }
];

function renderFilterBar(lo, hi, inv) {
    const el = $('#rf');
    if (!el)
        return;
    const cus = rp === 'Custom' && !inv, def = isDef(), end = atEnd();
    const sig = `${rt}|${rp}|${lo}|${hi}|${inv}|${def}|${end}|${TODAY}`;
    if (sig === barSig && el.firstElementChild && !el.querySelector('.sk-q'))
        return;
    barSig = sig;
    el.innerHTML = `<div class="rf-f"><label>Report</label><button type="button" class="btn line menu-btn rf-btn" id="rf-report" aria-haspopup="menu" aria-expanded="false">${ico('chart')}<b>${esc(rt)}</b><span aria-hidden="true">&#9662;</span></button></div>`
        + `<div class="rf-f"><label>Period</label><button type="button" class="btn line menu-btn rf-btn" id="rf-period" aria-haspopup="menu" aria-expanded="false"${inv ? ' aria-disabled="true" title="Stock is a snapshot, so the period does not apply"' : ''}>${ico('cal')}<b>${inv ? 'Not used' : rp === 'Custom' ? 'Custom range' : esc(rp)}</b><span aria-hidden="true">&#9662;</span></button></div>`
        + (inv || cus ? '' : `<div class="rf-f"><label>Dates</label><div class="rf-step"><button type="button" class="btn line rf-arr" id="rf-prev" aria-label="Previous period">&lsaquo;</button><span class="rf-rng" id="rf-rng" aria-live="polite">${esc(rangeText(lo, hi))}</span><button type="button" class="btn line rf-arr" id="rf-next" aria-label="Next period"${end ? ' disabled' : ''}>&rsaquo;</button></div></div>`)
        + (cus ? `<div class="rf-f"><label for="rf-from">From</label><input type="date" id="rf-from" value="${esc(lo)}" max="${TODAY}"></div><div class="rf-f"><label for="rf-to">To</label><input type="date" id="rf-to" value="${esc(hi)}" max="${TODAY}"></div><div class="rf-f"><label class="rf-sp" aria-hidden="true">&nbsp;</label><button type="button" class="btn" id="rf-apply">Apply</button></div>` : '')
        + `<div class="rf-f rf-end"${def ? ' hidden' : ''}><label class="rf-sp" aria-hidden="true">&nbsp;</label><button type="button" class="btn sm line" id="rf-reset">Reset</button></div>`;
}

function stepPeriod(dir) {
    const [a, b] = rangeOf();
    if (rp === 'Month') {
        const d = new Date(a + 'T00:00:00Z');
        d.setUTCMonth(d.getUTCMonth() + dir, 1);
        [cFrom, cTo] = monthRange(d.toISOString().slice(0, 10));
    } else {
        const n = Math.round((new Date(b) - new Date(a)) / 864e5) + 1;
        cFrom = addDays(a, dir * n);
        cTo = addDays(b, dir * n);
    }
    renderReports();
    const fBtn = $(dir < 0 ? '#rf-prev' : '#rf-next');
    const target = fBtn && !fBtn.disabled ? fBtn : $('#rf-prev');
    if (target)
        target.focus();
}

/* Used by the Overview bar chart: show the Booking report for one single day */
export function setReportDay(day) {
    rp = 'Custom';
    rt = 'Booking';
    cFrom = cTo = day;
    hc = null;
    renderReports();
}

/* Used by the Overview chart: the Booking report for two days side by side (day before, chosen day) */
export function setReportCompare(from, to) {
    rp = 'Custom';
    rt = 'Booking';
    cFrom = from;
    cTo = to;
    cmp = [from, to];
    hc = null;
    renderReports();
}

export function renderReports() {
    if (!FIRST_LOAD)   // nothing loaded yet: keep the loading skeleton (shared/skeleton.js) instead of drawing an empty report
        return;
    /* the comparison lasts only while the report still shows exactly those two days (changing the period, dates or report ends it) */
    if (cmp && !(rp === 'Custom' && rt === 'Booking' && cFrom === cmp[0] && cTo === cmp[1]))
        cmp = null;
    resetDrill();   // the records panels belong to the report on screen
    const [lo, hi] = rangeOf(), inR = d => d >= lo && d <= hi, inv = rt === 'Inventory';
    const bks = BK.filter(b => inR(dOf(b.start_at)));
    const lines = RL.filter(l => isCountedRentalLine(l, BK) && inR(rentalDay(l, BK)));
    const recs = ledgerIn(lo, hi);
    const label = cmp ? shortDate(cmp[0]) + ' compared with ' + shortDate(cmp[1]) : rangeText(lo, hi);
    const wide = h => `<div class="card" style="margin-top:16px"><h3 style="margin-bottom:8px">${h}</h3><div id="h1"></div></div>`;
    /* every KPI card opens the records behind it in its own tab, for this period (see goFromCard in overview.js) */
    const at = (kind, arg, a = lo, z = hi) => `${kind}:${arg}@${a},${z}`;
    const qs = o => new URLSearchParams(o).toString();
    const tr = (params, a = lo, z = hi) => `tr:${qs(params)}@${a},${z}`;
    /* the period just before this one, for the "vs" lines (a half-over month is compared by the days that have happened) */
    const eff = hi > TODAY ? TODAY : hi, span = Math.max(0, Math.round((new Date(eff) - new Date(lo)) / 864e5) + 1);
    const pHi = addDays(lo, -1), pLo = addDays(lo, -(span || 1)), inP = d => d >= pLo && d <= pHi;
    const vs = span === 1 ? 'yesterday' : `previous ${span} days`;
    const dl = (a, b, inv) => span ? delta(a, b, vs, inv) : '';
    const linesIn = f => RL.filter(l => isCountedRentalLine(l, BK) && f(rentalDay(l, BK)));
    let mount = null;
    /* the trend card of a report: bars (or a line) over the period; a bar opens the records behind it. money = pesos, else a count */
    const chart = o => {
        const money = !!o.money, f = money ? money2 : String, b = buckets(lo, o.hi || eff, o.recs, o.when, o.val, f, o.ddFor);
        const t = trendCard({ title: o.title + (b.oneDay ? ' by hour' : b.weekly ? ' per week' : ' per day'), note: `${o.note} per ${b.per}. Click a bar to see the records behind it.`, items: b.items, per: b.per, what: o.what, fmt: f, axis: money ? undefined : String, int: !money, prev: o.prev, vs });
        mount = t.mount;
        return `<div style="margin-top:16px">${t.html}</div>`;   // the same gap under the KPI row as in Analytics
    };
    /* a ring slice: its number is the count of its records, which open when it is clicked */
    const slice = (label, list, tf, go) => [label, list.length, drill(label, go, () => tf(list))];
    let k = [], body = '', sec = [], post = () => {
    };

    if (rt === 'Booking') {
        const c = s => bks.filter(b => bkStatus(b.status) === s).length;
        const st = [
            ['Completed', c('Completed')],
            ['Confirmed', c('Confirmed') + c('Active')],
            ['Pending', c('Pending')],
            ['Cancelled', c('Cancelled') + c('Rejected')]
        ];
        const pbks = BK.filter(b => inP(dOf(b.start_at))), pc = x => pbks.filter(b => bkStatus(b.status) === x).length;
        const goComp = tr({ status: 'Completed', svc: 'studio' });
        const goCanc = c('Rejected') ? at('bk', 'Cancelled+Rejected') : tr({ status: 'Cancelled', svc: 'studio' });
        k = [
            ['Total bookings', bks.length, dl(bks.length, pbks.length), at('bk', 'All')],
            ['Confirmed', st[1][1], dl(st[1][1], pc('Confirmed') + pc('Active')), at('bk', 'Confirmed+Active')],
            ['Pending', st[2][1], dl(st[2][1], pc('Pending')), at('bk', 'Pending')],
            ['Completed', st[0][1], dl(st[0][1], pc('Completed')), goComp],
            ['Cancelled', st[3][1], dl(st[3][1], pc('Cancelled') + pc('Rejected'), true), goCanc]
        ];
        const bs = x => bks.filter(b => bkStatus(b.status) === x), src = {}, goBk = at('bk', 'All');
        bks.forEach(b => {
            const x = b.source || 'Unknown';
            (src[x] = src[x] || []).push(b);
        });
        const latest = bks.slice().sort((a, b) => new Date(b.start_at) - new Date(a.start_at)).slice(0, 8);
        body = chart({ title: 'Bookings', note: 'Bookings starting', what: 'bookings', recs: bks, when: b => manilaParts(b.start_at), val: () => 1, prev: pbks.length, ddFor: (rs, n, bLo, bHi) => drill(`Bookings ${n}`, at('bk', 'All', bLo, bHi), () => bkTbl(rs)) })
            + pair(
                panel('Booking status', donut([slice('Completed', bs('Completed'), bkTbl, goComp), slice('Confirmed', [...bs('Confirmed'), ...bs('Active')], bkTbl, at('bk', 'Confirmed+Active')), slice('Pending', bs('Pending'), bkTbl, at('bk', 'Pending')), slice('Cancelled', [...bs('Cancelled'), ...bs('Rejected')], bkTbl, goCanc)]), 'Click a slice to see its bookings.'),
                panel('Bookings by studio', donut(STU.map(x => slice(x.name, bks.filter(b => b.studio_id === x.studio_id), bkTbl, at('bk', 'All|' + qs({ studio: x.studio_id }))))), 'Click a slice to see its bookings.'),
                panel('Where bookings come from', donut(Object.entries(src).map(([x, l]) => slice(x, l, bkTbl, at('bk', 'All|' + qs({ src: x }))))), 'Online, walk-in and other sources.'))
            + panel('Latest bookings', latest.length
                ? tbl(['Reference', 'Customer', 'Studio', 'When', 'Status', 'Total'], latest.map(b => [traceRef(b.booking_ref), esc(b.customer_name), esc(b.studio_name), `${shortDate(dOf(b.start_at))}, ${tOf(b.start_at)}`, esc(bkStatus(b.status)), money2(b.total_amount)]))
                    + `<div style="margin-top:10px"><button type="button" class="btn sm line" data-go="${esc(goBk)}">Open all in Bookings</button></div>`
                : '<p class="mut">No bookings in this period.</p>');
        sec = [
            { title: 'Bookings by status', head: ['Status', 'Bookings'], rows: st.map(x => [x[0], x[1]]) },
            { title: 'Bookings by studio', head: ['Studio', 'Bookings'], rows: STU.map(s => [s.name, bks.filter(b => b.studio_id === s.studio_id).length]) },
            {
                title: 'Booking list',
                head: ['Reference', 'Customer', 'Studio', 'Date', 'Start', 'Hours', 'Status', 'Source', 'Payment status', 'Total (PHP)', 'Balance due (PHP)'],
                rows: bks.slice().sort((a, b) => new Date(a.start_at) - new Date(b.start_at)).map(b => [b.booking_ref, b.customer_name, b.studio_name, dOf(b.start_at), tOf(b.start_at), Math.round(num(b.hours)), bkStatus(b.status), b.source || '', b.payment_status || '', num(b.total_amount), num(b.balance_due)])
            }
        ];
        if (cmp) {
            /* opened from the Overview chart: the two days side by side, with the change */
            const [da, db] = cmp, list = sec[2];
            const A = bks.filter(b => dOf(b.start_at) === da), Z = bks.filter(b => dOf(b.start_at) === db);
            const cnt = (a, s) => a.filter(b => bkStatus(b.status) === s).length;
            const live = a => a.filter(b => !['Cancelled', 'Rejected'].includes(b.status));
            const hrs = a => Math.round(sum(live(a).map(b => num(b.hours))) * 10) / 10;
            const val = a => sum(live(a).map(b => num(b.total_amount)));
            const chg = (a, b, f = String) => a === b ? 'No change' : (b > a ? '\u25B2 +' : '\u25BC \u2212') + f(Math.abs(b - a)) + (a > 0 ? ` (${Math.round(Math.abs(b - a) / a * 100)}%)` : '');
            const m = [
                ['Total bookings', A.length, Z.length],
                ['Confirmed', cnt(A, 'Confirmed') + cnt(A, 'Active'), cnt(Z, 'Confirmed') + cnt(Z, 'Active')],
                ['Pending', cnt(A, 'Pending'), cnt(Z, 'Pending')],
                ['Completed', cnt(A, 'Completed'), cnt(Z, 'Completed')],
                ['Cancelled', cnt(A, 'Cancelled') + cnt(A, 'Rejected'), cnt(Z, 'Cancelled') + cnt(Z, 'Rejected')]
            ];
            const hA = hrs(A), hZ = hrs(Z), vA = val(A), vZ = val(Z);
            const head = n => [n, shortDate(da), shortDate(db), 'Change'];
            const studios = STU.map(s => [s.name, A.filter(b => b.studio_id === s.studio_id).length, Z.filter(b => b.studio_id === s.studio_id).length]);
            const goCmp = [
                at('bk', 'All', db, db),
                at('bk', 'Confirmed+Active', db, db),
                at('bk', 'Pending', db, db),
                tr({ status: 'Completed', svc: 'studio' }, db, db),
                cnt(Z, 'Rejected') ? at('bk', 'Cancelled+Rejected', db, db) : tr({ status: 'Cancelled', svc: 'studio' }, db, db)
            ];
            k = m.map((x, i) => [x[0], x[2], `vs ${x[1]} on ${shortDate(da)}`, goCmp[i]]);   // the cards open the chosen day
            sec = [
                { title: 'Comparison', head: head('Metric'), rows: [...m.map(x => [x[0], x[1], x[2], x[2] - x[1]]), ['Hours booked', hA, hZ, Math.round((hZ - hA) * 10) / 10], ['Booked value (PHP)', vA, vZ, vZ - vA]] },
                { title: 'Bookings by studio', head: head('Studio'), rows: studios.map(x => [x[0], x[1], x[2], x[2] - x[1]]) },
                list
            ];
            body = wide(shortDate(da) + ' compared with ' + shortDate(db))
                + '<div class="card" style="margin-top:16px"><h3 style="margin-bottom:8px">Bookings by studio</h3><div id="h2"></div></div>';
            post = () => {
                tb('h1', head('Metric'), [...m.map(x => [x[0], x[1], x[2], chg(x[1], x[2])]), ['Hours booked', hA, hZ, chg(hA, hZ)], ['Booked value', money2(vA), money2(vZ), chg(vA, vZ, money2)]]);
                tb('h2', head('Studio'), studios.map(x => [esc(x[0]), x[1], x[2], chg(x[1], x[2])]));
            };
        }
    } else if (rt === 'Sales') {
        const paidRecs = recs.filter(r => r.total > 0);
        const sv = sum(recs.map(r => r.sf)), ev = sum(recs.map(r => r.ef)), lv = sum(recs.map(r => r.lf)), dv = sum(recs.map(r => r.df)), fv = sum(recs.map(r => r.xf)), tv = sum(recs.map(r => r.total));
        const dmgOwed = DMG.filter(d => ['Unpaid', 'Pending'].includes(d.status) && num(d.amount) > 0);
        const lateOwed = RL.filter(l => l.late_fee_deferred && !l.late_fee_paid_at && num(l.late_fee) > 0);
        const dmgOwedAmt = sum(dmgOwed.map(d => num(d.amount))), lateOwedAmt = sum(lateOwed.map(l => num(l.late_fee))), owedTotal = dmgOwedAmt + lateOwedAmt;
        const prs = ledgerIn(pLo, pHi), psv = sum(prs.map(r => r.sf)), pev = sum(prs.map(r => r.ef)), pfv = sum(prs.map(r => r.xf)), ptv = sum(prs.map(r => r.total));
        const goRev = tr({ mode: 'rev' }), goStuRev = tr({ svc: 'studio', mode: 'studio-rev' }), goEqRev = tr({ svc: 'equip', mode: 'equip-rev' }), goFees = tr({ mode: 'fees-paid' });
        k = [
            ['Studio sales', money2(sv), dl(sv, psv), goStuRev],
            ['Equipment sales', money2(ev), dl(ev, pev), goEqRev],
            ['Late & damage fees', money2(fv), fv > 0 ? `Late ${money2(lv)} &middot; Damage ${money2(dv)}` : dl(fv, pfv), goFees],
            ['Total sales', money2(tv), dl(tv, ptv), goRev],
            ['Fees still unpaid', money2(owedTotal), owedTotal > 0 ? `Damage ${money2(dmgOwedAmt)} &middot; Late ${money2(lateOwedAmt)}` : '', 'pay:Unpaid+Pending|Fee']
        ];
        const closedEq = recs.flatMap(r => r.eqLines);
        const eqInc = STK.map(e => {
            const matches = closedEq.filter(x => x.l.equipment_id === e.equipment_id);
            return { e, l: matches.map(x => ({ ...x.l, _sales: x.sales })), v: Math.round(sum(matches.map(x => x.sales)) * 100) / 100 };
        }).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
        const feePaid = recs.flatMap(r => r.feeRows);
        const byDay = [...new Set(paidRecs.map(r => r.iso))].sort().map(d => {
            const m = paidRecs.filter(r => r.iso === d);
            return [d, Math.round(sum(m.map(r => r.sf)) * 100) / 100, Math.round(sum(m.map(r => r.ef)) * 100) / 100, Math.round(sum(m.map(r => r.xf)) * 100) / 100, Math.round(sum(m.map(r => r.total)) * 100) / 100, m.length];
        });
        sec = [
            { title: 'Sales by studio (PHP)', head: ['Studio', 'Sales'], rows: STU.map(s => [s.name, Math.round(sum(recs.filter(r => r.studio === s.name).map(r => r.sf)) * 100) / 100]) },
            { title: 'Rental sales by equipment (PHP)', head: ['Equipment', 'Sales'], rows: eqInc.map(x => [x.e.name, x.v]) },
            { title: 'Sales by day (PHP)', head: ['Day', 'Studio sales', 'Equipment sales', 'Late & damage fees', 'Total sales', 'Records'], rows: byDay },
            { title: 'Late & damage fees paid in this period (PHP)', head: ['Reference', 'Customer', 'Type', 'Item', 'Fee', 'Paid by', 'Date'], rows: feePaid.map(f => [f.bookingRef || f.ref, f.who, f.kind, f.item, Math.round(f.amount * 100) / 100, f.method || '', f.date]) }
        ];
        const hiSales = paidRecs.reduce((m, r) => r.iso > m ? r.iso : m, eff);
        body = chart({
            title: 'Sales', note: 'Completed and returned transaction sales', what: 'sales', money: true, prev: ptv, hi: hiSales,
            recs: paidRecs, when: r => ({ date: r.iso, hour: r.hour }), val: r => r.total,
            ddFor: (rs, n, bLo, bHi) => drill(`Sales ${n}`, tr({ mode: 'rev' }, bLo, bHi), () => trTbl(rs))
        })
            + pair(
                panel('Sales by source', donut([
                    ['Studio', sv, drill('Studio sales', goStuRev, () => trTbl(recs.filter(r => r.sf > 0), 'sf'))],
                    ['Equipment', ev, drill('Equipment sales', goEqRev, () => trTbl(recs.filter(r => r.ef > 0), 'ef'))],
                    ['Late & damage fees', fv, drill('Late & damage fees', goFees, () => trTbl(recs.filter(r => r.xf > 0), 'xf'))]
                ], money2), 'Studio bookings, equipment rentals and paid fees. Click a slice for the records.'),
                panel('Sales by studio', donut(STU.map(s => {
                    const m = recs.filter(r => r.studio === s.name && r.sf > 0);
                    return [s.name, sum(m.map(r => r.sf)), drill(`${s.name} sales`, tr({ studio: s.name, svc: 'studio', mode: 'studio-rev' }), () => trTbl(m, 'sf'))];
                }), money2), 'Studio room sales only.'))
            + pair(
                panel('Rental sales by equipment', hbars(eqInc.slice(0, 8).map(x => [x.e.name, money2(x.v), x.v, drill(`${x.e.name}: sales`, tr({ eq: String(x.e.equipment_id), svc: 'equip', mode: 'equip-rev' }), () => lnTbl(x.l))])), 'Completed and returned equipment sales. Click a row to see its rental lines.'),
                panel('Late & damage fees paid in this period', feePaid.length
                    ? tbl(['Reference', 'Customer', 'Type', 'Item', 'Fee', 'Paid by', 'Date'], feePaid.map(f => [traceRef(f.bookingRef || f.ref, f.ref), esc(f.who), esc(f.kind), esc(f.item), money2(f.amount), esc(f.method || '-'), shortDate(f.date)]))
                    : '<p class="mut">None paid in this period.</p>'));
    } else if (rt === 'Rental') {
        const closedEq = recs.flatMap(r => r.eqLines);
        const pClosedEq = ledgerIn(pLo, pHi).flatMap(r => r.eqLines);
        const by = STK.map(e => {
            const ls = lines.filter(l => l.equipment_id === e.equipment_id);
            const sales = Math.round(sum(closedEq.filter(x => x.l.equipment_id === e.equipment_id).map(x => x.sales)) * 100) / 100;
            return {
                id: e.equipment_id,
                n: e.name,
                cat: e.category_name || '',
                times: sum(ls.map(l => l.quantity)),
                income: sales,
                ls
            };
        }).filter(x => x.times > 0 || x.income > 0).sort((a, b) => b.times - a.times || b.income - a.income);
        const pLines = linesIn(inP), pItems = sum(pLines.map(l => l.quantity)), pInc = sum(pClosedEq.map(x => x.sales));
        const totalSales = Math.round(sum(recs.map(r => r.ef)) * 100) / 100;
        const goRnValid = at('rn', 'All|valid=1');
        k = [
            ['Items rented', sum(by.map(x => x.times)), dl(sum(by.map(x => x.times)), pItems), goRnValid],
            ['Rental sales', money2(totalSales), dl(totalSales, pInc), tr({ svc: 'equip', mode: 'equip-rev' })],
            ['Most rented', by.length && by[0].times > 0 ? esc(by[0].n) : 'None', by.length && by[0].times > 0 && by[0].cat ? `<span class="so-cat">${esc(by[0].cat)}</span>` : '', by.length && by[0].times > 0 ? at('rn', 'All|' + qs({ eq: by[0].id, valid: 1 })) : goRnValid]
        ];
        sec = [{ title: 'Rental activity', head: ['Equipment', 'Category', 'Items rented', 'Sales (PHP)'], rows: by.map(x => [x.n, x.cat, x.times, x.income]) }];
        const cats = {}, qty = l => l.quantity;
        by.forEach(x => {
            if (!x.ls.length)
                return;
            const c = x.cat || 'Other';
            (cats[c] = cats[c] || []).push(...x.ls);
        });
        const lineWhen = l => {
            const bk = l.rental_type === 'Add-on' && l.booking_ref ? BK.find(b => b.booking_ref === l.booking_ref) : null;
            return manilaParts((bk && bk.start_at) || l.pickup_date || l.created_at);
        };
        const hiRent = lines.reduce((m, l) => {
            const d = rentalDay(l, BK);
            return d > m ? d : m;
        }, eff);
        body = chart({ title: 'Items rented', note: 'Equipment items scheduled or rented', what: 'rentals', recs: lines, hi: hiRent, when: lineWhen, val: qty, prev: pItems, ddFor: (rs, n, bLo, bHi) => drill(`Rentals ${n}`, at('rn', 'All|valid=1', bLo, bHi), () => lnTbl(rs)) })
            + pair(
                panel('Rental type', donut(['Add-on', 'Outside'].map(t => {
                    const l = lines.filter(x => x.rental_type === t);
                    return [t, sum(l.map(qty)), drill(`${t} rentals`, at('rn', 'All|' + qs({ type: t, valid: 1 })), () => lnTbl(l))];
                })), 'Add-on with a booking, or outside rental.'),
                panel('Rented by category', donut(Object.entries(cats).map(([c, l]) => [c, sum(l.map(qty)), drill(`${c}: rentals`, at('rn', 'All|' + qs({ cat: c, valid: 1 })), () => lnTbl(l))])), 'Click a slice to see its rental lines.'))
            + wide('Rental activity');
        post = () => tb('h1', ['Equipment', 'Category', 'Items rented', 'Sales'], by.map(x => [esc(x.n), x.cat ? `<span class="so-cat">${esc(x.cat)}</span>` : '-', String(x.times), money2(x.income)]));
    } else if (rt === 'Customer') {
        const paidRecs = recs.filter(r => r.total > 0);
        const sp = {};
        const get = (id, n) => (sp[id] = sp[id] || {
            id,
            n,
            s: [],
            q: [],
            f: [],
            ss: 0,
            qs: 0,
            fs: 0
        });
        paidRecs.forEach(r => {
            const c = get(r.cid, r.name);
            if (r.sf > 0) {
                c.s.push(r);
                c.ss += r.sf;
            }
            if (r.eqLines.length)
                r.eqLines.forEach(x => c.q.push({ ...x.l, _sales: x.sales, _iso: r.iso }));
            else if (r.ef > 0)
                c.q.push({ rental_type: r.type === 'Outside rental' ? 'Outside' : 'Add-on', booking_ref: r.type === 'Outside rental' ? '' : r.ref, rental_ref: r.ref, equipment_name: r.status + ' rental', quantity: 1, _sales: r.ef, _iso: r.iso });
            c.qs += r.ef;
            if (r.feeRows.length)
                c.f.push(...r.feeRows);
            c.fs += r.xf;
        });
        const cu = Object.values(sp).map(c => ({
            ...c,
            t: Math.round((c.ss + c.qs + c.fs) * 100) / 100
        })).filter(c => c.t > 0).sort((a, b) => b.t - a.t);
        if (hc && !cu.find(x => x.id === hc))
            hc = null;
        const acct = id => (CUS.find(c => c.customer_id === id) || {}).account_type;
        const pRecs = ledgerIn(pLo, pHi).filter(r => r.total > 0);
        const pIds = new Set(pRecs.map(r => r.cid)), pSpent = sum(pRecs.map(r => r.total));
        const reg = cu.filter(c => acct(c.id) === 'Registered'), gst = cu.filter(c => acct(c.id) === 'Guest'), spent = sum(cu.map(c => c.t));
        const goCuAll = at('cu', 'all|spent'), goCuReg = at('cu', 'Registered|spent'), goCuGst = at('cu', 'Guest|spent');
        k = [
            ['Customers who spent', cu.length, dl(cu.length, pIds.size), goCuAll],
            ['Registered', reg.length, '', goCuReg],
            ['Guests', gst.length, '', goCuGst],
            ['Total spent', money2(spent), dl(spent, pSpent), tr({ mode: 'rev' })]
        ];
        sec = [{ title: 'Customer spending', head: ['Customer', 'Account', 'Studio bookings (PHP)', 'Equipment (PHP)', 'Late & damage fees (PHP)', 'Total spent (PHP)'], rows: cu.map(c => [c.n, acct(c.id) || '', Math.round(c.ss * 100) / 100, Math.round(c.qs * 100) / 100, Math.round(c.fs * 100) / 100, c.t]) }];
        const cuTbl = list => ({
            head: ['Customer', 'Account', 'Studio bookings', 'Equipment', 'Fees', 'Total spent'],
            rows: list.map(c => [esc(c.n), esc(acct(c.id) || '-'), money2(c.ss), money2(c.qs), money2(c.fs), money2(c.t)]),
            total: 'Total ' + money2(sum(list.map(c => c.t)))
        });
        const hiSpend = paidRecs.reduce((m, r) => r.iso > m ? r.iso : m, eff);
        body = chart({ title: 'Spending', note: 'Completed and returned transaction spending', what: 'spending', money: true, prev: pSpent, hi: hiSpend, recs: paidRecs, when: r => ({ date: r.iso, hour: r.hour }), val: r => r.total, ddFor: (rs, n, bLo, bHi) => drill(`Spending ${n}`, tr({ mode: 'rev' }, bLo, bHi), () => trTbl(rs)) })
            + pair(
                panel('Customers by account', donut([['Registered', reg.length, drill('Registered customers who spent', goCuReg, () => cuTbl(reg))], ['Guests', gst.length, drill('Guests who spent', goCuGst, () => cuTbl(gst))]]), 'Customers who spent in this period. Click a slice for the customers.'),
                panel('Spending by source', donut([
                    ['Studio bookings', sum(cu.map(c => c.ss)), drill('Studio booking spending', tr({ svc: 'studio', mode: 'studio-rev' }), () => trTbl(paidRecs.filter(r => r.sf > 0), 'sf'))],
                    ['Equipment', sum(cu.map(c => c.qs)), drill('Equipment spending', tr({ svc: 'equip', mode: 'equip-rev' }), () => trTbl(paidRecs.filter(r => r.ef > 0), 'ef'))],
                    ['Late & damage fees', sum(cu.map(c => c.fs)), drill('Late & damage fees', tr({ mode: 'fees-paid' }), () => trTbl(paidRecs.filter(r => r.xf > 0), 'xf'))]
                ], money2), 'Studio bookings, equipment rentals and paid fees.'))
            + wide('Customer spending') + '<div id="h2"></div>';
        post = () => {
            tb('h1', ['Customer', 'Total spent', ''], cu.map(x => [
                esc(x.n),
                money2(x.t),
                `<button class="btn sm ${x.id === hc ? '' : 'line'}" data-h="${x.id}">View history</button>`
            ]));
            const x = cu.find(y => y.id === hc);
            if (x)
                $('#h2').innerHTML = `<div class="card" style="margin-top:16px"><div class="row"><h3>Spending history: ${esc(x.n)}</h3><button class="btn sm line" data-x="1">Close</button></div><p class="mut" style="margin:4px 0 12px">${label}</p>
        <h3 style="font-size:14px">Studio rooms booked</h3>${tbl(['Booking', 'Studio', 'Date', 'Duration', 'Amount'], x.s.map(y => [
                    traceRef(y.ref),
                    esc(y.studio),
                    shortDate(y.iso),
                    esc(y.len),
                    money2(y.sf)
                ]))}
        <h3 style="font-size:14px;margin-top:14px">Equipment rented</h3>${tbl(['Order', 'Equipment', 'Qty', 'Date', 'Amount'], x.q.map(y => [traceRef(y.rental_type === 'Add-on' ? (y.booking_ref || y.rental_ref) : y.rental_ref, y.rental_ref), esc(y.equipment_name), String(y.quantity), shortDate(y._iso || rentalDay(y, BK)), money2(y._sales)]))}
        ${x.f.length ? `<h3 style="font-size:14px;margin-top:14px">Late &amp; damage fees</h3>${tbl(['Order', 'Type', 'Item', 'Date', 'Amount'], x.f.map(y => [traceRef(y.bookingRef || y.ref, y.ref), esc(y.kind), esc(y.item), shortDate(y.date), money2(y.amount)]))}` : ''}
        <div class="tot"><span>Total spent</span><span>${money2(x.t)}</span></div></div>`;
        };
    } else if (rt === 'Returns') {
        const done = RL.filter(l => l.line_returned_at && inR(dOf(l.line_returned_at)));
        const late = done.filter(l => lateDays(l) > 0).length, ontime = done.length - late;
        const ov = openLines().filter(l => l.days_overdue > 0);
        const pDone = RL.filter(l => l.line_returned_at && inP(dOf(l.line_returned_at))), pLate = pDone.filter(l => lateDays(l) > 0).length;
        const goRetOn = tr({ mode: 'ret-on' }), goRetLate = tr({ mode: 'ret-late' }), goRetAll = tr({ mode: 'ret' });
        k = [
            ['Returned on time', ontime, dl(ontime, pDone.length - pLate), goRetOn],
            ['Returned late', late, dl(late, pLate, true), goRetLate],
            ['Currently overdue', ov.length, '', 'rn:Overdue'],
            ['On-time rate', done.length ? Math.round(ontime / done.length * 100) + '%' : '-', '', goRetAll]
        ];
        sec = [
            { title: 'Return status', head: ['Status', 'Count'], rows: [['Returned on time', ontime], ['Returned late', late], ['Overdue now', ov.length]] },
            { title: 'Overdue rentals right now', head: ['Order', 'Customer', 'Equipment', 'Quantity', 'Days overdue'], rows: ov.map(l => [l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref, l.customer_name, l.equipment_name, l.quantity, l.days_overdue]) }
        ];
        const ref = l => traceRef(l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref, l.rental_ref);
        const rtTbl = ls => ({
            head: ['Order', 'Customer', 'Item', 'Returned', 'Timing'],
            rows: ls.map(l => [ref(l), esc(l.customer_name), `${esc(l.equipment_name)} x${l.quantity}`, shortDate(dOf(l.line_returned_at)), lateDays(l) > 0 ? 'Late' : 'On time'])
        });
        const odTbl = ls => ({
            head: ['Order', 'Customer', 'Item', 'Return by', 'Days overdue'],
            rows: ls.map(l => [ref(l), esc(l.customer_name), `${esc(l.equipment_name)} x${l.quantity}`, dueLabel(l), String(l.days_overdue)])
        });
        const doneLate = done.filter(l => lateDays(l) > 0), doneOn = done.filter(l => lateDays(l) <= 0), g = {};
        ov.forEach(l => (g[l.equipment_name] = g[l.equipment_name] || []).push(l));
        body = chart({ title: 'Rentals returned', note: 'Items returned', what: 'returns', recs: done, when: l => manilaParts(l.line_returned_at), val: () => 1, prev: pDone.length, ddFor: (rs, n, bLo, bHi) => drill(`Returned ${n}`, tr({ mode: 'ret' }, bLo, bHi), () => rtTbl(rs)) })
            + pair(
                panel('Return status', donut([['Returned on time', doneOn.length, drill('Returned on time', goRetOn, () => rtTbl(doneOn))], ['Returned late', doneLate.length, drill('Returned late', goRetLate, () => rtTbl(doneLate))], ['Overdue now', ov.length, drill('Overdue right now', 'rn:Overdue', () => odTbl(ov))]]), 'Click a slice to see the rentals.'),
                panel('Overdue days by equipment', donut(Object.entries(g).map(([n, l]) => [n, sum(l.map(x => x.days_overdue * x.quantity)), drill(`${n}: overdue`, 'rn:Overdue|' + qs({ eq: n }), () => odTbl(l))]), x => pl(x, 'day')), 'Days overdue times quantity, right now.'))
            + '<div class="card" style="margin-top:16px"><h3 style="margin-bottom:8px">Overdue rentals right now</h3><div id="h3"></div></div>';
        post = () => {
            tb('h3', ['Order', 'Customer', 'Equipment', 'Return by', 'Overdue'], ov.map(l => [
                ref(l),
                esc(l.customer_name),
                esc(l.equipment_name),
                dueLabel(l),
                dueB(l)
            ]));
        };
    } else if (rt === 'Analytics') {
        const an = buildAnalytics(lo, hi);
        k = an.k;
        sec = an.sections;
        body = an.html;
        post = () => {
            if (an.revenue)
                mountRevenueChart(an.revenue);
        };
    } else {
        k = [
            ['Items in stock', sum(STK.map(e => e.total_quantity)), '', 'eq:all'],
            ['Available', sum(STK.map(e => e.available)), '', 'eq:avail'],
            ['In use', sum(STK.map(e => e.in_use)), '', 'eq:inuse'],
            ['Low stock', STK.filter(e => e.stock_status === 'Low' || e.stock_status === 'In Use' || e.stock_status === 'Out of Stock').length, '', 'eq:low']
        ];
        sec = [{ title: 'Stock by equipment', head: ['Equipment', 'Total', 'Available', 'In use', 'Status'], rows: STK.map(e => [e.name, e.total_quantity, e.available, e.in_use, e.stock_status]) }];
        const cat = {}, owned = e => e.owned_quantity ?? e.total_quantity;
        STK.forEach(e => {
            const c = e.category_name || 'Other';
            (cat[c] = cat[c] || []).push(e);
        });
        const stTbl = list => ({
            head: ['Item', 'Category', 'Owned', 'Available', 'In use', 'Out of service', 'Status'],
            rows: list.map(e => [esc(e.name), esc(e.category_name || '-'), String(owned(e)), String(e.available), String(e.in_use), String(e.out_of_service ?? 0), badge(e.stock_status)]),
            total: `Owned ${sum(list.map(owned))} &middot; Available ${sum(list.map(e => e.available))} &middot; In use ${sum(list.map(e => e.in_use))} &middot; Out of service ${sum(list.map(e => e.out_of_service ?? 0))}`
        });
        const have = f => STK.filter(e => f(e) > 0);
        body = pair(
            panel('Stock by category', donut(Object.entries(cat).map(([c, l]) => [c, sum(l.map(owned)), drill(`${c}: stock`, 'eq:cat=' + encodeURIComponent(c), () => stTbl(l))])), 'Items owned. Click a slice for the items.'),
            panel('Stock right now', donut([
                ['Available', sum(STK.map(e => e.available)), drill('Items with stock available', 'eq:avail', () => stTbl(have(e => e.available)))],
                ['In use', sum(STK.map(e => e.in_use)), drill('Items in use', 'eq:inuse', () => stTbl(have(e => e.in_use)))],
                ['Out of service', sum(STK.map(e => e.out_of_service ?? 0)), drill('Items out of service', 'eq:oos', () => stTbl(have(e => e.out_of_service ?? 0)))]
            ]), 'Available, in use or out of service.'))
            + panel('Lowest availability', hbars(STK.slice().sort((a, b) => a.available / (owned(a) || 1) - b.available / (owned(b) || 1)).slice(0, 8).map(e => [e.name, `${e.available} of ${owned(e)}`, e.available, drill(e.name, 'eq:item=' + e.equipment_id, () => stTbl([e]))])), 'Available out of owned, lowest first. Click a row for the item.')
            + wide('Stock by equipment');
        post = () => tb('h1', ['Equipment', 'Total', 'Available', 'In use', 'Status'], STK.map(e => [
            esc(e.name),
            String(e.total_quantity),
            String(e.available),
            String(e.in_use),
            badge(e.stock_status)
        ]));
    }

    renderFilterBar(lo, hi, inv);
    cur = { name: `tower-of-dove-${slug(rt)}-report-${inv ? TODAY : lo + (lo === hi ? '' : '_to_' + hi)}.csv`, title: rt + ' report', label: inv ? 'Current stock' : label, k, sec };
    $('#rp').innerHTML = `<div class="print-head rp-head" aria-hidden="true"><b>Tower of Dove Music Studio</b><span>${esc(rt)} report &middot; ${esc(cur.label)} &middot; created ${esc(new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }))}</span></div>`
        + `<div class="card" style="margin-bottom:16px"><div class="row" style="align-items:flex-start;gap:12px;flex-wrap:wrap"><div style="min-width:0;flex:1 1 320px"><h2>${esc(rt)} report</h2><p class="mut">${inv ? '' : 'Showing ' + esc(label) + '. '}${RT[rt][0]}</p></div>`
        + `<div class="rp-export no-print"><button class="btn sm line" data-exp="csv" title="Download this report as a spreadsheet file">Download CSV</button><button class="btn sm line" data-exp="pdf" title="Opens the print window. Choose Save as PDF as the printer.">Save as PDF</button></div></div></div>`
        + `<div class="grid g4">${k.map(x => KPI(x[0], x[1], null, x[2], x[3])).join('')}</div>`
        + body;
    post();
    if (mount)
        mountRevenueChart(mount);   // the trend card of every report except Analytics (which mounts its own in post)
}

/* a KPI card opens its records (a button or field inside the card keeps its own job) */
const repCard = e => {
    const c = e.target.closest('[data-go]');
    return c && !e.target.closest('button, a, input, select') ? c : null;
};
/* a bar, ring slice or ranking row opens the records behind it (admin/reportDrill.js) */
const repDd = e => {
    const d = e.target.closest('[data-dd]');
    return d && !e.target.closest('button, a, input, select') ? d : null;
};
$('#a-rep').addEventListener('rp-pick', e => e.detail.dd ? openDrill(e.detail.dd, e.target) : closeDrill());
$('#a-rep').addEventListener('keydown', e => {
    if (e.key === 'Escape')
        return closeDrill();
    if (e.key !== 'Enter' && e.key !== ' ')
        return;
    const d = repDd(e), c = d || repCard(e);
    if (!c)
        return;
    e.preventDefault();
    if (d)
        openDrill(d.dataset.dd, d);
    else
        goFromCard(c.dataset.go);
});

$('#a-rep').addEventListener('click', e => {
    const trLink = e.target.closest('a[data-trace]');
    if (trLink) {
        e.preventDefault();
        const ref = trLink.dataset.ref, kind = trLink.dataset.trace;
        return kind === 'tr' ? revealTransaction(ref) : kind === 'rn' ? revealRental(ref) : revealBooking(ref);
    }
    const c = repCard(e);
    if (c)
        return goFromCard(c.dataset.go);
    const d = repDd(e);
    if (d)
        return openDrill(d.dataset.dd, d);
    const x = e.target.closest('button');
    if (!x)
        return;
    if (x.dataset.go)
        return goFromCard(x.dataset.go);   // "Open in Bookings" on a records panel or a table card
    if (x.dataset.ddx)
        return closeDrill();
    if (x.dataset.exp) {
        if (!cur)
            return;
        if (x.dataset.exp === 'pdf')
            return printSection($('#a-rep'));
        const kpis = { title: 'Summary', head: ['Metric', 'Value'], rows: cur.k.map(y => [y[0], plain(y[1])]) };
        const hasSummary = cur.sec.some(y => y.title === 'Summary');
        return csvDownload(cur.name, hasSummary ? cur.sec : [kpis, ...cur.sec], [['Tower of Dove Music Studio'], [cur.title], ['Period', cur.label], ['Created', new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' })]]);
    }
    if (x.id === 'rf-report') {
        return openActionMenu(x, reportItems(), id => {
            rt = id;
            hc = null;
            renderReports();
            const b = $('#rf-report');
            if (b)
                b.focus();
        }, { align: 'left', minWidth: Math.max(x.offsetWidth, 260) });
    }
    if (x.id === 'rf-period') {
        if (rt === 'Inventory')
            return toast('Stock is a snapshot, so the period does not apply');
        return openActionMenu(x, periodItems(), p => {
            if (p !== 'Custom')
                [cFrom, cTo] = presetRange(p);   // Custom keeps the dates that were on screen
            rp = p;
            renderReports();
            const b = $('#rf-period');
            if (b)
                b.focus();
        }, { align: 'left', minWidth: Math.max(x.offsetWidth, 260) });
    }
    if (x.id === 'rf-prev')
        return stepPeriod(-1);
    if (x.id === 'rf-next')
        return stepPeriod(1);
    if (x.id === 'rf-apply') {
        let f = $('#rf-from').value, t = $('#rf-to').value;
        if (!f || !t)
            return toast('Pick both dates first');
        if (f > t)
            [f, t] = [t, f];
        if (t > TODAY)
            t = TODAY;
        if (f > TODAY)
            f = TODAY;
        cFrom = f;
        cTo = t;
        cmp = null;
        barSig = '';
        renderReports();
        return toast('Showing ' + rangeText(cFrom, cTo));
    }
    if (x.id === 'rf-reset') {
        rt = 'Analytics';
        rp = 'Month';
        [cFrom, cTo] = presetRange('Month');
        hc = null;
        cmp = null;
        renderReports();
        const b = $('#rf-report');
        if (b)
            b.focus();
        return;
    }
    if (x.dataset.h !== undefined)
        hc = +x.dataset.h;
    else if (x.dataset.x !== undefined)
        hc = null;
    else
        return;
    renderReports();
});