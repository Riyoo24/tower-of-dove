/* =====================================================================
   admin/onsite.js - Onsite booking and Onsite rental tabs
   DB: onsite booking / rental rpc functions.
   ===================================================================== */

import { BK, RL, STK, refresh } from './data.js';
import { askConfirm, money, notifyVerified, num, run, setOpts, tlabel } from './helpers.js';
import { sb } from '../config/supabaseClient.js';
import { loadBusy, takenSlots } from '../shared/availability.js';
import { HOLD_TOKEN, holdEquipment, holdOnsiteSlots, releaseHold } from '../shared/holds.js';
import { holdCountdown } from '../shared/holdTimer.js';
import { matchesSearch } from '../shared/eqFilter.js';
import { notifyWalkin } from './alerts.js';
import { STUDIOS, gcashQrUrl, loadCatalog } from '../shared/catalog.js';
import { gcashProofHtml, initGcashProof, uploadGcashProof } from '../shared/gcashProof.js';
import '../shared/qrZoom.js';   // tap the GCash QR to enlarge it
import { check } from '../shared/fieldCheck.js';
import {
    $,
    SLOTS,
    esc,
    isEmail,
    isName,
    isPhone,
    longDate,
    manilaDay,
    manilaParts,
    manilaTS,
    normalizeEmail,
    toast
} from '../shared/utils.js';

/* ============================ 10. ONSITE BOOKING & RENTAL ============================ */

/* ---- opening hours rule ----
   The studio closes at 9:00 PM. Until then, today is bookable but only from the current time onward.
   From 9:00 PM, nothing more can be booked for today, so the first selectable date is tomorrow. */
const CLOSE_HOUR = 21;
const nowMins = () => {
    const p = manilaParts(new Date());
    return p.hour * 60 + p.minute;
};
const todayOpen = () => nowMins() < CLOSE_HOUR * 60;
const firstDay = () => manilaDay(todayOpen() ? 0 : 1);
const isPast = (date, hour) => date === manilaDay(0) && hour * 60 < nowMins();   // that hour already started or passed
const MAX_OUTSIDE_HOURS = 48;   // an outside rental can be kept for 2 days at most (same as the customer's rental form)
const nextDay = d => new Date(new Date(d + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
const pastDateMsg = () => todayOpen() ? 'Past dates can\'t be selected. The earliest date is today.' : 'The studio is closed for today (9:00 PM). The earliest date is tomorrow.';

/* ---- Cash payment block: the amount tendered (cash given), quick-cash chips and the change to return ----
   Same behaviour as the balance window: the cash must cover the amount received now. The amount is saved with the
   payment (supabase/75_onsite_cash_tendered.sql) and printed on the receipt email as "Cash received" and "Change". */
const centsOf = n => Math.round(n * 100);
const peso = n => '\u20B1' + (Math.round(n * 100) / 100).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
function cashBox(box, getDue) {
    const id = box.id;
    box.innerHTML = `<label for="${id}-t">Amount tendered (cash given) <span class="req" aria-hidden="true">*</span></label>
      <div class="money-in"><span aria-hidden="true">\u20B1</span><input type="text" id="${id}-t" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-describedby="${id}-c"></div>
      <div class="quick-cash" role="group" aria-label="Quick cash amounts"><button type="button" class="chip" data-quick="exact">Exact</button>${[200, 500, 1000].map(q => `<button type="button" class="chip" data-quick="${q}">\u20B1${q.toLocaleString('en-US')}</button>`).join('')}</div>
      <div class="bal-calc" id="${id}-c" role="status" aria-live="polite" data-roll></div>`;   // data-roll: the amounts count up (shared/rollup.js)
    const input = box.querySelector('input'), calc = box.querySelector('.bal-calc');
    const tendered = () => {
        const v = input.value.replace(/,/g, '');
        return v === '' || v === '.' ? null : Number(v);
    };
    const sync = () => {
        const due = getDue(), t = tendered();
        calc.className = 'bal-calc';
        if (t === null)
            calc.textContent = 'Enter the cash received from the customer.';
        else if (centsOf(t) < centsOf(due)) {
            calc.classList.add('short');
            calc.innerHTML = `Short by <b>${peso((centsOf(due) - centsOf(t)) / 100)}</b>`;
        } else {
            calc.classList.add('ok');
            calc.innerHTML = `Change to return: <b>${peso((centsOf(t) - centsOf(due)) / 100)}</b>`;
        }
        box.querySelectorAll('[data-quick]').forEach(c => {
            const v = c.dataset.quick === 'exact' ? due : Number(c.dataset.quick);
            c.classList.toggle('on', t !== null && centsOf(t) === centsOf(v));
        });
    };
    input.addEventListener('input', () => {   // digits and one dot, 2 decimals
        let v = input.value.replace(/[^\d.]/g, '');
        const dot = v.indexOf('.');
        v = dot >= 0 ? v.slice(0, dot).slice(0, 7) + '.' + v.slice(dot + 1).replace(/\./g, '').slice(0, 2) : v.slice(0, 7);
        if (v !== input.value)
            input.value = v;
        sync();
    });
    box.querySelectorAll('[data-quick]').forEach(c => c.addEventListener('click', () => {
        const due = getDue();
        input.value = c.dataset.quick === 'exact' ? String(Number.isInteger(due) ? due : due.toFixed(2)) : c.dataset.quick;
        sync();
        input.focus();
    }));
    sync();
    return {
        tendered, sync, focus: () => input.focus(),
        reset: () => { input.value = ''; sync(); },
        /* null when fine, otherwise the message to show */
        problem: () => {
            const t = tendered();
            return t === null ? 'Enter the cash received (amount tendered).' : centsOf(t) < centsOf(getDue()) ? 'The cash tendered is less than the amount received.' : null;
        }
    };
}
let obDue = 0, orDue = 0;   // what is received right now (the whole total, or the 50% down payment)
let obCash = null, orCash = null;

/* ---- GCash payment block (same as the customer booking window) ----
   The studio's GCash QR, "Attach GCash Screenshot" (the 13-digit reference number is read from the picture by OCR and
   filled in, staff can still correct it) and the reference number box. p = 'ob' (onsite booking) or 'or' (onsite rental). */
function gcashBlock(p) {
    $(`#${p}-gw`).innerHTML = `<div class="gq wi-gq">
      <img class="wi-qr" id="${p}-qr" alt="GCash QR code to scan" hidden>
      <p class="mut" id="${p}-qn">Ask the customer to scan this QR code with GCash and pay the Total payment shown above.</p>
    </div>
    ${gcashProofHtml(p)}
    <label for="${p}-g">GCash reference number <span class="req" aria-hidden="true">*</span></label>
    <input id="${p}-g" data-gcash-ref inputmode="numeric" required aria-required="true" placeholder="13-digit reference" autocomplete="off">`;
    const qr = $(`#${p}-qr`);
    qr.onload = () => {
        qr.hidden = false;
    };
    qr.onerror = () => {
        qr.hidden = true;
        $(`#${p}-qn`).textContent = 'The studio GCash QR code is not set yet (Settings). Ask the customer to pay to the studio\'s GCash account.';
    };
    qr.src = gcashQrUrl();
    return initGcashProof(p, { ref: `#${p}-g` });
}
const obProof = gcashBlock('ob');
const orProof = gcashBlock('or');

/* ---- Valid ID picture of an outside rental (same as the customer's rental form). Saved in the private rental-ids bucket;
   its path is stored on the rental, so it shows in the rental's Details and in the customer's own rental. ---- */
let orIdUrl = null;
const orIdFile = () => $('#or-vf').files[0];
const orIdIsPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

function orIdPreview() {
    const f = orIdFile();
    if (orIdUrl) {
        URL.revokeObjectURL(orIdUrl);
        orIdUrl = null;
    }
    $('#or-vf-prev').hidden = !f;
    $('#or-vf-label').textContent = f ? f.name : 'Clear photo or PDF, front side';
    $('#or-vf-label').classList.toggle('has-file', !!f);
    if (!f) {
        $('#or-vf-img').removeAttribute('src');
        return;
    }
    orIdUrl = URL.createObjectURL(f);
    const pdf = orIdIsPdf(f);
    $('#or-vf-img').hidden = pdf;
    $('#or-vf-pdf').hidden = !pdf;
    for (const el of [$('#or-vf-img'), $('#or-vf-view')]) {
        el.dataset.title = 'Customer ID photo';
        if (pdf)
            delete el.dataset.viewPhoto;   // no photo viewer for a PDF (its View button opens a new tab)
        else
            el.dataset.viewPhoto = orIdUrl;   // the shared photo viewer (shared/imageViewer.js) opens it
    }
    if (!pdf)
        $('#or-vf-img').src = orIdUrl;
    $('#or-vf-name').textContent = f.name;
}

$('#or-vf').addEventListener('change', orIdPreview);
$('#or-vf-clear').addEventListener('click', () => {
    $('#or-vf').value = '';
    orIdPreview();
});
$('#or-vf-view').addEventListener('click', () => {
    const f = orIdFile();
    if (f && orIdUrl && orIdIsPdf(f))
        window.open(orIdUrl, '_blank', 'noopener');   // a PDF opens in a new tab; a picture opens in the photo viewer
});

/* ---- Registered account picker ----
   Staff search a registered account (supabase/102_onsite_customer_account.sql, staff_search_accounts). When one is chosen,
   the booking / rental is saved on that account instead of a new guest. p = 'ob' or 'or'; fields = the inputs it fills.
   Without a choice nothing changes: the form records a walk-in guest as before. */
function accountPicker(box, p, fields) {
    box.innerHTML = `<label for="${p}-as">Registered account <span class="mut">(optional, leave empty for a walk-in guest)</span></label>
      <input id="${p}-as" type="search" autocomplete="off" maxlength="60" placeholder="Search name, username, email or phone" role="combobox" aria-expanded="false" aria-controls="${p}-al">
      <ul class="acc-list" id="${p}-al" role="listbox" hidden></ul>
      <div class="acc-chip" id="${p}-ac" hidden></div>`;
    const input = $(`#${p}-as`), list = $(`#${p}-al`), chip = $(`#${p}-ac`);
    let chosen = null, seq = 0, timer = 0;
    const fill = (el, v) => {
        if (el) el.value = v || '';
    };
    const lock = on => fields.lock.forEach(el => {
        el.readOnly = on;
        el.classList.toggle('locked', on);
    });
    const close = () => {
        list.hidden = true;
        list.innerHTML = '';
        input.setAttribute('aria-expanded', 'false');
    };
    const fullName = a => `${a.first_name} ${a.last_name || ''}`.trim();
    function choose(a) {
        chosen = a;
        close();
        input.value = '';
        input.hidden = true;
        $(`label[for="${p}-as"]`).hidden = true;
        chip.hidden = false;
        chip.innerHTML = `<div><b>${esc(fullName(a))}</b><small>${esc([a.username && '@' + a.username, a.number, a.email].filter(Boolean).join(' · '))}</small>
          <small>Saved on this customer's account</small></div><button type="button" class="btn sm line" id="${p}-ax">Change</button>`;
        $(`#${p}-ax`).onclick = () => clear(true);
        fill(fields.first, a.first_name);
        fill(fields.last, a.last_name);
        fill(fields.phone, a.number);
        fill(fields.email, a.email);
        lock(true);
        if (fields.onChange) fields.onChange(a);
    }
    function clear(focus) {
        if (!chosen) return;
        chosen = null;
        chip.hidden = true;
        chip.innerHTML = '';
        input.hidden = false;
        $(`label[for="${p}-as"]`).hidden = false;
        lock(false);
        fill(fields.first, '');
        fill(fields.last, '');
        fill(fields.phone, '');
        fill(fields.email, '');
        if (fields.onChange) fields.onChange(null);
        if (focus) input.focus();
    }
    async function search() {
        const q = input.value.trim(), mine = ++seq;
        if (q.length < 2)
            return close();
        const { data, error } = await sb.rpc('staff_search_accounts', { p_q: q });
        if (mine !== seq || chosen)
            return;   // a newer search or a choice came first
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        if (error) {
            list.innerHTML = '<li class="acc-empty">Could not search accounts (run supabase/102_onsite_customer_account.sql).</li>';
            return console.warn(error.message);
        }
        const rows = data || [];
        list.innerHTML = rows.length
            ? rows.map((a, i) => `<li role="option"><button type="button" data-i="${i}"><span>${esc(fullName(a))}</span><small>${esc([a.username && '@' + a.username, a.number, a.email].filter(Boolean).join(' · '))}</small></button></li>`).join('')
            : '<li class="acc-empty">No registered account found. Leave this empty to record a walk-in guest.</li>';
        list.querySelectorAll('button').forEach(b => b.onclick = () => choose(rows[+b.dataset.i]));
    }
    input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(search, 250);
    });
    input.addEventListener('keydown', e => {
        if (e.key === 'Escape')
            close();
    });
    return {
        id: () => chosen ? chosen.customer_id : null,
        account: () => chosen,
        reset: () => {
            clear(false);
            input.value = '';
            close();
        }
    };
}

const obAcc = accountPicker($('#ob-acc'), 'ob', { first: $('#ob-fn'), last: $('#ob-ln'), phone: $('#ob-p'), email: $('#ob-em'), lock: [$('#ob-fn'), $('#ob-ln'), $('#ob-p')] });
const orAcc = accountPicker($('#or-accw'), 'or', { first: $('#or-fn'), last: $('#or-ln'), email: $('#or-em'), lock: [$('#or-fn'), $('#or-ln')] });

/* ---- studio tiles and the two-click time picker (same as the approved prototype) ----
   The page keeps three plain values in hidden inputs: ob-s (studio number in the list), ob-t (first hour, 0 = 10:00 AM) and
   ob-h (length in hours). The tiles and the time grid only draw them and write them back, so the hold, the total and the save
   below work from the same values as before. pick = { t: start index, e: end index }; 12 = 10:00 PM, the closing time (an end only). */
const pick = { t: null, e: null };
const tm = i => SLOTS[i] || '10:00 PM';
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const studioOff = s => ['Maintenance', 'Unavailable'].includes(s.status);
const taken = () => takenSlots(+$('#ob-s').value, $('#ob-d').value);
const freeSlot = i => i < SLOTS.length && !taken().has(i) && !isPast($('#ob-d').value, 10 + i);
const canEnd = j => pick.t !== null && j > pick.t && j <= SLOTS.length && Array.from({ length: j - pick.t }, (_, k) => !taken().has(pick.t + k)).every(Boolean);

function writePick() {
    $('#ob-t').value = pick.t === null ? '' : String(pick.t);
    $('#ob-h').value = pick.t !== null && pick.e !== null ? String(pick.e - pick.t) : '';
}

function setPick(t, e = null) {
    pick.t = t;
    pick.e = e;
    writePick();
}

function drawStudios() {
    const cur = +$('#ob-s').value;
    $('#ob-studios').innerHTML = STUDIOS.map((s, i) => `<button type="button" class="wi-tile" role="radio" aria-checked="${i === cur}" data-i="${i}" ${studioOff(s) ? 'disabled' : ''}><b>Studio ${esc(s.id)}</b><small>${studioOff(s) ? esc(s.status) : peso(s.rate) + '/hr'}</small></button>`).join('');
}

function drawSlots() {
    const d = $('#ob-d').value, s = STUDIOS[+$('#ob-s').value];
    if (pick.t !== null && !freeSlot(pick.t))
        setPick(null);
    if (pick.e !== null && !canEnd(pick.e))
        setPick(pick.t);
    const t = pick.t, hasS = t !== null, picking = hasS && pick.e === null, complete = hasS && pick.e !== null, rate = s ? s.rate : 0;
    const tip = (x, k) => ` data-tip="${esc(x)}"${k ? ` data-tip-kind="${k}"` : ''}`;
    $('#ob-slots').innerHTML = Array.from({ length: SLOTS.length + 1 }, (_, i) => {
        const closing = i === SLOTS.length, label = tm(i);
        const ok = !d ? false : picking ? (i === t || (i < t ? freeSlot(i) : canEnd(i))) : (closing ? false : freeSlot(i));
        const isS = hasS && i === t, isE = complete && i === pick.e, mid = complete && i > t && i < pick.e;
        let tp = '';
        if (isS)
            tp = tip(picking ? 'Start time. Now click an end time' : 'Start time');
        else if (isE)
            tp = tip('End time');
        else if (picking && ok && i > t)
            tp = tip(`End at ${label} (${plural(i - t, 'hr')}, ${peso((i - t) * rate)})`);
        else if (!ok && !closing && d && taken().has(i))
            tp = tip('This time is already booked. Please choose another time.', 'mute');
        else if (!ok && !closing && d && isPast(d, 10 + i))
            tp = tip('This time has passed. Please choose a later time.', 'mute');
        else if (!ok && picking && i > t)
            tp = tip('Part of that session is already booked. Choose an earlier end time.', 'mute');
        const cls = [closing ? 'closing' : '', isS ? 'sel' : '', isE ? 'end' : '', mid ? 'mid' : '', picking && ok && i > t ? 'endok' : ''].filter(Boolean).join(' ');
        return `<button type="button" data-i="${i}" class="${cls}" ${ok ? '' : 'disabled'}${tp}>${label}${closing ? '<span class="cl">Closing time \u00B7 end only</span>' : ''}${complete && i >= t && i < pick.e && !closing ? '<span class="ln" aria-hidden="true"></span>' : ''}</button>`;
    }).join('');
    $('#ob-steps').innerHTML = `<span class="pk-steps" aria-hidden="true"><span class="pk-s${picking || complete ? ' done' : ' on'}"><b>${picking || complete ? '&#10003;' : '1'}</b>Start</span><span class="pk-line"></span><span class="pk-s${picking ? ' on' : complete ? ' done' : ''}"><b>${complete ? '&#10003;' : '2'}</b>End</span></span><span class="pk-txt">${picking
        ? '<strong>Now click your end time.</strong> It can be any highlighted time. Click an earlier time to start over.'
        : !hasS ? '<strong>Click your start time, then click your end time.</strong> Nothing is chosen for you. The length and price are worked out from the two times.'
            : `<strong>Your time is set: ${tm(t)} to ${tm(pick.e)} (${plural(pick.e - t, 'hour')}).</strong> To change it, click a new start time and then a new end time.`}</span>`;
    writePick();
}

/* the Cash / GCash switch and the rent type switch show the value of their hidden input */
const segSet = (seg, v) => seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v)));
function bindSeg(seg, input) {
    seg.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b || b.dataset.v === input.value)
            return;
        input.value = b.dataset.v;
        segSet(seg, input.value);
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
}
bindSeg($('#ob-pm'), $('#ob-m'));
bindSeg($('#or-mseg'), $('#or-m'));
bindSeg($('#or-pseg'), $('#or-pm'));

/* The Total payment figure. shared/rollup.js counts a figure from its old amount to the new one, but not from the "-" shown while
   nothing is chosen. So the first amount starts from \u20B10 and counts up (the \u20B10 is replaced on the next frame, never seen). */
function setTotal(el, text) {
    el.__want = text;
    if (el.textContent === '-' && text !== '-') {
        el.textContent = '\u20B10';
        requestAnimationFrame(() => {
            el.textContent = el.__want;
        });
    }
    else
        el.textContent = text;
}

/* a short list of what is being paid for, in the Payment panel */
const lineRows = (el, rows) => {
    el.innerHTML = rows.length
        ? rows.map(r => `<li><span>${r[0]}${r[2] ? `<small>${r[2]}</small>` : ''}</span><span>${r[1]}</span></li>`).join('')
        : '<li class="none">Nothing added yet.</li>';
};

export function renderForms() {
    // the studio list can change (a studio under maintenance): keep a bookable one selected
    const cur = STUDIOS[+$('#ob-s').value];
    if (!cur || studioOff(cur)) {
        const i = STUDIOS.findIndex(s => !studioOff(s));
        $('#ob-s').value = String(i < 0 ? 0 : i);
    }
    drawStudios();
    $('#ob-d').min = firstDay();
    if (!$('#ob-d').value || $('#ob-d').value < firstDay())
        $('#ob-d').value = firstDay();   // after 9 PM the default becomes tomorrow
    onbFree();
    orForm();
}

/* ---- slot hold ----
   Once staff pick a time, those hours are held ("Held by Staff") for 2 minutes, renewed every minute.
   The hold is released after 2 minutes of inactivity (a countdown is shown), when staff leave this tab,
   when no time is selected, or after the booking is recorded. */
let held = false, expired = false;   // expired: the hold was dropped for being idle
const onbOn = () => location.hash === '#a-onb';

function holdNote() {
    const n = $('#ob-hold');
    if (!held) {
        n.hidden = true;
        return;
    }
    const t = +$('#ob-t').value, h = +$('#ob-h').value;
    n.hidden = false;
    n.innerHTML = `<b>Held by Staff:</b> ${SLOTS[t]} to ${SLOTS[t + h] || '10:00 PM'} is reserved while this form is open. <span id="ob-left"></span>`;
}

async function onbHold() {
    const si = +$('#ob-s').value, d = $('#ob-d').value, h = +$('#ob-h').value, t = $('#ob-t').value;
    if (!onbOn() || !STUDIOS[si] || !d || t === '' || !h) {   // a hold needs both the start and the end time
        return onbRelease();
    }
    const ok = await holdOnsiteSlots(si, d, +t, h);
    if (!onbOn())
        return onbRelease();
    held = ok;
    expired = false;
    holdNote();
    if (!ok) {
        toast('Those hours were just taken. Pick another time.');
        onbFree();
    }
}

function onbRelease() {
    if (!held)
        return;
    held = false;
    holdNote();
    releaseHold();
}

holdCountdown($('#onb'), {
    label: () => $('#ob-left'),
    active: () => held,
    keepRunning: true,
    onExpire: () => {
        onbRelease();
        expired = true;
        toast('Onsite hold released after 2 minutes of inactivity. Pick the time again to hold it.');
    }
});
setInterval(() => {
    if (held)
        onbHold();
}, 60000);
$('#onb').addEventListener('input', () => {
    if (expired && !held && onbOn())
        onbHold();   // staff are active again after a timeout: take the hold back
});
window.addEventListener('hashchange', () => {
    if (!onbOn())
        onbRelease();
});

/* "Total payment". A booking for a later day can take a 50% down payment (the rest is collected at the studio),
   so the payment option box only appears for a date after today. */
function onbTot() {
    const si = +$('#ob-s').value, h = +$('#ob-h').value, d = $('#ob-d').value, s = STUDIOS[si];
    if (!s)
        return;
    const total = h ? s.rate * h : 0, later = !!d && d > manilaDay(0);
    $('#ob-pow').hidden = !later;
    if (!later)
        $('#ob-po').value = 'full';
    const half = later && $('#ob-po').value === 'down', now = Math.round(total * 50) / 100;
    obDue = half ? now : total;
    const t = +$('#ob-t').value, n = `${$('#ob-fn').value.trim()} ${$('#ob-ln').value.trim()}`.trim();
    $('#ob-len').textContent = h ? plural(h, 'hour') : pick.t !== null ? 'Pick an end time' : 'Pick a start and end time';
    lineRows($('#ob-lines'), h ? [
        [`Studio ${esc(s.id)}`, peso(total), `${plural(h, 'hr')} at ${peso(s.rate)}/hr`],
        [new Date(d + 'T00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' }), '', `${tm(t)} to ${tm(t + h)}`],
        ...(n ? [[esc(n), '', $('#ob-acc .acc-chip:not([hidden])') ? 'Registered account' : 'Walk-in guest']] : [])
    ] : []);
    setTotal($('#ob-tot'), h ? money(total) : '-');
    const sp = $('#ob-split');
    sp.hidden = !half || !h;
    if (half)
        sp.textContent = `${money(now)} now, ${money(total - now)} at the studio`;
    if (obCash)
        obCash.sync();
}
$('#ob-po').addEventListener('change', onbTot);
$('#ob-fn').addEventListener('input', onbTot);
$('#ob-ln').addEventListener('input', onbTot);
obCash = cashBox($('#ob-cash'), () => obDue);

/* Cash or GCash: show the matching payment block */
function onbPayBlocks() {
    $('#ob-gw').hidden = $('#ob-m').value !== 'GCash';
    $('#ob-cash').hidden = $('#ob-m').value !== 'Cash';
}

async function onbFree(takeHold = false) {
    const si = +$('#ob-s').value, d = $('#ob-d').value;
    onbPayBlocks();
    if (!STUDIOS[si] || !d) {
        setPick(null);
        $('#ob-slots').innerHTML = '';
        onbTot();
        return;
    }
    // a slow answer shows the slot skeleton; a fast one never flashes it
    const slow = setTimeout(() => {
        if (window.todSkeleton && window.todSkeleton.slots)
            $('#ob-slots').innerHTML = window.todSkeleton.slots();
    }, 150);
    try {
        await loadBusy(si, d, d);
    } catch (e) {
        clearTimeout(slow);
        drawSlots();
        throw e;
    }
    clearTimeout(slow);
    drawSlots();   // drops a start or end time that is no longer free for this studio and date
    onbTot();
    onbPayBlocks();
    if (takeHold)
        await onbHold();
    else if (held && $('#ob-h').value === '')
        onbRelease();
}

['ob-s', 'ob-d'].forEach(x => $('#' + x).addEventListener('change', () => {
    if (x === 'ob-d' && $('#ob-d').value < firstDay()) {
        $('#ob-d').value = firstDay();
        toast(pastDateMsg());
    }
    onbFree(true);
}));
$('#ob-m').addEventListener('change', () => {
    onbPayBlocks();
    obCash.sync();
});
$('#ob-studios').addEventListener('click', e => {
    const b = e.target.closest('.wi-tile');
    if (!b || b.disabled)
        return;
    $('#ob-s').value = b.dataset.i;
    $('#ob-studios').querySelectorAll('.wi-tile').forEach(x => x.setAttribute('aria-checked', String(x === b)));
    onbFree(true);
});
/* first click = start, second click = end (any later highlighted time); clicking an earlier time starts over */
$('#ob-slots').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled)
        return;
    const i = +b.dataset.i;
    if (pick.t !== null && pick.e === null && canEnd(i))
        pick.e = i;
    else {
        pick.t = i;
        pick.e = null;
    }
    drawSlots();
    onbTot();
    onbHold();   // held only once both times are chosen; with one missing it lets go of the hold
});

/* The receipt email of the onsite forms. Saves the address on the new onsite booking / rental and asks the
   send-receipt Edge Function (the same "verified" email staff already send) to email the customer.
   Resolves true when the email went out. A failed email never undoes the booking or rental. */
async function sendOnsiteReceipt(kind, ref, email, tendered = null) {
    let r = null;
    if (tendered !== null) {   // a cash payment: the amount tendered is saved first so the email can show the cash received and the change
        const t = await sb.rpc('staff_set_receipt_email', { p_kind: kind, p_ref: ref, p_email: email || null, p_tendered: tendered });
        if (t.error)
            console.warn('Cash tendered was not saved (run supabase/75_onsite_cash_tendered.sql):', t.error.message);
        else
            r = t;
    }
    if (!r)
        r = await run(sb.rpc('staff_set_receipt_email', { p_kind: kind, p_ref: ref, p_email: email || null }));
    const paymentId = r && r.data;
    return paymentId ? notifyVerified(paymentId, true) : false;
}

$('#onb').onsubmit = async e => {
    e.preventDefault();
    const si = +$('#ob-s').value, d = $('#ob-d').value, h = +$('#ob-h').value, t = $('#ob-t').value;
    const fn = $('#ob-fn').value.trim(), ln = $('#ob-ln').value.trim(), m = $('#ob-m').value, g = $('#ob-g').value.trim();
    const n = `${fn} ${ln}`.trim();   // the full name, for the confirmation message
    const er = x => {
        $('#ob-e').textContent = x;
        $('#ob-e').hidden = !x;
    };
    if (!fn)
        return er('Enter the customer\'s first name.');
    if (!obAcc.id() && !ln)
        return er('Enter the customer\'s last name.');
    if (!obAcc.id() && (!isName(fn) || !isName(ln)))
        return er('The customer name can only contain letters.');
    if (!obAcc.id() && !$('#ob-p').value.trim())
        return er('Enter the customer\'s phone number.');
    if (!obAcc.id() && !isPhone($('#ob-p').value))
        return er('Enter a valid phone number, like 0917 123 4567.');
    const email = normalizeEmail($('#ob-em').value);
    if (!email)
        return er('Enter the customer\'s email address for the receipt.');
    if (!isEmail(email))
        return er('Enter a valid email address, like name@gmail.com.');
    if (!d)
        return er('Pick a date.');
    if (d < firstDay()) {
        $('#ob-d').value = firstDay();
        onbFree();
        return er(pastDateMsg());
    }
    if (pick.t === null)
        return er('Pick a start time.');
    if (pick.e === null)
        return er('Pick an end time.');
    if (t === '')
        return er('No free time for that studio and date.');
    if (isPast(d, 10 + +t)) {
        onbFree();
        return er('That start time has already passed. Pick a later time.');
    }
    // GCash: the payment screenshot and the reference number (13 digits) are required
    if (m === 'GCash') {
        const sm = check.file(obProof.file(), 'Attach a screenshot of the GCash payment.');
        if (sm) {
            $('#ob-ss').focus();
            return er(sm);
        }
        const gm = check.gcashRef(g);
        if (gm) {
            $('#ob-g').focus();
            return er(gm);
        }
    }
    if (m === 'Cash') {
        const cm = obCash.problem();
        if (cm) {
            obCash.focus();
            return er(cm);
        }
    }
    const yes = await askConfirm({
        title: 'Record this onsite booking?',
        message: `${n}${obAcc.id() ? ' (registered account)' : ''}, Studio ${STUDIOS[si].id}, ${longDate(d)}, ${SLOTS[+t]} for ${h} hour${h > 1 ? 's' : ''}. Received now: ${money(obDue)}, paid by ${m}${m === 'Cash' ? ` (cash given ${peso(obCash.tendered())}, change ${peso(obCash.tendered() - obDue)})` : ''}.${email ? ` The receipt is emailed to ${email}.` : ''}`,
        ok: 'Yes, record booking'
    });
    if (!yes)
        return;
    if (m === 'GCash') {
        const up = await uploadGcashProof(obProof.file(), g.replace(/\s/g, ''));   // the screenshot goes first, filed under its reference number
        if (up.error)
            return er('Could not upload the GCash screenshot: ' + up.error.message);
    }
    const r = await run(sb.rpc('staff_create_onsite_booking', {
        p_studio_id: STUDIOS[si].dbId,
        p_start_at: manilaTS(d, 10 + +t),
        p_end_at: manilaTS(d, 10 + +t + h),
        p_first_name: fn,
        p_last_name: ln,
        p_number: $('#ob-p').value.trim(),
        p_payment_method: m,
        p_gcash_reference: m === 'GCash' ? g.replace(/\s/g, '') : null,
        p_pay_option: $('#ob-pow').hidden ? 'full' : $('#ob-po').value,   // 'down' only for a booking on a later day
        p_token: HOLD_TOKEN,
        ...(obAcc.id() ? { p_customer_id: obAcc.id() } : {})   // record it on the chosen account (supabase/102)
    }));
    if (!r)
        return er('Could not record the booking. See the message above.');
    er('');
    const row = Array.isArray(r.data) ? r.data[0] : r.data;
    held = false;   // the database removed the hold when it saved the booking
    holdNote();
    const obGiven = m === 'Cash' ? obCash.tendered() : null;
    const obToday = d === manilaDay(0), obDown = !$('#ob-pow').hidden && $('#ob-po').value === 'down';   // read before the form is reset
    $('#onb').reset();
    $('#ob-m').value = 'Cash';   // the form is back on Cash (a hidden field is not cleared by reset)
    segSet($('#ob-pm'), 'Cash');
    setPick(null);
    obAcc.reset();
    obProof.reset();
    obCash.reset();
    $('#ob-cash').hidden = false;
    $('#ob-d').value = firstDay();
    onbFree();   // no time is chosen again: the grid waits for a start and an end time
    const obRef = row && row.booking_ref ? row.booking_ref : '';
    const obDone = () => {
        const b = BK.find(x => x.booking_ref === obRef);
        return !!b && (b.status !== 'Approved' || (!obToday && new Date(b.start_at).getTime() <= Date.now()));   // started, cancelled, or its day has come (then the "start time has come" alert takes over)
    };
    const walkinBooking = ({ receipt = '', quiet = false } = {}) => notifyWalkin({
        quiet,
        key: `b:${obRef}`, ref: obRef, hl: 'booking', tab: 'a-book', cta: 'Open booking', done: obDone,
        title: `Walk-in booking ${obRef} recorded`,
        detail: (obToday
            ? `Confirmed and verified. NEXT: when the customer is ready, go to Bookings and press Start session.`
            : `Confirmed and verified for ${longDate(d)}. Nothing more today.${obDown ? ' The customer pays the balance at the counter on the day.' : ''} On the day, go to Bookings and press Start session.`) + receipt
    });
    walkinBooking();   // right away: the refresh and the receipt email below can take a few seconds
    await refresh();
    const sent = email && row && row.booking_ref ? await sendOnsiteReceipt('booking', row.booking_ref, email, obGiven) : false;
    const obMail = sent ? ' Receipt emailed.' : email ? ' The receipt email could not be sent.' : '';
    walkinBooking({ receipt: obMail, quiet: true });
};

/* ---- items chosen for this rental (several items can go in one rental, like the customer Rent page) ---- */
let orCart = [];   // [{ equipment_id, quantity }]

const inCart = id => (orCart.find(x => x.equipment_id === id) || { quantity: 0 }).quantity;

/* ---- item hold (same idea as the customer's rental checkout) ----
   Once items are in the list and the hours are known, those items are held for those hours while this form is open: the
   a 2-minute idle countdown (any activity in the form restarts it, like the Onsite booking form). The hold is renewed in
   the background, and released when the time runs out, when staff leave this tab, when the list is emptied, or after the
   rental is recorded. After a timeout, typing in the form takes the hold back with a fresh countdown. (rpc hold_equipment, file 89; staff are never blocked by holds when recording.) */
let orHeld = false, orExpired = false, orHoldSeq = 0, orHoldKey = '', orHoldWait = 0;
const orOn = () => location.hash === '#a-onr';

/* the note under the total, like the Onsite booking form's: "Held by Staff: ... is reserved while this form is open. Closes in 1:59 if idle" */
function orHoldNote() {
    const n = $('#or-hold');
    if (!orHeld) {
        n.hidden = true;
        return;
    }
    const what = orCart.map(x => {
        const e = STK.find(y => y.equipment_id === x.equipment_id);
        return `${esc(e ? e.name : 'Item')} x${x.quantity}`;
    }).join(', ');
    n.hidden = false;
    n.innerHTML = `<b>Held by Staff:</b> ${what} is reserved while this form is open. <span id="or-left"></span>`;
}

function orRelease() {
    orHoldSeq++;   // an answer still on its way must not mark the hold as held again
    clearTimeout(orHoldWait);
    orHoldKey = '';
    if (!orHeld) {
        orHoldNote();
        return;
    }
    orHeld = false;
    orHoldNote();
    releaseHold();
}

async function orHold(force = false) {
    const w = onsiteWindow();
    if (!orOn() || !w || !orCart.length)
        return orRelease();
    const items = orCart.map(x => ({ equipment_id: x.equipment_id, quantity: x.quantity })),
        key = JSON.stringify([items, w]);
    if (!force && orHeld && key === orHoldKey)
        return;   // nothing changed since the last hold
    const seq = ++orHoldSeq;
    const ok = await holdEquipment(items, w[0], w[1], $('#or-m').value !== 'a');   // outside rentals also hold the return buffer (file 103)
    if (seq !== orHoldSeq)
        return;   // the list or hours changed again (or the hold was released) while asking
    if (!orOn())
        return orRelease();
    orHeld = ok;
    orExpired = false;
    orHoldKey = ok ? key : '';
    orHoldNote();
    if (!ok) {
        toast('Those items were just taken for these hours. Adjust the items or hours.');
        winKey = '';   // show the stock again
        refreshOnsiteStock();
    }
}

/* wait a moment so a burst of changes (typing a quantity, picking hours) makes one request */
function orHoldSoon() {
    clearTimeout(orHoldWait);
    orHoldWait = setTimeout(() => orHold(), 350);
}

holdCountdown($('#onr'), {
    label: () => $('#or-left'),
    active: () => orHeld,
    keepRunning: true,
    onExpire: () => {
        orRelease();
        orExpired = true;
        toast('Item hold released after 2 minutes of inactivity. Change the form to hold the items again.');
    }
});
setInterval(() => {
    if (orHeld)
        orHold(true);   // renew: the server keeps a hold for only a short while
}, 30000);
$('#onr').addEventListener('input', () => {
    if (orExpired && !orHeld && orOn())
        orHold();   // staff are active again after a timeout: take the hold back
});
window.addEventListener('hashchange', () => {
    if (!orOn())
        orRelease();
    else
        orHoldSoon();
});

/* How many are free for the HOURS of this rental (equipment_available_between, file 51): a studio add-on needs the item
   during its booking, an outside rental from pick-up to return. Two orders only compete when their hours overlap.
   Until the hours are known (or if file 51 is not installed) the stock right now is used. */
let winAvail = null, winErr = false, winSeq = 0, winKey = '', winAt = 0;
let pendingItem = null;   // an item the calendar asked for: added to the rental as soon as the stock for its hours is known

const availOf = e => winAvail && winAvail[e.equipment_id] !== undefined ? winAvail[e.equipment_id] : e.available;

function onsiteWindow() {
    if ($('#or-m').value === 'a') {
        const b = BK.find(x => x.booking_ref === $('#or-b').value);
        return b && b.start_at && b.end_at ? [b.start_at, b.end_at] : null;
    }
    const sd = $('#or-sd').value, rd = $('#or-r').value;
    if (!sd || !rd)
        return null;
    const a = manilaTS(sd, +$('#or-st').value), z = manilaTS(rd, +$('#or-rt').value);
    return new Date(z) > new Date(a) ? [a, z] : null;
}

async function refreshOnsiteStock() {
    const w = onsiteWindow(), key = JSON.stringify([$('#or-m').value, w]);
    if (key === winKey && Date.now() - winAt < 30000)
        return;
    winKey = key;
    winAt = Date.now();
    const seq = ++winSeq;
    let map = null, failed = false;
    if (w) {
        const { data, error } = await sb.rpc('equipment_available_between', { p_from: w[0], p_to: w[1], p_token: HOLD_TOKEN, p_outside: $('#or-m').value !== 'a' });   // p_token: this form's own hold is not counted as taken
        if (!error && data)
            map = Object.fromEntries(data.map(r => [r.equipment_id, r.available]));
        else
            failed = true;
    }
    if (seq !== winSeq)
        return;   // the hours changed again while asking
    if (failed)   // do not quietly fall back to today's stock: staff would trust a number that is not for these hours
        toast("Couldn't check stock for these hours, so the numbers shown are today's stock. The system still checks when you save.");
    winAvail = map;
    winErr = failed;
    const m = $('#or-m').value;
    const asked = pendingItem;
    if (asked) {   // started from the calendar: the clicked item goes in the list first
        orCart = [asked];
        pendingItem = null;
    }
    orCart = orCart.map(x => {   // cut the chosen quantities to what is free for these hours
        const e = STK.find(y => y.equipment_id === x.equipment_id);
        return e && offered(e, m) ? { ...x, quantity: Math.min(x.quantity, availOf(e)) } : null;
    }).filter(x => x && x.quantity >= 1);
    if (asked && !orCart.length)
        toast('That item is no longer free for those hours. Pick another item.');
    orTot();
    drawEq();
}

const offered = (e, m) => (m === 'a' ? e.allow_addon : e.allow_outside) && e.stock_status !== 'Unavailable';

/* a booking in the "Booking" list: reference and customer name only */
const bookingLabel = b => `${b.booking_ref}, ${b.customer_name}`;

function orForm() {
    const m = $('#or-m').value;
    segSet($('#or-mseg'), m);
    segSet($('#or-pseg'), $('#or-pm').value);
    // drop cart items that can no longer be rented (stock changed, or no longer offered for this kind of rent)
    orCart = orCart.map(x => {
        const e = STK.find(y => y.equipment_id === x.equipment_id);
        return e && offered(e, m) ? { ...x, quantity: Math.min(x.quantity, availOf(e)) } : null;
    }).filter(x => x && x.quantity >= 1);

    $('#or-aw').hidden = m !== 'a';
    ['or-ow', 'or-rw'].forEach(x => {   // the customer card (with the receipt email, asked for outside rentals only: an add-on uses its booking's email) and pick-up / return
        $('#' + x).hidden = m !== 'o';
    });
    $('#or-hint').textContent = m === 'o' ? 'Gear leaves the studio. Priced per day.' : 'Gear stays in the studio room. Priced per session.';
    $('#or-gw').hidden = $('#or-pm').value !== 'GCash';
    $('#or-cash').hidden = $('#or-pm').value !== 'Cash';
    setOpts($('#or-b'), '<option value="">Choose a booking</option>' + BK.filter(b => ['Approved', 'In Progress'].includes(b.status)).map(b => `<option value="${esc(b.booking_ref)}">${esc(bookingLabel(b))}</option>`).join(''));
    // start and return choices (studio hours)
    const opt = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `<option value="${from + i}">${tlabel(from + i)}</option>`).join('');
    if (!$('#or-st').options.length) {
        $('#or-st').innerHTML = opt(10, 22);
        $('#or-rt').innerHTML = opt(10, 22);
    }
    if (!$('#or-sd').value) {
        // default: the first open day, starting at the next full hour, returning 8 hours later (or at closing)
        const day = firstDay(),
            start = day === manilaDay(0) ? Math.min(22, Math.max(10, Math.ceil(nowMins() / 60))) : 10;
        $('#or-sd').value = day;
        $('#or-st').value = String(start);
        $('#or-r').value = day;
        $('#or-rt').value = String(Math.min(22, start + 8));
    }
    syncRentalTimes();
    orTot();
    drawEq();
    refreshOnsiteStock();
}

/* Keeps the rental dates and times valid: no past date, no past time today, and a return after the pick-up.
   Times that can't be chosen are greyed out (disabled). */
function syncRentalTimes(notify) {
    const first = firstDay();
    $('#or-sd').min = first;
    if (!$('#or-sd').value || $('#or-sd').value < first) {
        if ($('#or-sd').value && notify)
            toast(pastDateMsg());
        $('#or-sd').value = first;
    }
    const sd = $('#or-sd').value;
    const mark = (sel, bad) => {
        [...sel.options].forEach(o => {
            o.disabled = bad(+o.value);
        });
        if (!sel.value || sel.selectedOptions[0].disabled) {
            const ok = [...sel.options].find(o => !o.disabled);
            sel.value = ok ? ok.value : '';
        }
    };
    mark($('#or-st'), h => isPast(sd, h));
    $('#or-r').min = sd;
    if (!$('#or-r').value || $('#or-r').value < sd)
        $('#or-r').value = sd;
    // same 2-day limit as the customer's rental form: the return date is at most 2 days after the pick-up date ...
    const latest = nextDay(nextDay(sd));
    $('#or-r').max = latest;
    if ($('#or-r').value > latest)
        $('#or-r').value = latest;
    // ... and on that last day, not later than the pick-up hour (48 hours exactly)
    const st = +$('#or-st').value, pickupMs = new Date(manilaTS(sd, st)).getTime();
    const overLimit = (rd, h) => new Date(manilaTS(rd, h)).getTime() - pickupMs > MAX_OUTSIDE_HOURS * 36e5;
    if ($('#or-rt').value && overLimit($('#or-r').value, +$('#or-rt').value))
        $('#or-rt').value = String(st);   // the latest allowed return time
    const retBad = rd => h => isPast(rd, h) || (rd === sd && h <= st) || overLimit(rd, h);
    mark($('#or-rt'), retBad($('#or-r').value));
    if (!$('#or-rt').value) {
        // pick-up at the last hour: the return moves to the next day
        $('#or-r').value = nextDay($('#or-r').value);
        mark($('#or-rt'), retBad($('#or-r').value));
    }
}

const onsiteHours = () => {
    const sd = $('#or-sd').value, rd = $('#or-r').value;
    if (!sd || !rd)
        return null;
    const h = (new Date(manilaTS(rd, +$('#or-rt').value)) - new Date(manilaTS(sd, +$('#or-st').value))) / 36e5;
    return h > 0 ? h : null;
};

/* Equipment for a session that is RUNNING (Active) can be paid after the session (supabase/90_addon_balance_in_session.sql):
   nothing is received now, the price is added to the booking's balance and collected with "Collect balance & complete". */
const orRunning = () => $('#or-m').value === 'a' && (BK.find(b => b.booking_ref === $('#or-b').value) || {}).status === 'In Progress';
const orLater = () => orRunning() && $('#or-lt').value === 'later';

function orLaterSync() {
    const running = orRunning();
    $('#or-lw').hidden = !running;
    if (!running)
        $('#or-lt').value = 'now';
    const later = orLater();
    $('#or-pmw').hidden = later;   // no payment method: nothing is received now
    $('#or-gw').hidden = later || $('#or-pm').value !== 'GCash';
    $('#or-cash').hidden = later || $('#or-pm').value !== 'Cash';
}

let orTotal = 0;   // the whole price of the list (what the confirm message and the Payment panel show)

function orTot() {
    orHoldSoon();
    orLaterSync();
    const m = $('#or-m').value;
    // outside: the price covers 8 hours (an earlier return costs the same), each extra hour adds price / 8
    const len = m === 'o' ? onsiteHours() : null, hrs = m === 'o' ? Math.max(8, Math.ceil(len || 8)) : 8;
    if (m === 'o' && $('#or-dur'))
        $('#or-dur').textContent = len === null ? 'The return must be after the start.' : len < 8 ? `${len} hours. The 8-hour base price applies.` : `${len} hours billed${len > 8 ? ' (8 hours base + extra hours)' : ''}.`;
    let total = 0;
    const rows = orCart.map(x => {
        const e = STK.find(y => y.equipment_id === x.equipment_id);
        const line = num(m === 'a' ? e.add_on_rate : e.outside_rate) * x.quantity * (m === 'o' ? hrs / 8 : 1);
        total += line;
        return [`${esc(e.name)} \u00D7 ${x.quantity}`, money(line), m === 'o' ? `${hrs} hrs` : 'per session'];
    });
    lineRows($('#or-cart'), rows);
    const items = orCart.reduce((a, x) => a + x.quantity, 0);
    $('#or-eqn').textContent = items ? `${items} item${items > 1 ? 's' : ''} selected` : 'Nothing selected yet';
    // outside rental picked up on a later day: the customer can pay 50% now and the rest at pick-up
    const later = m === 'o' && !!$('#or-sd').value && $('#or-sd').value > manilaDay(0);
    $('#or-pow').hidden = !later;
    if (!later)
        $('#or-po').value = 'full';
    const half = later && $('#or-po').value === 'down', now = Math.round(total * 50) / 100;
    orTotal = total;
    orDue = orLater() ? 0 : half ? now : total;
    if (orCash)
        orCash.sync();
    setTotal($('#or-tot'), total ? money(total) : '-');
    const sp = $('#or-split');
    sp.hidden = !(orLater() || half) || !total;
    sp.textContent = orLater() ? `${money(0)} now, ${money(total)} added to the booking's balance (paid when the session ends)` : `${money(now)} now, ${money(total - now)} at pick-up`;
    return total;
}

orCash = cashBox($('#or-cash'), () => orDue);

/* ---- Equipment cards (on the page, like the approved prototype): category chips, search, a photo card per item with + / - ---- */
let eqCat = 'All';
let eqQuery = '';   // text typed in the search box

/* the card's picture: the item's photo, or a plain placeholder when it has none */
const noPhoto = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a1218"/><stop offset="1" stop-color="#17171B"/></linearGradient></defs><rect width="160" height="120" fill="url(#g)"/><g fill="none" stroke="#E23B4E" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M126 36L80 12 34 36v48l46 24 46-24z"/><path d="M34 36l46 24 46-24M80 60v48"/></g></svg>');

/* what the search looks at: name, category and description (shared/eqFilter.js) */
const eqItem = e => ({ name: e.name, category: e.category_name, desc: e.description });

function drawEq() {
    const m = $('#or-m').value, o = m === 'o';
    const all = STK.filter(e => offered(e, m));
    const cats = ['All', ...new Set(all.map(e => e.category_name).filter(Boolean))];
    if (!cats.includes(eqCat))
        eqCat = 'All';
    $('#or-cats').innerHTML = cats.map(c => `<button type="button" class="${eqCat === c ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    $('#or-eqp').textContent = (o ? 'Taken out of the studio by the customer. Prices are per 8 hours, then 1/8 per extra hour.' : 'Stays in the studio room. Prices are per session.')
        + (winErr ? ' We couldn\'t check availability for the rental hours, so the numbers are today\'s stock. The system checks again when you save.'
            : winAvail ? ' Free counts are for the rental hours. Availability is checked again when you save.' : ' Free counts are today\'s stock until the hours are set.');
    const shown = all.filter(e => (eqCat === 'All' || e.category_name === eqCat) && matchesSearch(eqItem(e), eqQuery));
    $('#or-eq').innerHTML = shown.map(e => {
        const n = inCart(e.equipment_id), max = Math.min(availOf(e), 10), free = Math.max(0, availOf(e) - n), price = num(o ? e.outside_rate : e.add_on_rate);
        return `<li class="${n ? 'has' : ''}"><img src="${e.image ? esc(e.image) : noPhoto}" alt="" loading="lazy"><div class="wi-eqb"><small class="wi-cat">${esc(e.category_name || '')}</small><b>${esc(e.name)}</b><p>${esc(e.description || '')}</p><small class="mut">${free} free${winAvail ? ' for these hours' : ''}, ${e.total_quantity} in stock</small></div><div class="wi-eqf"><span><b>${money(price)}</b> <small class="mut">${o ? 'per 8 hours' : 'per session'}</small></span><span class="wi-qty"><button type="button" data-id="${e.equipment_id}" data-d="-1" aria-label="Remove one ${esc(e.name)}" ${n ? '' : 'disabled'}>\u2212</button><output>${n}</output><button type="button" data-id="${e.equipment_id}" data-d="1" aria-label="Add one ${esc(e.name)}" ${n >= max ? 'disabled' : ''}>+</button></span></div></li>`;
    }).join('') || '<li class="wi-empty" style="grid-column:1/-1">No equipment matches. Clear the search or pick another category.</li>';
}

/* + / - on a card: change the quantity and redraw the list, the total and the cards */
function changeQty(id, delta) {
    const eq = STK.find(y => y.equipment_id === id);
    if (!eq)
        return;
    const before = inCart(id), q = Math.max(0, Math.min(Math.min(availOf(eq), 10), before + delta));
    orCart = orCart.filter(x => x.equipment_id !== id);
    if (q > 0)
        orCart.push({ equipment_id: id, quantity: q });
    $('#or-e').hidden = true;
    orTot();
    drawEq();
    $(`#or-eq [data-id="${id}"][data-d="${delta}"]`)?.focus();
}

$('#or-q').addEventListener('input', e => {
    eqQuery = e.target.value.trim();
    drawEq();
});
$('#or-cats').addEventListener('click', e => {
    const b = e.target.closest('button[data-c]');
    if (!b)
        return;
    eqCat = b.dataset.c;
    drawEq();
});
$('#or-eq').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]');
    if (!b || b.disabled)
        return;
    changeQty(+b.dataset.id, +b.dataset.d);
});

['or-m', 'or-r', 'or-pm', 'or-po', 'or-lt', 'or-sd', 'or-st', 'or-rt'].forEach(x => $('#' + x).addEventListener('change', () => {
    if (x === 'or-m')
        orCart = [];   // the items and prices differ between add-on and outside rent, so start the list again
    if (x === 'or-m' || x === 'or-pm')
        return orForm();
    if (['or-sd', 'or-st', 'or-r', 'or-rt'].includes(x))
        syncRentalTimes(true);
    orTot();
    if (['or-sd', 'or-st', 'or-r', 'or-rt'].includes(x))
        refreshOnsiteStock();
}));
$('#or-b').addEventListener('change', () => {
    orTot();   // a running session offers "pay after the session"
    refreshOnsiteStock();
    orHoldSoon();   // a different booking = different hours
});

$('#onr').onsubmit = async e => {
    e.preventDefault();
    const m = $('#or-m').value,
        pm = $('#or-pm').value,
        g = $('#or-g').value.trim();
    const er = x => {
        $('#or-e').textContent = x;
        $('#or-e').hidden = !x;
    };
    if (!orCart.length)
        return er('Add at least one item to the rental first. Use + on an equipment card.');
    for (const x of orCart) {
        const eq = STK.find(y => y.equipment_id === x.equipment_id);
        if (!eq || x.quantity > availOf(eq))
            return er(`Only ${eq ? availOf(eq) : 0} of ${eq ? eq.name : 'that item'} available.`);
    }
    const later = orLater();   // equipment for a running session, paid after it: nothing is received now
    // GCash: the payment screenshot and the reference number (13 digits) are required
    if (pm === 'GCash' && !later) {
        const sm = check.file(orProof.file(), 'Attach a screenshot of the GCash payment.');
        if (sm) {
            $('#or-ss').focus();
            return er(sm);
        }
        const gm = check.gcashRef(g);
        if (gm) {
            $('#or-g').focus();
            return er(gm);
        }
    }
    const args = {
        p_type: m === 'a' ? 'Add-on' : 'Outside',
        p_items: orCart.map(x => ({
            equipment_id: x.equipment_id,
            quantity: x.quantity
        })),
        p_booking_ref: null,
        p_first_name: null,
        p_last_name: null,
        p_number: null,
        p_return_date: null,
        p_id_type: null,
        p_id_checked: false,
        p_payment_method: later ? 'Cash' : pm,
        p_gcash_reference: pm === 'GCash' && !later ? g.replace(/\s/g, '') : null,
        p_pay_option: 'full',
        p_pay_later: later
    };
    const email = m === 'a' ? '' : normalizeEmail($('#or-em').value);
    if (m !== 'a' && !email)
        return er('Enter the customer\'s email address for the receipt.');
    if (email && !isEmail(email))
        return er('Enter a valid email address, like name@gmail.com.');
    if (m === 'a') {
        args.p_booking_ref = $('#or-b').value;
        if (!args.p_booking_ref)
            return er('Choose a confirmed booking.');
    } else {
        const fn = $('#or-fn').value.trim(), ln = $('#or-ln').value.trim(), ret = $('#or-r').value, sd = $('#or-sd').value;
        if (!fn)
            return er('Enter the customer\'s first name.');
        if (!orAcc.id() && !ln)
            return er('Enter the customer\'s last name.');
        if (!orAcc.id() && (!isName(fn) || !isName(ln)))
            return er('The customer name can only contain letters.');
        if (!sd || sd < firstDay()) {
            syncRentalTimes();
            orTot();
            return er(pastDateMsg());
        }
        if (isPast(sd, +$('#or-st').value)) {
            syncRentalTimes();
            orTot();
            return er('That pick-up time has already passed. Pick a later time.');
        }
        if (!ret || onsiteHours() === null)
            return er('The return must be after the start.');
        if (onsiteHours() > MAX_OUTSIDE_HOURS)
            return er(`Outside rentals can be kept for 2 days (${MAX_OUTSIDE_HOURS} hours) at most. Choose a return time within ${MAX_OUTSIDE_HOURS} hours of the pick-up.`);
        if (isPast(ret, +$('#or-rt').value))
            return er('That return time has already passed.');
        const idMsg = check.file(orIdFile(), 'Attach a picture of the valid ID.');
        if (idMsg) {
            $('#or-vf').focus();
            return er(idMsg);
        }
        [args.p_first_name, args.p_last_name] = [fn, ln];
        if (orAcc.id()) {
            args.p_customer_id = orAcc.id();   // record it on the chosen account (supabase/102)
            args.p_number = (orAcc.account().number || '').trim() || null;
        }
        args.p_pickup_date = manilaTS(sd, +$('#or-st').value);
        args.p_return_date = manilaTS(ret, +$('#or-rt').value);
        args.p_id_type = $('#or-t').value;
        args.p_id_checked = true;
        if (!$('#or-pow').hidden)
            args.p_pay_option = $('#or-po').value;   // 'down' only for a pick-up on a later day
    }
    if (pm === 'Cash' && !later) {
        const cm = orCash.problem();
        if (cm) {
            orCash.focus();
            return er(cm);
        }
    }
    const what = orCart.map(x => `${STK.find(y => y.equipment_id === x.equipment_id).name} x${x.quantity}`).join(', '),
        who = m === 'a' ? `for booking ${args.p_booking_ref}` : `for ${`${$('#or-fn').value.trim()} ${$('#or-ln').value.trim()}`.trim()}${orAcc.id() ? ' (registered account)' : ''}, pick-up ${longDate($('#or-sd').value)} ${tlabel(+$('#or-st').value)}, return ${longDate($('#or-r').value)} ${tlabel(+$('#or-rt').value)}`;
    const yes = await askConfirm({
        title: 'Record this rental?',
        message: later
            ? `${what} ${who}. Nothing is received now: ${money(orTotal)} is added to the booking's balance. The equipment is marked In Use right away, and its price is collected with the booking's balance when the session is completed.`
            : `${what} ${who}. Received now: ${money(orDue)}, paid by ${pm}${pm === 'Cash' ? ` (cash given ${peso(orCash.tendered())}, change ${peso(orCash.tendered() - orDue)})` : ''}.${email ? ` The receipt is emailed to ${email}.` : ''}`,
        ok: 'Yes, record rental'
    });
    if (!yes)
        return;
    if (pm === 'GCash' && !later) {
        const up = await uploadGcashProof(orProof.file(), g.replace(/\s/g, ''));   // the screenshot goes first, filed under its reference number
        if (up.error)
            return er('Could not upload the GCash screenshot: ' + up.error.message);
    }
    if (m !== 'a') {
        // the ID picture goes up first; the rental stores only its path
        const idFile = orIdFile();
        const ext = ((idFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')) || 'jpg';
        const idPath = `${crypto.randomUUID()}/${Date.now()}.${ext}`;
        const idUp = await sb.storage.from('rental-ids').upload(idPath, idFile, { contentType: idFile.type });
        if (idUp.error)
            return er('Could not upload the ID: ' + idUp.error.message);
        args.p_id_image_path = idPath;
    }
    const r = await run(sb.rpc('staff_create_onsite_rental', args));
    if (!r)
        return er('Could not record the rental. See the message above.');
    er('');
    const row = Array.isArray(r.data) ? r.data[0] : r.data;
    const orGiven = pm === 'Cash' && !later ? orCash.tendered() : null;
    const rRef = row && row.rental_ref ? row.rental_ref : '';
    // the next-step notification goes up right away: the refresh and the receipt email below can take a few seconds
    const walkinRental = (receipt = '', quiet = false) => later
        ? notifyWalkin({
            quiet, key: `r:${rRef || args.p_booking_ref}`, ref: args.p_booking_ref, hl: 'booking', tab: 'a-book', cta: 'Open booking',
            done: () => { const b = BK.find(x => x.booking_ref === args.p_booking_ref); return !!b && b.status !== 'In Progress'; },
            title: `Walk-in rental ${rRef} saved and In Use`,
            detail: `${money(row && row.total_amount ? num(row.total_amount) : 0)} was added to the booking's balance. NEXT: hand the equipment to the customer. When the session ends, go to Bookings and press Collect balance & complete.`
        })
        : notifyWalkin({
            quiet, key: `r:${rRef}`, ref: rRef, hl: 'rental', tab: 'a-rent', cta: 'Open rental',
            done: () => RL.some(l => l.rental_ref === rRef && l.status !== 'Approved'),   // issued, rejected or cancelled (not found yet = still open)
            title: `Walk-in rental ${rRef} saved as Verified`,
            detail: `NEXT: go to Rentals and press Issue when the customer takes the equipment. It also goes In Use by itself when its start time arrives.${receipt}`
        });
    walkinRental();
    orCart = [];
    orRelease();   // the rental is saved: free the held items
    await loadCatalog();
    $('#onr').reset();
    $('#or-m').value = 'a';   // a hidden field is not cleared by reset: back to Add-on and Cash
    $('#or-pm').value = 'Cash';
    orIdPreview();
    orAcc.reset();
    orProof.reset();
    orCash.reset();
    $('#or-cash').hidden = false;   // the form is back on Cash
    $('#or-r').value = '';
    $('#or-sd').value = '';
    await refresh();
    // an add-on without a typed address uses the address saved with its onsite booking (if any)
    if (later) {
        $('#or-lt').value = 'now';
        return;
    }
    const sent = row && row.rental_ref && (email || m === 'a') ? await sendOnsiteReceipt('rental', row.rental_ref, email, orGiven) : false;
    walkinRental(sent ? ' Receipt emailed.' : email ? ' The receipt email could not be sent.' : '', true);
};

/* ============================ STARTED FROM THE CALENDAR ============================
   admin/calendar.js and admin/equipCalendar.js call these when staff click or drag on a free stretch of the grid.
   Both open the form with the details filled in, so staff only add the customer and confirm. */

/* Manila day and hour of a moment in milliseconds (UTC+8, no daylight saving) */
const mDay = ms => new Date(ms + 288e5).toISOString().slice(0, 10);
const mHour = ms => new Date(ms + 288e5).getUTCHours();

/* Onsite booking: { studioId, studioName, date: 'YYYY-MM-DD', hour: first hour, hours: how many } */
export async function startBooking({ studioId, studioName, date, hour, hours }) {
    const letter = String(studioName || '').replace(/^studio\s*/i, '');
    const byId = STUDIOS.findIndex(s => String(s.dbId) === String(studioId));
    const idx = byId >= 0 ? byId : STUDIOS.findIndex(s => String(s.id) === letter);
    if (idx < 0)
        return toast('That studio is not set up for onsite booking.');
    if (date < firstDay())
        return toast(pastDateMsg());
    location.hash = 'a-onb';
    if (studioOff(STUDIOS[idx]))
        return toast('That studio is under maintenance, so it cannot be booked.');
    $('#ob-s').value = String(idx);
    drawStudios();
    $('#ob-d').value = date;
    setPick(null);
    await onbFree();   // loads the busy hours for that studio and date and draws the time grid
    const t = hour - 10, e = t + hours;
    pick.t = t;
    pick.e = null;
    if (!freeSlot(t) || !canEnd(e)) {
        setPick(null);
        drawSlots();
        onbTot();
        return toast('That time was just taken. Pick another start time.');
    }
    setPick(t, e);
    drawSlots();
    onbTot();
    await onbHold();   // held for 2 minutes like any onsite booking
    if (!matchMedia('(pointer: coarse)').matches)
        setTimeout(() => $('#ob-fn').focus(), 80);
}

/* Onsite rental. mode 'o' = outside rental (from, to = moments in ms, to may be left out for the usual 8 hours),
   mode 'a' = add-on to the booking bookingRef. equipmentId goes in the list with qty units. */
export function startRental({ mode, equipmentId, bookingRef, qty = 1, from, to }) {
    location.hash = 'a-onr';
    orCart = [];
    $('#or-m').value = mode === 'a' ? 'a' : 'o';
    if (mode !== 'a' && from) {
        const sd = mDay(from), st = Math.min(22, Math.max(10, mHour(from)));
        $('#or-sd').value = sd;
        $('#or-st').value = String(st);
        $('#or-r').value = to ? mDay(to) : sd;
        $('#or-rt').value = String(Math.min(22, Math.max(10, to ? mHour(to) : st + 8)));
    }
    pendingItem = { equipment_id: equipmentId, quantity: qty };
    orForm();
    if (mode === 'a' && bookingRef)
        $('#or-b').value = bookingRef;
    $('#or-e').hidden = true;
    winKey = '';   // ask for the stock again with the hours that were just set
    refreshOnsiteStock();
    toast('Filled in from the calendar. Add the customer details, then record it.');
}