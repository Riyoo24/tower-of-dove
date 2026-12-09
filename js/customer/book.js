/* =====================================================================
   customer/book.js - "Book a studio" tab: studio tabs, photo gallery, calendar and the selected-day section
   DB: reads busy slots through shared/availability.js (rpc get_busy_slots).
   ===================================================================== */

import { state } from './state.js';
import { openBook } from './bookingForm.js';
import { blockMessage, isBlocked } from './damageBlock.js';
import { BUSY, firstBookableDate, heldSlots, isPastSlot, lastBookableDate, loadBusy, takenSlots } from '../shared/availability.js';
import { openImageViewer } from '../shared/imageViewer.js';
import { studioAvailability } from '../shared/liveAvail.js';
import { STUDIOS, isClosed } from '../shared/catalog.js';
import { $, SLOTS, esc, longDate, manilaDay, pad, peso, reducedMotion, specsOf, toast } from '../shared/utils.js';

/* A day is fully booked (red) only when it can still be booked and every hour that is left is taken.
   Past days are never red, and neither is a day with no hours left to book (like today after closing);
   on today, hours that have already passed are ignored, so today is red once all the remaining hours are booked. */
const dayIsFull = (studioIdx, ds) => {
    if (ds < manilaDay(0))
        return false;
    const taken = takenSlots(studioIdx, ds);
    const open = SLOTS.map((_, i) => i).filter(i => !isPastSlot(ds, i));
    return open.length > 0 && open.every(i => taken.has(i));
};

const nextDay = ds => {
    const d = new Date(ds + 'T00:00');
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/* Book Now on a fully booked day: select the next day that still has a free hour (the form is not opened). */
async function bookNow() {
    if (isBlocked())
        return toast(blockMessage());
    const si = state.selStudio, last = lastBookableDate();
    await loadBusy(si, state.selDate, last);   // the following days may be in another month, so load them first
    if (dayIsFull(si, state.selDate)) {
        let ds = nextDay(state.selDate);
        while (ds <= last && dayIsFull(si, ds))
            ds = nextDay(ds);
        if (ds > last)
            return toast('This studio is fully booked for the next 4 weeks. Please try another studio.');
        const wasToday = state.selDate === manilaDay(0);
        state.selDate = ds;
        state.calMonth = new Date(ds + 'T00:00');
        state.calMonth.setDate(1);
        selHour = null;
        await refreshBook();   // only select the next available day; the customer picks a start time and presses Book Now again
        openDay();
        return toast(`${wasToday ? 'Today is' : 'That day is'} fully booked. We selected ${longDate(ds)} for you.`);
    }
    if (selHour === null) {   // a start time is picked in the panel first
        toast('Pick a start time first.');
        return openDay();
    }
    return openBook(selHour);
}

/* ============================ 2. BOOK A STUDIO ============================ */

/* ---- quick date chips: Today / Tomorrow / This weekend / Next available ---- */
const addDays = (ds, n) => {
    const d = new Date(ds + 'T00:00');
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function quickDates() {
    const first = firstBookableDate(), last = lastBookableDate(), today = manilaDay(0);
    const dow = new Date(today + 'T00:00').getDay();                 // 0 Sunday .. 6 Saturday
    let weekend = dow === 0 || dow === 6 ? today : addDays(today, 6 - dow);
    if (weekend < first)
        weekend = addDays(weekend, dow === 0 ? 6 : 1);                // today's slots are over: take the next free weekend day
    return { today, tomorrow: addDays(today, 1), weekend, first, last };
}

function renderQuick() {
    const el = $('#bk-quick');
    if (!el)
        return;
    const q = quickDates();
    const chip = (key, label, ds) => {
        const ok = ds >= q.first && ds <= q.last;
        return `<button type="button" class="qchip${ok && ds === state.selDate ? ' on' : ''}" data-quick="${key}" ${ok ? '' : 'disabled'}>${label}</button>`;
    };
    el.innerHTML = `<span class="qlabel">Quick pick</span>`
        + chip('today', 'Today', q.today)
        + chip('tomorrow', 'Tomorrow', q.tomorrow)
        + chip('weekend', 'This weekend', q.weekend)
        + `<button type="button" class="qchip next" data-quick="next">Next available</button>`;
}

async function pickQuick(kind) {
    if (isBlocked())
        return toast(blockMessage());
    const q = quickDates(), si = state.selStudio;
    let ds = q[kind];
    if (kind === 'next') {
        await loadBusy(si, q.first, q.last);
        ds = q.first;
        while (ds <= q.last && dayIsFull(si, ds))
            ds = nextDay(ds);
        if (ds > q.last)
            return toast('This studio is fully booked for the next 4 weeks. Please try another studio.');
        toast(`Next available day: ${longDate(ds)}.`);
    }
    if (!ds || ds < q.first || ds > q.last)
        return;
    state.selDate = ds;
    selHour = null;
    state.calMonth = new Date(ds + 'T00:00');
    state.calMonth.setDate(1);
    await refreshBook();
    openDay();
}

/* "Sat, 21 November" for the selected-day panel */
const shortDayDate = iso => {
    const d = new Date(iso + 'T00:00');
    return `${d.toLocaleDateString('en-US', { weekday: 'short' })}, ${d.getDate()} ${d.toLocaleDateString('en-US', { month: 'long' })}`;
};

/* "10:00 AM" -> "10 AM" */
const hourLabel = t => t.replace(':00', '');

/* "Studio A" tab label: the first plain line of the description is the short tagline */
const tagOf = s => {
    const facts = [s.capacity ? `Up to ${s.capacity} players` : '', s.sqm ? `${s.sqm} sqm` : ''].filter(Boolean).join(' \u00b7 ');
    const t = specsOf(s.desc, s.specs).tagline || '';
    return facts || (/^room$/i.test(t.trim()) ? '' : t);
};

/* ---- UI state that is not part of the booking itself ---- */
let selHour = null;      // start time the customer tapped in the selected-day section (index into SLOTS), or null
let photoIdx = 0;        // photo shown in the gallery
let galleryKey = '';     // which studio the gallery was drawn for
let lastDay = null;      // the calendar day that was selected on the last draw
let calKey = '';         // which studio + month the calendar grid was drawn for

const $$ = sel => [...document.querySelectorAll(sel)];
const BK_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/* Replay the soft entrance on elements whose content was just swapped (a transition, so it retargets on fast clicks). */
function fx(sel) {
    const els = $$(sel);
    els.forEach((el, i) => {
        el.style.setProperty('--d', i * 40 + 'ms');
        el.classList.add('fx', 'fx-pre');
    });
    void document.body.offsetWidth;
    requestAnimationFrame(() => els.forEach(el => el.classList.remove('fx-pre')));
}

const ICON = {
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a3.5 3.5 0 010 7M22 20c0-2.5-1.5-4.2-4-5"/>',
    size: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
const fact = (ic, k, v) => `<li class="fx"><span class="f-ic"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[ic]}</svg></span><span><small>${k}</small>${v}</span></li>`;

/* a studio without photos gets its letter on the studio's own colours, like the old room cards did */
const placeholder = s => `<div class="sl on ph-none" style="background:linear-gradient(135deg,${esc(s.c1 || '#26262C')},${esc(s.c2 || '#17171B')})" role="img" aria-label="No photo yet for Studio ${esc(s.id)}"><b>${esc(s.id)}</b></div>`;

/* ---------------------------- studio tabs and gallery ---------------------------- */

function renderRooms() {
    const tabs = $('#cs');
    const sig = STUDIOS.map(s => [s.id, s.photos?.[0] || s.img, s.desc, s.specs, s.rate, s.status].join('|')).join('~');
    if (tabs.dataset.sig !== sig || !tabs.querySelector('.rt')) {
        tabs.dataset.sig = sig;
        tabs.innerHTML = STUDIOS.map((s, i) => {
            const src = s.photos?.[0] || s.img;
            return `<button type="button" role="tab" class="rt${isClosed(s) ? ' closed' : ''}" data-room="${i}">
        <span class="rt-img">${src ? `<img src="${esc(src)}" alt="" width="64" height="48" loading="lazy">` : ''}</span>
        <span class="rt-t"><span class="rt-n">Studio ${esc(s.id)}</span><span class="rt-d${isClosed(s) ? ' warn' : ''}">${isClosed(s) ? 'Closed for maintenance' : esc(tagOf(s))}</span></span>
        <span class="rt-r">${esc(peso(s.rate))}<small>/hr</small></span></button>`;
        }).join('');
    }
    $$('#cs .rt').forEach(el => {
        const on = +el.dataset.room === state.selStudio;
        el.classList.toggle('sel', on);
        el.setAttribute('aria-selected', on);
    });
    // phone room switcher inside the booking panel (css/mobile.css shows it on phones only)
    const rooms = $('#cal-rooms');
    rooms.style.setProperty('--n', STUDIOS.length || 4);
    rooms.innerHTML = STUDIOS.map((s, i) => `
      <button type="button" class="rm${i === state.selStudio ? ' on' : ''}${isClosed(s) ? ' closed' : ''}" data-room="${i}" aria-pressed="${i === state.selStudio}">
        <b>Studio ${esc(s.id)}</b><small>${isClosed(s) ? 'Closed' : esc(peso(s.rate)) + '/h'}</small>
      </button>`).join('');
}

function paintPhoto() {
    const s = STUDIOS[state.selStudio], n = s.photos?.length || 0;
    $$('#slides .sl').forEach((el, i) => el.classList.toggle('on', i === photoIdx));
    $$('#strip .th').forEach((el, i) => {
        el.classList.toggle('on', i === photoIdx);
        i === photoIdx ? el.setAttribute('aria-current', 'true') : el.removeAttribute('aria-current');
    });
    $('#pcount').textContent = n > 1 ? `${photoIdx + 1} / ${n}` : '';
}

function renderGallery() {
    const s = STUDIOS[state.selStudio], key = state.selStudio + '|' + (s.photos || []).join(',');
    const photos = s.photos || [], n = photos.length;
    if (galleryKey !== key) {
        galleryKey = key;
        photoIdx = 0;
        $('#slides').innerHTML = n
            ? photos.map((p, i) => `<img class="sl" src="${esc(p)}" alt="Studio ${esc(s.id)}, photo ${i + 1}" decoding="async">`).join('')
            : placeholder(s);
        $('#strip').innerHTML = n > 1
            ? photos.map((p, i) => `<button type="button" class="th" data-photo="${i}" aria-label="Show photo ${i + 1} of ${n}"><img src="${esc(p)}" alt="" decoding="async"></button>`).join('')
            : '';
        $('#strip').hidden = n < 2;
        $('#stage').setAttribute('aria-label', `Studio ${s.id} photos`);
        $('#big').hidden = !n;
        $('#prev').hidden = $('#next').hidden = n < 2;
        const { tagline, items } = specsOf(s.desc, s.specs);
        const facts = [];
        if (s.capacity) facts.push(fact('users', 'Fits', `Up to ${s.capacity} ${s.capacity === 1 ? 'player' : 'players'}`));
        if (s.sqm) facts.push(fact('size', 'Room size', `${s.sqm} sqm`));
        facts.push(fact('clock', 'Open', '10 AM &ndash; 10 PM daily'));
        $('#facts').innerHTML = facts.join('');
        $('#about').textContent = s.about || tagline || '';
        $('#gear').innerHTML = items.map((g, i) => `<li class="fx" style="--d:${i * 35}ms">${esc(g)}</li>`).join('');
        $('#gear').closest('.card').hidden = !items.length;
        fx('#facts li, .about .card, #gear li');
        paintPhoto();
    }
    // "5 hours free today": same source as the live availability line on the home cards
    const bd = $('#badge'), closed = isClosed(s);
    bd.className = 'hx-b bk-badge' + (closed ? ' warn' : '');
    bd.innerHTML = '<i></i>' + (closed ? 'Closed for maintenance' : 'Checking...');
    if (!closed) {
        const si = state.selStudio;
        studioAvailability(si).then(res => {
            if (si !== state.selStudio) return;
            bd.className = 'hx-b bk-badge ' + (res.left ? 'ok' : '');
            bd.innerHTML = '<i></i>' + (res.left ? `${res.left} ${res.left === 1 ? 'hour' : 'hours'} free ${res.when}` : `Fully booked ${res.when}`);
        });
    }
}

function setPhoto(i) {
    const n = STUDIOS[state.selStudio].photos?.length || 0;
    if (!n) return;
    photoIdx = (i + n) % n;
    paintPhoto();
}

function openGallery() {
    const s = STUDIOS[state.selStudio], photos = s.photos || [];
    if (photos.length)
        openImageViewer({ url: photos[photoIdx], title: `Studio ${s.id}`, gallery: photos, index: photoIdx });
}

/* ---------------------------- the booking panel ---------------------------- */

/* Gliding: the selected-day section is still growing while it opens, so the target is recomputed every frame.
   Desktop scrolls inside the panel; tablet and phone scroll the page. Native smooth scroll is not used
   (the page has scroll-behavior:smooth, which would fight this loop). */
let glideRaf = 0;
function glideTo(sel, gap) {
    const sc = $('.bk-scroll'), el = $(sel), inner = innerWidth > 1100;
    if (!el) return;
    const top = () => {
        if (inner)
            return Math.max(0, sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - gap);
        const rm = $('#cal-rooms');
        const under = (parseFloat(getComputedStyle(rm).top) || 70) + (rm.offsetHeight || 0);
        const topY = scrollY + el.getBoundingClientRect().top - under - gap;
        if (sel !== '#p-time')
            return Math.max(0, topY);
        // opening the day section on a phone: keep the last calendar rows above it and end just above the Book bar
        const sb = $('#bk-sticky'), cs = sb && getComputedStyle(sb), fixed = cs && cs.position === 'fixed' && cs.display !== 'none';
        const base = fixed ? sb.getBoundingClientRect().top : innerHeight;
        const endY = scrollY + $('.bk-panel').getBoundingClientRect().bottom - base + 14;
        return Math.max(0, Math.min(endY, topY));
    };
    const cur = () => inner ? sc.scrollTop : scrollY;
    const put = y => inner ? (sc.scrollTop = y) : scrollTo({ top: y, behavior: 'instant' });
    cancelAnimationFrame(glideRaf);
    if (reducedMotion()) return put(top());
    const t0 = performance.now();
    const step = now => {
        const y = top(), d = y - cur();
        put(Math.abs(d) < 1 ? y : cur() + d * 0.18);
        if (now - t0 < 700 && Math.abs(d) >= 1) glideRaf = requestAnimationFrame(step);
    };
    step(t0);
}

function openDay() {
    syncBusy();
    $('#p-time').classList.add('open');
    $('.bk-panel').classList.add('picked');
    requestAnimationFrame(() => glideTo('#p-time', 12));
}

function closeDay(glide = true) {
    $('#p-time').classList.remove('open');
    $('.bk-panel').classList.remove('picked');
    if (glide) glideTo('.s-day', 0);
}

const CAL_BORDER = '<svg class="pk-b" aria-hidden="true" focusable="false"><rect pathLength="1"></rect><rect class="m" pathLength="1"></rect></svg>';

function renderCalendar() {
    const y = state.calMonth.getFullYear(), m = state.calMonth.getMonth();
    $('#cal-t').textContent = state.calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const first = firstBookableDate(), last = lastBookableDate();
    const firstMonth = new Date(first + 'T00:00'), lastMonth = new Date(last + 'T00:00');
    $('#cal-p').disabled = y * 12 + m <= firstMonth.getFullYear() * 12 + firstMonth.getMonth();
    $('#cal-n').disabled = y * 12 + m >= lastMonth.getFullYear() * 12 + lastMonth.getMonth();

    const key = state.selStudio + '|' + y + '-' + m;
    const closed = isClosed(STUDIOS[state.selStudio]);
    if (calKey === key && $('#cal .cd')) {   // same month: only move the selection
        $$('#cal .cd').forEach(b => {
            const on = b.dataset.d === state.selDate;
            b.classList.toggle('sel', on);
            b.classList.remove('draw');
            b.querySelector('.pk-b')?.remove();   // the red glow outline belongs to the selected day only
            if (on) {
                b.insertAdjacentHTML('afterbegin', CAL_BORDER);
                if (lastDay !== null && lastDay !== state.selDate)
                    b.classList.add('draw');
            }
            b.setAttribute('aria-pressed', on);
        });
        lastDay = state.selDate;
        return;
    }
    calKey = key;
    const firstWeekday = new Date(y, m, 1).getDay(), daysInMonth = new Date(y, m + 1, 0).getDate();
    const todayDs = manilaDay(0);
    let html = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<small class="mut">${d}</small>`).join('')
        + '<span></span>'.repeat(firstWeekday);
    for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${y}-${pad(m + 1)}-${pad(d)}`;
        const n = takenSlots(state.selStudio, ds).size;
        const cls = [dayIsFull(state.selStudio, ds) ? 'full' : n ? 'part' : '', ds === state.selDate ? 'sel' : '', ds === todayDs ? 'today' : ''].join(' ').trim();
        const isSel = ds === state.selDate;
        const draw = isSel && lastDay !== null && lastDay !== state.selDate ? ' draw' : '';
        const border = isSel ? CAL_BORDER : '';
        html += `<button type="button" class="cd ${cls}${draw}" data-d="${ds}" aria-pressed="${isSel}"${ds === todayDs ? ' aria-current="date"' : ''} aria-label="${esc(longDate(ds))}${n ? ', ' + n + ' hours taken' : ''}" ${ds < first || ds > last || closed ? 'disabled' : ''}>${border}${d}<i>${n ? n + 'h' : ''}</i></button>`;
    }
    $('#cal').innerHTML = html;
    lastDay = state.selDate;
    fx('#cal');
}

function renderHours() {
    const room = STUDIOS[state.selStudio], roomClosed = isClosed(room);
    const taken = takenSlots(state.selStudio, state.selDate);
    const isTaken = i => roomClosed || taken.has(i) || isPastSlot(state.selDate, i);
    const free = SLOTS.filter((_, i) => !isTaken(i)).length;
    const held = roomClosed ? new Set() : heldSlots(state.selStudio, state.selDate);   // taken only because someone is filling in a booking for it
    const heldNow = SLOTS.filter((_, i) => held.has(i) && !isPastSlot(state.selDate, i)).length;
    $('#cal-date').textContent = shortDayDate(state.selDate);
    const freeEl = $('#cal-free');
    freeEl.textContent = roomClosed ? 'Closed' : `${free} free${heldNow ? ` \u00b7 ${heldNow} held` : ''}`;
    freeEl.classList.toggle('none', roomClosed || free === 0);
    const st = i => ` fx fx-pre" style="--d:${i * 18}ms`;
    $('#hours').innerHTML = SLOTS.map((t, i) => !roomClosed && !taken.has(i) && isPastSlot(state.selDate, i)
        ? `<span class="hr taken past${st(i)}" tabindex="0" data-tip="This time has already passed." data-tip-kind="mute">${esc(hourLabel(t))}<span class="sr">, time has passed</span></span>`
        : !roomClosed && held.has(i)
        ? `<span class="hr taken held${st(i)}" tabindex="0" data-tip="Held: someone is booking this time right now. It may open up again in a few minutes." data-tip-kind="warn">${esc(hourLabel(t))}<span class="sr">, held by someone else right now</span></span>`
        : isTaken(i)
        ? `<span class="hr taken${st(i)}" tabindex="0" data-tip="This time is already booked." data-tip-kind="mute">${esc(hourLabel(t))}<span class="sr">, taken</span></span>`
        : `<button type="button" class="hr free${st(i)}" data-h="${i}" aria-pressed="false">${esc(hourLabel(t))}</button>`).join('');
    requestAnimationFrame(() => $$('#hours .hr').forEach(el => el.classList.remove('fx-pre')));
}

/* summary, Book button, phone bar: they follow the room, the day and the chosen start time */
function updateBook(pop) {
    const room = STUDIOS[state.selStudio], closed = isClosed(room), has = selHour !== null;
    $$('#hours button.hr').forEach(el => {
        const on = +el.dataset.h === selHour;
        el.classList.toggle('sel', on);
        el.setAttribute('aria-pressed', on);
    });
    $('#p-name').textContent = `Studio ${room.id}`;
    $('#p-rate').innerHTML = `${esc(peso(room.rate))} <span>per hour</span>`;
    $('#p-closed').hidden = !closed;
    $('#p-open').hidden = closed;
    $('#p-time').hidden = closed;
    $('#bk-cta').hidden = closed;
    $('#sum').classList.toggle('on', has);
    if (has) {
        $('#sum-t').textContent = `${shortDayDate(state.selDate)} · ${hourLabel(SLOTS[selHour])}`;
        $('#sum-p').textContent = peso(room.rate);
    }
    const label = has ? `Book ${hourLabel(SLOTS[selHour])}` : 'Book now';
    $('#bk-now').innerHTML = has ? `${esc(label)} &rarr;` : 'Book now &rarr;';
    $('#bk-now').disabled = closed;
    $('#bk-now-m').textContent = label;
    $('#bk-now-m').disabled = closed;
    $('#sb-studio').textContent = `Studio ${room.id}`;
    $('#sb-sub').textContent = `${peso(room.rate)} per hour · ${longDate(state.selDate)}${has ? ' · ' + hourLabel(SLOTS[selHour]) : ''}`;
    const btn = $('#bk-now');
    if (pop && has && !reducedMotion() && btn.animate)
        btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.025)' }, { transform: 'scale(1)' }], { duration: 280, easing: BK_OUT });
}

function renderBook() {
    if (state.selDate < firstBookableDate())
        state.selDate = firstBookableDate();   // the page was left open past closing time
    renderRooms();
    renderGallery();
    renderCalendar();
    renderQuick();
    renderHours();
    updateBook();
}

/* Load the month's taken hours from the database, then draw everything. */
export async function refreshBook() {
    calKey = '';   // the busy hours may have changed: draw the month again
    const y = state.calMonth.getFullYear(), m = state.calMonth.getMonth();
    await loadBusy(state.selStudio, `${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`);
    renderBook();
}

/* Quietly re-read the taken hours (page open for a while, or a day was just opened) and redraw only when
   something changed, so the picker never shows an hour as free after someone else took it. */
export async function syncBusy() {
    const y = state.calMonth.getFullYear(), m = state.calMonth.getMonth(), si = state.selStudio;
    const prefix = STUDIOS[si].dbId + '|' + y + '-' + pad(m + 1);
    const sig = () => Object.keys(BUSY).filter(k => k.startsWith(prefix)).sort().map(k => k + ':' + [...BUSY[k]].sort((a, b) => a - b)).join(';');
    const before = sig();
    const ok = await loadBusy(si, `${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`);
    if (ok === false || si !== state.selStudio || sig() === before)
        return;
    const lost = selHour !== null && (takenSlots(si, state.selDate).has(selHour) || isPastSlot(state.selDate, selHour)) ? selHour : null;
    calKey = '';
    renderBook();
    if (lost !== null) {   // the chosen start time was just taken or held: say so and move to the next free one
        const wasHeld = heldSlots(si, state.selDate).has(lost);
        const n = moveSelection(lost);
        toast(`${hourLabel(SLOTS[lost])} ${wasHeld ? 'is now being held by someone else' : 'was just booked'}.${n >= 0 ? ` We selected ${hourLabel(SLOTS[n])} instead.` : ''}`);
    }
}

/* Move the chosen start time to the next free hour after `from` (or the first free one when none is left after it).
   Returns the new index, or -1 when the day has no free hour (the choice is then cleared). */
export function moveSelection(from = selHour) {
    const si = state.selStudio, d = state.selDate, taken = takenSlots(si, d);
    const free = i => !taken.has(i) && !isPastSlot(d, i);
    let n = SLOTS.findIndex((_, i) => i > (from == null ? -1 : from) && free(i));
    if (n < 0)
        n = SLOTS.findIndex((_, i) => free(i));
    selHour = n < 0 ? null : n;
    updateBook(true);
    return n;
}

export function initBookTab() {
    $('#c-book').addEventListener('click', async e => {
        const t = e.target;
        let el;
        if ((el = t.closest('[data-room]'))) {
            const i = +el.dataset.room;
            if (i === state.selStudio) return;
            const wasOpen = $('#p-time').classList.contains('open');
            state.selStudio = i;
            selHour = null;
            closeDay(false);
            await refreshBook();
            // was on the time picker: bring the calendar back into view
            if (wasOpen) requestAnimationFrame(() => glideTo('.s-day', 0));
            return;
        }
        if ((el = t.closest('[data-photo]'))) return setPhoto(+el.dataset.photo);
        if (t.closest('#prev')) return setPhoto(photoIdx - 1);
        if (t.closest('#next')) return setPhoto(photoIdx + 1);
        if (t.closest('#big')) return openGallery();
        if ((el = t.closest('[data-quick]'))) return pickQuick(el.dataset.quick);
        if ((el = t.closest('.cd'))) {
            if (isBlocked()) return toast(blockMessage());
            state.selDate = el.dataset.d;
            selHour = null;
            renderBook();
            syncBusy();   // the hours may have changed since the month was loaded
            return openDay();
        }
        if ((el = t.closest('button.hr'))) {
            selHour = selHour === +el.dataset.h ? null : +el.dataset.h;
            return updateBook(true);
        }
        if (t.closest('#chg-day')) {
            selHour = null;
            updateBook();
            return closeDay();
        }
        if (t.closest('#cal-p') || t.closest('#cal-n')) {
            state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + (t.closest('#cal-p') ? -1 : 1), 1);
            return refreshBook();
        }
        if (t.closest('#bk-now, #bk-now-m')) return bookNow();
    });
    // swipe on the main photo
    let x0 = null;
    const stage = $('#stage');
    stage.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    stage.addEventListener('touchend', e => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0;
        x0 = null;
        if (Math.abs(dx) > 40) setPhoto(photoIdx + (dx < 0 ? 1 : -1));
    }, { passive: true });
}

/* ---- success pop-up: stays open until the customer presses Done (no timer) ---- */
export const okDlg = $('#okdlg');