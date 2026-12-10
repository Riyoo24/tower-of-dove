/* =====================================================================
   customer/myRentals.js - "My rental" tab
   Grouped rental orders, centered details receipt, cancel and guest lookup.
   ===================================================================== */

import { state } from './state.js';
import { sb } from '../config/supabaseClient.js';
import { BK_STATUS, RN_STATUS, loadMyBookings, loadMyRentals } from './data.js';
import { PHOTO_BUCKET } from '../shared/inspectionPhoto.js';
import { normRef, notFound, startsAt } from './myBookings.js';
import { fmtDT } from './rent.js';
import { okDlg } from './book.js';
import { returnCountdownHtml, startReturnCountdown } from './returnCountdown.js';
import { rentalNoShowSentence, rentalReleaseNote, runningLateRental, clock as releaseClock } from './noShow.js';
import { loadDamageBlock, onPayDamage } from './damageBlock.js';
import { awaitingStudio, offersFor, openSwapChoice } from './swapChoice.js';
import { closeActionMenu, openActionMenu } from '../shared/actionMenu.js';
import { emptyState } from '../shared/emptyState.js';
import { askConfirm, dlg, showDialog, showIdViewer, showSuccess, tableNotes, whyRejected } from './ui.js';
import { ARROW, chip, currentTab, dateParts, dateTile, drawTabs, focusTab, moreButton, pill, wireTabs } from './myCards.js';
import { gcashQrUrl } from '../shared/catalog.js';
import { gcashProofHtml, initGcashProof, uploadGcashProof } from '../shared/gcashProof.js';
import { applyChecks, check, liveCheck } from '../shared/fieldCheck.js';
import { btnBusy, btnReset, btnSuccess } from '../shared/btnState.js';
import { BOOKINGS } from '../shared/availability.js';
import { forgetGuestBookings, guestBookings, rememberGuestBooking } from '../shared/guestStore.js';
import { getUser, isMember } from '../shared/session.js';
import { $, SLOTS, badge, esc, manilaParts, peso, shortDate, sum, toast } from '../shared/utils.js';

/* ============================ 5. MY RENTAL ============================ */

/* Signed in: show the account tables.
   Guest: the bookings saved on this device are shown the same way. While one is open (Pending, Confirmed, In progress)
   the "Find your booking" form is hidden; "Find another booking" brings it back.
   My rental works on its own: a guest sees their rentals (equipment added to their bookings) once they have some,
   and the "Find your rental" form until then.
   loaded = false until the saved bookings were read from the database; rentalsLoaded = false until their rentals were. */
const OPEN_STATUS = ['Pending', 'Confirmed', 'Active'];

let rentalsKnown = false;   // true once the rentals were loaded; later calls that only touch the bookings keep My rental as it is

let findOpen = false;   // the guest asked for the form again ("Find another booking")

export function applyAccessMode(loaded = false, rentalsLoaded = false) {
    if (rentalsLoaded)
        rentalsKnown = true;
    const member = !!getUser();
    const saved = member ? [] : (loaded ? BOOKINGS.filter(b => b.mine) : guestBookings());
    const open = loaded ? saved.some(b => OPEN_STATUS.includes(b.status)) : saved.length > 0;
    const showList = member || saved.length > 0;
    $('#bk-member').hidden = !showList;
    $('#bk-tabs').hidden = !showList;
    $('#bk-gbar').hidden = member || !saved.length;
    $('#bk-guest').hidden = member || (open && !findOpen);

    // My rental: a guest with saved bookings waits for the rentals to load before choosing between the list and the form
    const pending = !member && saved.length > 0 && !rentalsKnown;
    const hasRentals = member || (rentalsKnown && state.RENTALS.length > 0);
    $('#rt-member').hidden = pending || !hasRentals;
    $('#rt-tabs').hidden = pending || !hasRentals;
    $('#rt-guest').hidden = member || pending || hasRentals;
}

/* The two links above a guest's saved bookings. */
let findDlg = null;   // the window that holds the "Find your booking" card while a guest looks up another booking

/* "Find another booking" opens the lookup card in a window (Close, Esc or a click outside closes it again).
   The card is moved into the window and back, so its form keeps working. */
function openFindWindow() {
    const card = $('#bk-guest'), home = card.parentElement;
    if (!findDlg) {
        findDlg = document.createElement('dialog');
        findDlg.className = 'lk-dlg';
        findDlg.setAttribute('aria-label', 'Find another booking');
        findDlg.innerHTML = '<div class="lk-dlg-in"><button type="button" class="lk-dlg-x" aria-label="Close"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
        document.body.appendChild(findDlg);
        findDlg.addEventListener('click', e => {
            if (e.target === findDlg || e.target.closest('.lk-dlg-x'))
                closeFindWindow();
        });
        findDlg.addEventListener('cancel', e => {   // Esc: play the closing animation first
            e.preventDefault();
            closeFindWindow();
        });
        findDlg.addEventListener('close', () => {
            home.prepend(card);   // back where it was
            home.classList.remove('is-away');
            findDlg.classList.remove('closing');
            findOpen = false;
            applyAccessMode(true);
        });
    }
    findOpen = true;
    findDlg.querySelector('.lk-dlg-in').appendChild(card);
    home.classList.add('is-away');   // hides the "How it works" panel behind the window
    applyAccessMode(true);   // shows the card
    findDlg.showModal();
    $('#gb-ref').focus();
}

/* fade and shrink out, then close (straight away when the person prefers less motion) */
function closeFindWindow() {
    if (!findDlg || !findDlg.open || findDlg.classList.contains('closing'))
        return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        return findDlg.close();
    findDlg.classList.add('closing');
    findDlg.addEventListener('animationend', () => findDlg.close(), { once: true });
}

export function initGuestDevice() {
    $('#bk-gfind').addEventListener('click', openFindWindow);
    $('#bk-gforget').addEventListener('click', async () => {
        const ok = await askConfirm({
            title: 'Remove bookings from this device?',
            message: 'They stay in our system and the studio still expects you. You can bring them back any time with the reference code and phone number. Use this on a shared device.',
            ok: 'Remove from this device',
            cancel: 'Keep them'
        });
        if (!ok)
            return;
        forgetGuestBookings(guestBookings().map(b => b.ref));
        findOpen = false;
        await loadMyBookings();
        await loadMyRentals();
        toast('Removed from this device.');
    });
}

/* Phone as typed: digits only (spaces and dashes are dropped). */
const phoneDigits = el => String(el.value).replace(/\D/g, '');

const PHONE_HINT = 'Enter the mobile number you used: 11 digits starting with 09 (e.g. 0917 123 4567).';

export function initRentalLookup() {
    $('#gr-form').addEventListener('submit', async e => {
        e.preventDefault();
        const ref = normRef($('#gr-ref').value), phone = phoneDigits($('#gr-ph')), box = $('#gr-res');
        box.hidden = false;
        if (!/^09\d{9}$/.test(phone)) {
            box.innerHTML = `<p class="mut">${PHONE_HINT}</p>`;
            return;
        }
        const { data: list, error } = await sb.rpc('lookup_rental', { p_ref: ref, p_phone: phone });
        if (error || !list || !list.length) {
            box.innerHTML = notFound(ref, 'rental');
            return;
        }
        // one row per rental order, with all of its items listed in that row
        const orders = [];
        list.forEach(r => {
            let o = orders.find(x => x.rental_ref === r.rental_ref);
            if (!o) {
                o = {
                    rental_ref: r.rental_ref,
                    rental_type: r.rental_type,
                    status: r.status,
                    return_by: r.return_by,
                    rejected_reason: r.rejected_reason,
                    items: []
                };
                orders.push(o);
            }
            o.items.push(`${esc(r.equipment)} x${r.quantity}`);
        });
        box.innerHTML = `<div class="tw" style="margin-top:8px">${tableNotes(['Reference', 'Items', 'Rent type', 'Return by', 'Status'],
            orders.map(order => ({
                cells: [
                    `<span class="ref-static">${esc(order.rental_ref)}</span>`,
                    `<span class="itm">${order.items.join('<br>')}</span>`,
                    order.rental_type === 'Add-on' ? '<span class="b addon">Add-on</span>' : '<span class="b out">Outside</span>',
                    order.return_by ? shortDate(manilaParts(order.return_by).date) : '',
                    badge(RN_STATUS[order.status] || order.status)
                ],
                note: whyRejected(order.status, order.rejected_reason)
            })))}</div>`;
    });
}

const timeAt = ts => {
    const p = manilaParts(new Date(ts)), h = p.hour % 12 || 12;
    return `${h}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
};

/* A guest's booking looked up by reference code + the phone number used when booking (QA fix B-01:
   the reference alone is guessable, so the database requires the phone too). */
export function initBookingLookup() {
    $('#gb-form').addEventListener('submit', async e => {
        e.preventDefault();
        const ref = normRef($('#gb-ref').value), phone = phoneDigits($('#gb-ph')), box = $('#gb-res');
        box.hidden = false;
        if (!/^09\d{9}$/.test(phone)) {
            box.innerHTML = `<p class="mut">${PHONE_HINT}</p>`;
            return;
        }
        const { data, error } = await sb.rpc('lookup_booking', { p_ref: ref, p_phone: phone });
        if (error || !data) {
            box.innerHTML = '<p class="mut">No booking found for that reference and phone number. Check your confirmation receipt, or email the studio.</p>';
            return;
        }
        // found: keep it on this device, so My bookings shows it from now on instead of the form
        if (data.start_at && data.end_at) {
            const a = manilaParts(data.start_at), z = manilaParts(data.end_at);
            rememberGuestBooking({
                phone,
                ref: data.booking_ref,
                studio: String(data.studio || '').replace(/^Studio\s*/i, ''),
                date: a.date,
                start: SLOTS[a.hour - 10],
                hours: z.hour - a.hour
            });
            closeFindWindow();
            findOpen = false;
            box.hidden = true;
            await loadMyBookings();
            await loadMyRentals();
            toast('Booking saved on this device.');
            return;
        }
        const addons = data.addons || [];
        box.innerHTML = `<div class="tw" style="margin-top:8px">${tableNotes(['Reference', 'Studio', 'Date & time', 'Status', 'Add-ons'],
            [{
                cells: [
                    `<span class="ref-static">${esc(data.booking_ref)}</span>`,
                    esc(data.studio),
                    data.start_at ? `${shortDate(manilaParts(data.start_at).date)} · ${timeAt(data.start_at)} to ${timeAt(data.end_at)}` : '',
                    badge(BK_STATUS[data.status] || data.status),
                    addons.length ? `<span class="itm">${addons.map(x => `${esc(x.equipment)} x${x.quantity}`).join('<br>')}</span>` : '—'
                ],
                note: whyRejected(data.status, data.rejected_reason)
            }])}
            <p class="mut" style="margin:8px 0 0">${data.balance_due > 0
                ? `Balance to pay at the studio: <b>${peso(data.balance_due)}</b>`
                : 'Nothing left to pay at the studio.'}</p></div>`;
    });
}

/* A rental can be cancelled until 24 hours before pick-up (outside) or before the booked session (add-on). */
const rentalStart = r => {
    if (r.type === 'out')
        return r.pickup ? new Date(r.pickup) : null;
    const b = BOOKINGS.find(x => x.ref === r.ref);
    return b ? startsAt(b) : null;
};

const rentalLocked = r => {
    const d = rentalStart(r);
    return !!d && d - Date.now() < 24 * 60 * 60 * 1000;
};

const rentalCutoffMsg = r => `Changes and cancellations close 24 hours before ${r.type === 'out' ? 'pick-up' : 'your session'}.`;

/* One rental order = every item that shares the same rental reference. */
export function rentalOrders() {
    const map = new Map();
    state.RENTALS.forEach(r => {
        if (!map.has(r.rentalRef)) {
            map.set(r.rentalRef, {
                rentalRef: r.rentalRef,
                ref: r.ref,
                type: r.type,
                status: r.status,
                rawStatus: r.rawStatus,
                when: r.when,
                ret: r.ret,
                reason: r.reason,
                handled_by: '',
                lines: []
            });
        }
        const order = map.get(r.rentalRef);
        if (!order.handled_by && r.handled_by)
            order.handled_by = r.handled_by;   // the staff member who handled the order (shown on the receipt)
        order.lines.push(r);
    });
    const now = Date.now();
    // an order that is in use but past its return time shows as Overdue instead of In Use
    map.forEach(o => {
        if (o.rawStatus === 'Active' && o.lines.some(l => !l.returnedAt && l.due && now > new Date(l.due).getTime()))
            o.status = 'Overdue';
    });
    return [...map.values()];
}

/* "3 items: Electric guitar x2, Guitar amplifier x1" (long orders end with "+2 more") */
function itemSummary(lines, all) {
    const count = sum(lines.map(l => l.qty));
    const names = lines.map(l => `${esc(l.item)} x${l.qty}`);
    const shown = all ? names.join(', ') : names.slice(0, 2).join(', ') + (names.length > 2 ? `, +${names.length - 2} more` : '');
    return `<b>${count} item${count === 1 ? '' : 's'}</b>: ${shown}`;
}

/* One "Actions" button per rental order (My rental and the add-on lines under a booking); the menu lists what applies to that order. */
const rentalMenuBtn = ref => `<button type="button" class="btn sm line menu-btn" data-rmenu="${esc(ref)}" aria-haspopup="menu" aria-expanded="false">Actions <span aria-hidden="true">&#9662;</span></button>`;

function rentalMenuItems(o) {
    const items = [{ act: 'details', label: 'Details' }];
    if (o.type === 'out' && damageOwed(o.rentalRef) > 0)
        items.unshift({ act: 'paydamage', label: `Pay damage fee (${peso(damageOwed(o.rentalRef))})` });
    if (o.type === 'out' && lateOwed(o.rentalRef) > 0)
        items.unshift({ act: 'paylate', label: `Pay late fee (${peso(lateOwed(o.rentalRef))})` });
    if (o.type === 'out')
        items.push({ act: 'viewid', label: 'View ID' });
    const offer = offersFor(o.rentalRef)[0];
    if (offer)
        items.unshift({ act: 'choose', label: 'Choose replacement item' });   // staff offered other items instead of the one booked
    if (isMember() && ['Pending', 'Approved'].includes(o.rawStatus))   // guests cancel through the studio
        items.push({ act: 'cancel', label: o.type === 'out' ? 'Cancel rental' : 'Cancel add-on', danger: true });
    return items;
}

/* The add-on equipment of a booking is managed from that booking's "..." menu (no button of its own on the add-on line). */
export function addonMenuItems(bookingRef) {
    const items = [];
    rentalOrders().filter(o => o.type === 'addon' && o.ref === bookingRef).forEach(o => {
        const name = o.lines.map(l => l.item).join(', ');
        if (offersFor(o.rentalRef)[0])
            items.push({ act: `rental:choose:${o.rentalRef}`, label: `Choose replacement for ${name}` });
        if (isMember() && ['Pending', 'Approved'].includes(o.rawStatus))   // guests change add-ons through the studio
            items.push({ act: `rental:cancel:${o.rentalRef}`, label: `Cancel add-on: ${name}`, danger: true });
    });
    return items;
}

export function runRentalAction(action, rentalRef) {
    if (action === 'details')
        return showRentalDetails(rentalRef);
    if (action === 'viewid')
        return viewRentalId(rentalRef);
    if (action === 'paydamage')
        return startDamagePay(rentalRef);
    if (action === 'paylate')
        return startLatePay(rentalRef);
    if (action === 'choose')
        return openSwapChoice((offersFor(rentalRef)[0] || {}).id);
    startCancelRental(rentalRef);
}

/* ---- Damage fees (money the customer owes after a return; supabase/58_damage_charges.sql) ---- */
export const damageOf = ref => state.DAMAGE[ref] || [];
const damageSum = (ref, statuses) => sum(damageOf(ref).filter(d => statuses.includes(d.status)).map(d => d.amount));
export const damageOwed = ref => damageSum(ref, ['Unpaid']);          // still to pay (nothing sent yet)
export const damageWaiting = ref => damageSum(ref, ['Pending']);              // GCash sent, staff are checking it
export const damageTotal = ref => sum(damageOf(ref).map(d => d.amount));
/* Late fee left unpaid at the return ("Not now"): lines still owed / waiting for staff to check the GCash payment (83_late_fee_collection.sql) */
const lateLinesOf = ref => state.RENTALS.filter(l => l.rentalRef === ref && l.lateDeferred && !l.latePaid && l.late > 0);
export const lateOwed = ref => sum(lateLinesOf(ref).filter(l => !l.latePendingRef).map(l => l.late));   // nothing sent yet
export const lateWaiting = ref => sum(lateLinesOf(ref).filter(l => l.latePendingRef).map(l => l.late));   // GCash sent, staff are checking it
/* the status badge of a rental: once the customer declined the replacement items, the studio is the one to act */
const statusBadge = o => ['Pending', 'Approved'].includes(o.rawStatus) && awaitingStudio(o.rentalRef) && !offersFor(o.rentalRef).length
    ? '<span class="b pending" title="You said none of the replacement items suit you. The studio will contact you.">Studio will contact you</span>'
    : badge(o.status);

/* a rental waiting for the customer to choose a replacement item */
const swapChip = ref => offersFor(ref).length ? ' <span class="b balancedue" title="Open Actions > Choose replacement item">Choose a replacement</span>' : '';

const rentalPickup = o => new Date((o.lines[0] && o.lines[0].pickup) || 0).getTime() || 0;
const orderTotal = o => sum(o.lines.map(l => (l.unit || 0) * l.qty));

/* The add-on equipment orders of one booking, as lines inside that booking's card in My bookings.
   Cancelled and rejected ones stay in the list (struck through) so the customer sees why the total changed.
   plain = for a past booking: just the item and price, no status and no buttons. */
export function addonCards(bookingRef, plain = false) {
    const list = rentalOrders().filter(o => o.type === 'addon' && o.ref === bookingRef);
    if (!list.length)
        return '';
    return `<div class="mc-addons">${list.map(o => {
        const closed = ['Cancelled', 'Rejected'].includes(o.rawStatus);
        return `<div class="mc-addon${closed ? ' strike' : ''}">
            <span class="b addon">Add-on</span>
            <span class="mc-addon-t">${itemSummary(o.lines, true)} <span class="mut">(${peso(orderTotal(o))})</span></span>
            ${plain ? '' : `<span class="mc-addon-end">${statusBadge(o)}${swapChip(o.rentalRef)}</span>`}
        </div>`;
    }).join('')}</div>`;
}

/* ---- My rental (card layout) ---- */

/* The tab the customer picked (null = the first tab that has rentals in it). */
let rnTab = null;

const RN_TONE = { 'In Use': 'live', Overdue: 'bad', Pending: 'warn', Approved: 'ok', Returned: 'ok', Rejected: 'bad', Cancelled: 'mute' };

const clockOf = ts => new Date(ts).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });

const feeOwed = ref => lateOwed(ref) + damageOwed(ref);
const feeWaiting = ref => lateWaiting(ref) + damageWaiting(ref);

/* The status pill of a rental order. A returned rental with a fee still to pay shows the fee instead of "Returned". */
function rentalPill(o) {
    if (o.rawStatus === 'Returned') {
        if (lateOwed(o.rentalRef) > 0 && damageOwed(o.rentalRef) > 0)
            return pill('Fees due', 'warn');
        if (lateOwed(o.rentalRef) > 0)
            return pill('Late fee due', 'warn');
        if (damageOwed(o.rentalRef) > 0)
            return pill('Damage fee due', 'warn');
        if (feeWaiting(o.rentalRef) > 0)
            return pill('Fee being checked', 'warn');
    }
    if (['Pending', 'Approved'].includes(o.rawStatus) && awaitingStudio(o.rentalRef) && !offersFor(o.rentalRef).length)
        return pill('Studio will contact you', 'warn');
    return pill(o.status, RN_TONE[o.status] || 'mute');
}

/* what the customer pays for the order, in one short line */
function rentalTotalText(o) {
    if (o.rawStatus === 'Rejected')
        return 'Not charged';
    if (o.rawStatus === 'Cancelled')
        return (o.lines[0].down || 0) > 0 ? 'Payment kept (non-refundable)' : 'Not charged';
    const costs = calculateRentalCosts(o), fee = (o.type === 'out' ? costs.lateFee : 0) + damageTotal(o.rentalRef);
    return peso(costs.totalPrice) + (fee > 0 ? ` + ${peso(fee)} fee` : '');
}

/* "10:00 AM" when the rental starts and ends on the same day, otherwise the full date and time */
function pickReturn(o) {
    const first = o.lines[0];
    if (o.type !== 'out' || !first.pickup || !first.returnAt)
        return { pick: o.when, ret: o.ret };
    const same = new Date(first.pickup).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) === new Date(first.returnAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    return { pick: same ? clockOf(first.pickup) : o.when, ret: same ? clockOf(first.returnAt) : o.ret };
}

/* The red Cancel button of a rental row (same as a booking's): shown while the rental is Pending or Approved, locked inside the 24-hour cut-off. */
function cancelRentalBtn(o) {
    if (!isMember() || !['Pending', 'Approved'].includes(o.rawStatus))
        return '';
    const locked = rentalLocked(o.lines[0]);
    return `<button type="button" class="mc-ghost mc-danger${locked ? ' is-locked' : ''}" data-ract="cancel" data-ref="${esc(o.rentalRef)}"${locked ? ` aria-disabled="true" title="${esc(rentalCutoffMsg(o.lines[0]))}"` : ''}>Cancel</button>`;
}

function rentalRow(o) {
    const first = o.lines[0], when = pickReturn(o);
    const notes = [whyRejected(o.status, o.reason)];
    if (o.rawStatus === 'Returned' && lateOwed(o.rentalRef) + damageOwed(o.rentalRef) > 0)
        notes.push('Pay the fee from the actions menu, or from the notice at the top of this page.');
    else if (o.rawStatus === 'Returned' && feeWaiting(o.rentalRef) > 0)
        notes.push('Your fee payment was sent. Staff are checking it.');
    notes.push(rentalReleaseNote(o));   // "Arrive by ... Slot released at ..." / "Cancelled: no-show" (111_rental_no_show.sql; empty without it)
    const cleaned = notes.filter(Boolean);
    return `<article class="mc-row${['Cancelled', 'Rejected'].includes(o.rawStatus) ? ' dim' : ''}">
        ${dateTile(dateParts(first.pickup || o.when))}
        <div class="mc-main">
            <div class="mc-title">${itemSummary(o.lines)}</div>
            <div class="mc-meta">Pick-up ${esc(when.pick)} &middot; Return ${esc(when.ret)} &middot; <span class="ref-static">${esc(o.ref)}</span>${o.type === 'addon' ? ' <span class="b addon">Add-on</span>' : ''}</div>
            ${cleaned.length ? `<div class="mc-note">${cleaned.join('<br>')}</div>` : ''}
        </div>
        <div class="mc-state">${rentalPill(o)}${swapChip(o.rentalRef)}<span class="mc-pay">${esc(rentalTotalText(o))}</span></div>
        <div class="mc-acts"><button type="button" class="mc-ghost" data-ract="details" data-ref="${esc(o.rentalRef)}">Details</button>${cancelRentalBtn(o)}${moreButton('data-rmenu', o.rentalRef)}</div>
    </article>`;
}

/* The big card for the rental that is in use: what is out, the live return countdown and how far through the rental it is. */
function inUseCard(o) {
    const costs = calculateRentalCosts(o), first = o.lines[0];
    const startMs = Date.parse(first.issuedAt || first.pickup), endMs = Date.parse(first.returnAt || first.due);
    const now = Date.now();
    const pct = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? Math.min(1, Math.max(0, (now - startMs) / (endMs - startMs))) : null;
    const countdown = returnCountdownHtml(o);
    const manilaHour = new Date(now + 8 * 3600e3).getUTCHours(), closedNow = manilaHour >= 22 || manilaHour < 10;   // studio closed 10 PM - 10 AM
    const photos = o.lines.filter(l => l.beforePhotoPath);
    return `<section class="mc-hero" aria-label="Gear in use">
        <div class="mc-hero-l col">
            <div class="mc-kicker">IN USE NOW &middot; ${esc(o.ref)}</div>
            <div class="mc-big">${o.lines.map(l => esc(l.item)).join(' + ')}</div>
            <div class="mc-lines">${o.lines.map(l => `<div><span>${l.qty} x ${esc(l.item)}</span><span class="mc-dim">${peso(costs.priceOfLine(l))}</span></div>`).join('')}</div>
            <div class="mc-chips">${rentalPill(o)}${first.issuedAt || first.pickup ? chip(`Picked up ${esc(fmtDT(first.issuedAt || first.pickup))}`) : ''}</div>
        </div>
        <div class="mc-hero-r">
            <div>
                <div class="mc-window"><span>Return by ${esc(pickReturn(o).ret)}</span></div>
                <div class="mc-count">${countdown || pill(o.status, RN_TONE[o.status] || 'mute')}</div>
                ${pct === null ? '' : `<div class="mc-bar${now > endMs ? ' is-late' : ''}" data-from="${startMs}" data-to="${endMs}" aria-hidden="true"><i style="width:${pct * 100}%"></i></div>`}
                <div class="mc-hint">${closedNow && now > Date.parse(first.due) ? 'Studio closed. Return from 10:00 AM. Late fees keep adding hourly.' : 'Late returns are charged a fee per extra hour.'}</div>
            </div>
            <div class="mc-btns">
                <button type="button" class="mc-ghost" data-ract="details" data-ref="${esc(o.rentalRef)}">Details</button>
                ${photos.length ? `<button type="button" class="mc-ghost" data-ract="before" data-ref="${esc(o.rentalRef)}">${photos.length > 1 ? 'View before photos' : 'View before photo'}</button>` : ''}
                ${moreButton('data-rmenu', o.rentalRef)}
            </div>
        </div>
    </section>`;
}

/* The notice at the top (whichever tab is open): one row per rental with a late fee or damage fee still to pay. */
function feeAlerts(outside) {
    const owing = outside.filter(o => feeOwed(o.rentalRef) > 0);
    if (!owing.length)
        return '';
    const blocked = state.BLOCK && state.BLOCK.blocked;
    return owing.map(o => {
        const late = lateOwed(o.rentalRef), dmg = damageOwed(o.rentalRef);
        const what = late && dmg ? `A late fee of ${peso(late)} and a damage fee of ${peso(dmg)} are`
            : late ? `A late fee of ${peso(late)} is` : `A damage fee of ${peso(dmg)} is`;
        const detail = late && !dmg ? `Rental ${esc(o.ref)} was returned after its return time.` : `Rental ${esc(o.ref)} has a fee from its return.`;
        return `<div class="mc-alert" role="alert">
            <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>
            <div class="mc-alert-t"><b>${what} waiting for payment.</b><div>${detail}${blocked ? ' New bookings and rentals are paused until it is paid.' : ''}</div></div>
            <div class="mc-alert-btns">
                ${late ? `<button type="button" class="mc-warnbtn" data-ract="paylate" data-ref="${esc(o.rentalRef)}">Pay late fee</button>` : ''}
                ${dmg ? `<button type="button" class="mc-warnbtn" data-ract="paydamage" data-ref="${esc(o.rentalRef)}">Pay damage fee</button>` : ''}
            </div>
        </div>`;
    }).join('');
}

function rentalsSide(orders) {
    const outside = orders.filter(o => o.type === 'out');
    const owed = sum(outside.map(o => feeOwed(o.rentalRef))), waiting = sum(outside.map(o => feeWaiting(o.rentalRef)));
    const refs = outside.filter(o => feeOwed(o.rentalRef) > 0).map(o => esc(o.ref));
    return `<aside class="mc-side">
        <div class="mc-card">
            <h3 class="mc-h3">Rental checklist</h3>
            <ul class="mc-steps">
                <li><b>1</b><span>Bring the valid ID you sent with the rental.</span></li>
                <li><b>2</b><span>Staff take before photos at pick-up. You can view them here.</span></li>
                <li><b>3</b><span>Return on time to avoid late fees.</span></li>
                <li><b>4</b><span>Cancel up to 24 hours before pick-up. The gear is released. Payments are not refunded if a rental is cancelled.</span></li>
            </ul>
        </div>
        <div class="mc-card">
            <div class="mc-kicker">FEES TO PAY</div>
            <div class="mc-amount">${peso(owed)}</div>
            <p class="mc-hint lg">${owed > 0 ? `On ${refs.join(', ')}.` : 'You have no fees to pay.'}${waiting > 0 ? ` ${peso(waiting)} more is being checked by staff.` : ''}</p>
        </div>
        <a class="mc-cta" href="#rent">Rent more gear ${ARROW}</a>
    </aside>`;
}

/* My rental: outside rentals, in the tabs In use (overdue first) > Upcoming (next pick-up first) > Past and closed (newest first;
   returned rentals with a fee still to pay come first). Add-on equipment is listed inside its booking in My bookings;
   only an add-on whose booking is not in the account shows up here. */
export function renderMyRentals() {
    closeActionMenu();
    const tabsBox = $('#rt-tabs');
    const mineBookings = new Set(BOOKINGS.filter(b => b.mine).map(b => b.ref));
    const orders = rentalOrders().filter(o => o.type === 'out' || !mineBookings.has(o.ref) || !isMember());   // a guest's add-ons are listed here too
    if (!orders.length) {
        tabsBox.innerHTML = '';
        $('#myrent').innerHTML = emptyState({
            icon: 'headphones',
            title: 'No rentals yet',
            text: 'Rent gear to take outside the studio, or add it to a studio booking.',
            action: { label: 'Rent equipment', href: '#rent' }
        });
        return;
    }
    const by = {
        active: orders.filter(o => o.rawStatus === 'Active')
            .sort((x, y) => (y.status === 'Overdue') - (x.status === 'Overdue') || rentalPickup(x) - rentalPickup(y)),
        upcoming: orders.filter(o => ['Pending', 'Approved'].includes(o.rawStatus)).sort((x, y) => rentalPickup(x) - rentalPickup(y)),
        past: orders.filter(o => !['Active', 'Pending', 'Approved'].includes(o.rawStatus))
            .sort((x, y) => (feeOwed(y.rentalRef) > 0) - (feeOwed(x.rentalRef) > 0) || rentalPickup(y) - rentalPickup(x))
    };
    const counts = { active: by.active.length, upcoming: by.upcoming.length, past: by.past.length };
    const tab = currentTab(rnTab, counts, ['active', 'upcoming', 'past']);
    drawTabs(tabsBox, 'Filter rentals', [
        { id: 'active', label: 'In use', n: counts.active },
        { id: 'upcoming', label: 'Upcoming', n: counts.upcoming },
        { id: 'past', label: 'Past and closed', n: counts.past }
    ], tab);

    const hero = tab === 'active' && by.active.length ? by.active[0] : null;
    const list = hero ? by.active.slice(1) : by[tab];
    const titles = { active: hero ? 'Also in use' : 'Nothing in use', upcoming: 'Coming up', past: 'Past and closed' };
    const hints = { active: 'Your running rental is above', upcoming: 'Next pick-up first', past: 'Newest first. Fees to pay stay at the top of the page.' };
    const empty = { active: 'No gear is out right now.', upcoming: 'No rentals are booked yet.', past: 'Nothing here yet.' };
    const showHead = !(hero && !list.length);
    $('#myrent').innerHTML = `${feeAlerts(orders.filter(o => o.type === 'out'))}<div class="mc-layout">
        <div class="mc-col">
            ${hero ? inUseCard(hero) : ''}
            ${showHead ? `<div class="mc-listhead"><h2>${titles[tab]}</h2><span>${hints[tab]}</span></div>` : ''}
            ${list.length ? list.map(rentalRow).join('') : (hero ? '' : `<p class="mc-empty">${empty[tab]}</p>`)}
        </div>
        ${rentalsSide(orders)}
    </div>`;
}

/* The customer can open the valid ID they sent with an outside rental (private bucket, 10 minute link). */
async function viewRentalId(rentalRef) {
    const { data: rentalOrder, error: loadError } = await sb.from('rental_order')
        .select('id_type, id_image_path').eq('rental_ref', rentalRef).maybeSingle();
    if (loadError || !rentalOrder)
        return toast('Could not load your ID details.');
    if (!rentalOrder.id_image_path)
        return toast('No ID photo was attached to this rental.');
    const { data: signedLink, error: signedLinkError } = await sb.storage.from('rental-ids')
        .createSignedUrl(rentalOrder.id_image_path, 600);
    if (signedLinkError || !signedLink)
        return toast('Could not open your ID' + (signedLinkError ? ': ' + signedLinkError.message : '.'));
    showIdViewer({
        url: signedLink.signedUrl,
        pdf: /\.pdf$/i.test(rentalOrder.id_image_path),
        title: 'Valid ID' + (rentalOrder.id_type ? ' (' + rentalOrder.id_type + ')' : '')
    });
}

/* ---- Rental details: a centered receipt modal, the same one My Bookings uses ---- */
const HOURS_INCLUDED_IN_BASE_PRICE = 8;
const MILLISECONDS_PER_HOUR = 3600e3;

/* What the customer pays for one order. Outside rentals are billed per 8 hours, add-ons at their listed price. */
function calculateRentalCosts(order) {
    const isOutsideRental = order.type === 'out';
    const firstLine = order.lines[0];
    const scheduledHours = isOutsideRental ? Math.round((firstLine.hours || 0) * 100) / 100 : 0;
    const billedHours = isOutsideRental ? Math.max(HOURS_INCLUDED_IN_BASE_PRICE, Math.ceil(firstLine.hours || HOURS_INCLUDED_IN_BASE_PRICE)) : 0;
    const billingFactor = isOutsideRental ? billedHours / HOURS_INCLUDED_IN_BASE_PRICE : 1;

    const priceOfLine = line => line.unit * line.qty * billingFactor;
    const basePrice = sum(order.lines.map(line => line.unit * line.qty));
    const totalPrice = sum(order.lines.map(priceOfLine));

    // late fees: those already charged, plus the hours still running on items not yet returned
    const dueDate = firstLine.due ? new Date(firstLine.due) : null;
    const now = Date.now();
    const linesStillLate = dueDate
        ? order.lines.filter(line => line.rawStatus === 'Active' && !line.returnedAt && now > dueDate)
        : [];
    const feeStillGrowing = sum(linesStillLate.map(line => {
        const hoursLate = Math.ceil((now - dueDate) / MILLISECONDS_PER_HOUR);
        return line.qty * line.unit / HOURS_INCLUDED_IN_BASE_PRICE * hoursLate;
    }));
    const lateFee = sum(order.lines.map(line => line.late)) + feeStillGrowing;

    return {
        scheduledHours,
        billedHours,
        priceOfLine,
        basePrice,
        totalPrice,
        lateFee,
        lateFeeIsStillGrowing: linesStillLate.length > 0,
        downPayment: firstLine.down,
        paidAtPickup: firstLine.atPickup || 0,
        paidInFull: firstLine.down > 0 && firstLine.down >= totalPrice - 0.01,   // the customer chose Full Payment (100%)
        // equipment added to a running session and paid after it: no payment was made online, the whole price is a balance (file 90)
        payAfterSession: firstLine.type === 'addon' && firstLine.down <= 0 && ((firstLine.owes || 0) > 0.005 || (firstLine.atPickup || 0) > 0),
        balanceAtPickup: Math.max(0, totalPrice - firstLine.down - (firstLine.atPickup || 0))
    };
}

/* The rows of the receipt, in the order the customer reads them. Every value is plain text (showSuccess escapes it). */
function buildRentalReceiptLines(order, costs) {
    const isOutsideRental = order.type === 'out';
    const firstLine = order.lines[0];
    const extraBilledHours = costs.billedHours - HOURS_INCLUDED_IN_BASE_PRICE;

    const receiptLines = isOutsideRental
        ? [
            ['Pick-up', order.when],
            ['Return by', order.ret],
            ['Scheduled length', `${costs.scheduledHours} hours (billed as ${costs.billedHours})`],
            ['Late fees start', firstLine.due ? fmtDT(firstLine.due) : '-']
        ]
        : [
            ['Session starts', order.when],
            ['Session ends', order.ret],
            ['Booking', order.ref]
        ];

    order.lines.forEach(line => {
        const unitLabel = isOutsideRental ? 'per 8 hours' : 'each';
        const returnedLabel = line.returnedAt ? ', Returned' : '';
        receiptLines.push(['Item', `${line.item} x${line.qty} (${peso(costs.priceOfLine(line))}, ${peso(line.unit)} ${unitLabel}${returnedLabel})`]);
    });

    receiptLines.push([isOutsideRental ? 'Rental (first 8 hours)' : 'Add-on equipment', peso(costs.basePrice)]);
    if (isOutsideRental && extraBilledHours > 0)
        receiptLines.push([`Extra hours (${extraBilledHours} x ${peso(costs.basePrice / HOURS_INCLUDED_IN_BASE_PRICE)})`, peso(costs.totalPrice - costs.basePrice)]);
    receiptLines.push(['Total', peso(costs.totalPrice)]);

    // paid now with GCash: an outside rental, or add-on equipment added later to a booking
    if (costs.downPayment > 0) {
        receiptLines.push(['Payment option', costs.paidInFull ? 'Full payment (100%)' : '50% down payment']);
        receiptLines.push([costs.paidInFull ? 'Full payment' : 'Down payment (50%)', `${peso(costs.downPayment)}, non-refundable if cancelled`]);
        if (costs.paidAtPickup > 0)
            receiptLines.push(['Balance paid at pick-up', peso(costs.paidAtPickup)]);
        receiptLines.push([isOutsideRental ? 'Balance at pick-up' : 'Balance at the studio', costs.paidInFull ? 'Paid in full' : peso(costs.balanceAtPickup)]);
        if (isOutsideRental && !costs.paidInFull)
            receiptLines.push(['No-show rule', rentalNoShowSentence()]);   // 111_rental_no_show.sql
    }
    if (costs.payAfterSession) {
        receiptLines.push(['Payment option', 'Pay after the session']);
        if (costs.paidAtPickup > 0)
            receiptLines.push(['Paid at the studio', peso(costs.paidAtPickup)]);
        receiptLines.push(['Balance at the studio', costs.balanceAtPickup > 0.005 ? `${peso(costs.balanceAtPickup)}, paid when your session ends` : 'Paid in full']);
    }
    if (isOutsideRental) {
        if (costs.lateFee > 0)
            receiptLines.push([costs.lateFeeIsStillGrowing ? 'Late fee so far' : 'Late fee', peso(costs.lateFee)
                + (lateOwed(order.rentalRef) > 0 ? ' (unpaid)' : lateWaiting(order.rentalRef) > 0 ? ' (payment being checked)' : '')]);
        const rejectedLate = (lateLinesOf(order.rentalRef).find(l => l.lateReject && !l.latePendingRef) || {}).lateReject;
        if (rejectedLate)
            receiptLines.push(['Late fee payment rejected', rejectedLate]);
    }
    if (order.status === 'Rejected')
        receiptLines.push(['Reason for rejection', order.reason || 'No reason was given. Please contact the studio.']);
    return receiptLines;
}

/* One pop-up with the before or after photo of every item in the rental (each with its own "Open in new tab").
   kind is 'before' or 'after'. */
async function viewInspectionPhotos(lines, kind = 'before') {
    const pathOf = l => kind === 'after' ? l.afterPhotoPath : l.beforePhotoPath;
    const word = kind === 'after' ? 'After' : 'Before';
    const urls = await Promise.all(lines.map(async l => {
        const { data, error } = await sb.storage.from(PHOTO_BUCKET).createSignedUrl(pathOf(l), 600);
        if (error)
            console.error('Inspection photo', pathOf(l), error);
        return data && data.signedUrl ? data.signedUrl : null;
    }));
    if (!urls.some(Boolean))
        return toast('The photos could not be opened. Please try again or contact the studio.');
    const many = lines.length > 1;
    const items = lines.map((l, i) => {
        const u = urls[i] ? esc(urls[i]) : '';
        return `<div class="before-photo-item">
          ${many ? `<h3>${esc(l.item)}</h3>` : ''}
          ${u ? `<img class="idfull" src="${u}" alt="${word} photo: ${esc(l.item)}" decoding="async">
                 <a class="btn sm line" href="${u}" target="_blank" rel="noopener">Open in new tab</a>`
              : `<p class="mut">This photo could not be loaded.</p>`}
        </div>`;
    }).join('');
    showDialog(`
    <h2>${many ? `${word} photos` : `${word} photo`}</h2>
    ${items}
    <div class="acts"><button type="button" class="btn gold" data-close>Close</button></div>`);
}

async function showRentalDetails(rentalRef) {
    const order = rentalOrders().find(rentalOrder => rentalOrder.rentalRef === rentalRef);
    if (!order)
        return;
    const isOutsideRental = order.type === 'out';
    const canCancel = ['Pending', 'Approved'].includes(order.rawStatus);
    const costs = calculateRentalCosts(order);

    const extraActions = [];
    if (isOutsideRental)
        extraActions.push({
            label: 'View ID',
            className: 'line',
            onClick: () => viewRentalId(order.rentalRef)
        });
    if (canCancel)
        extraActions.push({
            label: 'Cancel rental',
            className: 'bad',
            onClick: () => startCancelRental(order.rentalRef)
        });

    // Condition notes (plain text rows), one "View before photos" button for all items, and and one "View after photo" button, both opening the same pop-up (outside rentals only)
    const conditionLines = [];
    if (isOutsideRental) {
        const beforePhotos = order.lines.filter(l => l.beforePhotoPath);
        if (beforePhotos.length)
            extraActions.push({
                label: beforePhotos.length > 1 ? 'View before photos' : 'View before photo',
                className: 'line',
                onClick: () => viewInspectionPhotos(beforePhotos, 'before')
            });
        const many = order.lines.length > 1;
        for (const line of order.lines) {
            const tag = many ? ` (${line.item})` : '';
            if (line.returnedAt) {
                conditionLines.push([`Return condition${tag}`, line.returnCondition || 'Not recorded']);
                if (line.returnDescription)
                    conditionLines.push([`Notes${tag}`, line.returnDescription]);
            }
        }
        const afterPhotos = order.lines.filter(l => l.afterPhotoPath);
        if (afterPhotos.length)
            extraActions.push({
                label: afterPhotos.length > 1 ? 'View after photos' : 'View after photo',
                className: 'line',
                onClick: () => viewInspectionPhotos(afterPhotos, 'after')
            });
    }

    // damage fee (outside rentals): shown next to the late fee, as its own line
    const damages = damageOf(order.rentalRef);
    const damageLines = [];
    if (isOutsideRental && damages.length) {
        const total = damageTotal(order.rentalRef);
        damageLines.push(['Damage fee', total > 0 ? `${peso(total)} (${damageOwed(order.rentalRef) > 0 ? 'unpaid' : damageWaiting(order.rentalRef) > 0 ? 'payment being checked' : 'paid'})` : 'Waived, nothing to pay']);
        if (total > 0 && costs.lateFee > 0)
            damageLines.push(['Late fee + damage fee', peso(costs.lateFee + total)]);
    }

    const allLines = [
        ...buildRentalReceiptLines(order, costs),
        ...conditionLines,
        ...damageLines
    ];

    if (order.handled_by)
        allLines.push(['Handled by', order.handled_by]);

    // Damage fee section: the amount, the reason, and the before / after photos side by side
    let damageHtml = '';
    if (isOutsideRental && damages.length) {
        const signed = async path => {
            if (!path)
                return null;
            const { data } = await sb.storage.from(PHOTO_BUCKET).createSignedUrl(path, 600);
            return data && data.signedUrl ? data.signedUrl : null;
        };
        const fig = (url, cap) => url
            ? `<figure><a href="${esc(url)}" target="_blank" rel="noopener" title="Open full size"><img src="${esc(url)}" alt="${esc(cap)}" loading="lazy" decoding="async"></a><figcaption>${esc(cap)}</figcaption></figure>`
            : `<figure><div class="dc-nophoto">No photo</div><figcaption>${esc(cap)}</figcaption></figure>`;
        const cards = await Promise.all(damages.map(async d => {
            const [before, after] = await Promise.all([signed(d.beforePhotoPath), signed(d.afterPhotoPath)]);
            const label = { Unpaid: 'Unpaid', Pending: 'Payment being checked', Paid: 'Paid', Waived: 'Waived' }[d.status] || d.status;
            const cls = { Unpaid: 'balancedue', Pending: 'pending', Paid: 'paid', Waived: '' }[d.status] || '';
            return `<div class="dc-item">
              <div class="row"><b>${esc(d.item)} x${d.qty}</b><span class="b ${cls}">${esc(label)}</span></div>
              <p style="margin:6px 0 0"><b>${d.amount > 0 ? peso(d.amount) : 'No charge'}</b> <span class="mut">Condition: ${esc(d.condition)}</span></p>
              ${d.reason ? `<p style="margin:4px 0 0">${esc(d.reason)}</p>` : ''}
              <div class="dc-photos">${fig(before, 'Before')}${fig(after, 'After')}</div>
            </div>`;
        }));
        const owed = damageOwed(order.rentalRef);
        damageHtml = `<div class="dmg-box"><h3>Damage fee</h3>
          <p class="mut" style="margin:0">${owed > 0 ? 'Staff recorded a damage fee after your return. Compare the photos below. You can pay now with GCash, or pay later at the studio or here.'
              : 'Staff recorded the condition of your equipment when it came back.'}</p>
          ${cards.join('')}</div>`;
    }

    // Proof of handover: the photo staff attached when the equipment was given to the customer (separate from the before photos)
    let proofHtml = '';
    if (isOutsideRental) {
        const proofPath = (order.lines.find(l => l.handoverPhotoPath) || {}).handoverPhotoPath;
        if (proofPath) {
            const { data } = await sb.storage.from(PHOTO_BUCKET).createSignedUrl(proofPath, 600);
            const url = data && data.signedUrl ? data.signedUrl : null;
            const issuedAt = order.lines[0].issuedAt ? fmtDT(order.lines[0].issuedAt) : '';
            proofHtml = `<div class="handover-proof">
              <h3>Proof of handover</h3>
              <p class="mut">${issuedAt ? `Your equipment was handed over on ${esc(issuedAt)}. ` : ''}Tap the photo to open it full size.</p>
              ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="Proof of handover" loading="lazy" decoding="async"></a>`
                    : '<p class="mut">The photo could not be loaded. Please try again or contact the studio.</p>'}
            </div>`;
        }
        else if (['Active', 'Returned'].includes(order.rawStatus)) {
            proofHtml = '<div class="handover-proof"><h3>Proof of handover</h3><p class="mut">No handover photo was recorded for this rental.</p></div>';
        }
    }

    showSuccess({
        title: 'Rental Summary',
        label: 'Reference code',
        ref: order.ref,
        icon: 'receipt',
        status: `${badge(order.status)} ${isOutsideRental ? '<span class="b out">Outside</span>' : '<span class="b addon">Add-on</span>'}`,
        lines: allLines,
        doneLabel: 'Close',
        extraActions,
        extraHtml: damageHtml + proofHtml,
        shot: 'It is your official receipt. Show it to our staff when you collect or use the equipment so we can verify your rental.',
        note: isOutsideRental
            ? 'Each hour beyond 8 hours adds one-eighth of the item price. Returning late adds the same charge for every hour late. If it is not returned by 10:00 PM, the studio is closed and it can only be returned from 10:00 AM the next day. Late fees keep adding hourly until it is returned.'
            : ''
    });
}

/* ---- Pay the damage fee: NOW with GCash (staff verify it) or LATER (nothing is sent; the fee stays unpaid) ---- */
function startDamagePay(rentalRef) {
    const order = rentalOrders().find(o => o.rentalRef === rentalRef);
    const owed = damageOwed(rentalRef), list = damageOf(rentalRef).filter(d => d.status === 'Unpaid' && d.amount > 0);
    if (!order || owed <= 0)
        return toast('There is no damage fee to pay on this rental.');
    if (okDlg.open)
        okDlg.close();
    showDialog(`
    <h2>Pay your damage fee</h2>
    <p class="mut">${esc(order.ref)}: ${list.map(d => `${esc(d.item)} x${d.qty} (${peso(d.amount)})`).join(', ')}</p>
    <div class="dr-sum"><div class="tot-line"><b>Damage fee to pay</b><b>${peso(owed)}</b></div></div>
    <div class="dmg-pay">
    <div class="dmg-choices" role="radiogroup" aria-label="When do you want to pay?">
      <label class="dmg-choice"><input type="radio" name="dm-when" value="now" checked><span><b>Pay now with GCash</b><small>Staff check your payment, then the fee shows as paid.</small></span></label>
      <label class="dmg-choice"><input type="radio" name="dm-when" value="later"><span><b>Pay later</b><small>Nothing is sent now. Pay in cash at the studio, or come back here and pay with GCash. The fee stays unpaid until then.</small></span></label>
    </div>
    <div id="dm-gc" class="dmg-gc">
      <div class="gq">
        <img id="dm-qr" alt="GCash QR code to scan" hidden>
        <p class="mut" id="dm-qn">Scan this QR code with GCash and pay <b>${peso(owed)}</b>. Then attach the screenshot and enter the reference number from your GCash receipt.</p>
      </div>
      ${gcashProofHtml('dm')}
      <label for="dm-g">GCash reference number <span class="req" aria-hidden="true">*</span></label>
      <input id="dm-g" data-gcash-ref placeholder="13-digit reference" inputmode="numeric" required aria-required="true">
    </div>
    <div class="alert" id="dm-e" role="alert" hidden></div>
    <div class="acts">
      <button class="btn line" data-close>Close</button>
      <button class="btn gold" id="dm-go">Send GCash payment</button>
    </div>
    </div>`);
    const qr = $('#dm-qr');
    qr.onload = () => {
        qr.hidden = false;
    };
    qr.onerror = () => {
        qr.hidden = true;
        $('#dm-qn').innerHTML = `Pay <b>${peso(owed)}</b> using the studio's GCash account, then attach the screenshot and enter the reference number from your receipt. Ask staff if you need the account details.`;
    };
    qr.src = gcashQrUrl();
    const proof = initGcashProof('dm', { ref: '#dm-g' });
    const rules = () => [
        ['#dm-ss', () => check.file(proof.file(), 'Attach a screenshot of your GCash payment.')],
        ['#dm-g', () => check.gcashRef($('#dm-g').value)]
    ];
    liveCheck(rules());
    const err = t => {
        const box = $('#dm-e');
        box.textContent = t;
        box.hidden = !t;
    };
    const go = $('#dm-go'), later = () => dlg.querySelector('[name="dm-when"]:checked').value === 'later';
    dlg.querySelectorAll('[name="dm-when"]').forEach(r => r.addEventListener('change', () => {
        $('#dm-gc').hidden = later();
        go.textContent = later() ? 'Pay later' : 'Send GCash payment';
        err('');
    }));
    go.addEventListener('click', async () => {
        err('');
        if (later()) {
            dlg.close();
            return toast('No problem. Your damage fee stays unpaid. Pay in cash at the studio, or pay here with GCash anytime.');
        }
        if (!applyChecks(rules().map(([t, rule]) => [t, rule()])))
            return;
        const gcash = $('#dm-g').value.replace(/\s/g, '');
        const yes = await askConfirm({
            title: 'Send your GCash payment?',
            message: `You paid ${peso(owed)} by GCash for the damage fee of ${order.ref}. Staff will check the reference number ${gcash} and the screenshot.`,
            ok: 'Yes, send payment',
            cancel: 'Not now'
        });
        if (!yes)
            return;
        btnBusy(go, 'Sending…');
        const up = await uploadGcashProof(proof.file(), gcash);
        if (up.error) {
            btnReset(go);
            return err('Could not upload your GCash screenshot: ' + up.error.message);
        }
        const { error } = await sb.rpc('customer_pay_damage', { p_rental_ref: rentalRef, p_gcash_reference: gcash });
        if (error) {
            btnReset(go);
            return err(/schema cache|could not find/i.test(error.message || '') ? 'Paying online is not available yet. Please pay at the studio.' : error.message);   // for example the GCash reference was already used
        }
        await btnSuccess(go, 'Sent', { keep: true });
        dlg.close();
        await loadMyRentals();
        await loadDamageBlock();   // the notice now says the payment is waiting for staff
        toast('Payment sent. Staff will check it and mark your damage fee as paid.');
    });
}

/* ---- Pay a late fee that was left unpaid at the return: GCash now (staff verify it). Paying in cash at the studio needs no step here. ---- */
function startLatePay(rentalRef) {
    const order = rentalOrders().find(o => o.rentalRef === rentalRef);
    const owed = lateOwed(rentalRef), list = lateLinesOf(rentalRef).filter(l => !l.latePendingRef);
    if (!order || owed <= 0)
        return toast('There is no late fee to pay on this rental.');
    if (okDlg.open)
        okDlg.close();
    const rejected = (list.find(l => l.lateReject) || {}).lateReject;
    showDialog(`
    <h2>Pay your late fee</h2>
    <p class="mut">${esc(order.ref)}: ${list.map(l => `${esc(l.item)} x${l.qty} (${peso(l.late)})`).join(', ')}</p>
    <div class="dr-sum"><div class="tot-line"><b>Late fee to pay</b><b>${peso(owed)}</b></div></div>
    ${rejected ? `<div class="alert warn" role="note">Your last GCash payment was rejected: ${esc(rejected)}</div>` : ''}
    <div class="dmg-pay">
    <div id="lt-gc" class="dmg-gc">
      <div class="gq">
        <img id="lt-qr" alt="GCash QR code to scan" hidden>
        <p class="mut" id="lt-qn">Scan this QR code with GCash and pay <b>${peso(owed)}</b>. Then attach the screenshot and enter the reference number from your GCash receipt. Prefer cash? Pay at the studio instead.</p>
      </div>
      ${gcashProofHtml('lt')}
      <label for="lt-g">GCash reference number <span class="req" aria-hidden="true">*</span></label>
      <input id="lt-g" data-gcash-ref placeholder="13-digit reference" inputmode="numeric" required aria-required="true">
    </div>
    <div class="alert" id="lt-e" role="alert" hidden></div>
    <div class="acts">
      <button class="btn line" data-close>Close</button>
      <button class="btn gold" id="lt-go">Send GCash payment</button>
    </div>
    </div>`);
    const qr = $('#lt-qr');
    qr.onload = () => {
        qr.hidden = false;
    };
    qr.onerror = () => {
        qr.hidden = true;
        $('#lt-qn').innerHTML = `Pay <b>${peso(owed)}</b> using the studio's GCash account, then attach the screenshot and enter the reference number from your receipt. Ask staff if you need the account details.`;
    };
    qr.src = gcashQrUrl();
    const proof = initGcashProof('lt', { ref: '#lt-g' });
    const rules = () => [
        ['#lt-ss', () => check.file(proof.file(), 'Attach a screenshot of your GCash payment.')],
        ['#lt-g', () => check.gcashRef($('#lt-g').value)]
    ];
    liveCheck(rules());
    const err = t => {
        const box = $('#lt-e');
        box.textContent = t;
        box.hidden = !t;
    };
    const go = $('#lt-go');
    go.addEventListener('click', async () => {
        err('');
        if (!applyChecks(rules().map(([t, rule]) => [t, rule()])))
            return;
        const gcash = $('#lt-g').value.replace(/\s/g, '');
        const yes = await askConfirm({
            title: 'Send your GCash payment?',
            message: `You paid ${peso(owed)} by GCash for the late fee of ${order.ref}. Staff will check the reference number ${gcash} and the screenshot.`,
            ok: 'Yes, send payment',
            cancel: 'Not now'
        });
        if (!yes)
            return;
        btnBusy(go, 'Sending…');
        const up = await uploadGcashProof(proof.file(), gcash);
        if (up.error) {
            btnReset(go);
            return err('Could not upload your GCash screenshot: ' + up.error.message);
        }
        const { error } = await sb.rpc('customer_pay_late_fee', { p_rental_ref: rentalRef, p_gcash_reference: gcash });
        if (error) {
            btnReset(go);
            return err(/schema cache|could not find/i.test(error.message || '') ? 'Paying online is not available yet. Please pay at the studio.' : error.message);   // for example the GCash reference was already used
        }
        await btnSuccess(go, 'Sent', { keep: true });
        dlg.close();
        await loadMyRentals();
        toast('Payment sent. Staff will check it and mark your late fee as paid.');
    });
}

function startCancelRental(rentalRef) {
    const rentalLine = state.RENTALS.find(line => line.rentalRef === rentalRef);
    if (!rentalLine)
        return;
    if (rentalLocked(rentalLine))
        return toast(rentalCutoffMsg(rentalLine));
    if (okDlg.open)
        okDlg.close();
    confirmCancelRental(rentalRef);
}

/* an order whose payment covered the whole price */
function paidFullOrder(o) {
    return calculateRentalCosts(o).paidInFull;
}

function confirmCancelRental(ref) {
    const o = rentalOrders().find(x => x.rentalRef === ref);
    if (!o)
        return;
    const out = o.type === 'out';
    showDialog(`
    <h2>Cancel ${esc(o.ref)}?</h2>
    <p class="mut">${itemSummary(o.lines, true)}. The equipment is released for other customers.</p>
    <p class="mut" style="margin-top:8px">${out
            ? `Your ${paidFullOrder(o) ? 'full payment' : '50% down payment'} of <b>${peso(o.lines[0].down)}</b> is <b>non-refundable</b> once the rental is cancelled.`
            : `The add-on equipment is removed from your booking. Your studio booking stays as it is.${o.lines[0].down > 0 ? ` The ${peso(o.lines[0].down)} you paid for it is <b>non-refundable</b>.` : ''}`}</p>
    <div class="acts">
      <button class="btn line" data-close>Keep rental</button>
      <button class="btn bad" id="do-cancel-r">Cancel rental</button>
    </div>`);
    $('#do-cancel-r').onclick = async () => {
        const { error } = await sb.rpc('cancel_rental', { p_rental_ref: ref });
        if (error)
            return toast(error.message);
        dlg.close();
        await loadMyRentals();
        toast(`${o.ref} cancelled.`);
    };
}

/* "Hold my gear 15 min" on an outside rental: one extra 15 minutes (database: customer_running_late_rental). The return time stays the same. */
async function confirmRentalLate(btn) {
    const ref = btn.dataset.rlate;
    if (btn.dataset.busy)
        return;
    const ok = await askConfirm({
        title: 'Hold your gear for 15 more minutes?',
        message: `${ref} will be held for 15 more minutes. You can do this once. Your return time stays the same, so a late pick-up means less time with the gear. Pay the balance when you arrive.`,
        ok: 'Yes, hold my gear',
        cancel: 'Never mind'
    });
    if (!ok)
        return;
    btn.dataset.busy = '1';
    try {
        const until = await runningLateRental(ref);
        await loadMyRentals();
        toast(`Thank you. We will hold your rental until ${releaseClock(until)}.`);
    } catch (err) {
        toast(err.message);
    } finally {
        delete btn.dataset.busy;
    }
}

export function initMyRentals() {
    onPayDamage(ref => (damageOwed(ref) > 0 ? startDamagePay(ref) : startLatePay(ref)));   // the Pay now button in the "booking paused" notice opens the GCash dialog of the fee that is still unpaid
    // the same buttons live in My rental (outside rentals) and under a booking in My bookings (its add-ons)
    const onClick = clickEvent => {
        const menuButton = clickEvent.target.closest('[data-rmenu]');
        if (menuButton) {
            const order = rentalOrders().find(o => o.rentalRef === menuButton.dataset.rmenu);
            if (order)
                openActionMenu(menuButton, rentalMenuItems(order), action => runRentalAction(action, order.rentalRef));
            return;
        }
        const late = clickEvent.target.closest('[data-rlate]');
        if (late)
            return confirmRentalLate(late);
        const again = clickEvent.target.closest('[data-rrent]');
        if (again) {
            location.hash = 'rent';   // "Rent again" on a released (no-show) rental: opens the Rent tab
            return;
        }
        const act = clickEvent.target.closest('[data-ract]');
        if (act) {
            const ref = act.dataset.ref;
            if (act.dataset.ract === 'before') {
                const order = rentalOrders().find(o => o.rentalRef === ref);
                const photos = order ? order.lines.filter(l => l.beforePhotoPath) : [];
                return photos.length ? viewInspectionPhotos(photos, 'before') : undefined;
            }
            return runRentalAction(act.dataset.ract, ref);
        }
    };
    wireTabs($('#rt-tabs'), (id, focus) => {
        rnTab = id;
        renderMyRentals();
        if (focus)
            focusTab($('#rt-tabs'));
    });
    startReturnCountdown();
    $('#myrent').addEventListener('click', onClick);
    $('#mybk').addEventListener('click', onClick);
}