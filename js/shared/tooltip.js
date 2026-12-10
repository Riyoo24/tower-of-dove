/* =====================================================================
   shared/tooltip.js - the floating dark tooltip (same look as the labels on the time slots)
   Any element with data-ftip="text" gets it: on mouse hover, on keyboard focus, and for a moment when it is tapped
   (touch has no hover). Esc closes it. It is one fixed element, so a table or a menu can never clip it, and it stays
   inside the screen (it flips under the element when there is no room above).
   Used for a locked button that is NOT really disabled, so it can still be tapped and explain itself
   (the Reschedule button of My bookings). Importing this file is all that is needed.
   ===================================================================== */

let tipEl = null, textEl = null, current = null, hideTimer = 0, watch = 0;

function build() {
    tipEl = document.createElement('div');
    tipEl.className = 'ftip';
    tipEl.id = 'ftip';
    tipEl.setAttribute('role', 'tooltip');
    tipEl.hidden = true;
    textEl = document.createElement('span');
    const arrow = document.createElement('i');
    arrow.className = 'ftip-a';
    tipEl.append(textEl, arrow);
    document.body.appendChild(tipEl);
}

/* above the element when there is room (else below), centred on it, kept inside the screen; the arrow points at it */
function place() {
    if (!current || !tipEl)
        return;
    const r = current.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight, m = 8;
    const above = r.top - h - 12 >= m;
    const left = Math.max(m, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - m));
    tipEl.style.top = `${above ? r.top - h - 10 : r.bottom + 10}px`;
    tipEl.style.left = `${left}px`;
    tipEl.dataset.side = above ? 'top' : 'bottom';
    tipEl.style.setProperty('--ax', `${Math.max(14, Math.min(r.left + r.width / 2 - left, w - 14))}px`);
}

function hide() {
    clearTimeout(hideTimer);
    clearInterval(watch);
    if (current)
        current.removeAttribute('aria-describedby');
    current = null;
    if (tipEl)
        tipEl.hidden = true;
}

/* autoHideMs: close by itself after that long (a tap, where there is no pointer leaving to close it) */
function show(el, autoHideMs = 0) {
    const text = el.getAttribute('data-ftip');
    if (!text)
        return;
    if (!tipEl)
        build();
    clearTimeout(hideTimer);
    if (current && current !== el)
        current.removeAttribute('aria-describedby');
    current = el;
    textEl.textContent = text;
    tipEl.hidden = false;
    el.setAttribute('aria-describedby', 'ftip');
    place();
    clearInterval(watch);
    // the list redraws itself every minute and menus close: do not leave the label behind
    watch = setInterval(() => {
        if (!current || !current.isConnected || !current.getClientRects().length)
            hide();
    }, 300);
    if (autoHideMs)
        hideTimer = setTimeout(hide, autoHideMs);
}

const host = e => e.target instanceof Element ? e.target.closest('[data-ftip]') : null;

document.addEventListener('pointerover', e => {
    const t = host(e);
    if (t && e.pointerType === 'mouse')
        show(t);
});
document.addEventListener('pointerout', e => {
    const t = host(e);
    if (t && t === current && e.pointerType === 'mouse' && !t.contains(e.relatedTarget) && document.activeElement !== t)
        hide();
});
document.addEventListener('focusin', e => {
    const t = host(e);
    if (t)
        show(t);
});
document.addEventListener('focusout', e => {
    if (host(e) === current)
        hide();
});
document.addEventListener('click', e => {
    const t = host(e);
    if (t && e.pointerType && e.pointerType !== 'mouse')
        show(t, 3500);   // a tap
    else if (!t && current)
        hide();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current)
        hide();
});
window.addEventListener('resize', hide);
document.addEventListener('scroll', place, true);
