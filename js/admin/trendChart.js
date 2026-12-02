/* =====================================================================
   admin/trendChart.js - the bookings chart on the Overview tab (three styles)
   ---------------------------------------------------------------------
   Called by renderOverview() (admin/overview.js). Draws bookings per day (cancelled and rejected ones are left out)
   into #bars, in one of three styles the admin picks with the small icon switch (the choice is kept in this browser):
   - Bars: one bar per day, today's bar picked at rest. Best for the small whole numbers a studio has per day.
   - Line: the smooth line + area, like a stock quote. (default)
   - Grid: a calendar of coloured cells, darker = busier. Shows which weekdays are busy; best for 30D and 3M.
   All three share the data, the big number, the date chip, the pointer / keyboard handling and the summary row. Features:
   - a big number and a up/down change against the day before, like a stock quote,
   - a crosshair that follows the mouse or finger (and the arrow keys) and updates the number,
   - 7D / 30D / 3M tabs, and a Bookings / Rentals switch (rentals = rental orders, counted once per order, on the day they start), all read from the data already loaded (BK, RL),
   - a small summary row (total, busiest day, trend). The line is always the brand red.
   Pointing at a day only previews it; when the mouse leaves, the chart goes back to today. Click (or tap, or use the arrow keys)
   to keep a day chosen (click it again or press Escape to let go). The owner's "Open report" link then opens Reports comparing
   the chosen day with the day before it (reports.js, setReportCompare).
   Styles: css/admin.css (the ".tc" block); the draw-in (area and points wipe in with the line, the marker fades in after it)
   is in css/overview-motion.css and only runs when the line carries .draw. Colours follow the site variables.
   ===================================================================== */

import { BK, RL } from './data.js';
import { OWNER, dOf } from './helpers.js';
import { $, TODAY, dayOffset, pl, shortDate, sum } from '../shared/utils.js';

const RANGES = { 7: 'last 7 days', 30: 'last 30 days', 90: 'last 3 months' };
const PAD = { l: 8, r: 26, t: 8, b: 22 };
const noun = () => kind === 'rentals' ? 'rental' : 'booking';
const longDay = iso => new Date(iso + 'T00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

const TYPES = ['line', 'bars', 'cal'];
const TYPE_KEY = 'tod-tc-type';
const readType = () => {
    try {
        const t = localStorage.getItem(TYPE_KEY);
        return TYPES.includes(t) ? t : 'line';
    } catch (e) {
        return 'line';   // storage blocked: use the default
    }
};

let type = readType(), lay = [];   // lay = where each day's cell is drawn (Grid style only)
let range = 7, kind = 'bookings', days = [], vals = [], sel = 0, pinned = null;   // pinned = the day kept by a click (index), null = follow the pointer
let sig = '', drawnW = 0, play = true, wired = false;

/* Fritsch-Carlson smoothing: a curve that never overshoots the real values (a dip below 0 would be wrong for counts) */
export function smooth(xs, ys) {
    const n = xs.length, m = [], t = [];
    for (let i = 0; i < n - 1; i++)
        m[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++)
        t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
        if (m[i] === 0) {
            t[i] = t[i + 1] = 0;
            continue;
        }
        const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
        if (s > 9) {
            const k = 3 / Math.sqrt(s);
            t[i] = k * a * m[i];
            t[i + 1] = k * b * m[i];
        }
    }
    let d = `M${xs[0]},${ys[0]}`;
    for (let i = 0; i < n - 1; i++) {
        const dx = (xs[i + 1] - xs[i]) / 3;
        d += `C${xs[i] + dx},${ys[i] + t[i] * dx} ${xs[i + 1] - dx},${ys[i + 1] - t[i + 1] * dx} ${xs[i + 1]},${ys[i + 1]}`;
    }
    return d;
}

function geo() {
    const el = $('#bars'), W = el.clientWidth, H = el.clientHeight, n = vals.length;
    const max = Math.max(...vals, 1);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(s => Math.ceil((max + .01) / s) <= 4) || 1000;
    const ymax = Math.max(2, Math.ceil((max + .01) / step) * step);
    const slot = (W - PAD.l - PAD.r) / n;   // Bars style: the width of one day
    return {
        W, H, n, ymax, step, slot,
        x: i => type === 'bars' ? PAD.l + (i + .5) * slot : PAD.l + i * (W - PAD.l - PAD.r) / (n - 1),
        y: v => PAD.t + (1 - v / ymax) * (H - PAD.t - PAD.b)
    };
}

/* Monday = 0 ... Sunday = 6 */
const wdOf = iso => (new Date(iso + 'T00:00').getDay() + 6) % 7;

/* Grid style: where each day's cell goes.
   7D:  one row of 7 big cells in date order, each headed "Thu 26" (no weekday columns, no blanks).
   30D: one row per week, a column per weekday, the day of the month in each cell's corner; the month is named on the left where it starts.
   3M:  one column per week, a row per weekday (14 rows would be too thin); the date under every few columns. */
function calLayout(W, H) {
    const n = days.length, off = wdOf(days[0]), weeks = Math.ceil((off + n) / 7), gap = 3;
    const out = [];
    let labels = '';
    const mode = range <= 7 ? 'strip' : range <= 30 ? 'rows' : 'cols';
    if (mode === 'strip') {
        const T = 20, w = W / n - gap, h = Math.min(56, H - T - 4);   // full width, short cells: tall slabs looked off
        days.forEach((d, i) => {
            out.push({ x: i * (w + gap), y: T, w, h });
            const dt = new Date(d + 'T00:00');
            labels += `<text class="tc-ax" x="${i * (w + gap) + w / 2}" y="13" text-anchor="middle">${dt.toLocaleDateString('en-US', { weekday: 'short' })} ${dt.getDate()}</text>`;
        });
    } else if (mode === 'rows') {
        const L = 34, T = 16;
        const w = (W - L) / 7 - gap, h = Math.min(48, (H - T) / weeks - gap);
        days.forEach((d, i) => {
            const o = off + i;
            out.push({ x: L + (o % 7) * (w + gap), y: T + Math.floor(o / 7) * (h + gap), w, h });
        });
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((t, c) => {
            labels += `<text class="tc-ax" x="${L + c * (w + gap) + w / 2}" y="11" text-anchor="middle">${t}</text>`;
        });
        let last = '';
        for (let r = 0; r < weeks; r++) {
            const m = new Date(days[Math.max(0, r * 7 - off)] + 'T00:00').toLocaleDateString('en-US', { month: 'short' });
            if (m !== last)
                labels += `<text class="tc-ax" x="0" y="${T + r * (h + gap) + h / 2 + 4}">${m}</text>`;
            last = m;
        }
    } else {
        const L = 32, B = 20;
        const h = (H - B) / 7 - gap, w = (W - L) / weeks - gap;
        days.forEach((d, i) => {
            const o = off + i;
            out.push({ x: L + Math.floor(o / 7) * (w + gap), y: (o % 7) * (h + gap), w, h });
        });
        [[0, 'Mon'], [2, 'Wed'], [4, 'Fri']].forEach(([r, t]) => {
            labels += `<text class="tc-ax" x="0" y="${r * (h + gap) + h / 2 + 4}">${t}</text>`;
        });
        const every = Math.ceil(weeks / (W < 520 ? 3 : 7));
        for (let c = 0; c < weeks; c += every)
            labels += `<text class="tc-ax" x="${L + c * (w + gap)}" y="${H - 5}">${shortDate(days[Math.max(0, c * 7 - off)])}</text>`;
    }
    return { out, labels, mode };
}

/* Grid style */
function drawCal(W, H) {
    const c = calLayout(W, H), max = Math.max(...vals, 1);
    lay = c.out;
    const dl = Math.round(Math.min(18, 450 / vals.length));
    const cells = vals.map((v, i) => {
        const p = lay[i], fill = v ? `color-mix(in srgb, var(--tc) ${30 + Math.round(v / max * 70)}%, var(--dove))` : 'var(--dove)';
        let t = '';
        if (c.mode === 'strip')
            t = `<text class="tc-cn big${v ? '' : ' z'}" x="${p.x + p.w / 2}" y="${p.y + p.h / 2 + 8}" text-anchor="middle">${v}</text>`;
        else if (c.mode === 'rows')
            t = `<text class="tc-dn" x="${p.x + 6}" y="${p.y + 13}">${+days[i].slice(8)}</text>`
                + (v ? `<text class="tc-cn" x="${p.x + p.w / 2}" y="${p.y + p.h / 2 + 6}" text-anchor="middle">${v}</text>` : '');
        return `<rect class="tc-cell" style="fill:${fill};--dl:${i * dl}ms" x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="4"/>${t}`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${c.labels}<g class="tc-cells${play ? ' draw' : ''}">${cells}</g><rect class="tc-sel" id="tc-sel" rx="5"/></svg>`;
}

/* Line and Bars styles share the axes, the grid and the average line */
function drawXY(g) {
    const { W, H, n, ymax, step, slot, x, y } = g, bars = type === 'bars';
    const avg = sum(vals) / n;
    let grid = '';
    for (let v = 0; v <= ymax; v += step)
        grid += `<line class="tc-grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tc-ax" x="${W - PAD.r + 8}" y="${y(v) + 4}">${v}</text>`;
    const every = Math.ceil(n / (W < 520 ? 4 : 7));
    let xl = '';
    for (let i = n - 1; i >= 0; i -= every) {
        const edge = bars ? slot < 30 : true;   // a thin bar sits close to the edge: keep its label inside
        xl += `<text class="tc-ax" x="${x(i)}" y="${H - 5}" text-anchor="${edge && i === 0 ? 'start' : edge && i === n - 1 ? 'end' : 'middle'}">${shortDate(days[i])}</text>`;
    }
    const avgEl = `<line class="tc-avg" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(avg)}" y2="${y(avg)}"/>
        <text class="tc-ax tc-avgl" x="${PAD.l + 2}" y="${y(avg) - 5}">avg ${avg.toFixed(1)}</text>`;
    if (bars) {
        const gap = Math.max(2, Math.min(slot * .14, 12)),   // fixed small gap between bars, so a wide chart (7D on a big screen) is not mostly empty space
             base = y(0), bw = Math.max(2, Math.min(slot - gap, 200)),   // wide bars, narrow gaps: a week of small numbers should not look empty
             dl = Math.round(Math.min(18, 450 / n));
        const rects = vals.map((v, i) => {
            const h = Math.max(v ? 3 : 2, base - y(v));   // an empty day keeps a thin stub, so it reads as zero and not as missing
            return `<rect class="tc-bar${v ? '' : ' z'}" style="--dl:${i * dl}ms" x="${x(i) - bw / 2}" y="${base - h}" width="${bw}" height="${h}" rx="${Math.min(4, bw / 2)}"/>`;
        }).join('');
        return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${grid}${xl}${avgEl}<g class="tc-bars${play ? ' draw' : ''}">${rects}</g></svg>`;
    }
    const xs = vals.map((_, i) => x(i)), ys = vals.map(y), line = smooth(xs, ys);
    const pts = n <= 7 ? vals.map((v, i) => `<circle class="tc-pt" cx="${x(i)}" cy="${y(v)}" r="3"/>`).join('') : '';
    return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
        <defs><linearGradient id="tcg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--tc);stop-opacity:.3"/><stop offset="1" style="stop-color:var(--tc);stop-opacity:0"/></linearGradient></defs>
        ${grid}${xl}${avgEl}
        <g class="tc-rev"><path d="${line}L${xs[n - 1]},${y(0)}L${xs[0]},${y(0)}Z" fill="url(#tcg)"/></g>
        <path class="tc-line${play ? ' draw' : ''}" pathLength="1" d="${line}"/>
        <g class="tc-rev">${pts}</g>
        <g class="tc-cur"><line class="tc-cl" id="tc-cl" y1="${PAD.t}" y2="${H - PAD.b}"/>
        <circle class="tc-pulse" id="tc-pu" r="9"/><circle class="tc-dot" id="tc-dot" r="5"/></g></svg>`;
}

function draw() {
    const el = $('#bars');
    el.style.height = type === 'cal' && range <= 7 ? '92px' : '';   // the 7D calendar strip is short: shrink the plot so no empty band sits under it
    const W = el.clientWidth, H = el.clientHeight, n = vals.length;
    if (!W || !H || n < 2)
        return;   // the tab is hidden (width 0): the ResizeObserver draws it when it opens
    el.innerHTML = (type === 'cal' ? drawCal(W, H) : drawXY(geo())) + '<div class="tc-chip" id="tc-chip"></div>';
    drawnW = W;
    play = false;
    place(sel);
}

/* move the marker to day i and update the big number and the change under it */
function place(i) {
    if (!vals.length)
        return;
    sel = i;
    const n = vals.length, v = vals[i];
    const svg = $('#bars svg');
    if (svg) {
        const W = $('#bars').clientWidth;
        let px;
        if (type === 'cal') {
            const p = lay[i], s = $('#tc-sel');
            px = p.x + p.w / 2;
            s.setAttribute('x', p.x - 1.5);
            s.setAttribute('y', p.y - 1.5);
            s.setAttribute('width', p.w + 3);
            s.setAttribute('height', p.h + 3);
            s.classList.toggle('pin', i === pinned);
        } else {
            const g = geo(), py = g.y(v);
            px = g.x(i);
            if (type === 'bars') {
                svg.querySelectorAll('.tc-bar').forEach((b, k) => {
                    b.classList.toggle('on', k === i);
                    b.classList.toggle('pin', k === i && i === pinned);
                });
            } else {
                $('#tc-cl').classList.toggle('pin', i === pinned);
                $('#tc-cl').setAttribute('x1', px);
                $('#tc-cl').setAttribute('x2', px);
                for (const id of ['tc-pu', 'tc-dot']) {
                    $('#' + id).setAttribute('cx', px);
                    $('#' + id).setAttribute('cy', py);
                }
                $('#tc-pu').style.display = i === n - 1 ? '' : 'none';
            }
        }
        const chip = $('#tc-chip');
        chip.textContent = `${longDay(days[i])} \u00B7 ${v} ${v === 1 ? noun() : noun() + 's'}`;   // the count shows in the hover chip too, not only in the big number
        const w = chip.offsetWidth / 2;
        chip.style.left = Math.min(Math.max(px, w + 2), W - w - 2) + 'px';
    }
    $('#tc-v').innerHTML = `${v}<small>${v === 1 ? noun() : noun() + 's'} ${days[i] === TODAY ? 'today' : 'on ' + shortDate(days[i])}</small>`;
    /* the owner's link opens Reports comparing this day with the day before it (also for the first day of the range) */
    const prev = dayOffset(i - range);
    const dl = $('#tc-d'), open = OWNER && kind === 'bookings' ? `<button type="button" class="tc-open" data-go="rc:${prev},${days[i]}" title="Compare ${shortDate(prev)} with ${shortDate(days[i])}">Open report</button>` : '';
    if (i === 0) {
        dl.className = 'tc-d';
        dl.innerHTML = `<span>First day in this range</span>${open}`;
    } else {
        const p = vals[i - 1], d = v - p;
        const pct = p > 0 ? ` (${d > 0 ? '+' : ''}${Math.round(d / p * 100)}%)` : '';
        dl.className = 'tc-d';
        dl.innerHTML = (d === 0 ? `<span>Same as ${shortDate(days[i - 1])}</span>`
            : `<b>${d > 0 ? '\u25B2 +' : '\u25BC '}${d}${pct}</b><span>vs ${shortDate(days[i - 1])}</span>`) + open;
    }
}

/* total, busiest day, and whether the second half of the range was busier than the first */
function summary() {
    const n = vals.length, tot = sum(vals), mx = Math.max(...vals), mi = vals.lastIndexOf(mx);
    const h = Math.floor(n / 2), a = sum(vals.slice(0, h)), b = sum(vals.slice(n - h));
    $('#tc-s1').textContent = pl(tot, noun());
    $('#tc-s2').textContent = mx ? `${shortDate(days[mi])} (${mx})` : 'None';
    /* a handful of bookings says nothing about direction: a swing from 3 to 0 is not "-100%" */
    $('#tc-s3').textContent = tot < 5 ? 'Not enough data' : a > 0 ? `${b >= a ? '\u25B2 +' : '\u25BC \u2212'}${Math.round(Math.abs(b - a) / a * 100)}%` : b > 0 ? `\u25B2 +${b}` : 'No change';
}

function wire() {
    wired = true;
    const el = $('#bars');
    const at = e => {
        const r = el.getBoundingClientRect(), px = e.clientX - r.left, n = vals.length;
        if (type === 'cal') {
            /* the cell under the pointer, or the closest one when the pointer is in a gap */
            let best = 0, bd = Infinity;
            lay.forEach((p, i) => {
                const dx = Math.max(p.x - px, 0, px - p.x - p.w), dy = Math.max(p.y - (e.clientY - r.top), 0, e.clientY - r.top - p.y - p.h);
                if (dx * dx + dy * dy < bd) {
                    bd = dx * dx + dy * dy;
                    best = i;
                }
            });
            return best;
        }
        const g = geo();
        return type === 'bars'
            ? Math.max(0, Math.min(n - 1, Math.floor((px - PAD.l) / g.slot)))
            : Math.max(0, Math.min(n - 1, Math.round((px - PAD.l) / ((g.W - PAD.l - PAD.r) / (n - 1)))));
    };
    const rest = () => place(pinned ?? vals.length - 1);
    el.addEventListener('pointermove', e => place(at(e)));
    el.addEventListener('pointerdown', e => place(at(e)));
    el.addEventListener('pointerleave', e => {
        if (e.pointerType === 'mouse')
            rest();   // only a preview: back to the clicked day, or to today
    });
    el.addEventListener('pointerup', e => {
        const i = at(e);
        pinned = pinned === i ? null : i;   // a click or tap keeps the day; the same day again lets go
        place(i);
    });
    el.addEventListener('keydown', e => {
        const n = vals.length;
        let i = sel;
        if (e.key === 'ArrowLeft')
            i--;
        else if (e.key === 'ArrowRight')
            i++;
        else if (e.key === 'Home')
            i = 0;
        else if (e.key === 'End')
            i = n - 1;
        else if (type === 'cal' && e.key === 'ArrowUp')
            i -= 7;   // the same weekday, a week earlier
        else if (type === 'cal' && e.key === 'ArrowDown')
            i += 7;
        else if (e.key === 'Escape') {
            pinned = null;
            e.preventDefault();
            return rest();
        } else
            return;
        e.preventDefault();
        pinned = Math.max(0, Math.min(n - 1, i));   // the arrow keys keep the day they land on
        place(pinned);
    });
    /* three groups of tabs: data-r = date range, data-k = what is counted, data-t = chart style */
    const press = b => b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
    document.querySelectorAll('#tc .tc-tabs button[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === type));
    document.querySelectorAll('#tc .tc-tabs button').forEach(b => b.addEventListener('click', () => {
        if (b.dataset.t) {
            /* only the drawing changes: the chosen day stays chosen, and the numbers are not read again */
            type = b.dataset.t;
            try {
                localStorage.setItem(TYPE_KEY, type);
            } catch (e) { /* storage blocked: the choice lasts until the page is closed */ }
            press(b);
            play = true;
            if (vals.length)
                draw();
            return;
        }
        if (b.dataset.k)
            kind = b.dataset.k;
        else
            range = +b.dataset.r;
        sig = '';
        play = true;
        press(b);
        renderTrend();
    }));
    /* the Overview may be hidden when the data arrives (width 0), and the width changes with the window and the sidebar */
    if (window.ResizeObserver)
        new ResizeObserver(() => {
            if (vals.length && el.clientWidth && el.clientWidth !== drawnW)
                draw();
        }).observe(el);
}

export function renderTrend() {
    if (!wired)
        wire();
    days = Array.from({ length: range }, (_, i) => dayOffset(i - (range - 1)));
    const by = {};
    if (kind === 'rentals') {
        /* one count per rental order (an order can have several item lines), on the day it starts:
           the pick-up time of an outside rental, the session start of the booking an add-on belongs to (same rule as the Rentals tab) */
        const seen = new Set();
        RL.forEach(l => {
            if (seen.has(l.rental_ref) || ['Cancelled', 'Rejected'].includes(l.status))
                return;
            seen.add(l.rental_ref);
            const b = l.rental_type === 'Add-on' && l.booking_ref ? BK.find(x => x.booking_ref === l.booking_ref) : null;
            const t = (b && b.start_at) || l.pickup_date || l.created_at;
            if (t) {
                const d = dOf(t);
                by[d] = (by[d] || 0) + 1;
            }
        });
    } else {
        BK.forEach(b => {
            if (!['Cancelled', 'Rejected'].includes(b.status)) {
                const d = dOf(b.start_at);
                by[d] = (by[d] || 0) + 1;
            }
        });
    }
    vals = days.map(d => by[d] || 0);
    const s = kind + '|' + range + '|' + TODAY + '|' + vals.join(',');
    const same = s === sig;
    sig = s;
    if (!same) {
        sel = vals.length - 1;
        pinned = null;
    }
    $('#tc-t').textContent = (kind === 'rentals' ? 'Rentals' : 'Bookings') + ' over the ' + RANGES[range];
    summary();
    /* a silent refresh with the same numbers: leave the chart (and where the pointer is) alone */
    if (same && drawnW && drawnW === $('#bars').clientWidth && $('#bars svg')) {
        place(sel);
        return;
    }
    draw();
}