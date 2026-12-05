/* =====================================================================
   admin/analytics.js - the "Analytics" report (owner only): revenue trend, busy times, studio
   utilisation, repeat customers and equipment usage for the period chosen on the Reports tab.
   buildAnalytics(lo, hi) -> { k, html, sections }  (k = the KPI cards, sections = the same numbers for the CSV file)
   Future days are left out, so a month that is half over is not judged against days that have not happened.
   One day (Today or a single custom day) gets its own layout: revenue by hour and a studio-by-hour timeline,
   because a weekday heat map and a one-point trend say nothing about a single day.
   ===================================================================== */

import { BK, PAY, RL, REV, STK, STU } from './data.js';
import { money2, num } from './helpers.js';
import { lineIncome } from './income.js';
import { addDays, delta, donut, hbars, heatmap, hourLabel, trendCard } from './charts.js';
import { bkTbl, drill, lnTbl, payTbl, revTbl } from './reportDrill.js';
import { TODAY, esc, manilaParts, shortDate, sum } from '../shared/utils.js';

const OPEN = 10, CLOSE = 22;                       // studio hours: first start 10 AM, last booking ends 10 PM
const HOURS = Array.from({ length: CLOSE - OPEN }, (_, i) => OPEN + i);
const COUNTED = ['Approved', 'In Progress', 'Completed'];   // bookings that really use a room
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const dow = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;   // Monday = 0
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

export { lineIncome };   // kept here too, for anything that still imports it from analytics.js

/* where a booking sits in the day: { day, hour (whole start hour), len (hours) } */
export function spanOf(b) {
    const p = manilaParts(b.start_at);
    const ms = new Date(b.end_at) - new Date(b.start_at);
    const len = Math.max(1, Math.round((Number.isFinite(ms) && ms > 0 ? ms / 36e5 : num(b.hours)) || 1));
    return { day: p.date, hour: p.hour, min: p.minute, len };
}

export function buildAnalytics(lo, hiWanted) {
    const hi = hiWanted > TODAY ? TODAY : hiWanted;
    const days = [];
    for (let d = lo; d <= hi && days.length < 400; d = addDays(d, 1))
        days.push(d);
    const inR = d => d >= lo && d <= hi;
    const oneDay = days.length === 1, isToday = oneDay && days[0] === TODAY;

    /* ---- studio use: every booked hour counted once per studio ---- */
    const all = BK.filter(b => COUNTED.includes(b.status)).map(b => ({ b, ...spanOf(b) }));
    const spans = all.filter(s => inR(s.day));
    const heat = WEEK.map(() => HOURS.map(() => 0));
    const perStudio = new Map(), slots = new Map();   // slots: studio id -> the hours booked (used by the one-day timeline)
    spans.forEach(s => {
        for (let h = s.hour; h < s.hour + s.len; h++) {
            if (h < OPEN || h >= CLOSE)
                continue;
            heat[dow(s.day)][h - OPEN]++;
            perStudio.set(s.b.studio_id, (perStudio.get(s.b.studio_id) || 0) + 1);
            (slots.get(s.b.studio_id) || slots.set(s.b.studio_id, new Set()).get(s.b.studio_id)).add(h);
        }
    });
    const bookedHours = sum([...perStudio.values()]);
    const studios = STU.filter(s => s.status === 'Available' || perStudio.has(s.studio_id));
    const perStudioHours = days.length * HOURS.length;
    const util = studios.map(s => {
        const booked = perStudio.get(s.studio_id) || 0;
        return { id: s.studio_id, name: s.name, booked, avail: perStudioHours, p: pct(booked, perStudioHours) };
    });
    const utilAll = pct(bookedHours, perStudioHours * studios.length);
    const byHour = HOURS.map((h, i) => sum(heat.map(r => r[i])));
    const byDow = heat.map(r => sum(r));
    const peakH = byHour.some(Boolean) ? HOURS[byHour.indexOf(Math.max(...byHour))] : null;
    const peakD = byDow.some(Boolean) ? byDow.indexOf(Math.max(...byDow)) : null;

    /* one day: room-hours still open (from the next full hour when it is today) */
    const nowH = manilaParts(Date.now()).hour, fromH = isToday ? Math.min(CLOSE, Math.max(OPEN, nowH + 1)) : OPEN;
    let openLeft = 0;
    studios.forEach(s => {
        for (let h = fromH; h < CLOSE; h++)
            if (!(slots.get(s.studio_id) || new Set()).has(h))
                openLeft++;
    });

    /* ---- revenue trend: one bar per day, or per week for a long period; one day = one bar per hour ---- */
    const revs = REV.filter(r => inR(r.day));
    const total = sum(revs.map(r => num(r.amount)));
    const weekly = days.length > 45;
    const trend = [];
    if (oneDay) {
        /* payments carry the time they came in (the revenue view only has the day), so this is by payment time */
        const pays = PAY.filter(p => p.status === 'Verified').map(p => ({ p, ...manilaParts(p.created_at) })).filter(x => x.date === days[0]);
        HOURS.forEach(h => {
            const m = pays.filter(x => Math.min(CLOSE - 1, Math.max(OPEN, x.hour)) === h), v = sum(m.map(x => num(x.p.amount)));
            trend.push({ label: hourLabel(h), v, tip: `${hourLabel(h)}: ${money2(v)}`, name: hourLabel(h), dd: m.length ? drill(`Payments at ${hourLabel(h)}`, `pay:Verified|@${lo},${hi}`, () => payTbl(m.map(x => x.p))) : '' });
        });
    } else {
        for (let i = 0; i < days.length; i += weekly ? 7 : 1) {
            const from = days[i], to = days[Math.min(i + (weekly ? 6 : 0), days.length - 1)];
            const m = revs.filter(r => r.day >= from && r.day <= to), v = sum(m.map(r => num(r.amount)));
            const label = shortDate(from), name = weekly ? `${label} to ${shortDate(to)}` : label;
            trend.push({ label, v, tip: `${name}: ${money2(v)}`, name, dd: m.length ? drill(`Payments ${name}`, `pay:Verified|@${from},${to}`, () => revTbl(m)) : '' });
        }
    }

    /* ---- the period just before this one, for the "vs" lines under the KPI numbers ---- */
    const pHi = addDays(lo, -1), pLo = addDays(lo, -days.length), inP = d => d >= pLo && d <= pHi;
    const vs = oneDay ? 'yesterday' : `previous ${days.length} days`;
    const prevRev = sum(REV.filter(r => inP(r.day)).map(r => num(r.amount)));
    const prevHours = sum(all.filter(s => inP(s.day)).map(s => Math.max(0, Math.min(s.hour + s.len, CLOSE) - Math.max(s.hour, OPEN))));

    /* ---- where the money and the hours go (colour rings) ---- */
    const bySource = ['Studio', 'Equipment'].map(n => [n, sum(revs.filter(r => r.kind === n).map(r => num(r.amount)))]);

    /* ---- repeat customers: booked 2 or more times (all history loaded) ---- */
    const allCount = new Map();
    all.forEach(s => allCount.set(s.b.customer_id, (allCount.get(s.b.customer_id) || 0) + 1));
    const cust = new Map();
    spans.forEach(s => {
        const c = cust.get(s.b.customer_id) || { name: s.b.customer_name, n: 0, hrs: 0 };
        c.n++;
        c.hrs += s.len;
        cust.set(s.b.customer_id, c);
    });
    const people = [...cust.entries()].map(([id, c]) => ({ ...c, all: allCount.get(id) || c.n }));
    const repeat = people.filter(c => c.all >= 2);
    const repeatRate = pct(repeat.length, people.length);
    people.sort((a, b) => b.all - a.all || b.n - a.n);

    /* ---- equipment usage (rental lines created in the period) ---- */
    const lines = RL.filter(l => !['Rejected', 'Cancelled'].includes(l.status) && inR(manilaParts(l.created_at).date));
    const eq = STK.map(e => {
        const ls = lines.filter(l => l.equipment_id === e.equipment_id);
        return { id: e.equipment_id, n: e.name, cat: e.category_name || '', times: sum(ls.map(l => l.quantity)), income: sum(ls.map(lineIncome)) };
    }).sort((a, b) => b.times - a.times || b.income - a.income);
    const eqUsed = eq.filter(x => x.times > 0);

    /* ---- KPI cards (4th item = where the card opens, see goFromCard in overview.js; the period is capped at today) ---- */
    const used = `bk:Confirmed+Active+Completed@${lo},${hi}`;   // the bookings these numbers are made of
    const k = [
        ['Revenue', money2(total), (days.length ? `${money2(total / days.length)} per day` : '') + (days.length ? '<br>' + delta(total, prevRev, vs) : ''), `pay:Verified|@${lo},${hi}`],
        ['Hours booked', bookedHours, `${spans.length} bookings<br>${delta(bookedHours, prevHours, vs)}`, used],
        ['Studio utilisation', utilAll + '%', `of ${HOURS.length} open hours per studio per day`, used],
        oneDay
            ? ['Returning customers', people.length ? `${repeat.length} of ${people.length}` : '-', people.length ? `${repeatRate}% booked 2+ times` : '', 'cu:all']
            : ['Repeat-customer rate', people.length ? repeatRate + '%' : '-', `${repeat.length} of ${people.length} customers booked 2+ times`, 'cu:all'],
        ['Peak hour', peakH === null ? '-' : hourLabel(peakH), peakH === null ? '' : `${byHour[peakH - OPEN]} booked hours in total`, used],
        oneDay
            ? [isToday ? 'Still open today' : 'Left unbooked', `${openLeft} room-hours`, openLeft ? `${hourLabel(fromH)} to ${hourLabel(CLOSE)}, all studios` : 'Fully booked', isToday ? 'ss' : used]
            : ['Busiest day', peakD === null ? '-' : WEEK[peakD], peakD === null ? '' : `${byDow[peakD]} booked hours in total`, used]
    ];

    /* ---- screen ---- */
    const card = (h, body, note) => `<div class="card"><h3>${h}</h3>${note ? `<p class="mut" style="margin:2px 0 8px">${note}</p>` : ''}${body}</div>`;
    /* the line chart needs a few points and some money; otherwise the plain bars (or "Nothing in this period") stay */
    const per = oneDay ? 'hour' : weekly ? 'week' : 'day';
    const rvTitle = oneDay ? 'Revenue by hour' : 'Revenue trend';
    const rvNote = (oneDay ? 'Verified payments by the hour they came in' : `Verified payments per ${per}`) + ', studio and equipment together. Click a bar to see the payments behind it.';
    const rv = trendCard({ title: rvTitle, note: rvNote, items: trend, per, what: 'revenue', fmt: money2, prev: prevRev, vs });
    const revenueBlock = rv.html;
    const when = isToday ? 'today' : shortDate(days[0] || lo);
    const timelineRows = studios.map(s => ({ label: s.name, cells: HOURS.map(h => (slots.get(s.studio_id) || new Set()).has(h) ? 1 : 0) }));
    const busyBlock = oneDay
        ? card(`Studios ${when}`, heatmap(HOURS.map(hourLabel), timelineRows, 'booked', { digits: false, now: isToday ? nowH - OPEN : -1, label: 'Studios by hour' }), 'Dark is booked, pale is open. Each column is one hour.')
        : card('Busy times', heatmap(HOURS.map(hourLabel), WEEK.map((d, i) => ({ label: d, cells: heat[i] }))), 'Booked room-hours by weekday and start hour. Darker means busier, so the pale cells are your gaps.');
    /* ring slices and ranking rows that open the records behind them (reportDrill.js) */
    const srcKind = { Studio: 'Booking', Equipment: 'Rental' };
    const sourceSlices = bySource.map(([n, v]) => [n, v, drill(`${n} revenue`, `pay:Verified|${srcKind[n]}@${lo},${hi}`, () => revTbl(revs.filter(r => r.kind === n)))]);
    const studioBks = id => spans.filter(x => x.b.studio_id === id).map(x => x.b);
    const hoursSlices = studios.map(s => [s.name, perStudio.get(s.studio_id) || 0, drill(`${s.name}: booked hours`, used, () => ({ ...bkTbl(studioBks(s.studio_id)), total: `${perStudio.get(s.studio_id) || 0} booked room-hours` }))]);
    const repRows = list => ({ head: ['Customer', 'Bookings in period', 'Bookings all time', 'Hours booked'], rows: list.map(c => [esc(c.name), String(c.n), String(c.all), String(c.hrs)]) });
    const repeatSlices = [
        ['Booked once', people.length - repeat.length, drill('Customers who booked once', 'cu:all', () => repRows(people.filter(c => c.all < 2)))],
        ['Booked 2+ times', repeat.length, drill('Customers who booked 2 or more times', 'cu:all', () => repRows(repeat))]
    ];
    const html = `
      ${days.length ? '' : '<p class="mut" style="margin-top:16px">This period has not started yet.</p>'}
      <div style="margin-top:16px">${revenueBlock}</div>
      <div class="grid ge" style="margin-top:16px">
        ${card('Revenue by source', donut(sourceSlices, money2), 'Studio bookings and equipment payments.')}
        ${card('Hours by studio', donut(hoursSlices, num), 'Booked room-hours in this period.')}
      </div>
      <div style="margin-top:16px">${busyBlock}</div>
      <div class="grid ge" style="margin-top:16px">
        ${card('Studio utilisation', hbars(util.map(u => [u.name, `${u.p}% (${u.booked} of ${u.avail} h)`, u.p, drill(`${u.name}: bookings`, used, () => bkTbl(studioBks(u.id)))])), 'Booked hours divided by open hours.')}
        ${card('Repeat customers', donut(repeatSlices, num) + `<p class="mut" style="margin-top:10px">Based on confirmed, active and completed bookings.</p>`)}
      </div>
      <div class="grid ge" style="margin-top:16px">
        ${card('Equipment usage', hbars(eqUsed.slice(0, 8).map(x => [x.n, `${x.times} rented`, x.times, drill(`${x.n}: rentals`, `rn:All@${lo},${hi}`, () => lnTbl(lines.filter(l => l.equipment_id === x.id)))])), `${eqUsed.length} of ${eq.length} items were rented in this period.`)}
        ${card('Most loyal customers', people.length ? `<div class="tw"><table><thead><tr><th>Customer</th><th>In period</th><th>All time</th></tr></thead><tbody>${people.slice(0, 6).map(c => `<tr><td>${esc(c.name)}</td><td>${c.n}</td><td>${c.all}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Nothing in this period.</p>')}
      </div>`;

    /* ---- the same numbers for the CSV file ---- */
    const sections = [
        { title: 'Summary', head: ['Metric', 'Value'], rows: k.map(x => [x[0], String(x[1]).replace(/<[^>]*>/g, '')]) },
        oneDay
            ? { title: 'Revenue per hour (PHP)', head: ['Hour', 'Revenue'], rows: trend.map(t => [t.label, Math.round(t.v * 100) / 100]) }
            : { title: weekly ? 'Revenue per week (PHP)' : 'Revenue per day (PHP)', head: [weekly ? 'Week starting' : 'Day', 'Revenue'], rows: trend.map((t, i) => [days[i * (weekly ? 7 : 1)], Math.round(t.v * 100) / 100]) },
        { title: 'Revenue by source (PHP)', head: ['Source', 'Revenue'], rows: bySource.map(x => [x[0], Math.round(x[1] * 100) / 100]) },
        oneDay
            ? { title: 'Booked hours by studio and hour', head: ['Studio', ...HOURS.map(hourLabel)], rows: timelineRows.map(r => [r.label, ...r.cells]) }
            : { title: 'Booked room-hours by weekday and hour', head: ['Day', ...HOURS.map(hourLabel)], rows: WEEK.map((d, i) => [d, ...heat[i]]) },
        { title: 'Studio utilisation', head: ['Studio', 'Booked hours', 'Open hours', 'Utilisation %'], rows: util.map(u => [u.name, u.booked, u.avail, u.p]) },
        { title: 'Customers in this period', head: ['Customer', 'Bookings in period', 'Bookings all time', 'Hours booked', 'Repeat customer'], rows: people.map(c => [c.name, c.n, c.all, c.hrs, c.all >= 2 ? 'Yes' : 'No']) },
        { title: 'Equipment usage', head: ['Equipment', 'Category', 'Times rented', 'Estimated income (PHP)'], rows: eq.map(x => [x.n, x.cat, x.times, Math.round(x.income * 100) / 100]) }
    ];
    return { k, html, sections, hi, revenue: rv.mount };
}