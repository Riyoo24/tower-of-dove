/* =====================================================================
   home/carousel.js - "Our rooms" gallery on the landing page: one room at a time
   DB: studio + studio_photo through shared/catalog.js (STUDIOS). Rooms that are Available are shown, and rooms under
   Maintenance too (with a badge), in the order set in Admin > Studio management.
   Prev / next arrows and the Left / Right keys change the room. Everything the owner types is escaped.
   ===================================================================== */

import { STUDIOS, isClosed } from '../shared/catalog.js';
import { openImageViewer } from '../shared/imageViewer.js';
import { $, esc } from '../shared/utils.js';

let rooms = [];   // [{ s: STUDIOS entry, i: its index in STUDIOS }]: booking and availability address a room by that index
let cur = 0;
let timer = 0;   // auto-advance timer

const AUTO_MS = 12000;   // time each room stays on screen; the main photo's zoom (css .rs-ph.main img) lasts as long
const still = matchMedia('(prefers-reduced-motion: reduce)');
const mouse = matchMedia('(hover: hover) and (pointer: fine)');   // phones keep :hover stuck after a tap, so hover only counts with a real mouse

const plural = (n, w) => `${n} ${w}${+n === 1 ? '' : 's'}`;

/* ---- the photo gallery ---- */
function gallery(s, cap) {
    const ph = s.photos, n = ph.length;
    if (!n)   // no photo yet: the coloured tile with the room letter
        return `<div class="rs-gal n0"><div class="rs-ph main tile" style="background:linear-gradient(135deg,${s.c1},${s.c2})" role="img" aria-label="${esc(s.name)}, no photo yet"><span class="rs-letter" aria-hidden="true">${esc(s.id)}</span>${cap}</div></div>`;
    const cell = (k, main) => `<button type="button" class="rs-ph pic${main ? ' main' : ''}" data-photo="${k}" aria-label="Open photo ${k + 1} of ${n}"><img src="${esc(ph[k])}" alt="${esc(s.name)}, photo ${k + 1}" width="${main ? 800 : 400}" height="${main ? 520 : 250}" ${k ? 'fetchpriority="low"' : 'fetchpriority="high"'} decoding="async">${main ? cap : ''}</button>`;
    const cells = ph.slice(0, 4).map((_, k) => cell(k, k === 0));
    if (n > 4)
        cells.push(`<button type="button" class="rs-ph more" data-photo="0"><img src="${esc(ph[4])}" alt="" width="400" height="250" loading="lazy" decoding="async" aria-hidden="true"><span class="rs-more-label">View all ${n} photos</span></button>`);   // first photo not shown in the grid, blurred, as the backdrop
    return `<div class="rs-gal n${Math.min(n, 5)}">${cells.join('')}</div>`;
}

/* ---- the top part: heading, arrows and the gallery. The room's tag, name, description and facts sit on the main photo
   (spans, not headings: a button may only hold phrasing content) ---- */
function drawTop() {
    const { s } = rooms[cur], off = isClosed(s), n = rooms.length;
    const meta = [
        s.capacity ? `Fits up to ${plural(s.capacity, 'player')}` : '',
        s.sqm ? `${esc(s.sqm)} sqm` : '',
        s.location ? esc(s.location) : ''
    ].filter(Boolean);
    const cap = `<span class="rs-cap">
      <span class="rs-tag">Rehearsal room${off ? ' &middot; Maintenance' : ''}</span>
      <span class="rs-name">${esc(s.name)}</span>
      ${s.desc ? `<span class="rs-desc">${esc(s.desc)}</span>` : ''}
      ${meta.length ? `<span class="rs-facts">${meta.map(m => `<span>${m}</span>`).join('')}</span>` : ''}
    </span>`;
    $('#rs-detail').innerHTML = `
    <div class="rs-top">
      <div class="rs-head">
        <h2>Find your room</h2>
        <p class="sub">Swipe through our rooms, then book the one that fits your band.</p>
      </div>
      ${n > 1 ? `<div class="sc-arrows rs-arrows"><button type="button" id="rs-prev" aria-label="Previous studio">&#8249;</button><span class="rs-count" aria-hidden="true">${cur + 1} / ${n}</span><button type="button" id="rs-next" aria-label="Next studio">&#8250;</button></div>` : ''}
    </div>
    ${gallery(s, cap)}`;
}

/* A photo tile shows a soft shimmer until its image has really arrived, then the photo fades in (and starts to zoom) */
function watchPhotos() {
    document.querySelectorAll('#rs-detail .rs-ph.pic').forEach(b => {
        const im = b.querySelector('img'), ready = () => b.classList.add('ready');
        if (!im || (im.complete && im.naturalWidth))
            return ready();
        im.addEventListener('load', ready, { once: true });
        im.addEventListener('error', ready, { once: true });
    });
}

function draw() {
    drawTop();
    watchPhotos();
}

let busy = false;   // true while one room fades out and the next fades in
const photoReady = new Map();   // photo url -> promise that settles once the browser has downloaded and decoded it
const photoDone = new Set();    // photo urls that are already downloaded
const wait = ms => new Promise(r => setTimeout(r, ms));

/* Download and decode a room's main photo ahead of time, so it is on screen together with the text and not after it */
function preload(room) {
    const url = room?.s.photos?.[0];
    if (!url)
        return Promise.resolve();
    if (!photoReady.has(url)) {
        const im = new Image();
        im.decoding = 'async';
        im.src = url;
        photoReady.set(url, (im.decode ? im.decode().catch(() => {}) : new Promise(r => { im.onload = im.onerror = r; })).then(() => photoDone.add(url)));
    }
    return photoReady.get(url);
}

const isReady = room => !room.s.photos?.[0] || photoDone.has(room.s.photos[0]);

/* Download the other rooms' photos one after another (the next room first), so they do not fight each other or the photo on screen */
async function warm() {
    for (let k = 1; k < rooms.length; k++)
        await preload(rooms[(cur + k) % rooms.length]);
}

/* Change room: the content fades out (180ms), then the next room's content fades in. The boxes never move.
   A visitor never waits long: if the next photo is not downloaded after 0.4s the room changes anyway and the photo fades in when it arrives.
   Automatic changes only start once the next photo is downloaded (see startAuto). */
function go(d, focusId, auto) {
    if (rooms.length < 2 || busy)
        return;
    const next = (cur + d + rooms.length) % rooms.length;
    const boxes = [$('#rs-detail')].filter(Boolean);
    const change = () => {
        cur = next;
        draw();
        if (auto)
            return;   // automatic change: no focus jump, no screen-reader announcement
        $('#rs-live').textContent = `${rooms[cur].s.name}, ${cur + 1} of ${rooms.length}`;
        $(focusId || (d > 0 ? '#rs-next' : '#rs-prev'))?.focus({ preventScroll: true });
    };
    if (!auto)
        startAuto();   // the visitor took control: restart the countdown
    if (still.matches)
        return preload(rooms[next]), change();   // reduced motion: swap at once
    busy = true;
    boxes.forEach(b => {
        b.classList.remove('rs-in');
        b.classList.add('rs-out');
    });
    Promise.all([wait(180), Promise.race([preload(rooms[next]), wait(400)])]).then(() => {
        change();
        boxes.forEach(b => b.classList.replace('rs-out', 'rs-in'));
        setTimeout(() => { busy = false; }, 300);
        setTimeout(() => boxes.forEach(b => b.classList.remove('rs-in')), 800);
    });
}

/* ---- auto-advance: skipped while the visitor is on this room (mouse over the gallery),
   the tab is hidden, a photo viewer is open, or reduced motion is on ---- */
function startAuto() {
    clearInterval(timer);
    if (rooms.length < 2 || still.matches)
        return;
    let due = Date.now() + AUTO_MS;
    timer = setInterval(() => {
        if (Date.now() < due)
            return;
        if (document.hidden || document.querySelector('dialog[open]') || (mouse.matches && $('#rs-detail')?.matches(':hover'))) {
            due = Date.now() + 3000;   // the visitor is busy here: look again in 3s
            return;
        }
        const next = rooms[(cur + 1) % rooms.length];
        if (!isReady(next)) {
            preload(next);   // wait (checked every 0.5s) until the next photo is downloaded, so the change is instant
            return;
        }
        due = Date.now() + AUTO_MS;
        go(1, null, true);
    }, 500);
}

function onClick(e) {
    const t = e.target;
    if (t.closest('#rs-next'))
        return go(1, '#rs-next');
    if (t.closest('#rs-prev'))
        return go(-1, '#rs-prev');
    const ph = t.closest('[data-photo]');
    if (ph) {
        const { s } = rooms[cur];
        return openImageViewer({ url: s.photos[+ph.dataset.photo], title: s.name, gallery: s.photos, index: +ph.dataset.photo });
    }
}

export function initCarousel() {
    const sec = $('#rooms');
    if (!sec)
        return;
    // rooms the owner switched off (Unavailable) are not shown; the index into STUDIOS is kept for booking
    rooms = STUDIOS.map((s, i) => ({ s, i })).filter(({ s }) => s.status !== 'Unavailable');
    if (!rooms.length) {
        $('#rs-detail').innerHTML = '<div class="card"><h3>No rooms are open for booking right now</h3><p class="mut">Please check back soon, or contact the studio.</p></div>';
        return;
    }
    cur = 0;
    draw();
    preload(rooms[0]).then(warm);   // once this room's photo is in, download the other rooms' main photos one by one
    startAuto();
    still.addEventListener?.('change', startAuto);
    sec.addEventListener('click', onClick);
    sec.addEventListener('keydown', e => {
        if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, select, textarea'))
            return;
        e.preventDefault();
        go(e.key === 'ArrowRight' ? 1 : -1);
    });
}