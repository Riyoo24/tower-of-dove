/* =====================================================================
   admin/charts.js - small chart builders for every Reports category (plain HTML + CSS, no library)
   Each one returns an HTML string. Every bar and cell has a title (tooltip) and the numbers are also in the CSV export.
   ===================================================================== */

import { esc, shortDate } from '../shared/utils.js';

/* "up 12% vs last week" under a number. inv = true when a rise is bad (cancellations, late returns).
   Nothing when there is no earlier figure to compare with. */
export const delta = (now, before, vs, inv = false) => {
    if (!before)
        return '';
    const p = Math.round((now - before) / before * 100);
    if (p === 0)
        return `<span class="rdelta same">No change vs ${esc(vs)}</span>`;
    return `<span class="rdelta ${(p > 0) !== inv ? 'up' : 'dn'}">${p > 0 ? '\u25B2 +' : '\u25BC \u2212'}${Math.abs(p)}% vs ${esc(vs)}</span>`;
};

/* explicit hour labels: 10am, 12pm, 9pm */
export const hourLabel = h => (h % 12 || 12) + (h < 12 ? 'am' : 'pm');

export const addDays = (iso, n) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

/* a titled card around any chart or table */
export const panel = (h, body, note) => `<div class="card"><h3>${h}</h3>${note ? `<p class="mut" style="margin:2px 0 8px">${note}</p>` : ''}${body}</div>`;

/* cards side by side (stacked on a phone) */
export const pair = (...c) => `<div class="grid ge" style="margin-top:16px">${c.join('')}</div>`;

/* Cuts records into the bars of a trend chart: one bar per hour for a single day, else per day (per week above 45 days).
   recs = the records, when(r) -> { date, hour } in Manila time, val(r) -> the number to add up, fmt = how a number is written.
   ddFor(recsInBar, barName) -> the key of the records panel that opens when the bar is clicked ('' for none). Empty bars get none. */
export function buckets(lo, hi, recs, when, val, fmt = String, ddFor = null) {
    const pts = recs.map(r => ({ r, ...when(r), v: val(r) })), items = [], days = [];
    for (let d = lo; d <= hi && days.length < 400; d = addDays(d, 1))
        days.push(d);
    const oneDay = days.length === 1, weekly = days.length > 45;
    const add = (label, name, hit, bLo, bHi) => {
        const m = pts.filter(hit), v = m.reduce((a, p) => a + p.v, 0);
        items.push({ label, name, v, tip: `${name}: ${fmt(v)}`, dd: m.length && ddFor ? ddFor(m.map(p => p.r), name, bLo, bHi) : '' });
    };
    if (oneDay)
        for (let h = 10; h < 22; h++)
            add(hourLabel(h), hourLabel(h), p => p.date === days[0] && Math.min(21, Math.max(10, p.hour)) === h, days[0], days[0]);
    else
        for (let i = 0; i < days.length; i += weekly ? 7 : 1) {
            const from = days[i], to = days[Math.min(i + (weekly ? 6 : 0), days.length - 1)], label = shortDate(from);
            add(label, weekly ? `${label} to ${shortDate(to)}` : label, p => p.date >= from && p.date <= to, from, to);
        }
    return { items, oneDay, weekly, per: oneDay ? 'hour' : weekly ? 'week' : 'day' };
}

/* The trend card of every report: big total, change against the period before, a Bars / Line switch, an average line and
   three summary numbers. The drawing is done by revenueChart.js: the caller calls mountRevenueChart(mount) once the card is on screen.
   items = [{ label, name, v, tip, dd }], fmt writes a value (money or a count), axis writes an axis label, int = whole-number axis,
   prev = the same total for the period before, vs = "yesterday" | "previous 7 days". */
export function trendCard({ id = 'rv', title, note, items, per, what = 'sales', fmt, axis, int, prev, vs }) {
    if (!items.some(i => i.v > 0))
        return { html: panel(title, '<p class="mut">Nothing in this period.</p>', note), mount: null };
    return {
        html: `<div class="card tc rv" id="${id}">
        <div class="tc-hd"><div>
          <h3>${title}</h3>
          <p class="mut" style="margin:2px 0 0">${note}</p>
          <div class="tc-row"><div class="tc-val" aria-live="polite"></div><div class="tc-d"></div></div>
        </div>
        <div class="tc-ctl no-print"><div class="tc-tabs" role="group" aria-label="Chart style"><button type="button" data-rt="bars" aria-pressed="true">Bars</button><button type="button" data-rt="line" aria-pressed="false">Line</button></div></div></div>
        <div class="tc-plot" tabindex="0" role="group" aria-label="${esc(title)}. Left and right arrow keys move between ${per}s, Enter opens the records behind one."></div>
        <div class="tc-stats"><div>Average per ${per}<b></b></div><div>Best ${per}<b></b></div><div>${per[0].toUpperCase() + per.slice(1)}s with ${esc(what)}<b></b></div></div>
      </div>`,
        mount: { id, items, unit: per, fmt, axis, int, prev, vs }
    };
}

/* vertical bars. items = [{ label, v, tip }]. fmt formats the top-of-axis number. */
export function vbars(items, fmt = String) {
    const max = Math.max(0, ...items.map(i => i.v));
    if (!max)
        return '<p class="mut">Nothing in this period.</p>';
    const step = Math.ceil(items.length / 6);
    return `<div class="vbars" role="img" aria-label="Bar chart, highest bar ${esc(fmt(max))}">
      <div class="vb-y"><span>${esc(fmt(max))}</span><span>0</span></div>
      <div class="vb-plot">${items.map(i => `<div class="vb" title="${esc(i.tip)}"><i style="height:${Math.max(1, i.v / max * 100)}%"></i></div>`).join('')}</div>
      <div></div>
      <div class="vb-x">${items.map((i, k) => `<span>${k % step === 0 ? esc(i.label) : ''}</span>`).join('')}</div>
    </div>`;
}

/* horizontal bars, same look as the Reports bars. rows = [label, shownValue, number, recordsKey?] (a key makes the row clickable) */
export function hbars(rows) {
    const m = Math.max(...rows.map(r => r[2]), 1);
    return rows.map((r, i) => `<div class="hb"${r[3] ? ` data-dd="${esc(r[3])}" role="button" tabindex="0" title="Show the records behind this"` : ''}><div class="row" style="background:none;height:auto;margin:0"><span>${esc(r[0])}</span><b>${esc(r[1])}</b></div><div><i style="width:${Math.round(r[2] / m * 100)}%;background:var(--c${i % 6 + 1})"></i></div></div>`).join('')
        || '<p class="mut">Nothing in this period.</p>';
}

/* weekday x hour heat map. cols = ['10am', ...], rows = [{ label, cells: [number] }]. Darker = busier.
   opt.digits false: no numbers in the cells (a booked / open timeline). opt.now = column of the current hour. */
export function heatmap(cols, rows, unit = 'booked hours', { digits = true, now = -1, label = 'Busy times by weekday and hour' } = {}) {
    const max = Math.max(1, ...rows.flatMap(r => r.cells));
    const tip = (r, i, v) => esc(r.label + ' ' + cols[i] + ': ' + (digits ? v + ' ' + unit : v ? unit : 'open'));
    return `<div class="tw"><div class="heat" style="--cols:${cols.length}" role="table" aria-label="${esc(label)}">
      <span></span>${cols.map((c, i) => `<b class="heat-h${i === now ? ' now' : ''}">${esc(c)}</b>`).join('')}
      ${rows.map(r => `<b class="heat-d">${esc(r.label)}</b>${r.cells.map((v, i) => `<span class="heat-c" style="--p:${Math.round(v / max * 100)}%" title="${tip(r, i, v)}">${digits && v ? v : ''}</span>`).join('')}`).join('')}
    </div></div>`;
}

/* colour ring with a legend. items = [[label, number, recordsKey?]] (a key makes the slice and its legend row clickable). Hover or focus a slice (or a legend row) and the middle shows it.
   Colours are --c1 ... --c6 (css/admin.css). Zero slices are dropped. */
export function donut(items, fmt = String) {
    const rows = items.filter(r => r[1] > 0), T = rows.reduce((a, r) => a + r[1], 0);
    if (!T)
        return '<p class="mut">Nothing in this period.</p>';
    const C = 2 * Math.PI * 40;
    let off = 0;
    const arcs = rows.map((r, i) => {
        const len = r[1] / T * C;
        const a = `<circle class="dnut-s" data-i="${i}"${r[2] ? ` data-dd="${esc(r[2])}" role="button"` : ''} cx="60" cy="60" r="40" transform="rotate(-90 60 60)" style="stroke:var(--c${i % 6 + 1});stroke-dasharray:${Math.max(len - 2, 0)} ${C};stroke-dashoffset:${-off}" tabindex="0"><title>${esc(r[0])}: ${esc(fmt(r[1]))}</title></circle>`;
        off += len;
        return a;
    }).join('');
    return `<div class="dnut" data-total="${esc(fmt(T))}">
      <div class="dnut-ring"><svg viewBox="0 0 120 120" role="img" aria-label="Ring chart, total ${esc(fmt(T))}">${arcs}</svg><div class="dnut-c"><b>${esc(fmt(T))}</b><span>Total</span></div></div>
      <ul class="dnut-l">${rows.map((r, i) => `<li data-i="${i}"${r[2] ? ` data-dd="${esc(r[2])}" role="button" tabindex="0" title="Show the records behind this"` : ''}><i style="background:var(--c${i % 6 + 1})"></i><span>${esc(r[0])}</span><b>${esc(fmt(r[1]))}</b><em>${Math.round(r[1] / T * 100)}%</em></li>`).join('')}</ul>
    </div>`;
}

/* one pair of listeners for every ring, now and after each redraw */
const dnOver = e => {
    const el = e.target.closest ? e.target.closest('.dnut [data-i]') : null, box = el && el.closest('.dnut');
    if (!box)
        return;
    const i = el.dataset.i, li = box.querySelector(`li[data-i="${i}"]`);
    box.querySelectorAll('.dnut-s').forEach(s => { s.style.opacity = s.dataset.i === i ? 1 : .3; });
    box.querySelector('.dnut-c').innerHTML = `<b>${li.children[2].innerHTML}</b><span>${li.children[1].innerHTML}</span>`;
};
const dnOut = e => {
    const box = e.target.closest ? e.target.closest('.dnut') : null;
    if (!box)
        return;
    box.querySelectorAll('.dnut-s').forEach(s => { s.style.opacity = ''; });
    box.querySelector('.dnut-c').innerHTML = `<b>${esc(box.dataset.total)}</b><span>Total</span>`;
};
['mouseover', 'focusin'].forEach(t => document.addEventListener(t, dnOver));
['mouseout', 'focusout'].forEach(t => document.addEventListener(t, dnOut));