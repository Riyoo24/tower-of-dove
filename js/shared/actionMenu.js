/* =====================================================================
   shared/actionMenu.js - the "Actions" dropdown (customer My bookings / My rental, staff Bookings / Rentals)
   ONE menu element lives on the page (not inside a table, whose scroll box would clip it).
   openActionMenu(button, items, onPick, opts): items = [{ act, label, id?, danger?, disabled? }]; onPick(act) runs after the menu closes.
   An item with locked: true and tip: 'why' looks disabled but stays clickable: hovering / focusing it shows the tip (shared/tooltip.js) and picking it
   still calls onPick, so the page can show the same reason as a toast.
   opts.align = 'left' lines the menu's left edge up with the button (for a button at the left of the page); the default lines up the right edges.
   An item with an id keeps it as data-id: the staff page's data-act click handler (admin/helpers.js ACT) then runs it, so onPick is optional.
   ===================================================================== */

let menuEl = null, menuBtn = null, menuOpts = {}, pick = null, watch = 0;

const attr = v => String(v).replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));

/* put the menu under its button (above it when there is no room below); runs on open and again while the page scrolls */
function place() {
    const r = menuBtn.getBoundingClientRect(), h = menuEl.offsetHeight, w = menuEl.offsetWidth;
    const below = r.bottom + 4 + h <= window.innerHeight || r.top - 4 - h < 0;
    const left = menuOpts.align === 'left' ? r.left : r.right - w;
    menuEl.style.top = `${Math.max(8, below ? r.bottom + 4 : r.top - 4 - h)}px`;
    menuEl.style.transformOrigin = menuOpts.align === 'left' ? 'top left' : '';
    menuEl.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
}

export function closeActionMenu() {
    if (!menuEl || menuEl.hidden)
        return;
    menuEl.hidden = true;
    clearInterval(watch);
    if (menuBtn) {
        menuBtn.setAttribute('aria-expanded', 'false');
        menuBtn = null;
    }
}

function build() {
    menuEl = document.createElement('div');
    menuEl.className = 'actmenu';
    menuEl.setAttribute('role', 'menu');
    menuEl.hidden = true;
    document.body.appendChild(menuEl);
    menuEl.addEventListener('click', e => {
        const item = e.target.closest('[data-act]');
        if (!item)
            return;
        const run = pick;
        closeActionMenu();
        if (run)
            run(item.dataset.act);
    });
    menuEl.addEventListener('keydown', e => {
        const list = [...menuEl.querySelectorAll('button:not([disabled])')], i = list.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
        }
        else if (e.key === 'Escape') {
            const back = menuBtn;
            closeActionMenu();
            if (back)
                back.focus();
        }
        else if (e.key === 'Tab')
            closeActionMenu();
    });
    document.addEventListener('click', e => {
        if (!e.target.closest('.actmenu') && !e.target.closest('.menu-btn'))
            closeActionMenu();
    });
    window.addEventListener('resize', closeActionMenu);
    // scrolling the page or a table moves the menu with its button; it closes only when the button scrolls out of view
    document.addEventListener('scroll', e => {
        if (menuEl.hidden || !menuBtn || menuEl.contains(e.target))
            return;
        const r = menuBtn.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth)
            closeActionMenu();
        else
            place();
    }, true);
}

export function openActionMenu(btn, items, onPick, opts = {}) {
    if (!menuEl)
        build();
    const wasThis = menuBtn === btn && !menuEl.hidden;
    closeActionMenu();
    if (wasThis)
        return;
    pick = onPick;
    menuEl.innerHTML = items.map(it => it.disabled
        ? `<button type="button" role="menuitem"${it.cls ? ` class="${it.cls}"` : ''} disabled>${it.label}</button>`
        : it.locked
            ? `<button type="button" role="menuitem" class="is-locked" aria-disabled="true" data-act="${attr(it.act)}" data-ftip="${attr(it.tip || '')}">${it.label}</button>`
        : `<button type="button" role="menuitem" data-act="${it.act}"${it.id !== undefined ? ` data-id="${String(it.id).replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]))}"` : ''}${it.danger ? ' class="danger"' : ''}>${it.label}</button>`).join('');
    menuEl.style.minWidth = opts.minWidth ? `${opts.minWidth}px` : '';
    menuEl.hidden = false;
    menuBtn = btn;
    menuOpts = opts;
    place();
    btn.setAttribute('aria-expanded', 'true');
    // a table that redraws itself (the staff lists refresh) takes the button away: close the menu with it
    watch = setInterval(() => {
        if (!btn.isConnected)
            closeActionMenu();
    }, 500);
    const checked = menuEl.querySelector('button:not([disabled]) .eq-ck:not(:empty)');
    const first = (checked && checked.closest('button')) || menuEl.querySelector('button:not([disabled])');
    if (first)
        first.focus();
}