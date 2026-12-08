/* =====================================================================
   admin/mobileFilters.js - one "Filters" button instead of a stack of dropdowns (phones only)
   ---------------------------------------------------------------------
   On a phone the Bookings, Customers, Payments, Rentals, Equipment and Audit Log pages showed every filter at once.
   This adds a single "Filters" button to each filter bar. The dropdowns and date fields stay hidden until it is tapped,
   and the button shows how many filters are in use, so a hidden filter is never a surprise.

   It only adds a button and a class (.mf-open); css/adminMobile.css does the hiding, and only up to 820px wide.
   The filter fields themselves are not moved, so their own scripts (date picker, search, tabs) keep working.
   Some bars are drawn again every time the list refreshes (Payments, Rentals), so a MutationObserver puts the
   button back, and the open or closed choice is remembered.
   ===================================================================== */

import { openActionMenu } from '../shared/actionMenu.js';
import { esc } from '../shared/utils.js';
import { ACT } from './helpers.js';

/* row: the filter bar. keep: a field that stays visible (the search box). scope: where the filters live
   (default: the bar). slot: where the button goes (default: the bar, right after "keep"). on: counts pressed pills instead of fields.
   after: place the button right after this element instead of "keep" (when the search box sits inside a wrapper).
   clear: a page's own "Clear filters" button; the menu's Clear item clicks it, so the page resets everything it owns.
   extra: pressed pills (or anything else) that also count as an active filter for the menu's Clear item.
   menu: the button opens a dropdown menu with every <select> of the bar (a tick marks the chosen option), like the Equipment Filters menu.
   The selects stay hidden on a phone (adminMobile.css); picking an option sets the select and fires its own input / change event. */
const BARS = [
    { row: '#a-book > .row', keep: '#bk-q', menu: true },
    { row: '#a-cust > .row', keep: '#cu-q', menu: true },
    { row: '#apy > .row:first-child', menu: true },
    { row: '#arn > .row:first-child', menu: true },
    { row: '#a-custrec .rp-fl', keep: '#cr-q', after: '.rp-q', menu: true, clear: '#cr-clear', extra: '#cr-svc [aria-pressed="true"]' },
    { row: '#a-audit .al-bar', scope: '.al-filters', slot: '.al-tools' }
];

/* names for dropdowns that have no aria-label; otherwise the first option ("All studios") would be the heading */
const HEADING = { 'bk-s': 'Studio', 'cr-studio': 'Studio', 'cr-src': 'Channel', 'cr-st': 'Status' };

const headOf = sel => sel.getAttribute('aria-label') || HEADING[sel.id] || sel.options[0].textContent;

let menuCfg = null;   // the bar whose menu is open, so a pick finds its selects again even after the bar is redrawn

function menuItems(cfg) {
    const row = document.querySelector(cfg.row), items = [];
    let active = false;
    row.querySelectorAll('select').forEach((sel, i) => {
        items.push({ label: esc(headOf(sel)), disabled: true });
        [...sel.options].forEach((o, j) => items.push({
            act: 'mf-pick',
            id: `${i}:${j}`,
            label: `<span class="eq-ck" aria-hidden="true">${j === sel.selectedIndex ? '\u2713' : ''}</span>${esc(o.textContent)}`
        }));
        if (sel.selectedIndex > 0)
            active = true;
    });
    if (cfg.extra && document.querySelector(cfg.extra))
        active = true;
    if (active)
        items.push({ act: 'mf-pick', id: 'clear', label: '<span class="eq-ck" aria-hidden="true"></span>Clear filters' });
    return items;
}

const fire = el => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
};

ACT['mf-pick'] = id => {
    const row = menuCfg && document.querySelector(menuCfg.row);
    if (!row)
        return;
    const sels = [...row.querySelectorAll('select')];
    if (id === 'clear') {
        const own = menuCfg.clear && document.querySelector(menuCfg.clear);
        if (own) {
            own.click();
            return;
        }
        sels.forEach(sel => {
            if (sel.selectedIndex > 0) {
                sel.selectedIndex = 0;
                fire(sel);
            }
        });
        return;
    }
    const [i, j] = id.split(':').map(Number), sel = sels[i];
    if (!sel || sel.selectedIndex === j)
        return;
    sel.selectedIndex = j;
    fire(sel);
};

const open = new Set();   // bars the person has opened, by selector, so a re-draw keeps them open
let queued = false;

const ICON = '<svg class="mf-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>';
const CHEV = '<svg class="mf-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

/* how many filters are set: a dropdown not on its first option, a field with text, or a pressed pill */
function countOf(cfg, row) {
    if (cfg.on)
        return row.querySelectorAll(cfg.on).length;
    const box = cfg.scope ? row.querySelector(cfg.scope) : row;
    if (!box)
        return 0;
    let n = 0;
    box.querySelectorAll('select, input').forEach(el => {
        if (cfg.keep && el.matches(cfg.keep))
            return;
        if (el.tagName === 'SELECT' ? el.selectedIndex > 0 : el.value.trim() !== '')
            n++;
    });
    return n;
}

function sync() {
    queued = false;
    BARS.forEach(cfg => {
        const row = document.querySelector(cfg.row);
        if (!row)
            return;
        let btn = row.querySelector('.mf-btn');
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.className = cfg.menu ? 'btn sm line mf-btn menu-btn' : 'btn sm line mf-btn';   // menu-btn: the shared menu leaves a click on it alone
            btn.innerHTML = `${ICON}<span>Filters</span><span class="mf-n" hidden></span>${CHEV}`;
            btn.addEventListener('click', () => {
                if (cfg.menu) {
                    menuCfg = cfg;
                    openActionMenu(btn, menuItems(cfg), undefined, { align: 'left' });
                    return;
                }
                const on = row.classList.toggle('mf-open');
                btn.setAttribute('aria-expanded', on);
                on ? open.add(cfg.row) : open.delete(cfg.row);
            });
            const keep = (cfg.after || cfg.keep) && row.querySelector(cfg.after || cfg.keep);
            const slot = cfg.slot && row.querySelector(cfg.slot);
            if (slot)
                slot.prepend(btn);
            else if (keep)
                keep.after(btn);
            else
                row.prepend(btn);
        }
        if (!cfg.menu) {
            const isOpen = open.has(cfg.row);
            row.classList.toggle('mf-open', isOpen);
            if (btn.getAttribute('aria-expanded') !== String(isOpen))
                btn.setAttribute('aria-expanded', isOpen);
        }
        /* only write when the number changed, so this does not trigger the observer in a loop */
        const n = countOf(cfg, row), badge = btn.querySelector('.mf-n');
        if (badge.textContent !== (n ? String(n) : '')) {
            badge.textContent = n ? n : '';
            badge.hidden = !n;
        }
    });
}

function later() {
    if (queued)
        return;
    queued = true;
    requestAnimationFrame(sync);
}

export function initMobileFilters() {
    const host = document.getElementById('admin');
    if (!host)
        return;
    new MutationObserver(later).observe(host, { childList: true, subtree: true });
    host.addEventListener('change', later);
    host.addEventListener('input', later);
    host.addEventListener('click', later);
    later();
}

initMobileFilters();