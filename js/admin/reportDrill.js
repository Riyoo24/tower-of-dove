/* =====================================================================
   admin/reportDrill.js - "show me the records" for every Reports card (owner only)
   ---------------------------------------------------------------------
   A bar, a ring slice, a legend row or a ranking row on any report can carry a records key (data-dd). Clicking it opens a panel
   under its card with the real rows the number is made of (booking references, customers, dates, amounts) and the total of
   those rows, so the figure can be checked against the source. "Open in ..." jumps to the module with the same filters.
   drill(title, go, build) registers a panel and returns its key. build() runs only when the panel is opened and returns
   { head, rows, total? } (rows = arrays of ready-made HTML cells). The keys are cleared each time a report is drawn.
   ===================================================================== */

import { bkStatus, dOf, money2, num, tOf, tbl } from './helpers.js';
import { lineIncome } from './income.js';
import { $, esc, shortDate, sum } from '../shared/utils.js';

const DD = new Map();
const SHOWN = 50;   // rows drawn in the panel; the module (or the CSV file) has them all
const MODULE = { bk: 'Bookings', rn: 'Rentals', pay: 'Payments', cu: 'Customers', eq: 'Equipment' };

export function closeDrill() {
    const el = $('#rp-dd');
    if (el)
        el.remove();
    document.querySelectorAll('#a-rep [data-dd].dd-on').forEach(x => x.classList.remove('dd-on'));
}

export function resetDrill() {
    DD.clear();
    closeDrill();
}

export const drill = (title, go, build) => {
    const key = 'dd' + DD.size;
    DD.set(key, { title, go, build });
    return key;
};

/* from = the clicked element; the panel opens right under its card (or under the grid row the card sits in) */
export function openDrill(key, from) {
    const d = DD.get(key);
    if (!d)
        return;
    const t = d.build(), n = t.rows.length;
    const was = from.classList.contains('dd-on');
    closeDrill();
    if (was && from.dataset.dd === key)
        return;   // clicking the same slice again closes it
    from.classList.add('dd-on');
    const open = d.go ? `<button type="button" class="btn sm" data-go="${esc(d.go)}">Open in ${MODULE[d.go.split(':')[0]] || 'its tab'}</button>` : '';
    const el = document.createElement('div');
    el.className = 'card rp-dd no-print';
    el.id = 'rp-dd';
    el.tabIndex = -1;
    el.innerHTML = `<div class="row" style="align-items:flex-start;gap:8px;flex-wrap:wrap"><h3>${esc(d.title)}</h3><div class="rp-export">${open}<button type="button" class="btn sm line" data-ddx="1">Close</button></div></div>
      <p class="mut" style="margin:4px 0 10px">${n} record${n === 1 ? '' : 's'}${t.total ? ' &middot; ' + t.total : ''}. These rows come from the same loaded data as the chart.${n > SHOWN ? ` Showing the first ${SHOWN}.` : ''}</p>
      ${n ? tbl(t.head, t.rows.slice(0, SHOWN)) : '<p class="mut">No records.</p>'}`;
    const card = from.closest('.card');
    const row = card && card.parentElement.classList.contains('grid') ? card.parentElement : card;
    (row || $('#rp')).after(el);
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.focus({ preventScroll: true });
}

/* ---- row builders: the same records the module tabs list ---- */
export const bkTbl = bs => ({
    head: ['Reference', 'Customer', 'Studio', 'When', 'Hours', 'Status', 'Total'],
    rows: bs.slice().sort((a, b) => new Date(a.start_at) - new Date(b.start_at)).map(b => [
        esc(b.booking_ref), esc(b.customer_name), esc(b.studio_name), `${shortDate(dOf(b.start_at))}, ${tOf(b.start_at)}`,
        String(Math.round(num(b.hours))), esc(bkStatus(b.status)), money2(b.total_amount)
    ]),
    total: 'Total value ' + money2(sum(bs.map(b => num(b.total_amount))))
});

export const lnTbl = ls => ({
    head: ['Order', 'Customer', 'Item', 'Type', 'Date', 'Est. income'],
    rows: ls.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(l => [
        esc(l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref), esc(l.customer_name),
        `${esc(l.equipment_name)} x${l.quantity}`, esc(l.rental_type), shortDate(dOf(l.created_at)), money2(lineIncome(l))
    ]),
    total: `${sum(ls.map(l => l.quantity))} item${sum(ls.map(l => l.quantity)) === 1 ? '' : 's'} &middot; Estimated income ${money2(sum(ls.map(lineIncome)))}`
});

export const revTbl = rs => ({
    head: ['Day', 'Type', 'Studio', 'Payments', 'Amount'],
    rows: rs.slice().sort((a, b) => a.day < b.day ? -1 : 1).map(r => [shortDate(r.day), esc(r.kind), esc(r.studio_name || '-'), String(num(r.payments)), money2(r.amount)]),
    total: 'Total ' + money2(sum(rs.map(r => num(r.amount))))
});

export const payTbl = ps => ({
    head: ['Reference', 'Customer', 'Type', 'Method', 'Paid on', 'Amount'],
    rows: ps.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(p => [
        esc(p.reference), esc(p.customer_name), esc(p.kind || '-'), esc(p.method || '-'), `${shortDate(dOf(p.created_at))}, ${tOf(p.created_at)}`, money2(p.amount)
    ]),
    total: 'Total ' + money2(sum(ps.map(p => num(p.amount))))
});