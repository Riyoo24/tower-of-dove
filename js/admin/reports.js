/* =====================================================================
   admin/reports.js - Reports tab (owner only)
   Period + type selector, income table, bars.
   ===================================================================== */

import { BK, CUS, DMG, FIRST_LOAD, PAY, REV, RL, STK, STU } from './data.js';
import { KPI, bkStatus, dOf, money2, num, tOf, tb, tbl } from './helpers.js';
import { buildAnalytics } from './analytics.js';
import { lineIncome } from './income.js';
import { addDays, buckets, delta, donut, hbars, pair, panel, trendCard } from './charts.js';
import { bkTbl, closeDrill, drill, lnTbl, openDrill, payTbl, resetDrill, revTbl } from './reportDrill.js';
import { mountRevenueChart } from './revenueChart.js';
import { csvDownload, plain, printSection, slug } from './export.js';
import { goFromCard, openLines } from './overview.js';
import { dueB, dueLabel, lateDays } from './rentals.js';
import { $, TODAY, badge, dayOffset, esc, manilaParts, pad, pl, shortDate, sum } from '../shared/utils.js';

/* ============================ 11. REPORTS ============================ */

let rp = 'Month', rt = 'Analytics', cFrom = dayOffset(-30), cTo = TODAY, hc = null, cur = null, cmp = null;

const RT = {   // the order here is the order of the report buttons; the first one opens by default
    Analytics: 'Revenue trend, busy times, studio utilisation, repeat customers and equipment usage. Days that have not happened yet are left out.',
    Booking: 'Total bookings, how many are confirmed, pending, completed or cancelled, and bookings per studio.',
    Sales: 'Verified payments for studio bookings and equipment, split by studio and by equipment. Damage fees are a separate line: they count only once they are Paid and are not part of the revenue above.',
    Rental: 'How often each item was rented and the income it earned (estimated from rental lines).',
    Customer: 'Customers who spent in this period and how much. Use View history for the details.',
    Inventory: 'Current stock for each item: available, in use and low stock. This is a snapshot, so the period filter does not apply.',
    Returns: 'Rentals returned on time or late, and equipment that is overdue right now.'
};

function rangeOf() {
    if (rp === 'Today')
        return [TODAY, TODAY];
    if (rp === 'Week')
        return [dayOffset(-6), TODAY];
    if (rp === 'Month') {
        const y = +TODAY.slice(0, 4), m = +TODAY.slice(5, 7);
        return [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`];
    }
    return [cFrom <= cTo ? cFrom : cTo, cFrom <= cTo ? cTo : cFrom];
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
    const lines = RL.filter(l => !['Rejected', 'Cancelled'].includes(l.status) && inR(dOf(l.created_at)));
    const revs = REV.filter(r => inR(r.day));
    const label = cmp ? shortDate(cmp[0]) + ' compared with ' + shortDate(cmp[1]) : lo === hi ? shortDate(lo) : shortDate(lo) + ' to ' + shortDate(hi);
    const wide = h => `<div class="card" style="margin-top:16px"><h3 style="margin-bottom:8px">${h}</h3><div id="h1"></div></div>`;
    /* every KPI card opens the records behind it in its own tab, for this period (see goFromCard in overview.js) */
    const at = (kind, arg, a = lo, z = hi) => `${kind}:${arg}@${a},${z}`;
    /* the period just before this one, for the "vs" lines (a half-over month is compared by the days that have happened) */
    const eff = hi > TODAY ? TODAY : hi, span = Math.max(0, Math.round((new Date(eff) - new Date(lo)) / 864e5) + 1);
    const pHi = addDays(lo, -1), pLo = addDays(lo, -(span || 1)), inP = d => d >= pLo && d <= pHi;
    const vs = span === 1 ? 'yesterday' : `previous ${span} days`;
    const dl = (a, b, inv) => span ? delta(a, b, vs, inv) : '';
    const linesIn = f => RL.filter(l => !['Rejected', 'Cancelled'].includes(l.status) && f(dOf(l.created_at)));
    let mount = null;
    /* the trend card of a report: bars (or a line) over the period; a bar opens the records behind it. money = pesos, else a count */
    const chart = o => {
        const money = !!o.money, f = money ? money2 : String, b = buckets(lo, eff, o.recs, o.when, o.val, f, o.ddFor);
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
        k = [
            ['Total bookings', bks.length, dl(bks.length, pbks.length), at('bk', 'All')],
            ['Confirmed', st[1][1], dl(st[1][1], pc('Confirmed') + pc('Active')), at('bk', 'Confirmed+Active')],
            ['Pending', st[2][1], dl(st[2][1], pc('Pending')), at('bk', 'Pending')],
            ['Completed', st[0][1], dl(st[0][1], pc('Completed')), at('bk', 'Completed')],
            ['Cancelled', st[3][1], dl(st[3][1], pc('Cancelled') + pc('Rejected'), true), at('bk', 'Cancelled+Rejected')]
        ];
        const bs = x => bks.filter(b => bkStatus(b.status) === x), src = {}, goBk = at('bk', 'All');
        bks.forEach(b => {
            const x = b.source || 'Unknown';
            (src[x] = src[x] || []).push(b);
        });
        const latest = bks.slice().sort((a, b) => new Date(b.start_at) - new Date(a.start_at)).slice(0, 8);
        body = chart({ title: 'Bookings', note: 'Bookings starting', what: 'bookings', recs: bks, when: b => manilaParts(b.start_at), val: () => 1, prev: pbks.length, ddFor: (rs, n) => drill(`Bookings ${n}`, goBk, () => bkTbl(rs)) })
            + pair(
                panel('Booking status', donut([slice('Completed', bs('Completed'), bkTbl, at('bk', 'Completed')), slice('Confirmed', [...bs('Confirmed'), ...bs('Active')], bkTbl, at('bk', 'Confirmed+Active')), slice('Pending', bs('Pending'), bkTbl, at('bk', 'Pending')), slice('Cancelled', [...bs('Cancelled'), ...bs('Rejected')], bkTbl, at('bk', 'Cancelled+Rejected'))]), 'Click a slice to see its bookings.'),
                panel('Bookings by studio', donut(STU.map(x => slice(x.name, bks.filter(b => b.studio_id === x.studio_id), bkTbl, goBk))), 'Click a slice to see its bookings.'),
                panel('Where bookings come from', donut(Object.entries(src).map(([x, l]) => slice(x, l, bkTbl, goBk))), 'Online, walk-in and other sources.'))
            + panel('Latest bookings', latest.length
                ? tbl(['Reference', 'Customer', 'Studio', 'When', 'Status', 'Total'], latest.map(b => [esc(b.booking_ref), esc(b.customer_name), esc(b.studio_name), `${shortDate(dOf(b.start_at))}, ${tOf(b.start_at)}`, esc(bkStatus(b.status)), money2(b.total_amount)]))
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
            const goSt = ['All', 'Confirmed+Active', 'Pending', 'Completed', 'Cancelled+Rejected'];
            k = m.map((x, i) => [x[0], x[2], `vs ${x[1]} on ${shortDate(da)}`, at('bk', goSt[i], db, db)]);   // the cards open the chosen day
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
        const sv = sum(revs.filter(r => r.kind === 'Studio').map(r => num(r.amount))),
            ev = sum(revs.filter(r => r.kind === 'Equipment').map(r => num(r.amount)));
        // damage fees: money OWED until Paid, so only fees paid in this period are counted, on their own line
        const dmgPaid = DMG.filter(d => d.status === 'Paid' && d.paid_at && inR(dOf(d.paid_at)));
        const dmgOwed = DMG.filter(d => ['Unpaid', 'Pending'].includes(d.status) && num(d.amount) > 0);
        const prs = REV.filter(r => inP(r.day)), psv = sum(prs.filter(r => r.kind === 'Studio').map(r => num(r.amount))), pev = sum(prs.filter(r => r.kind === 'Equipment').map(r => num(r.amount)));
        k = [['Studio revenue', money2(sv), dl(sv, psv), at('pay', 'Verified|Booking')], ['Equipment revenue', money2(ev), dl(ev, pev), at('pay', 'Verified|Rental')], ['Total revenue', money2(sv + ev), dl(sv + ev, psv + pev), at('pay', 'Verified|')],
            ['Damage fees collected', money2(sum(dmgPaid.map(d => num(d.amount)))), '', at('pay', 'Verified|Damage fee')], ['Damage fees still unpaid', money2(sum(dmgOwed.map(d => num(d.amount)))), '', 'pay:Unpaid|Damage fee']];
        sec = [
            { title: 'Revenue by studio (PHP)', head: ['Studio', 'Revenue'], rows: STU.map(s => [s.name, sum(revs.filter(r => r.kind === 'Studio' && r.studio_name === s.name).map(r => num(r.amount)))]) },
            { title: 'Estimated rental income by equipment (PHP)', head: ['Equipment', 'Income'], rows: STK.map(e => [e.name, Math.round(sum(lines.filter(l => l.equipment_id === e.equipment_id).map(lineIncome)) * 100) / 100]).filter(x => x[1] > 0) },
            { title: 'Verified payments by day (PHP)', head: ['Day', 'Type', 'Studio', 'Amount', 'Payments'], rows: revs.slice().sort((a, b) => a.day < b.day ? -1 : 1).map(r => [r.day, r.kind, r.studio_name || '', num(r.amount), num(r.payments)]) },
            { title: 'Damage fees paid in this period (PHP)', head: ['Rental', 'Customer', 'Item', 'Quantity', 'Fee', 'Paid by', 'Paid on'], rows: dmgPaid.map(d => [d.rental_ref, d.customer_name, d.equipment_name, d.quantity, num(d.amount), d.paid_method || '', dOf(d.paid_at)]) }
        ];
        const oneD = lo === eff, paid = PAY.filter(p => p.status === 'Verified' && inR(dOf(p.created_at)));
        const goPay = at('pay', 'Verified|'), goBook = at('pay', 'Verified|Booking'), goRent = at('pay', 'Verified|Rental');
        const eqInc = STK.map(e => {
            const l = lines.filter(x => x.equipment_id === e.equipment_id);
            return { e, l, v: sum(l.map(lineIncome)) };
        }).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
        body = chart({
            title: 'Revenue', note: oneD ? 'Verified payments by the hour they came in' : 'Verified payments', what: 'revenue', money: true, prev: psv + pev,
            recs: oneD ? paid : revs, when: oneD ? p => manilaParts(p.created_at) : r => ({ date: r.day, hour: 12 }), val: r => num(r.amount),
            ddFor: (rs, n) => drill(`Payments ${n}`, goPay, () => oneD ? payTbl(rs) : revTbl(rs))
        })
            + pair(
                panel('Revenue by source', donut([['Studio', sv, drill('Studio revenue', goBook, () => revTbl(revs.filter(r => r.kind === 'Studio')))], ['Equipment', ev, drill('Equipment revenue', goRent, () => revTbl(revs.filter(r => r.kind === 'Equipment')))]], money2), 'Studio bookings and equipment payments. Click a slice for the payments.'),
                panel('Revenue by studio', donut(STU.map(s => [s.name, sum(revs.filter(r => r.kind === 'Studio' && r.studio_name === s.name).map(r => num(r.amount))), drill(`${s.name} revenue`, goBook, () => revTbl(revs.filter(r => r.kind === 'Studio' && r.studio_name === s.name)))]), money2), 'Studio bookings only.'))
            + pair(
                panel('Estimated rental income by equipment', hbars(eqInc.slice(0, 8).map(x => [x.e.name, money2(x.v), x.v, drill(`${x.e.name}: rentals`, at('rn', 'All'), () => lnTbl(x.l))])), 'Click a row to see its rental lines.'),
                panel('Damage fees paid in this period', dmgPaid.length
                    ? tbl(['Rental', 'Customer', 'Item', 'Fee', 'Paid by', 'Paid on'], dmgPaid.map(d => [esc(d.rental_ref), esc(d.customer_name), esc(d.equipment_name) + ' x' + d.quantity, money2(d.amount), esc(d.paid_method || '-'), shortDate(dOf(d.paid_at))]))
                    : '<p class="mut">None paid in this period.</p>'));
    } else if (rt === 'Rental') {
        const by = STK.map(e => {
            const ls = lines.filter(l => l.equipment_id === e.equipment_id);
            return {
                n: e.name,
                cat: e.category_name || '',
                times: sum(ls.map(l => l.quantity)),
                income: sum(ls.map(lineIncome)),
                ls
            };
        }).filter(x => x.times > 0).sort((a, b) => b.times - a.times);
        const pLines = linesIn(inP), pItems = sum(pLines.map(l => l.quantity)), pInc = sum(pLines.map(lineIncome));
        k = [
            ['Items rented', sum(by.map(x => x.times)), dl(sum(by.map(x => x.times)), pItems), at('rn', 'All')],
            ['Rental income', money2(sum(by.map(x => x.income))), dl(sum(by.map(x => x.income)), pInc), at('rn', 'All')],
            ['Most rented', by.length ? esc(by[0].n) : 'None', by.length && by[0].cat ? `<span class="so-cat">${esc(by[0].cat)}</span>` : '', at('rn', 'All')]
        ];
        sec = [{ title: 'Rental activity', head: ['Equipment', 'Category', 'Times rented', 'Income (PHP)'], rows: by.map(x => [x.n, x.cat, x.times, Math.round(x.income * 100) / 100]) }];
        const cats = {}, goRn = at('rn', 'All'), qty = l => l.quantity;
        by.forEach(x => {
            const c = x.cat || 'Other';
            (cats[c] = cats[c] || []).push(...x.ls);
        });
        body = chart({ title: 'Items rented', note: 'Items on new rental requests', what: 'rentals', recs: lines, when: l => manilaParts(l.created_at), val: qty, prev: pItems, ddFor: (rs, n) => drill(`Rentals ${n}`, goRn, () => lnTbl(rs)) })
            + pair(
                panel('Rental type', donut(['Add-on', 'Outside'].map(t => {
                    const l = lines.filter(x => x.rental_type === t);
                    return [t, sum(l.map(qty)), drill(`${t} rentals`, goRn, () => lnTbl(l))];
                })), 'Add-on with a booking, or outside rental.'),
                panel('Rented by category', donut(Object.entries(cats).map(([c, l]) => [c, sum(l.map(qty)), drill(`${c}: rentals`, goRn, () => lnTbl(l))])), 'Click a slice to see its rental lines.'))
            + wide('Rental activity');
        post = () => tb('h1', ['Equipment', 'Category', 'Times rented', 'Income'], by.map(x => [esc(x.n), x.cat ? `<span class="so-cat">${esc(x.cat)}</span>` : '-', String(x.times), money2(x.income)]));
    } else if (rt === 'Customer') {
        const sp = {};
        const get = (id, n) => (sp[id] = sp[id] || {
            id,
            n,
            s: [],
            q: [],
            ss: 0,
            qs: 0
        });
        bks.filter(b => b.payment_status === 'Verified').forEach(b => {
            const c = get(b.customer_id, b.customer_name);
            c.s.push(b);
            c.ss += num(b.total_amount);
        });
        lines.forEach(l => {
            const c = get(l.customer_id, l.customer_name);
            c.q.push(l);
            c.qs += lineIncome(l);
        });
        const cu = Object.values(sp).map(c => ({
            ...c,
            t: c.ss + c.qs
        })).filter(c => c.t > 0).sort((a, b) => b.t - a.t);
        if (hc && !cu.find(x => x.id === hc))
            hc = null;
        const acct = id => (CUS.find(c => c.customer_id === id) || {}).account_type;
        const pIds = new Set();
        let pSpent = 0;
        BK.filter(b => b.payment_status === 'Verified' && inP(dOf(b.start_at))).forEach(b => {
            pIds.add(b.customer_id);
            pSpent += num(b.total_amount);
        });
        linesIn(inP).forEach(l => {
            pIds.add(l.customer_id);
            pSpent += lineIncome(l);
        });
        const reg = cu.filter(c => acct(c.id) === 'Registered'), gst = cu.filter(c => acct(c.id) === 'Guest'), spent = sum(cu.map(c => c.t));
        k = [
            ['Customers who spent', cu.length, dl(cu.length, pIds.size), 'cu:all'],
            ['Registered', reg.length, '', 'cu:Registered'],
            ['Guests', gst.length, '', 'cu:Guest'],
            ['Total spent', money2(spent), dl(spent, pSpent), 'cu:all']
        ];
        sec = [{ title: 'Customer spending', head: ['Customer', 'Account', 'Studio bookings (PHP)', 'Equipment (PHP)', 'Total spent (PHP)'], rows: cu.map(c => [c.n, acct(c.id) || '', c.ss, Math.round(c.qs * 100) / 100, Math.round(c.t * 100) / 100]) }];
        const spendRecs = [
            ...bks.filter(b => b.payment_status === 'Verified').map(b => ({ ts: b.start_at, v: num(b.total_amount), kind: 'Studio', ref: b.booking_ref, who: b.customer_name, what: b.studio_name })),
            ...lines.map(l => ({ ts: l.created_at, v: lineIncome(l), kind: 'Equipment', ref: l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref, who: l.customer_name, what: `${l.equipment_name} x${l.quantity}` }))
        ];
        const mixTbl = rs => ({
            head: ['Type', 'Reference', 'Customer', 'Item', 'Date', 'Amount'],
            rows: rs.slice().sort((a, b) => new Date(a.ts) - new Date(b.ts)).map(r => [esc(r.kind), esc(r.ref), esc(r.who), esc(r.what), shortDate(dOf(r.ts)), money2(r.v)]),
            total: 'Total ' + money2(sum(rs.map(r => r.v)))
        });
        const cuTbl = list => ({
            head: ['Customer', 'Account', 'Studio bookings', 'Equipment', 'Total spent'],
            rows: list.map(c => [esc(c.n), esc(acct(c.id) || '-'), money2(c.ss), money2(c.qs), money2(c.t)]),
            total: 'Total ' + money2(sum(list.map(c => c.t)))
        });
        body = chart({ title: 'Spending', note: 'Verified studio bookings and equipment rentals', what: 'spending', money: true, prev: pSpent, recs: spendRecs, when: r => manilaParts(r.ts), val: r => r.v, ddFor: (rs, n) => drill(`Spending ${n}`, 'cu:all', () => mixTbl(rs)) })
            + pair(
                panel('Customers by account', donut([['Registered', reg.length, drill('Registered customers who spent', 'cu:Registered', () => cuTbl(reg))], ['Guests', gst.length, drill('Guests who spent', 'cu:Guest', () => cuTbl(gst))]]), 'Customers who spent in this period. Click a slice for the customers.'),
                panel('Spending by source', donut([['Studio bookings', sum(cu.map(c => c.ss)), drill('Studio booking spending', 'cu:all', () => mixTbl(spendRecs.filter(r => r.kind === 'Studio')))], ['Equipment', sum(cu.map(c => c.qs)), drill('Equipment spending', 'cu:all', () => mixTbl(spendRecs.filter(r => r.kind === 'Equipment')))]], money2), 'Studio bookings and equipment rentals.'))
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
        <h3 style="font-size:14px">Studio rooms booked</h3>${tbl(['Booking', 'Studio', 'Date', 'Hours', 'Amount'], x.s.map(y => [
                    y.booking_ref,
                    esc(y.studio_name),
                    shortDate(dOf(y.start_at)),
                    String(Math.round(num(y.hours))),
                    money2(y.total_amount)
                ]))}
        <h3 style="font-size:14px;margin-top:14px">Equipment rented</h3>${tbl(['Equipment', 'Qty', 'Date', 'Amount'], x.q.map(y => [esc(y.equipment_name), String(y.quantity), shortDate(dOf(y.created_at)), money2(lineIncome(y))]))}
        <div class="tot"><span>Total spent</span><span>${money2(x.t)}</span></div></div>`;
        };
    } else if (rt === 'Returns') {
        const done = RL.filter(l => l.line_returned_at && inR(dOf(l.line_returned_at)));
        const late = done.filter(l => lateDays(l) > 0).length, ontime = done.length - late;
        const ov = openLines().filter(l => l.days_overdue > 0);
        const pDone = RL.filter(l => l.line_returned_at && inP(dOf(l.line_returned_at))), pLate = pDone.filter(l => lateDays(l) > 0).length;
        k = [
            ['Returned on time', ontime, dl(ontime, pDone.length - pLate), at('rn', 'Returned')],
            ['Returned late', late, dl(late, pLate, true), at('rn', 'Returned')],
            ['Currently overdue', ov.length, '', 'rn:Overdue'],
            ['On-time rate', done.length ? Math.round(ontime / done.length * 100) + '%' : '-', '', at('rn', 'Returned')]
        ];
        sec = [
            { title: 'Return status', head: ['Status', 'Count'], rows: [['Returned on time', ontime], ['Returned late', late], ['Overdue now', ov.length]] },
            { title: 'Overdue rentals right now', head: ['Order', 'Customer', 'Equipment', 'Quantity', 'Days overdue'], rows: ov.map(l => [l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref, l.customer_name, l.equipment_name, l.quantity, l.days_overdue]) }
        ];
        const ref = l => esc(l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref);
        const rtTbl = ls => ({
            head: ['Order', 'Customer', 'Item', 'Returned', 'Timing'],
            rows: ls.map(l => [ref(l), esc(l.customer_name), `${esc(l.equipment_name)} x${l.quantity}`, shortDate(dOf(l.line_returned_at)), lateDays(l) > 0 ? 'Late' : 'On time'])
        });
        const odTbl = ls => ({
            head: ['Order', 'Customer', 'Item', 'Return by', 'Days overdue'],
            rows: ls.map(l => [ref(l), esc(l.customer_name), `${esc(l.equipment_name)} x${l.quantity}`, dueLabel(l), String(l.days_overdue)])
        });
        const doneLate = done.filter(l => lateDays(l) > 0), doneOn = done.filter(l => lateDays(l) <= 0), g = {}, goRet = at('rn', 'Returned');
        ov.forEach(l => (g[l.equipment_name] = g[l.equipment_name] || []).push(l));
        body = chart({ title: 'Rentals returned', note: 'Items returned', what: 'returns', recs: done, when: l => manilaParts(l.line_returned_at), val: () => 1, prev: pDone.length, ddFor: (rs, n) => drill(`Returned ${n}`, goRet, () => rtTbl(rs)) })
            + pair(
                panel('Return status', donut([['Returned on time', doneOn.length, drill('Returned on time', goRet, () => rtTbl(doneOn))], ['Returned late', doneLate.length, drill('Returned late', goRet, () => rtTbl(doneLate))], ['Overdue now', ov.length, drill('Overdue right now', 'rn:Overdue', () => odTbl(ov))]]), 'Click a slice to see the rentals.'),
                panel('Overdue days by equipment', donut(Object.entries(g).map(([n, l]) => [n, sum(l.map(x => x.days_overdue * x.quantity)), drill(`${n}: overdue`, 'rn:Overdue', () => odTbl(l))]), x => pl(x, 'day')), 'Days overdue times quantity, right now.'))
            + '<div class="card" style="margin-top:16px"><h3 style="margin-bottom:8px">Overdue rentals right now</h3><div id="h3"></div></div>';
        post = () => {
            tb('h3', ['Order', 'Customer', 'Equipment', 'Return by', 'Overdue'], ov.map(l => [
                esc(l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref),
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
            ['Available', sum(STK.map(e => e.available)), '', 'eq:all'],
            ['In use', sum(STK.map(e => e.in_use)), '', 'eq:all'],
            ['Low stock', STK.filter(e => e.stock_status === 'Low' || e.stock_status === 'In Use' || e.stock_status === 'Out of Stock').length, '', 'eq:low']
        ];
        sec = [{ title: 'Stock by equipment', head: ['Equipment', 'Total', 'Available', 'In use', 'Status'], rows: STK.map(e => [e.name, e.total_quantity, e.available, e.in_use, e.stock_status]) }];
        const cat = {}, goEq = 'eq:all', owned = e => e.owned_quantity ?? e.total_quantity;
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
            panel('Stock by category', donut(Object.entries(cat).map(([c, l]) => [c, sum(l.map(owned)), drill(`${c}: stock`, goEq, () => stTbl(l))])), 'Items owned. Click a slice for the items.'),
            panel('Stock right now', donut([
                ['Available', sum(STK.map(e => e.available)), drill('Items with stock available', goEq, () => stTbl(have(e => e.available)))],
                ['In use', sum(STK.map(e => e.in_use)), drill('Items in use', goEq, () => stTbl(have(e => e.in_use)))],
                ['Out of service', sum(STK.map(e => e.out_of_service ?? 0)), drill('Items out of service', goEq, () => stTbl(have(e => e.out_of_service ?? 0)))]
            ]), 'Available, in use or out of service.'))
            + panel('Lowest availability', hbars(STK.slice().sort((a, b) => a.available / (owned(a) || 1) - b.available / (owned(b) || 1)).slice(0, 8).map(e => [e.name, `${e.available} of ${owned(e)}`, e.available, drill(e.name, goEq, () => stTbl([e]))])), 'Available out of owned, lowest first. Click a row for the item.')
            + wide('Stock by equipment');
        post = () => tb('h1', ['Equipment', 'Total', 'Available', 'In use', 'Status'], STK.map(e => [
            esc(e.name),
            String(e.total_quantity),
            String(e.available),
            String(e.in_use),
            badge(e.stock_status)
        ]));
    }

    $('#rp-p').style.opacity = inv ? .45 : 1;
    $('#rp-p').innerHTML = '<span class="mut" style="align-self:center;margin-right:4px">Period</span>'
        + ['Today', 'Week', 'Month', 'Custom'].map(x => `<button data-p="${x}" class="${x === rp ? 'on' : ''}">${x === 'Custom' ? 'Custom range' : x}</button>`).join('');
    $('#rp-t').innerHTML = '<span class="mut" style="align-self:center;margin-right:4px">Report</span>'
        + Object.keys(RT).map(x => `<button data-r="${x}" class="${x === rt ? 'on' : ''}">${x}</button>`).join('');
    cur = { name: `tower-of-dove-${slug(rt)}-report-${inv ? TODAY : lo + (lo === hi ? '' : '_to_' + hi)}.csv`, title: rt + ' report', label: inv ? 'Current stock' : label, k, sec };
    $('#rp').innerHTML = `<div class="print-head rp-head" aria-hidden="true"><b>Tower of Dove Music Studio</b><span>${esc(rt)} report &middot; ${esc(cur.label)} &middot; created ${esc(new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }))}</span></div>`
        + `<div class="card" style="margin-bottom:16px"><div class="row" style="align-items:flex-start;gap:12px;flex-wrap:wrap"><div style="min-width:0;flex:1 1 320px"><h2>${rt} report</h2><p class="mut">${inv ? 'Current stock' : 'Showing ' + label}. ${RT[rt]}</p></div>`
        + `<div class="rp-export no-print"><button class="btn sm line" data-exp="csv" title="Download this report as a spreadsheet file">Download CSV</button><button class="btn sm line" data-exp="pdf" title="Opens the print window. Choose Save as PDF as the printer.">Save as PDF</button></div></div></div>` +
        (rp === 'Custom' && !inv ? `<div class="row" style="justify-content:flex-start;margin-bottom:16px"><input type="date" id="rp-from" value="${cFrom}" aria-label="From" style="max-width:170px"><input type="date" id="rp-to" value="${cTo}" aria-label="To" style="max-width:170px"><button class="btn sm" id="rp-apply">Apply</button></div>` : '') +
        `<div class="grid g4">${k.map(x => KPI(x[0], x[1], null, x[2], x[3])).join('')}</div>`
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
    if (x.dataset.p)
        rp = x.dataset.p;
    else if (x.dataset.r) {
        rt = x.dataset.r;
        hc = null;
    }
    else if (x.dataset.h !== undefined)
        hc = +x.dataset.h;
    else if (x.dataset.x !== undefined)
        hc = null;
    else if (x.id === 'rp-apply') {
        cFrom = $('#rp-from').value || cFrom;
        cTo = $('#rp-to').value || cTo;
    }
    else
        return;
    renderReports();
});