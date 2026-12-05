/* =====================================================================
   admin/revenueChart.js - the "Revenue trend" chart on Reports > Analytics
   ---------------------------------------------------------------------
   Two styles, picked with the Bars / Line switch (the choice is kept in this browser):
   - Bars (default): one big rounded bar per day, week or hour, the value written above it, the best one marked.
   - Line: the smooth line with a soft area, like the Overview bookings chart (shares its smoothing, admin/trendChart.js).
   Both have a dashed average line and a crosshair or highlight that follows the mouse or finger (or the arrow keys).
   At rest the big number is the revenue of the whole period. Pointing at a bar shows its revenue and how it changed from
   the one before. Click or tap keeps it chosen; click it again or press Escape to let go.
   The plot is tall (css/reports.css) so a week of bars is easy to read. buildAnalytics() (admin/analytics.js) writes the
   card, reports.js calls mountRevenueChart(data) once it is on screen.
   ===================================================================== */

import { delta } from './charts.js';
import { money2 } from './helpers.js';
import { smooth } from './trendChart.js';
import { sum } from '../shared/utils.js';

const PAD = { l: 8, r: 56, t: 26, b: 26 };   // the right side holds the peso labels; the top holds the value above the tallest bar
const TYPE_KEY = 'tod-rv-type';
const peso = v => v >= 1000 ? '\u20B1' + +(v / 1000).toFixed(v >= 10000 ? 1 : 2) + 'k' : '\u20B1' + Math.round(v);
const readType = () => {
    try {
        return localStorage.getItem(TYPE_KEY) === 'line' ? 'line' : 'bars';
    } catch (e) {
        return 'bars';   // storage blocked: use the default
    }
};

let watcher = null;   // one ResizeObserver; the card is drawn again each time the report changes

/* items = [{ v, label, name, dd }], unit = 'hour' | 'day' | 'week'.
   Used by every report's trend card, not only revenue: fmt writes a value (default pesos), axis writes an axis label (default pesos),
   int = whole-number axis (counts), prev + vs = the total of the period before, for the change shown at rest.
   Picking a bar (click, tap or Enter) sends "rp-pick" with the bar's records key; reports.js opens that records panel. */
export function mountRevenueChart({ id = 'rv', items, unit, fmt = money2, axis, int = false, prev, vs }) {
    const root = document.getElementById(id);
    if (watcher)
        watcher.disconnect();
    if (!root)
        return;
    const plot = root.querySelector('.tc-plot'), valEl = root.querySelector('.tc-val'), dEl = root.querySelector('.tc-d');
    const ax = axis || peso, axAvg = v => ax(int ? Math.round(v * 10) / 10 : v);
    const vals = items.map(i => i.v), n = vals.length, total = sum(vals);
    const h = Math.floor(n / 2), first = sum(vals.slice(0, h)), last = sum(vals.slice(n - h));
    const best = vals.lastIndexOf(Math.max(...vals));
    const at_ = unit === 'week' ? 'week of ' : unit === 'hour' ? 'at ' : 'on ';
    let type = readType(), sel = null, pinned = null, drawnW = 0, play = true;   // play: the chart draws itself in once, like the Overview chart

    /* summary row */
    const stats = root.querySelectorAll('.tc-stats b');
    stats[0].textContent = int ? String(Math.round(total / n * 10) / 10) : fmt(total / n);
    stats[1].textContent = `${items[best].label} (${fmt(vals[best])})`;
    stats[2].textContent = `${vals.filter(v => v > 0).length} of ${n}`;

    const bars = () => type === 'bars';
    const geo = () => {
        const W = plot.clientWidth, H = plot.clientHeight, max = Math.max(...vals, 1);
        const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw)));
        const step0 = [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw), step = int ? Math.max(1, Math.round(step0)) : step0;
        const ymax = Math.ceil(max / step) * step, slot = (W - PAD.l - PAD.r) / n;
        return {
            W, H, step, ymax, slot,
            x: i => bars() ? PAD.l + (i + .5) * slot : PAD.l + i * (W - PAD.l - PAD.r) / (n - 1),
            y: v => PAD.t + (1 - v / ymax) * (H - PAD.t - PAD.b)
        };
    };

    /* a bar with only its top corners rounded */
    const barPath = (x, w, top, base, r) => {
        r = Math.min(r, w / 2, base - top);
        return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${base}Z`;
    };

    function draw() {
        const g = geo(), { W, H, step, ymax, slot, x, y } = g;
        if (!W || !H)
            return;   // hidden tab: the observer draws it when it opens
        const avg = total / n, base = y(0);
        let grid = '';
        for (let v = 0; v <= ymax; v += step)
            grid += `<line class="tc-grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tc-ax" x="${W - PAD.r + 8}" y="${y(v) + 4}">${ax(v)}</text>`;
        const every = Math.ceil(n / (W < 520 ? 4 : 8));
        let xl = '';
        for (let i = n - 1; i >= 0; i -= every)
            xl += `<text class="tc-ax" x="${x(i)}" y="${H - 8}" text-anchor="${!bars() && i === 0 ? 'start' : !bars() && i === n - 1 ? 'end' : 'middle'}">${items[i].label}</text>`;
        const avgEl = `<line class="tc-avg" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(avg)}" y2="${y(avg)}"/><text class="tc-ax tc-avgl" x="${PAD.l + 2}" y="${y(avg) - 5}">avg ${axAvg(avg)}</text>`;
        let body;
        if (bars()) {
            const gap = Math.max(6, Math.min(slot * .26, 26)), bw = Math.max(4, Math.min(slot - gap, 88)), dl = Math.round(Math.min(40, 500 / n));
            const showAll = slot >= 52;   // wide bars: every value is written above its bar; narrow ones show only the picked and the best
            const rects = vals.map((v, i) => {
                const top = v ? Math.min(y(v), base - 4) : base - 3;   // an empty day keeps a thin stub, so it reads as zero and not as missing
                const label = v && (showAll || i === best) ? `<text class="rv-val${i === best ? ' best' : ''}" x="${x(i)}" y="${top - 8}" text-anchor="middle">${ax(v)}</text>` : '';
                return `<path class="rv-bar${v ? '' : ' z'}${i === best ? ' best' : ''}" data-i="${i}" style="--dl:${i * dl}ms" d="${barPath(x(i) - bw / 2, bw, top, base, 9)}"/>${label}`;
            }).join('');
            body = `<defs><linearGradient id="rv-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--brand-hi)"/><stop offset="1" stop-color="var(--brand)"/></linearGradient></defs><rect class="rv-band" y="${PAD.t - 6}" height="${base - PAD.t + 6}" width="${slot}" rx="8" style="display:none"/>${avgEl}<g class="rv-bars${play ? ' draw' : ''}">${rects}</g>`;
        } else {
            const xs = vals.map((_, i) => x(i)), ys = vals.map(y), line = smooth(xs, ys);
            const pts = n <= 14 ? vals.map((v, i) => `<circle class="tc-pt" cx="${x(i)}" cy="${y(v)}" r="3.5"/>`).join('') : '';
            body = `<defs><linearGradient id="rvg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--tc);stop-opacity:.3"/><stop offset="1" style="stop-color:var(--tc);stop-opacity:0"/></linearGradient></defs>
        ${avgEl}<path d="${line}L${xs[n - 1]},${base}L${xs[0]},${base}Z" fill="url(#rvg)"/>
        <path class="tc-line${play ? ' draw' : ''}" pathLength="1" d="${line}"/>${pts}
        <line class="tc-cl" y1="${PAD.t}" y2="${H - PAD.b}" style="display:none"/>
        <circle class="tc-dot" r="5.5" style="display:none"/>`;
        }
        plot.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${grid}${xl}${body}</svg><div class="tc-chip" style="display:none"></div>`;
        drawnW = W;
        play = false;   // a resize or a hover must not replay it
        show(sel);
    }

    /* i = a bar (day, week or hour), or null for the whole period */
    function show(i) {
        sel = i;
        const chip = plot.querySelector('.tc-chip'), band = plot.querySelector('.rv-band'), cl = plot.querySelector('.tc-cl'), dot = plot.querySelector('.tc-dot');
        plot.querySelectorAll('.rv-bar').forEach(b => {
            b.classList.toggle('on', +b.dataset.i === i);
            b.classList.toggle('pin', i !== null && +b.dataset.i === i && i === pinned);
        });
        plot.classList.toggle('has-on', i !== null);
        if (i === null) {
            [band, cl, dot, chip].forEach(el => el && (el.style.display = 'none'));
            valEl.innerHTML = `${fmt(total)}<small>in this period</small>`;
            const dp = prev ? delta(total, prev, vs) : '';
            dEl.innerHTML = dp || (first > 0
                ? `<b>${last >= first ? '\u25B2 +' : '\u25BC \u2212'}${Math.round(Math.abs(last - first) / first * 100)}%</b><span>second half vs first half</span>`
                : last > 0 ? `<b>\u25B2 +${fmt(last)}</b><span>second half vs first half</span>` : '<span>No change</span>');
            return;
        }
        const v = vals[i];
        valEl.innerHTML = `${fmt(v)}<small>${at_}${items[i].label}</small>`;
        if (i === 0)
            dEl.innerHTML = `<span>First ${unit} in this period</span>`;
        else {
            const p = vals[i - 1], d = v - p;
            const pct = p > 0 ? ` (${d > 0 ? '+' : ''}${Math.round(d / p * 100)}%)` : '';
            dEl.innerHTML = d === 0 ? `<span>Same as ${items[i - 1].label}</span>`
                : `<b>${d > 0 ? '\u25B2 +' : '\u25BC \u2212'}${fmt(Math.abs(d))}${pct}</b><span>vs ${items[i - 1].label}</span>`;
        }
        const g = geo(), px = g.x(i);
        if (band) {
            band.setAttribute('x', px - g.slot / 2);
            band.style.display = '';
        }
        if (cl) {
            cl.classList.toggle('pin', i === pinned);
            cl.setAttribute('x1', px);
            cl.setAttribute('x2', px);
            dot.setAttribute('cx', px);
            dot.setAttribute('cy', g.y(v));
            cl.style.display = dot.style.display = '';
        }
        chip.style.display = '';
        chip.textContent = `${items[i].name} \u00B7 ${fmt(v)}`;
        const w = chip.offsetWidth / 2;
        chip.style.left = Math.min(Math.max(px, w + 2), g.W - w - 2) + 'px';
    }

    const at = e => {
        const g = geo(), r = plot.getBoundingClientRect(), px = e.clientX - r.left - PAD.l;
        return Math.max(0, Math.min(n - 1, bars() ? Math.floor(px / g.slot) : Math.round(px / ((g.W - PAD.l - PAD.r) / (n - 1)))));
    };
    const rest = () => show(pinned);
    const pick = () => root.dispatchEvent(new CustomEvent('rp-pick', { bubbles: true, detail: { dd: pinned === null ? '' : items[pinned].dd || '' } }));
    plot.addEventListener('pointermove', e => show(at(e)));
    plot.addEventListener('pointerdown', e => show(at(e)));
    plot.addEventListener('pointerleave', e => {
        if (e.pointerType === 'mouse')
            rest();   // only a preview: back to the kept bar, or to the whole period
    });
    plot.addEventListener('pointerup', e => {
        const i = at(e);
        pinned = pinned === i ? null : i;
        show(i);
        pick();
    });
    plot.addEventListener('keydown', e => {
        let i = sel === null ? n - 1 : sel;
        if (e.key === 'ArrowLeft')
            i--;
        else if (e.key === 'ArrowRight')
            i++;
        else if (e.key === 'Home')
            i = 0;
        else if (e.key === 'End')
            i = n - 1;
        else if (e.key === 'Escape') {
            pinned = null;
            e.preventDefault();
            rest();
            return pick();
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pinned = i;
            show(i);
            return pick();
        } else
            return;
        e.preventDefault();
        pinned = Math.max(0, Math.min(n - 1, i));
        show(pinned);
        if (document.getElementById('rp-dd'))
            pick();   // a records panel is open: it follows the bar
    });

    /* Bars / Line: only the drawing changes; the kept bar stays kept */
    const tabs = root.querySelectorAll('.tc-tabs button[data-rt]');
    tabs.forEach(b => {
        b.setAttribute('aria-pressed', b.dataset.rt === type);
        b.addEventListener('click', () => {
            type = b.dataset.rt;
            try {
                localStorage.setItem(TYPE_KEY, type);
            } catch (e) { /* storage blocked: the choice lasts until the page is closed */ }
            tabs.forEach(x => x.setAttribute('aria-pressed', x === b));
            play = true;
            draw();
        });
    });

    if (window.ResizeObserver) {
        watcher = new ResizeObserver(() => {
            if (plot.clientWidth && plot.clientWidth !== drawnW)
                draw();
        });
        watcher.observe(plot);
    }
    draw();
}