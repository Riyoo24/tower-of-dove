/* =====================================================================
   admin/transactionRecords.js - Transaction Records tab (owner and staff). It replaces Customer Records.
   One row for every FINISHED or CANCELLED booking and outside rental: when the customer arrived and left, the equipment,
   how they paid and what it came to. A record exists once a transaction is closed (Completed, Returned or Cancelled);
   a pending, confirmed or active one is not a record yet.
   - Nothing new is stored. Every row is put together from what the dashboard already loads (admin/data.js): bookings,
     rental lines, verified payments, extensions, damage fees and check-in times. Nothing here can add, edit or delete data.
   - Owner: any date (presets, a custom range, or stepping a day / week / month). Staff: today only.
   - Studio fee = the booked hours (an approved extension is already in them). Equipment fee = add-ons or the outside rental.
     Late / damage fee = late fees and damage charges. Total payment = the three added up.
     A cancelled record keeps what was paid (there is no refund), so its fee column shows that amount.
   - The table shows only the main columns, so it never needs sideways scrolling. Every row has a Details button that opens the rest
     (contact, times, arrival and check-out, equipment, payment method and the fee breakdown) in a panel right under the row, like the Audit Trail.
   - Search, studio, channel, status and service type filter the rows. The cards, the totals row and the CSV all follow the filters.
   ===================================================================== */

import { BK, CHK, CUS, DMG, EXT, FIRST_LOAD, PAY, RL, STK, STU } from './data.js';
import { ACT, OWNER, dOf, dayDiff, emptyState, money2, num, setOpts, tExact } from './helpers.js';
import { focusRows, rowMark } from './jump.js';
import { csvDownload } from './export.js';
import { lineBase, paidLateFee } from './income.js';
import { $, $$, TODAY, esc, manilaParts, reducedMotion, shortDate, sum } from '../shared/utils.js';

const SEC = $('#a-custrec');

/* ---- labels ---- */
const SVC = { 'Booking': 'Studio Booking', 'Booking + add-on': 'Booking + Add-on', 'Outside rental': 'Outside Rental' };
const CAT = { 'Booking': 'Booking', 'Booking + add-on': 'Add-ons', 'Outside rental': 'Arrival' };   // chip colours of the .cr-chip categories
const DONE = ['Completed', 'Returned', 'Cancelled'];
const lo = t => t ? t.replace(' AM', 'am').replace(' PM', 'pm') : '';
const dash = '<span class="mut">\u2014</span>';

/* ---- dates (the site works in Manila time; TODAY comes from shared/utils.js) ---- */
const addD = (iso, n) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};
const monday = iso => addD(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
const fmtD = iso => shortDate(iso) + ', ' + iso.slice(0, 4);

/* "6 min early", "on time", "42 min late" for a moment against the time it was planned */
const span = m => m < 90 ? `${m} min` : `${Math.round(m / 6) / 10} hrs`;
function gap(actual, plan) {
    const d = Math.round((new Date(actual) - new Date(plan)) / 6e4);
    return d === 0 ? ['on time', 0] : d < 0 ? [`${span(-d)} early`, 0] : [`${span(d)} late`, 1];
}

/* ---- build the records from the loaded data ---- */
let REC = [];
const round2 = v => Math.round(num(v) * 100) / 100;

function build() {
    const group = (list, key) => {
        const m = new Map();
        list.forEach(x => (m.get(x[key]) || m.set(x[key], []).get(x[key])).push(x));
        return m;
    };
    const pays = group(PAY.filter(p => p.status === 'Verified').sort((a, b) => a.payment_id - b.payment_id), 'reference');
    const allAddOns = group(RL.filter(l => l.rental_type === 'Add-on' && l.booking_ref && l.status !== 'Rejected'), 'booking_ref');
    const orders = group(RL.filter(l => l.rental_type === 'Outside'), 'rental_ref');
    const dmg = group(DMG, 'rental_ref');
    const ext = group(EXT.filter(x => x.status === 'Approved'), 'booking_ref');
    const chk = new Map(CHK.map(c => [c.booking_ref, c]));
    const acct = new Map(CUS.map(c => [c.customer_id, c.account_type]));

    const refPaidAmt = ref => sum((pays.get(ref) || []).map(p => num(p.amount) + num(p.balance_paid_amount)));
    const splitEqLines = (ls, done, ef) => {
        if (done)
            return ls.map(l => ({ l, sales: round2(lineBase(l)) }));
        const fullEq = sum(ls.map(lineBase));
        if (!(ef > 0 && fullEq > 0 && ls.length))
            return [];
        const mapped = ls.map(l => ({ l, sales: round2(ef * (lineBase(l) / fullEq)) }));
        mapped[mapped.length - 1].sales = round2(mapped[mapped.length - 1].sales + (round2(ef) - round2(sum(mapped.map(x => x.sales)))));
        return mapped;
    };
    const paidDmgList = refs => refs.flatMap(r => (dmg.get(r) || []).filter(d => d.status === 'Paid' && num(d.amount) > 0));

    /* what was really paid, by GCash and by Cash, for these references (down payment, balance at the desk, extension,
       add-ons, paid late and damage fees). main = the payment the customer made when booking. */
    function paid(refs, lines, countFees) {
        let gc = 0, cs = 0, main = null;
        const add = (m, a) => {
            if (a > 0) {
                if (m === 'GCash')
                    gc += a;
                else
                    cs += a;
            }
        };
        refs.forEach(r => (pays.get(r) || []).forEach(p => {
            add(p.method, num(p.amount));
            add(p.balance_paid_method, num(p.balance_paid_amount));
            if (!main && p.kind !== 'Extension')
                main = p;
        }));
        if (countFees) {
            lines.forEach(l => {
                const lf = paidLateFee(l);
                if (lf > 0)
                    add(l.late_fee_paid_method || 'Cash', lf);
            });
            paidDmgList(refs).forEach(d => add(d.paid_method || 'Cash', num(d.amount)));
        }
        return { gc: round2(gc), cs: round2(cs), main, by: [gc > 0 && 'GCash', cs > 0 && 'Cash'].filter(Boolean).join(' + ') };
    }
    const finish = (r, done) => {
        r.sf = round2(r.sf);
        r.ef = round2(r.ef);
        r.lf = round2(r.lf);
        r.df = round2(r.df);
        r.xf = round2(r.lf + r.df);
        r.total = round2(r.sf + r.ef + r.xf);
        if (done && r.total - (r.gc + r.cs) > 0.005)
            r.cs = round2(r.cs + (r.total - (r.gc + r.cs)));
        r.paid = round2(r.gc + r.cs);
        r.by = [r.gc > 0 && 'GCash', r.cs > 0 && 'Cash'].filter(Boolean).join(' + ');
        return r;
    };
    const out = [];

    BK.filter(b => b.status === 'Completed' || b.status === 'Cancelled').forEach(b => {
        const done = b.status === 'Completed';
        const ls = (allAddOns.get(b.booking_ref) || []).filter(l => done ? l.status !== 'Cancelled' : true);
        const addonRefs = [...new Set(ls.map(l => l.rental_ref))], refs = [b.booking_ref, ...addonRefs];
        const m = paid(refs, ls, done), c = chk.get(b.booking_ref);
        const extra = sum((ext.get(b.booking_ref) || []).map(x => num(x.extra_hours)));
        const [an, al] = !c ? ['', 0] : c.by_name === 'Walk-in' ? ['walk-in', 0] : gap(c.checked_in_at, b.start_at);
        const [cn, cl] = done && b.actual_end_at ? gap(b.actual_end_at, b.end_at) : ['', 0];
        const hrs = Math.round(num(b.hours) * 100) / 100;
        const bkPaid = refPaidAmt(b.booking_ref), addonPaid = sum(addonRefs.map(refPaidAmt));
        const sf = done ? num(b.total_amount) : Math.min(bkPaid, num(b.total_amount));
        const ef = done ? sum(ls.map(lineBase)) : Math.max(0, bkPaid - num(b.total_amount)) + addonPaid;
        const lf = done ? sum(ls.map(paidLateFee)) : 0;
        const dRows = done ? paidDmgList(refs) : [], df = sum(dRows.map(d => num(d.amount)));
        const eqLines = splitEqLines(ls, done, ef);
        const p = manilaParts(b.start_at);
        out.push(finish({
            ref: b.booking_ref, refs, cid: b.customer_id, name: b.customer_name, reg: !b.is_guest, tel: b.customer_number || '', src: b.source,
            type: ls.length ? 'Booking + add-on' : 'Booking', studio: b.studio_name, iso: p.date, hour: p.hour,
            st: lo(tExact(b.start_at)), en: lo(tExact(b.end_at)), ext: extra ? `+${extra}h` : '', len: hrs + (hrs === 1 ? ' hr' : ' hrs'),
            arr: c ? lo(tExact(c.checked_in_at)) : '', note: an, late: al,
            co: done && b.actual_end_at ? lo(tExact(b.actual_end_at)) : '', cn, cl,
            eq: ls.map(l => `${l.equipment_name} x${l.quantity}`), eqIds: [...new Set(ls.map(l => l.equipment_id))], eqLines,
            feeRows: [
                ...ls.filter(l => done && paidLateFee(l) > 0).map(l => ({ ref: l.rental_ref, bookingRef: b.booking_ref, who: b.customer_name, kind: 'Late fee', item: `${l.equipment_name} x${l.quantity}`, amount: paidLateFee(l), method: l.late_fee_paid_method || m.by || 'Cash', date: dOf(l.late_fee_paid_at || l.line_returned_at || b.start_at) })),
                ...dRows.map(d => ({ ref: d.rental_ref, bookingRef: b.booking_ref, who: d.customer_name || b.customer_name, kind: 'Damage fee', item: `${d.equipment_name} x${d.quantity}`, amount: num(d.amount), method: d.paid_method || m.by || 'Cash', date: dOf(d.paid_at || b.start_at) }))
            ],
            status: b.status, by: m.by, pref: m.main && m.main.method === 'GCash' ? m.main.gcash_reference || '' : '',
            down: b.source === 'Online' && !!m.main && m.main.payment_option === 'down',
            sf, ef, lf, df, gc: m.gc, cs: m.cs, ts: new Date(b.start_at).getTime() || 0
        }, done));
    });

    orders.forEach((ls, ref) => {
        const o = ls[0];
        if (o.status !== 'Returned' && o.status !== 'Cancelled')
            return;
        const done = o.status === 'Returned', m = paid([ref], ls, done);
        const issued = ls.map(l => l.issued_at).filter(Boolean).sort()[0];
        const back = done ? ls.map(l => l.line_returned_at).filter(Boolean).sort().pop() : '';
        const due = ls.map(l => l.due_at).filter(Boolean).sort().pop();
        const [bn, bl] = back && due ? gap(back, due) : ['', 0];
        const pickTs = o.pickup_date || issued || o.created_at, p = manilaParts(pickTs), pickIso = p.date;
        const rHrs = Math.max(1, Math.round((new Date(o.return_date) - new Date(o.pickup_date)) / 36e5) || Math.round(num(o.rental_hours)) || 8);
        const len = rHrs >= 24 && rHrs % 24 === 0 ? (rHrs / 24) + (rHrs === 24 ? ' day' : ' days') : rHrs + (rHrs === 1 ? ' hr' : ' hrs');
        const ef = done ? sum(ls.map(lineBase)) : m.gc + m.cs;
        const lf = done ? sum(ls.map(paidLateFee)) : 0;
        const dRows = done ? paidDmgList([ref]) : [], df = sum(dRows.map(d => num(d.amount)));
        const eqLines = splitEqLines(ls, done, ef);
        out.push(finish({
            ref, refs: [ref], cid: o.customer_id, name: o.customer_name, reg: acct.get(o.customer_id) === 'Registered', tel: o.customer_number || '', src: o.source,
            type: 'Outside rental', studio: '-', iso: pickIso, hour: p.hour,
            st: o.pickup_date ? lo(tExact(o.pickup_date)) : '', en: o.return_date ? lo(tExact(o.return_date)) : '', ext: '', len,
            arr: issued ? lo(tExact(issued)) : '', note: issued ? (dOf(issued) === pickIso ? 'issued on time' : 'issued ' + shortDate(dOf(issued))) : '', late: 0,
            co: back ? lo(tExact(back)) : '', cn: back ? (bl ? 'returned ' + bn : 'returned on time') : '', cl: bl,
            eq: ls.map(l => `${l.equipment_name} x${l.quantity}`), eqIds: [...new Set(ls.map(l => l.equipment_id))], eqLines,
            feeRows: [
                ...ls.filter(l => done && paidLateFee(l) > 0).map(l => ({ ref, bookingRef: '', who: o.customer_name, kind: 'Late fee', item: `${l.equipment_name} x${l.quantity}`, amount: paidLateFee(l), method: l.late_fee_paid_method || m.by || 'Cash', date: dOf(l.late_fee_paid_at || l.line_returned_at || pickTs) })),
                ...dRows.map(d => ({ ref, bookingRef: '', who: d.customer_name || o.customer_name, kind: 'Damage fee', item: `${d.equipment_name} x${d.quantity}`, amount: num(d.amount), method: d.paid_method || m.by || 'Cash', date: dOf(d.paid_at || pickTs) }))
            ],
            status: o.status, by: m.by, pref: m.main && m.main.method === 'GCash' ? m.main.gcash_reference || '' : '',
            down: o.source === 'Online' && !!m.main && m.main.payment_option === 'down',
            sf: 0, ef, lf, df, gc: m.gc, cs: m.cs, ts: new Date(issued || o.pickup_date || o.created_at).getTime() || 0
        }, done));
    });
    return out.filter(r => DONE.includes(r.status)).sort((a, b) => b.ts - a.ts || b.ref.localeCompare(a.ref));
}

/* Shared closed-transaction ledger used by Reports (Sales, Analytics, Rental, Customer) and Customers so every figure matches Transaction Records */
export const ledgerRows = () => build();
export const ledgerIn = (lo, hi) => build().filter(r => (!lo || r.iso >= lo) && (!hi || r.iso <= hi));

/* ---- filters ---- */
const mk = () => ({ q: '', svc: new Set(), studio: '', src: '', pre: OWNER ? 'all' : 'today', from: '', to: '', status: '', scope: null, page: 0, ps: 10, sel: '10' });
const S = mk();
const sm = (l, f) => l.reduce((a, r) => a + f(r), 0);
const lateDaysOf = l => (l.line_returned_at && l.due_at) ? Math.max(0, dayDiff(dOf(l.line_returned_at), dOf(l.due_at))) : 0;

/* Matches any extra facet set when a Reports card or chart jumps into Transaction Records */
function scopeMatch(r, sc) {
    if (!sc)
        return true;
    if (sc.eq && !r.eqIds.some(id => String(id) === String(sc.eq)))
        return false;
    const inSc = d => (!sc.from || d >= sc.from) && (!sc.to || d <= sc.to);
    if (sc.mode === 'fees-paid')
        return r.xf > 0;
    if (sc.mode === 'dmg-paid')
        return r.df > 0;
    if (sc.mode === 'ret' || sc.mode === 'ret-on' || sc.mode === 'ret-late') {
        const ls = RL.filter(l => l.line_returned_at && inSc(dOf(l.line_returned_at))
            && (sc.mode === 'ret' ? true : sc.mode === 'ret-late' ? lateDaysOf(l) > 0 : lateDaysOf(l) <= 0));
        const refs = new Set(ls.map(l => l.rental_type === 'Add-on' ? (l.booking_ref || l.rental_ref) : l.rental_ref));
        return refs.has(r.ref) || r.refs.some(x => refs.has(x));
    }
    if (sc.mode === 'studio-rev')
        return r.sf > 0;
    if (sc.mode === 'equip-rev')
        return r.ef > 0;
    if (sc.mode === 'rev')
        return r.total > 0;
    return true;
}

function rows() {
    const q = S.q.trim().toLowerCase(), sc = S.scope;
    const byEventDate = sc && (sc.mode === 'ret' || sc.mode === 'ret-on' || sc.mode === 'ret-late');
    return REC.filter(r => {
        if (!OWNER) {
            if (r.iso !== TODAY)
                return false;
        } else if (!byEventDate && S.pre !== 'all' && ((S.from && r.iso < S.from) || (S.to && r.iso > S.to)))
            return false;
        if (!scopeMatch(r, sc))
            return false;
        if (S.svc.size && !S.svc.has(r.type))
            return false;
        if (S.studio === 'OUT' ? r.type !== 'Outside rental' : S.studio && r.studio !== S.studio)
            return false;
        if (S.src && r.src !== S.src)
            return false;
        if (S.status && r.status !== S.status)
            return false;
        return !q || [r.ref, r.name, r.tel, r.studio, SVC[r.type], ...r.eq].join(' ').toLowerCase().includes(q);
    });
}

/* ---- cards ---- */
function kpis(l) {
    const on = l.filter(r => r.src === 'Online').length, m = S.scope && S.scope.hi ? S.scope.mode : '';
    return [
        ['Total records', l.length, `${on} online \u00b7 ${l.length - on} onsite`, ''],
        ['Studio sales', money2(sm(l, r => r.sf)), 'room fees', m === 'studio-rev' ? 'on' : ''],
        ['Equipment & add-on sales', money2(sm(l, r => r.ef)), 'add-ons and outside rentals', m === 'equip-rev' ? 'on' : ''],
        ['Late & damage fees', money2(sm(l, r => r.xf)), 'paid late and damage fees', m === 'fees-paid' || m === 'dmg-paid' ? 'on' : ''],
        ['Total sales', `<span class="rp-ok">${money2(sm(l, r => r.total))}</span>`, `GCash ${money2(sm(l, r => r.gc))} \u00b7 Cash ${money2(sm(l, r => r.cs))}`, m === 'rev' ? 'on' : '']
    ].map(([t, v, n, cls]) => `<div class="rp-card${cls ? ' ' + cls : ''}"><span>${t}</span><b>${v}</b><small>${n}</small></div>`).join('');
}

/* ---- table ---- */
const amt = (v, c) => `<td class="c-amt"${v > 0 && c ? ` style="color:${c}"` : ''}>${v > 0 ? (c ? money2(v) : `<b>${money2(v)}</b>`) : `<span class="mut">${money2(v)}</span>`}</td>`;
const when = (t, n, late) => t ? `${t}<span class="rc-sub${late ? '' : ' mut'}"${late ? ' style="color:var(--warn)"' : ''}>${esc(n)}</span>` : '<span class="mut">-</span>';
const split = r => r.down;   // an online customer who chose the 50% down payment (the rest was paid at the desk or kept after a cancellation)
const payType = r => r.status === 'Cancelled' && !r.paid ? '-' : split(r) ? '50% downpayment' : 'Full payment';

const fact = (t, v, cls) => `<div${cls ? ` class="${cls}"` : ''}><dt>${t}</dt><dd>${v}</dd></div>`;
const noteOf = (t, n, late) => t ? `${esc(t)}${n ? ` <span class="${late ? '' : 'mut'}"${late ? ' style="color:var(--warn)"' : ''}>(${esc(n)})</span>` : ''}` : '<span class="mut">-</span>';
const feeRow = (t, v, c, cls) => `<div${cls ? ` class="${cls}"` : ''}><dt>${t}</dt><dd${c && v > 0 ? ` style="color:${c}"` : ''}>${money2(v)}</dd></div>`;

function rowHtml(r, i) {
    const out = r.type === 'Outside rental';
    const id = esc(r.ref);
    const pay = r.by ? esc(r.by + (r.pref ? ' \u00B7 ' + r.pref : '')) : '<span class="mut">-</span>';
    const sched = out ? '' : `${r.st} - ${r.en}${r.ext ? ' ' + r.ext : ''}`;
    const cancelled = r.status === 'Cancelled';
    return `<tr class="cr-r row-in" style="--ri-d:${Math.min(i, 12) * 28}ms" data-cat="${CAT[r.type]}">
   <td class="c-ref"><span class="ref-static rc-mono" ${rowMark(r.ref)}>${id}</span></td>
   <td class="c-cus"><b title="${esc(r.name)}">${esc(r.name)}</b>${r.reg ? '<span class="cr-tag user">Registered</span>' : '<span class="cr-tag guest">Guest</span>'}</td>
   <td class="c-chn" style="color:${r.src === 'Online' ? 'var(--info)' : 'var(--warn)'};font-weight:600">${esc(r.src)}</td>
   <td class="c-svc"><span class="cr-chip">${SVC[r.type]}</span></td>
   <td class="c-stu">${out ? dash : esc(r.studio)}</td>
   <td class="c-dat rc-mono">${shortDate(r.iso)}${sched ? `<span class="rc-sub mut">${esc(sched)}</span>` : `<span class="rc-sub mut">${esc(r.len)}</span>`}</td>
   <td class="c-sta"${cancelled ? ' title="Cancelled. Payment is kept, there is no refund."' : ''}><span class="b ${r.status.toLowerCase()}">${r.status}</span></td>
   <td class="c-amt c-tot"><b style="color:var(--ok)">${money2(r.total)}</b></td>
   <td class="c-det"><button type="button" class="btn sm line" data-act="cr-det" data-id="${id}" aria-expanded="false" aria-controls="cr-d-${id}">Details</button></td>
</tr>
<tr class="cr-d" id="cr-d-${id}" hidden><td colspan="9"><div class="cr-det-in">
   <div class="cr-det-grid">
      <dl class="cr-facts">
         ${fact('Contact', r.tel ? esc(r.tel) : '<span class="mut">-</span>')}
         ${fact('Date', esc(fmtD(r.iso)))}
         ${fact('Time', !r.st ? '<span class="mut">-</span>' : `${esc(r.st)} - ${esc(r.en)}${r.ext ? ` <span class="cr-tag rc-ext">${esc(r.ext)} ext</span>` : ''}`)}
         ${fact('Duration', esc(r.len))}
         ${fact(out ? 'Issued' : 'Arrived', noteOf(r.arr, r.note, r.late))}
         ${fact(out ? 'Returned' : 'Checked out', noteOf(r.co, r.cn, r.cl))}
         ${fact('Payment method and ref', pay)}
         ${fact('Payment type', cancelled && !r.paid ? '<span class="mut">-</span>' : `<span class="b ${split(r) ? 'confirmed' : 'paid'}">${payType(r)}</span>`)}
         ${fact('Equipment / add-ons', r.eq.length ? esc(r.eq.join(', ')) : '<span class="mut">None</span>', 'wide')}
      </dl>
      <dl class="cr-sum" aria-label="Payment breakdown">
         ${feeRow('Studio fee', r.sf)}${feeRow('Equipment fee', r.ef)}${feeRow('Late / damage fee', r.xf, 'var(--warn)')}${feeRow('Total payment', r.total, 'var(--ok)', 'cr-sum-t')}
      </dl>
   </div>
   ${cancelled ? '<p class="mut cr-note">Cancelled. Payment is kept, there is no refund.</p>' : ''}
</div></td></tr>`;
}

/* ---- date bar (owner) ---- */
const rangeLabel = () => S.pre === 'all' ? 'All dates' : !S.from && !S.to ? 'Any date' : S.from && S.to ? (S.from === S.to ? fmtD(S.from) : shortDate(S.from) + ' to ' + shortDate(S.to)) : S.from ? 'From ' + shortDate(S.from) : 'Until ' + shortDate(S.to);
const nostep = () => S.pre === 'all' || (S.pre === 'custom' && !(S.from && S.to));

function sync() {
    $$('#cr-svc [data-sv]').forEach(b => b.setAttribute('aria-pressed', S.svc.has(b.dataset.sv)));
    if (!OWNER)
        return;
    const P = [['all', 'All dates'], ['today', 'Today'], ['yday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom range']];
    /* two groups: the preset pills (one swipeable line on a phone) and the stepper (previous, range, next) */
    $('#cr-pre').innerHTML = `<div class="rp-chips">${P.map(([k, l]) => `<button class="rp-pill" type="button" data-p="${k}" aria-pressed="${S.pre === k}">${l}</button>`).join('')}</div>`
        + `<div class="rp-step"><button class="rp-btn rp-stp" type="button" id="cr-sp" aria-label="Previous period"${nostep() ? ' disabled' : ''}>\u2039</button><span class="rp-rng" id="cr-rg" aria-live="polite">${rangeLabel()}</span><button class="rp-btn rp-stp" type="button" id="cr-sn" aria-label="Next period"${nostep() ? ' disabled' : ''}>\u203a</button></div>`;
    const cus = $('#cr-cus');
    if (S.pre !== 'custom') {
        cus.innerHTML = '';
        return;
    }
    if (!$('#cr-from'))   // the From and To fields are real date inputs: shared/datepicker.js turns them into the site's calendar buttons
        cus.innerHTML = `<div class="rp-cus"><div class="rp-f"><label for="cr-from">From</label><input type="date" id="cr-from"></div><div class="rp-f"><label for="cr-to">To</label><input type="date" id="cr-to"></div></div>`;
    $('#cr-from').value = S.from;
    $('#cr-to').value = S.to;
}

function setPre(k) {
    S.pre = k;
    S.page = 0;
    if (k === 'all')
        S.from = S.to = '';
    else if (k === 'today')
        S.from = S.to = TODAY;
    else if (k === 'yday')
        S.from = S.to = addD(TODAY, -1);
    else if (k === 'week') {
        S.from = monday(TODAY);
        S.to = addD(S.from, 6);
    } else if (k === 'month') {
        const y = +TODAY.slice(0, 4), m = +TODAY.slice(5, 7) - 1;
        S.from = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
        S.to = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
    }
    sync();
    data();
}

function step(dir) {
    if (nostep())
        return;
    if (S.pre === 'month') {
        const d = new Date(S.from + 'T00:00:00Z');
        d.setUTCMonth(d.getUTCMonth() + dir, 1);
        S.from = d.toISOString().slice(0, 10);
        S.to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    } else {
        const n = Math.round((new Date(S.to) - new Date(S.from)) / 864e5) + 1;
        S.from = addD(S.from, dir * n);
        S.to = addD(S.to, dir * n);
    }
    S.page = 0;
    sync();
    data();
}

/* ---- CSV: every row that matches the filters ---- */
const CSVH = ['Reference', 'Customer', 'Contact', 'Channel', 'Service type', 'Studio', 'Date', 'Start', 'End', 'Duration', 'Arrived', 'Checked out', 'Equipment / add-ons', 'Status',
    'Payment method and ref', 'Payment type', 'Studio fee', 'Equip. fee', 'Late / dmg fee', 'Total payment'];
const wn = (t, n) => t ? t + (n ? ' (' + n + ')' : '') : '';
const r2 = v => Math.round(v * 100) / 100;
const csvRow = r => [r.ref, r.name + (r.reg ? '' : ' (guest)'), r.tel, r.src, SVC[r.type], r.type === 'Outside rental' ? '' : r.studio, r.iso, r.st, r.en + (r.ext ? ' ' + r.ext + ' ext' : ''), r.len,
    wn(r.arr, r.note), wn(r.co, r.cn), r.eq.length ? r.eq.join(', ') : 'None', r.status, r.by + (r.pref ? ' \u00B7 ' + r.pref : ''), payType(r) === '-' ? '' : payType(r),
    r2(r.sf), r2(r.ef), r2(r.xf), r2(r.total)];

function renderScope(l = []) {
    const box = $('#cr-scope');
    if (!box)
        return;
    let sumTxt = '';
    if (S.scope) {
        const m = S.scope.mode;
        if (m === 'studio-rev')
            sumTxt = ' \u2014 Studio sales: ' + money2(sm(l, r => r.sf));
        else if (m === 'equip-rev' && S.scope.eq)
            sumTxt = ' \u2014 Item sales: ' + money2(sm(l, r => sum(r.eqLines.filter(x => String(x.l.equipment_id) === String(S.scope.eq)).map(x => x.sales))));
        else if (m === 'equip-rev')
            sumTxt = ' \u2014 Equipment & add-on sales: ' + money2(sm(l, r => r.ef));
        else if (m === 'fees-paid')
            sumTxt = ' \u2014 Late & damage fees: ' + money2(sm(l, r => r.xf));
        else if (m === 'dmg-paid')
            sumTxt = ' \u2014 Paid damage fees: ' + money2(sm(l, r => r.df));
        else if (m === 'rev')
            sumTxt = ' \u2014 Total sales: ' + money2(sm(l, r => r.total));
    }
    box.innerHTML = S.scope
        ? `<div class="scope no-print" role="status"><span>From Reports: ${esc(S.scope.label + sumTxt)}</span><button type="button" class="btn sm line" data-clear="1">Show all records</button></div>`
        : '';
}

function syncStudios() {
    const sel = $('#cr-studio');
    if (!sel || !STU.length)
        return;
    setOpts(sel, '<option value="">All studios</option>'
        + STU.map(s => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join('')
        + '<option value="OUT">Outside rentals</option>');
    sel.value = S.studio;
}

/* ---- draw ---- */
function data() {
    const l = rows(), size = S.sel === 'all' ? Infinity : S.ps, pages = Math.max(1, Math.ceil(l.length / size));
    renderScope(l);
    S.page = Math.min(S.page, pages - 1);
    $('#cr-kp').innerHTML = kpis(l);
    const from = size === Infinity ? 0 : S.page * size, pg = l.slice(from, from + size);
    $('#cr-meta').textContent = l.length ? `Showing ${from + 1} to ${from + pg.length} of ${l.length} ${l.length === 1 ? 'record' : 'records'}, newest first.` : '\u00a0';
    $('#cr-csv').disabled = !l.length;
    $('#cr-prev').disabled = S.page <= 0;
    $('#cr-next').disabled = S.page >= pages - 1;
    $('#cr-page').textContent = l.length ? `Page ${S.page + 1} of ${pages}` : 'Page 1';
    const th = [['c-ref', 'Reference'], ['c-cus', 'Customer'], ['c-chn', 'Channel'], ['c-svc', 'Service type'], ['c-stu', 'Studio'], ['c-dat', 'Date'], ['c-sta', 'Status']]
        .map(([c, h]) => `<th class="${c}">${h}</th>`).join('')
        + '<th class="c-amt c-tot" style="color:var(--ok)">Total</th><th class="c-det"><span class="cr-sr">Details</span></th>';
    const tf = `<tfoot><tr><td class="c-ref" style="color:var(--brand-hi)">TOTALS</td><td class="mut">${l.length} record${l.length === 1 ? '' : 's'}</td><td colspan="5" class="mut" style="text-align:right;font-weight:400">Total sales (filtered):</td>`
        + `<td class="c-amt c-tot" style="color:var(--ok)">${money2(sm(l, r => r.total))}</td><td></td></tr></tfoot>`;
    const revScope = S.scope && ['rev', 'studio-rev', 'equip-rev', 'fees-paid', 'dmg-paid'].includes(S.scope.mode);
    const hint = revScope
        ? 'Transaction Records lists finished and cancelled transactions. Verified payments for upcoming or active sessions are in Payments.'
        : 'Adjust your search or filters to see records.';
    const actions = (revScope ? '<a class="btn sm line" href="#a-pay">Open Payments</a> ' : '')
        + '<button class="btn sm line" data-clear="1" type="button">Clear filters</button>';
    $('#cr-box').innerHTML = l.length
        ? `<div class="cr-scroll"><table class="cr-tbl"><thead><tr>${th}</tr></thead><tbody>${pg.map(rowHtml).join('')}</tbody>${tf}</table></div>`
        : `<div class="cr-state">${emptyState({ title: 'No transaction records match these filters', hint, action: actions })}</div>`;
}

/* Details button: opens / closes the panel under the row (same behaviour as the Audit Trail) */
ACT['cr-det'] = (id, button) => {
    const row = document.getElementById('cr-d-' + id);
    if (!row)
        return;
    const open = row.hidden;
    row.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Hide' : 'Details';
    if (open && !reducedMotion())
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};

/* Called by admin/index.js after every data load and when the tab opens. */
export function renderTransactionRecords() {
    if (!FIRST_LOAD)   // nothing loaded yet: keep the loading skeleton (shared/skeleton.js) instead of drawing "No records"
        return;
    syncStudios();
    REC = build();
    data();
}

/* Used by Reports cards, charts and drill-downs: open Transaction Records filtered to the exact records behind a figure */
export function setTransactionFilter({ range = null, status = '', svc = '', studio = '', src = '', q = '', eq = '', mode = '', label = '' } = {}) {
    const { ps, sel } = S;
    Object.assign(S, mk(), { ps, sel });
    if (OWNER && range && range[0] && range[1]) {
        S.pre = 'custom';
        S.from = range[0];
        S.to = range[1];
    }
    if (svc === 'studio')
        S.svc = new Set(['Booking', 'Booking + add-on']);
    else if (svc === 'equip')
        S.svc = new Set(['Booking + add-on', 'Outside rental']);
    else if (svc)
        svc.split(',').filter(Boolean).forEach(x => S.svc.add(x));
    S.status = status || '';
    S.studio = studio || '';
    S.src = src || '';
    S.q = q || '';
    const parts = [];
    if (label)
        parts.push(label);
    else {
        const modeLabel = {
            rev: 'Sales records',
            'studio-rev': 'Studio sales records',
            'equip-rev': 'Equipment & add-on sales records',
            'fees-paid': 'Late & damage fees',
            'dmg-paid': 'Paid damage fees',
            ret: 'Returned rentals',
            'ret-on': 'Returned on time',
            'ret-late': 'Returned late'
        }[mode];
        if (modeLabel)
            parts.push(modeLabel);
        else if (status)
            parts.push(status + ' records');
        if (studio)
            parts.push(studio === 'OUT' ? 'Outside rentals' : studio);
        if (src)
            parts.push(src);
        if (q)
            parts.push(q);
        if (eq)
            parts.push((STK.find(e => String(e.equipment_id) === String(eq)) || {}).name || ('Item #' + eq));
    }
    const when = range && range[0] && range[1]
        ? (range[0] === range[1] ? fmtD(range[0]) : shortDate(range[0]) + ' to ' + shortDate(range[1]) + ', ' + range[1].slice(0, 4))
        : '';
    const scopeText = [...parts, when].filter(Boolean).join(' \u00b7 ');
    S.scope = scopeText || mode || eq ? { label: scopeText || 'Filtered records', mode, eq, hi: true, from: range ? range[0] : '', to: range ? range[1] : '' } : null;
    syncStudios();
    $('#cr-q').value = S.q;
    $('#cr-studio').value = S.studio;
    $('#cr-src').value = S.src;
    $('#cr-st').value = S.status;
    sync();
    REC = build();
    data();
}

/* Used by clickable references in Reports tables & drill-downs: open Transaction Records and highlight this closed transaction */
export function revealTransaction(ref) {
    const { ps, sel } = S;
    Object.assign(S, mk(), { ps, sel });
    syncStudios();
    $('#cr-q').value = '';
    $('#cr-studio').value = '';
    $('#cr-src').value = '';
    $('#cr-st').value = '';
    sync();
    REC = build();
    const all = rows(), idx = all.findIndex(r => r.ref === ref || r.refs.includes(ref));
    const targetRef = idx >= 0 ? all[idx].ref : ref;
    const size = S.sel === 'all' ? Infinity : S.ps;
    if (idx >= 0 && size !== Infinity)
        S.page = Math.floor(idx / size);
    data();
    const det = document.getElementById('cr-d-' + targetRef);
    const btn = SEC && SEC.querySelector(`[data-act="cr-det"][data-id="${CSS.escape ? CSS.escape(targetRef) : targetRef}"]`);
    if (det && det.hidden) {
        det.hidden = false;
        if (btn) {
            btn.setAttribute('aria-expanded', 'true');
            btn.textContent = 'Hide';
        }
    }
    focusRows('a-custrec', '#cr-box', targetRef);
}

/* ---- events ---- */
function resetFilters() {
    const { ps, sel } = S;
    Object.assign(S, mk(), { ps, sel });
    $('#cr-q').value = '';
    $('#cr-studio').value = '';
    $('#cr-src').value = '';
    $('#cr-st').value = '';
    sync();
    data();
}

if (SEC) {
    if (!OWNER)
        $('#cr-dates').remove();   // staff see today only: there is no date bar to change
    window.addEventListener('hashchange', () => {
        if (location.hash !== '#a-custrec' && S.scope && S.scope.hi) {
            S.scope.hi = false;
            $$('#cr-kp .rp-card.on').forEach(el => el.classList.remove('on'));
        }
    });
    sync();

    SEC.addEventListener('click', e => {
        if (S.scope && S.scope.hi) {
            S.scope.hi = false;
            $$('#cr-kp .rp-card.on').forEach(el => el.classList.remove('on'));
        }
        const b = e.target.closest('button');
        if (!b)
            return;
        if (b.id === 'cr-csv')
            return csvDownload(`transaction-records-${TODAY}.csv`, [{ head: CSVH, rows: rows().map(csvRow) }]);
        if (b.dataset.p) {
            S.scope = null;
            return setPre(b.dataset.p);
        }
        if (b.id === 'cr-sp') {
            S.scope = null;
            return step(-1);
        }
        if (b.id === 'cr-sn') {
            S.scope = null;
            return step(1);
        }
        if (b.dataset.sv) {
            S.scope = null;
            S.svc.has(b.dataset.sv) ? S.svc.delete(b.dataset.sv) : S.svc.add(b.dataset.sv);
            S.page = 0;
            sync();
            return data();
        }
        if (b.id === 'cr-clear' || b.dataset.clear)
            return resetFilters();
        if (b.id === 'cr-prev') {
            S.page--;
            return data();
        }
        if (b.id === 'cr-next') {
            S.page++;
            return data();
        }
    });

    SEC.addEventListener('input', e => {
        const i = e.target.id;
        if (i === 'cr-ps') {
            const v = e.target.value, n = $('#cr-psn');
            S.sel = v;
            if (/^\d+$/.test(v))
                S.ps = +v;
            S.page = 0;
            n.hidden = v !== 'custom';
            if (v === 'custom') {
                n.value = S.ps;
                n.focus();
                n.select();
            }
            return data();
        }
        if (i === 'cr-psn') {
            const v = parseInt(e.target.value, 10);
            if (!(v >= 1))
                return;
            S.ps = Math.min(v, 1000);
            if (v > 1000)
                e.target.value = 1000;
            S.page = 0;
            return data();
        }
        if (i === 'cr-q') {
            S.q = e.target.value;
            S.scope = null;
        }
        else if (i === 'cr-studio') {
            S.studio = e.target.value;
            S.scope = null;
        }
        else if (i === 'cr-src') {
            S.src = e.target.value;
            S.scope = null;
        }
        else if (i === 'cr-st') {
            S.status = e.target.value;
            S.scope = null;
        }
        else if (i === 'cr-from' || i === 'cr-to') {
            S.scope = null;
            S[i === 'cr-from' ? 'from' : 'to'] = e.target.value;
            S.pre = 'custom';
            if (S.from && S.to && S.from > S.to) {   // keep the range the right way round
                if (i === 'cr-from')
                    S.to = S.from;
                else
                    S.from = S.to;
                $('#cr-from').value = S.from;
                $('#cr-to').value = S.to;
            }
            $('#cr-rg').textContent = rangeLabel();
            $$('#cr-pre .rp-stp').forEach(x => { x.disabled = nostep(); });
        } else
            return;
        S.page = 0;
        data();
    });
}