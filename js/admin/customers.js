/* =====================================================================
   admin/customers.js - Customers tab
   DB: table customer (enable / disable).
   ===================================================================== */

import { afterAction } from './bookings.js';
import { BK, CUS, RL } from './data.js';
import { ACT, OWNER, bkStatus, btn, dOf, dbtn, dlg, emptyState, money, num, run, showDlg, tbl } from './helpers.js';
import { ledgerIn } from './transactionRecords.js';
import { dueB, inspectionPhotoRow, lineStatus } from './rentals.js';
import { repFlag } from './reputation.js';
import { sb } from '../config/supabaseClient.js';
import { $, badge, esc, shortDate, toast } from '../shared/utils.js';

/* ============================ 8. CUSTOMERS ============================ */

/* Sort choices. The customer id grows with every new customer, so it stands for "oldest to newest". */
const regFirst = c => c.account_type === 'Registered' ? 0 : 1;
const SORTS = {
    'reg-old': (a, b) => regFirst(a) - regFirst(b) || a.customer_id - b.customer_id,
    'reg-new': (a, b) => regFirst(a) - regFirst(b) || b.customer_id - a.customer_id,
    name: (a, b) => (a.customer_name || '').localeCompare(b.customer_name || ''),
    spent: (a, b) => num(b.total_spent) - num(a.total_spent)
};
let cuScope = null;   // { mode: 'spent' | 'repeat' | 'once', range: [lo, hi], label } set when opened from Reports

function scopeCustomerIds(sc) {
    if (!sc || !sc.range)
        return null;
    const [lo, hi] = sc.range, inR = d => d >= lo && d <= hi;
    if (sc.mode === 'spent') {
        return new Set(ledgerIn(lo, hi).filter(r => r.total > 0).map(r => r.cid));
    }
    if (sc.mode === 'repeat' || sc.mode === 'once') {
        const counted = BK.filter(b => ['Approved', 'In Progress', 'Completed'].includes(b.status));
        const all = new Map(), inPeriod = new Set();
        counted.forEach(b => {
            all.set(b.customer_id, (all.get(b.customer_id) || 0) + 1);
            if (inR(dOf(b.start_at)))
                inPeriod.add(b.customer_id);
        });
        return new Set([...inPeriod].filter(id => sc.mode === 'repeat' ? (all.get(id) || 0) >= 2 : (all.get(id) || 0) < 2));
    }
    return null;
}

export function renderCustomers() {
    const q = ($('#cu-q').value || '').toLowerCase(), type = $('#cu-type').value;
    const ids = scopeCustomerIds(cuScope);
    const empty = q || type || cuScope
        ? emptyState({
            title: 'No customers match your search',
            hint: cuScope ? 'Clear the report filter to view all customers.' : 'Check the spelling, or try a phone number.',
            action: btn('cu-clear', '', cuScope ? 'Show all customers' : 'Clear search', 1)
        })
        : emptyState({
            title: 'No customers yet',
            hint: 'Customers appear here when someone books or rents, or when you record an onsite booking.',
            action: '<a class="btn sm gold" href="#a-onb">Record an onsite booking</a>'
        });
    const scope = cuScope
        ? `<div class="scope" role="status"><span>From Reports: ${esc(cuScope.label)}</span>${btn('cu-clear', '', 'Show all customers', 1)}</div>`
        : '';
    const rows = CUS.filter(c => (!ids || ids.has(c.customer_id)) && (!type || c.account_type === type) && (!q || `${c.customer_name} ${c.number}`.toLowerCase().includes(q)))
        .sort(SORTS[$('#cu-sort').value] || SORTS['reg-old'])
        .map(c => {
            const off = c.status === 'Inactive',
                reg = c.account_type === 'Registered',
                hist = num(c.bookings) + num(c.rentals);
            // registered accounts are disabled (or enabled again); a guest with no records can be removed
            const owner = !OWNER ? '' : reg ? (off ? btn('cu-on', c.customer_id, 'Enable', 1) : dbtn('cu-off', c.customer_id, 'Disable'))
                : (hist === 0 ? dbtn('cu-del', c.customer_id, 'Remove') : '');
            return [
                esc(c.customer_name) + repFlag(c.customer_id),
                esc(c.number || ''),
                c.account_type,
                String(c.bookings),
                String(c.rentals),
                money(c.total_spent),
                off ? '<span class="b rejected">Disabled</span>' : esc(c.status || 'Active'),
                btn('cu-hist', c.customer_id, 'History', 1) + owner
            ];
        });
    $('#acu').innerHTML = scope + tbl(['Name', 'Phone', 'Account', 'Bookings', 'Rentals', 'Total spent', 'Status', ''], rows, undefined, empty);
}
/* Used by the Reports cards: show the Customers tab for one account type ('' = all), the biggest spenders first */
export function setCustomerFilter(type, scope = null) {
    $('#cu-q').value = '';
    $('#cu-type').value = type || '';
    $('#cu-sort').value = 'spent';
    cuScope = scope;
    renderCustomers();
}

ACT['cu-clear'] = () => {   // "Clear search" in the empty state, and "Show all customers" in the Reports banner
    $('#cu-q').value = '';
    $('#cu-type').value = '';
    cuScope = null;
    renderCustomers();
};

$('#cu-q').addEventListener('input', () => {
    cuScope = null;
    renderCustomers();
});

$('#cu-type').addEventListener('change', () => {
    cuScope = null;
    renderCustomers();
});

$('#cu-sort').addEventListener('change', renderCustomers);

ACT['cu-off'] = id => {
    const c = CUS.find(x => x.customer_id === +id);
    showDlg(`<h2 style="margin:0 0 8px">Disable ${esc(c.customer_name)}?</h2>
    <p class="mut">They can no longer log in or make bookings and rentals. Their bookings, payments and history stay on record, and you can enable the account again at any time.</p>
    <div class="acts"><button class="btn line" data-close>Cancel</button>${dbtn('cu-off-go', c.customer_id, 'Disable account')}</div>`);
};

ACT['cu-off-go'] = async id => {
    const c = CUS.find(x => x.customer_id === +id);
    if (await run(sb.from('customer').update({ status: 'Inactive' }).eq('customer_id', +id)))
        afterAction(`${c.customer_name}'s account was disabled.`);
};

ACT['cu-on'] = async id => {
    const c = CUS.find(x => x.customer_id === +id);
    if (await run(sb.from('customer').update({ status: 'Active' }).eq('customer_id', +id)))
        afterAction(`${c.customer_name}'s account is enabled again.`);
};

ACT['cu-del'] = id => {
    const c = CUS.find(x => x.customer_id === +id);
    showDlg(`<h2 style="margin:0 0 8px">Remove ${esc(c.customer_name)}?</h2>
    <p class="mut">This guest has no bookings or rentals, so the record is deleted. This can't be undone.</p>
    <div class="acts"><button class="btn line" data-close>Cancel</button>${dbtn('cu-del-go', c.customer_id, 'Remove record')}</div>`);
};

ACT['cu-del-go'] = async id => {
    const c = CUS.find(x => x.customer_id === +id);
    const r = await sb.from('customer').delete().eq('customer_id', +id);
    if (r.error)
        return toast(r.error.code === '23503' ? `${c.customer_name} has records on file, so it can't be removed.` : r.error.message);
    afterAction(`${c.customer_name} was removed.`);
};

ACT['cu-hist'] = id => {
    const c = CUS.find(x => x.customer_id === +id);
    const bks   = BK.filter(b => b.customer_id === c.customer_id);
    const lines = RL.filter(l => l.customer_id === c.customer_id);

    const condCell = l => {
        if (l.rental_type !== 'Outside') return '<span class="mut">—</span>';
        if (!l.line_returned_at) return '<span class="mut">Not returned</span>';
        return l.return_condition ? esc(l.return_condition) : '<span class="mut">Not recorded</span>';
    };

    showDlg(`<div class="row"><h2 style="margin:0">${esc(c.customer_name)}${repFlag(c.customer_id)}</h2><span class="mut">${c.account_type}</span></div>
    <p class="mut" style="margin:4px 0 12px">${esc(c.number || '')}. Total spent (verified payments): <b>${money(c.total_spent)}</b></p>
    <h3 style="font-size:14px">Studio bookings</h3>${tbl(['Booking', 'Studio', 'Date', 'Hours', 'Amount', 'Status'], bks.map(b => [
        b.booking_ref,
        esc(b.studio_name),
        shortDate(dOf(b.start_at)),
        String(Math.round(num(b.hours))),
        money(b.total_amount),
        badge(bkStatus(b.status))
    ]))}
    <h3 style="font-size:14px;margin-top:14px">Equipment rented</h3>
    <p class="mut" style="margin:0 0 6px">Outside rentals show the recorded condition at return. "Not recorded" means the rental predates this feature.</p>
    ${tbl(['Order', 'Type', 'Equipment', 'Qty', 'Date', 'Status', 'Return', 'Condition'], lines.map(l => [
        l.rental_ref,
        l.rental_type === 'Outside' ? '<span class="b out">Outside</span>' : '<span class="b addon">Add-on</span>',
        esc(l.equipment_name),
        String(l.quantity),
        shortDate(dOf(l.created_at)),
        badge(lineStatus(l)),
        dueB(l),
        condCell(l)
    ]))}
    <div class="acts"><button class="btn line" data-close>Close</button></div>`);
    dlg.classList.add('hist');   // wide window so both tables show every column without sideways scrolling
};