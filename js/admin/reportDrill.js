/* =====================================================================
   admin/reportDrill.js - "show me the records" for every Reports card (owner only)
   ---------------------------------------------------------------------
   A bar, a ring slice, a legend row or a ranking row on any report can carry a records key (data-dd). Clicking it opens a panel
   under its card with the real rows the number is made of (booking references, customers, dates, amounts) and the total of
   those rows, so the figure can be checked against the source. "Open in ..." jumps to the module with the same filters.
   drill(title, go, build) registers a panel and returns its key. build() runs only when the panel is opened and returns
   { head, rows, total? } (rows = arrays of ready-made HTML cells). The keys are cleared each time a report is drawn.
   ===================================================================== */

import { BK, RL } from './data.js';
import { bkStatus, dOf, money2, num, tOf, tbl } from './helpers.js';
import { lineBase, rentalDay } from './income.js';
import { $, esc, shortDate, sum } from '../shared/utils.js';

const DD = new Map();
const SHOWN = 50;   // rows drawn in the panel; the module (or the CSV file) has them all
const MODULE = { tr: 'Transaction Records', bk: 'Bookings', rn: 'Rentals', pay: 'Payments', cu: 'Customers', eq: 'Equipment' };

/* A clickable reference that opens Transaction Records when the transaction is finished or cancelled,
   or Bookings / Rentals when it is still open or rejected. */
export function traceRef(ref, rentalRef = '') {
    const shown = ref || rentalRef;
    if (!shown)
        return '-';
    const b = BK.find(x => x.booking_ref === shown);
    if (b) {
        const closed = b.status === 'Completed' || b.status === 'Cancelled';
        return `<a href="#${closed ? 'a-custrec' : 'a-book'}" class="reflink" data-trace="${closed ? 'tr' : 'bk'}" data-ref="${esc(b.booking_ref)}" title="Open in ${closed ? 'Transaction Records' : 'Bookings'}">${esc(shown)}</a>`;
    }
    const rKey = rentalRef || shown, ls = RL.filter(x => x.rental_ref === rKey);
    if (ls.length) {
        const l0 = ls[0];
        if (l0.rental_type === 'Outside') {
            const closed = l0.status === 'Returned' || l0.status === 'Cancelled';
            return `<a href="#${closed ? 'a-custrec' : 'a-rent'}" class="reflink" data-trace="${closed ? 'tr' : 'rn'}" data-ref="${esc(l0.rental_ref)}" title="Open in ${closed ? 'Transaction Records' : 'Rentals'}">${esc(shown)}</a>`;
        }
        const bk = l0.booking_ref && BK.find(x => x.booking_ref === l0.booking_ref);
        if (bk && (bk.status === 'Completed' || bk.status === 'Cancelled'))
            return `<a href="#a-custrec" class="reflink" data-trace="tr" data-ref="${esc(bk.booking_ref)}" title="Open in Transaction Records">${esc(shown)}</a>`;
        return `<a href="#a-rent" class="reflink" data-trace="rn" data-ref="${esc(l0.rental_ref)}" title="Open in Rentals">${esc(shown)}</a>`;
    }
    return esc(shown);
}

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
        traceRef(b.booking_ref), esc(b.customer_name), esc(b.studio_name), `${shortDate(dOf(b.start_at))}, ${tOf(b.start_at)}`,
        String(Math.round(num(b.hours))), esc(bkStatus(b.status)), money2(b.total_amount)
    ]),
    total: 'Total value ' + money2(sum(bs.map(b => num(b.total_amount))))
});

export const lnTbl = ls => {
    const val = l => l._sales !== undefined ? num(l._sales) : lineBase(l);
    return {
        head: ['Order', 'Customer', 'Item', 'Type', 'Date', 'Sales'],
        rows: ls.slice().sort((a, b) => rentalDay(a, BK).localeCompare(rentalDay(b, BK))).map(l => [
            traceRef(l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref, l.rental_ref), esc(l.customer_name),
            `${esc(l.equipment_name)} x${l.quantity}`, esc(l.rental_type), shortDate(rentalDay(l, BK)), money2(val(l))
        ]),
        total: `${sum(ls.map(l => l.quantity))} item${sum(ls.map(l => l.quantity)) === 1 ? '' : 's'} &middot; Sales ${money2(sum(ls.map(val)))}`
    };
};

export const trTbl = (rs, field = 'total') => ({
    head: ['Reference', 'Customer', 'Service', 'Studio', 'Date', 'Status', 'Sales'],
    rows: rs.slice().sort((a, b) => a.iso.localeCompare(b.iso) || a.ts - b.ts).map(r => [
        traceRef(r.ref), esc(r.name), esc(r.type), esc(r.type === 'Outside rental' ? '-' : r.studio),
        shortDate(r.iso), esc(r.status), money2(r[field])
    ]),
    total: 'Total ' + money2(sum(rs.map(r => num(r[field]))))
});

export const revTbl = rs => ({
    head: ['Day', 'Type', 'Studio', 'Payments', 'Amount'],
    rows: rs.slice().sort((a, b) => a.day < b.day ? -1 : 1).map(r => [shortDate(r.day), esc(r.kind), esc(r.studio_name || '-'), String(num(r.payments)), money2(r.amount)]),
    total: 'Total ' + money2(sum(rs.map(r => num(r.amount))))
});

export const payTbl = ps => ({
    head: ['Reference', 'Customer', 'Type', 'Method', 'Paid on', 'Amount'],
    rows: ps.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(p => [
        traceRef(p.reference), esc(p.customer_name), esc(p.kind || '-'), esc(p.method || '-'), `${shortDate(dOf(p.created_at))}, ${tOf(p.created_at)}`, money2(p.amount)
    ]),
    total: 'Total ' + money2(sum(ps.map(p => num(p.amount))))
});