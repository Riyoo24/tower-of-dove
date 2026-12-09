/* =====================================================================
   shared/skeleton.js - grey shimmer placeholders while Supabase answers
   A normal (non-module) script, loaded BEFORE boot.js, so the placeholders are on screen at once, while the
   page's ES modules are still being fetched. Each container below gets placeholders shaped like what will
   replace them (cards, table rows, KPI tiles). The page's own render code later does
   `container.innerHTML = ...`, which simply replaces the placeholders; nothing has to remove them.
   If the data never arrives (a failed request, or 25 seconds pass) the leftover placeholders turn into a
   short message with a "Try again" button instead of shimmering forever.
   Other scripts can call  window.todSkeleton.fail()  to do that at once.
   ===================================================================== */
(function () {
    'use strict';

    var bar = function (w, cls) { return '<i class="sk-b' + (cls ? ' ' + cls : '') + '" style="width:' + w + '"></i>'; };
    var many = function (n, fn) { var s = ''; for (var i = 0; i < n; i++) s += fn(i); return s; };
    var SR = '<span class="sk-sr">Loading</span>';
    var W = ['62%', '78%', '48%', '70%', '56%', '84%', '44%', '66%'];   // cell widths, varied so rows do not look stamped

    /* a studio / equipment card: picture, title + badge, two text lines, price and button */
    function card(i) {
        return '<div class="card sk sk-card" aria-hidden="true">' + (i ? '' : SR) + '<div class="sk-b sk-pic"></div>'
            + '<div class="sk-row">' + bar('46%', 'sk-h') + bar('22%', 'sk-pill') + '</div>'
            + bar('92%') + bar('70%')
            + '<div class="sk-row sk-foot">' + bar('30%', 'sk-h') + bar('34%', 'sk-btn') + '</div></div>';
    }
    /* a small number tile (admin overview) */
    function kpi(i) {
        return '<div class="card sk sk-kpi" aria-hidden="true">' + (i ? '' : SR) + bar('52%') + bar('34%', 'sk-num') + '</div>';
    }
    /* Admin overview placeholders. They are built from the SAME elements and classes as the real cards (a
       one-line text strip stands in for each line of text), so every placeholder is exactly as tall as the card
       that replaces it and nothing moves when the data arrives. css/overview-motion.css has the .sk-ln styles. */
    function ln(w, cls, h) {
        return '<span class="' + cls + ' sk-ln">&#8203;<i class="sk-b" style="width:' + w + (h ? ';height:' + h + 'px' : '') + '"></i></span>';
    }
    /* small text that sits in the card's own line (like the real <span class="mut">): same line height as the real one */
    function lni(w) {
        return '<span class="mut sk-lni">&#8203;<i class="sk-b" style="width:' + w + '"></i></span>';
    }
    /* the top number cards: label + big number */
    function ovKpi(i) {
        return '<div class="card kpi sk" aria-hidden="true">' + (i ? '' : SR) + lni('52%')
            + '<div class="num sk-ln">&#8203;<i class="sk-b" style="width:34%;height:26px"></i></div></div>';
    }
    /* the Equipment returns cards: label + big number + a line of small text */
    function ovRet(i) {
        return '<div class="card kpi sk" aria-hidden="true">' + (i ? '' : SR) + lni('52%')
            + '<div class="num sk-ln">&#8203;<i class="sk-b" style="width:34%;height:26px"></i></div>' + lni('70%') + '</div>';
    }
    /* a studio tile: name + status badge, and one line of small text */
    function ovStudio(i) {
        return '<div class="card sk" aria-hidden="true">' + (i ? '' : SR)
            + '<div class="row"><h3 class="sk-ln" style="width:44%">&#8203;<i class="sk-b" style="width:100%;height:16px"></i></h3><span class="b sk-ghost">Available</span></div>'
            + '<p class="mut sk-ln" style="margin-top:6px">&#8203;<i class="sk-b" style="width:72%"></i></p></div>';
    }
    /* a Needs attention row */
    function ovRow(i) {
        return '<li class="sk" aria-hidden="true">' + (i ? '' : SR) + '<span class="sk-ln" style="width:' + W[(i * 3) % W.length] + '">&#8203;<i class="sk-b" style="width:100%"></i></span></li>';
    }
    /* a short tile with a title + badge and one line (admin overview studios) */
    function tile(i) {
        return '<div class="card sk sk-tile" aria-hidden="true">' + (i ? '' : SR) + '<div class="sk-row">' + bar('40%', 'sk-h') + bar('24%', 'sk-pill') + '</div>' + bar('72%') + '</div>';
    }
    /* a wide panel (admin studio sessions: one per studio) */
    function panel(i) {
        return '<div class="card sk sk-panel" aria-hidden="true">' + (i ? '' : SR) + '<div class="sk-row">' + bar('26%', 'sk-h') + bar('16%', 'sk-pill') + '</div>'
            + bar('58%') + bar('40%') + '<div class="sk-row sk-foot">' + bar('22%', 'sk-btn') + bar('22%', 'sk-btn') + '</div></div>';
    }
    /* the big showcase slide on Home: one picture-sized shimmer with the caption bars on it */
    function slide(i) {
        return '<div class="slide sk sk-slide" aria-hidden="true">' + (i ? '' : SR)
            + '<div class="sk-cap">' + bar('16%', 'sk-pill') + bar('30%', 'sk-title') + bar('48%')
            + '<div class="sk-row sk-foot">' + bar('18%', 'sk-h') + bar('24%', 'sk-btn') + '</div></div></div>';
    }
    /* ---- Book a studio: shaped like the real page (room tabs, gallery, facts, booking panel) ---- */
    /* one room tab: photo, name + short line, price (same box as the real .rt, so nothing jumps) */
    function roomTab(i) {
        return '<div class="rt sk sk-rt" aria-hidden="true">' + (i ? '' : SR) + '<span class="rt-img sk-b"></span>'
            + '<span class="rt-t">' + bar('58%', 'sk-h') + bar('82%', 'sk-bk-sub') + '</span>' + bar('46px', 'sk-bk-price') + '</div>';
    }
    /* left column: main photo, five thumbnails, three fact tiles, About + Included gear */
    function bkLeft() {
        var th = many(5, function () { return '<i class="sk-b sk-bk-th"></i>'; });
        var fact = many(3, function () { return '<li><i class="sk-b sk-bk-ic"></i><span>' + bar('46px', 'sk-bk-sub') + bar('96px', 'sk-h') + '</span></li>'; });
        var lines = function (n) { return many(n, function (i) { return bar(['100%', '92%', '76%', '84%', '64%'][i % 5], 'sk-bk-ln'); }); };
        return '<div class="sk-bk sk-bk-left" role="status" aria-label="Loading studio details">' + SR
            + '<div class="sk-b sk-bk-stage"></div><div class="sk-bk-strip">' + th + '</div>'
            + '<ul class="sk-bk-facts">' + fact + '</ul>'
            + '<div class="sk-bk-about"><div class="card">' + bar('44%', 'sk-h') + lines(3) + '</div><div class="card">' + bar('50%', 'sk-h') + lines(5) + '</div></div></div>';
    }
    /* booking panel: name + price, quick chips, month header, weekdays, five weeks of days, key, Book now bar */
    function bkPanel() {
        var chips = [64, 82, 98, 108].map(function (w) { return bar(w + 'px', 'sk-bk-chip'); }).join('');
        var wk = many(7, function () { return bar('60%', 'sk-bk-wd'); });
        var days = many(35, function () { return '<i class="sk-b sk-bk-cd"></i>'; });
        var key = many(3, function (i) { return '<span><i class="sk-b sk-bk-dot"></i>' + bar(['58px', '88px', '84px'][i], 'sk-bk-ln') + '</span>'; });
        return '<div class="sk-bk sk-bk-panel" role="status" aria-label="Loading calendar">' + SR
            + '<div class="sk-bk-top">' + bar('34%', 'sk-bk-name') + bar('26%', 'sk-h') + '</div>'
            + '<div class="sk-bk-chips">' + chips + '</div>'
            + '<div class="sk-bk-head"><i class="sk-b sk-bk-nav"></i>' + bar('38%', 'sk-h') + '<i class="sk-b sk-bk-nav"></i></div>'
            + '<div class="sk-bk-cal">' + wk + days + '</div><div class="sk-bk-key">' + key + '</div>'
            + '<div class="sk-bk-cta">' + bar('100%', 'sk-bk-btn') + bar('64%', 'sk-bk-ln') + '</div></div>';
    }
    /* the carousel dots under the slide */
    function dots() {
        return many(5, function () { return '<i class="sk-b sk-dot" aria-hidden="true"></i>'; });
    }
    /* what the "Check availability" box shows while the request is running */
    function avail() {
        return '<div class="card sk sk-avail" role="status" aria-label="Checking availability">' + SR
            + '<div class="sk-row">' + bar('50%', 'sk-h') + bar('14%', 'sk-pill') + '</div>' + bar('62%')
            + '<div class="sk-row sk-chips">' + many(4, function () { return bar('', 'sk-chip'); }) + '</div></div>';
    }
    /* an overview list row */
    function li(i) {
        return '<li class="sk sk-li" aria-hidden="true">' + (i ? '' : SR) + bar(W[(i * 3) % W.length]) + '</li>';
    }
    /* a Contact Us row: round icon, a small label and a value line (same box as the real .ct-link) */
    function ctRow(i) {
        return '<li class="sk" aria-hidden="true">' + (i ? '' : SR)
            + '<div class="ct-link sk-ctrow"><i class="sk-b sk-ct-ico"></i>'
            + '<span class="sk-ct-txt">' + bar('30%') + bar(W[(i * 3 + 1) % W.length]) + '</span></div></li>';
    }
    /* a table: optional filter tabs, a heading row and n rows of cells */
    function table(cols, rows, tabs) {
        return '<div class="sk sk-table" role="status" aria-label="Loading">' + SR
            + (tabs ? '<div class="sk-tabs" aria-hidden="true">' + many(tabs, function () { return bar('', 'sk-tab'); }) + '</div>' : '')
            + '<div class="sk-tr sk-th" aria-hidden="true">' + many(cols, function (c) { return bar('52%'); }) + '</div>'
            + many(rows, function (r) {
                return '<div class="sk-tr" aria-hidden="true">' + many(cols, function (c) { return bar(W[(r * 3 + c * 5) % W.length]); }) + '</div>';
            }) + '</div>';
    }

    /* the My account panel: summary card on the left, then the Name / Email / Password cards (same boxes as account/profilePanel.js) */
    function accountPanel() {
        var field = function (lbl, wide) {
            return '<div' + (wide ? ' class="wide"' : '') + '>' + bar(lbl, 'sk-acct-lbl') + bar('100%', 'sk-acct-input') + '</div>';
        };
        var dl = many(3, function (i) {
            return '<div>' + bar('34%', 'sk-acct-dt') + bar(['72%', '40%', '56%'][i], 'sk-acct-dd') + '</div>';
        });
        return '<div class="acct sk" role="status" aria-label="Loading your account" aria-busy="true">' + SR
            + '<aside class="acct-card acct-summary" aria-hidden="true">'
            + '<i class="sk-b sk-acct-avatar"></i>' + bar('58%', 'sk-acct-name') + bar('30%', 'sk-acct-user') + '<dl>' + dl + '</dl></aside>'
            + '<div class="acct-main" aria-hidden="true">'
            + '<div class="acct-card"><div class="acct-body">' + bar('30%', 'sk-acct-h') + bar('78%')
            + '<div class="acct-fields">' + field('22%', true) + field('34%') + field('34%') + '</div></div>'
            + '<div class="acct-foot">' + bar('22%') + bar('150px', 'sk-btn') + '</div></div>'
            + '<div class="acct-card"><div class="acct-body">' + bar('34%', 'sk-acct-h') + bar('84%')
            + '<div class="acct-fields">' + field('30%') + field('52%') + '</div></div>'
            + '<div class="acct-foot">' + bar('30%') + bar('150px', 'sk-btn') + '</div></div>'
            + '<div class="acct-card"><div class="acct-body acct-pw"><div class="sk-acct-pwtxt">' + bar('26%', 'sk-acct-h') + bar('88%') + '</div>'
            + bar('190px', 'sk-btn') + '</div></div>'
            + '</div></div>';
    }

    /* ---- Rent tab ---- */
    /* the search box and the "In stock only" switch (same box as shared/eqFilter.js toolbarHtml) */
    function rentTools() {
        return '<div class="eq-tools sk-q" aria-hidden="true"><div class="eq-search">' + bar('100%', 'sk-search') + '</div>'
            + '<span class="sk-swrow">' + bar('', 'sk-sw') + bar('84px') + '</span></div>';
    }
    /* the category chips (All, Guitars, Amplifiers ...) */
    function rentCats() {
        return many(6, function (i) { return bar(['46px', '84px', '88px', '92px', '70px', '82px'][i], 'sk-tabpill'); });
    }
    /* the whole Rental summary card: title, how-will-you-use-it switch, booking picker, empty cart box, total, checkout button.
       It is put inside the real card (which is hidden meanwhile), so the card keeps its own size and position. */
    function rentSummary() {
        return '<div class="sk-in" role="status" aria-label="Loading rental summary">' + SR
            + bar('46%', 'sk-h2') + '<i class="sk-hr" aria-hidden="true"></i>'
            + bar('38%')
            + bar('100%', 'sk-seg')
            + bar('34%')
            + bar('100%', 'sk-field')
            + bar('100%', 'sk-cartbox')
            + '<div class="sk-row sk-tot">' + bar('16%', 'sk-h') + bar('12%', 'sk-h') + '</div>'
            + bar('100%', 'sk-cta')
            + '</div>';
    }

    /* ---- Transaction Records: five summary cards and the records table (same boxes as admin/transactionRecords.js) ---- */
    function crKpi(i) {
        return '<div class="rp-card sk" aria-hidden="true">' + (i ? '' : SR) + bar('58%', 'sk-cr-lbl') + bar('44%', 'sk-cr-num') + bar('72%', 'sk-cr-note') + '</div>';
    }
    /* ---- Onsite booking / Onsite rental: studio tiles, time slots, category chips, equipment cards ---- */
    function wiTile(i) {
        return '<div class="wi-tile sk sk-wi-tile" aria-hidden="true">' + (i ? '' : SR) + bar(['58%', '52%', '62%', '56%'][i % 4], 'sk-wi-t') + bar('42%', 'sk-wi-s') + '</div>';
    }
    function wiSlots() {
        return many(13, function (i) { return '<i class="sk sk-b sk-slot" aria-hidden="true">' + (i ? '' : SR) + '</i>'; });
    }
    function wiCat(i) {
        return '<i class="sk sk-b sk-wi-cat" aria-hidden="true" style="width:' + ['52px', '88px', '104px', '96px', '80px'][i % 5] + '">' + (i ? '' : SR) + '</i>';
    }
    function wiEq(i) {
        return '<li class="sk sk-wi-eq" aria-hidden="true">' + (i ? '' : SR) + '<i class="sk-b sk-wi-pic"></i>'
            + '<div class="sk-wi-txt">' + bar('36%', 'sk-wi-s') + bar(['72%', '60%', '80%'][i % 3], 'sk-wi-t') + bar('48%', 'sk-wi-s') + '</div>'
            + '<div class="sk-row">' + bar('30%', 'sk-wi-t') + bar('38%', 'sk-btn') + '</div></li>';
    }

    /* =====================================================================
       Admin placeholders. Each one is built from the REAL classes and the same order of elements as the module it
       stands in for (tabs, filter row, table with the real column order, group rows, cards), so the shape on screen
       before the data arrives is the shape after it. Static words (column headings, tab names, button names) keep
       their real width as a grey strip (.sk-gt, .sk-g); only the data is a plain bar (.sk-c).
       Styles: css/admin-skeleton.css. Every admin placeholder is wrapped in .sk-adm (display: contents), so it adds no box.
       ===================================================================== */
    var F = [1, 0.8, 0.92, 0.68, 0.86];   // width factors, so cells in a column are not all the same
    var BADGES = ['Confirmed', 'Pending', 'Completed'];
    function cb(w, i) { return '<i class="sk-b sk-c" style="width:' + Math.round(w * F[(i || 0) % F.length]) + 'px"></i>'; }
    function gt(txt) { return '<span class="sk-gt">' + txt + '</span>'; }                       // a heading word as a grey strip of the same width
    function gbtn(txt, cls) { return '<span class="btn ' + (cls || 'sm line') + ' sk-g" aria-hidden="true">' + txt + '</span>'; }
    function gbadge(txt) { return '<span class="b sk-ghost">' + txt + '</span>'; }
    function gtabs(list, cls) {
        return '<div class="tabs ' + (cls || '') + '" aria-hidden="true">' + list.map(function (t) { return '<button type="button" tabindex="-1" class="sk-g">' + t + '</button>'; }).join('') + '</div>';
    }
    /* a filter row of dropdowns: same .row as the real one; each select is a grey box of the select's own height */
    function gselects(widths, rowStyle) {
        return '<div class="row sk-sels" style="' + (rowStyle || 'justify-content:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:12px') + '" aria-hidden="true">'
            + widths.map(function (w) { return '<span class="sk-g sk-sel" style="width:' + w + 'px"></span>'; }).join('') + '</div>';
    }
    function adm(html, label) {
        return '<div class="sk sk-adm" role="status" aria-label="' + (label || 'Loading') + '">' + SR + html + '</div>';
    }
    /* one table cell from a spec: a number = a bar of that width, 'badge' / 'badge:Text', 'btn:Text', or ready HTML */
    function cell(spec, r) {
        if (typeof spec === 'number')
            return cb(spec, r);
        if (spec.charAt(0) === '<')
            return spec;
        var p = spec.split(':');
        if (p[0] === 'badge')
            return gbadge(p[1] || BADGES[r % 3]);
        if (p[0] === 'btn')
            return gbtn(p.slice(1).join(':'));
        return '';
    }
    var two = function (w, r) { return '<span class="sk-two">' + cb(w, r) + cb(w * 0.66, r + 2) + '</span>'; };
    /* cols = [heading, cell spec, optional class]; o.rows = row count; o.cls = <table> class; o.wrap = box class;
       o.open / o.closed = titles of the group rows (the .grp-row of tblGrouped: the closed group sits after the rows) */
    function gtable(cols, o) {
        var cn = cols.length, wrap = o.wrap || 'tw';
        var grp = function (t) {
            return '<tr class="grp-row"><td colspan="' + cn + '"><span class="grp-btn"><span class="grp-t">' + gt(t) + '</span><span class="grp-n">' + gt('00') + '</span></span></td></tr>';
        };
        var th = cols.map(function (c) { return '<th' + (c[2] ? ' class="' + c[2] + '"' : '') + '>' + (c[0] ? gt(c[0]) : '') + '</th>'; }).join('');
        var rows = many(o.rows, function (r) {
            return '<tr' + (o.rowCls ? ' class="' + o.rowCls + '"' : '') + '>' + cols.map(function (c) {
                return '<td' + (c[2] ? ' class="' + c[2] + '"' : '') + '>' + cell(c[1], r) + '</td>';
            }).join('') + '</tr>';
        });
        return '<div class="' + wrap + ' sk-tw" aria-hidden="true"><table class="' + (o.cls || '') + (o.open ? ' grouped' : '') + '"><thead><tr>' + th + '</tr></thead><tbody>'
            + (o.open ? grp(o.open) : '') + rows + (o.closed ? grp(o.closed) : '') + (o.foot || '') + '</tbody></table></div>';
    }

    /* ---- Bookings (#abk is the card): status tabs, then the table with its two groups ---- */
    function abk() {
        return adm(gtabs(['All', 'Pending', 'Confirmed', 'Active', 'Completed', 'Cancelled', 'Rejected'])
            + gtable([['Reference', 78], ['Customer', 104], ['Studio', 66], ['Date', 56], ['Time', 66], ['Duration', 40], ['Arrived', 84], ['Status', 'badge'], ['Payment', 'badge'], ['Actions', 'btn:Actions &#9662;']],
                { rows: 6, cls: 'bk-tbl', open: 'Active and upcoming', closed: 'Past and closed' }), 'Loading bookings');
    }
    /* ---- Studio sessions: one card per studio, in the order of sessions.js card() ---- */
    function ssCard() {
        var l = function (tag, cls, w) { return '<' + tag + ' class="' + cls + ' sk-ln" style="width:' + w + '">&#8203;<i class="sk-b" style="width:100%"></i></' + tag + '>'; };
        return '<article class="card ss-card sk-ss" aria-hidden="true">'
            + '<div class="ss-head"><div class="ss-title"><i class="ss-lamp free sk-b"></i>' + l('h3', '', '96px') + '</div><span class="b sk-ghost">Available</span></div>'
            + '<div class="ss-who"><div class="ss-cust">' + l('span', '', '140px') + '</div>' + l('span', 'ss-when', '120px') + '</div>'
            + '<div class="ss-time"><div class="ss-line"><b class="ss-status sk-ln" style="width:110px">&#8203;<i class="sk-b" style="width:100%"></i></b>' + l('span', 'ss-sub', '150px') + '</div>'
            + '<div class="ss-bar" aria-hidden="true"><i style="width:0"></i></div>'
            + '<div class="ss-ends"><span class="sk-ln" style="width:56px">&#8203;<i class="sk-b" style="width:100%"></i></span><span class="sk-ln" style="width:56px">&#8203;<i class="sk-b" style="width:100%"></i></span></div></div>'
            + '<div class="ss-foot"><span class="btn ss-btn sk-g">Start session</span><span class="btn ss-btn line sk-g">Extend</span></div></article>';
    }
    function asess() {
        return adm('<div class="ss-grid">' + many(4, ssCard) + '</div>', 'Loading studio sessions');
    }
    /* ---- Calendar: toolbar, title row, then the day grid (time column + one column per studio) ---- */
    function acal() {
        var ROW = 52, N = 4, HRS = 12;
        var blocks = [[[1, 2], [6, 1.5]], [[3, 1], [7, 2]], [[0, 1.5], [4, 2]], [[2, 2], [8, 1]]];   // [first hour, hours], two booking blocks per studio column
        var col = many(N, function (c) {
            var b = blocks[c % blocks.length].map(function (s) {
                return '<i class="sk-b sk-calb" style="top:' + Math.round(s[0] * ROW) + 'px;height:' + Math.round(s[1] * ROW - 2) + 'px"></i>';
            }).join('');
            return '<div class="cal-col"><div class="cal-colh"><b class="sk-ln" style="width:70px">&#8203;<i class="sk-b" style="width:100%"></i></b><span class="sk-ln" style="width:96px">&#8203;<i class="sk-b" style="width:100%"></i></span></div>'
                + '<div class="cal-plot" style="height:' + HRS * ROW + 'px">' + b + '</div></div>';
        });
        var hours = many(HRS, function () { return '<span style="height:' + ROW + 'px">' + gt('10 AM') + '</span>'; });
        return adm('<div class="cal-bar no-print" aria-hidden="true"><div class="cal-nav">' + gbtn('&lsaquo;', 'sm line cal-ic') + gbtn('Today') + gbtn('&rsaquo;', 'sm line cal-ic') + '<span class="sk-g sk-sel" style="width:150px"></span></div>'
            + gtabs(['Rooms', 'Equipment'], 'cal-seg') + gtabs(['Day', 'Week'], 'cal-seg') + gbtn('Print / PDF') + '</div>'
            + '<div class="row cal-title" style="justify-content:flex-start;gap:14px" aria-hidden="true"><h2 class="sk-ln" style="width:260px">&#8203;<i class="sk-b" style="width:100%"></i></h2><span class="cal-legend">' + many(5, function (i) { return '<span>' + gt(['Pending', 'Confirmed', 'In session', 'Completed', 'Free'][i]) + '</span>'; }) + '</span></div>'
            + '<p class="mut sk-ln" style="margin:0 0 8px;width:min(420px,80%)" aria-hidden="true">&#8203;<i class="sk-b" style="width:100%"></i></p>'
            + '<div class="tw cal-scroll sk-tw" aria-hidden="true"><div class="cal-day" style="--n:' + N + ';--row:' + ROW + 'px"><div class="cal-time"><div class="cal-colh"><b>&nbsp;</b><span>&nbsp;</span></div><div class="cal-hours">' + hours + '</div></div>' + col + '</div></div>', 'Loading calendar');
    }
    /* ---- Studio management: the studio cards, same order as studios.js (photo, name + status, text, facts, price + drag, buttons) ---- */
    function sxCard() {
        var l = function (tag, w, st) { return '<' + tag + ' class="sk-ln" style="width:' + w + (st || '') + '">&#8203;<i class="sk-b" style="width:100%"></i></' + tag + '>'; };
        return '<div class="card sx-card sk-sx" aria-hidden="true"><div class="ph sk-b"></div>'
            + '<div class="row"><h3 class="sk-ln" style="width:90px">&#8203;<i class="sk-b" style="width:100%;height:16px"></i></h3><span class="b sk-ghost">Available</span></div>'
            + '<p class="mut sk-ln" style="width:80%">&#8203;<i class="sk-b" style="width:100%"></i></p>'
            + '<div class="mut sx-meta">' + l('span', '90px') + l('span', '130px') + '</div>'
            + '<div class="sx-foot"><div class="sx-top"><b class="sk-ln" style="width:80px">&#8203;<i class="sk-b" style="width:100%"></i></b><span class="sx-seg"><span class="sx-grip sk-g">&#8942;&#8942; Drag</span></span></div>'
            + '<div class="sx-act"><span class="btn sk-g">Edit</span><span class="btn sk-g">Disable</span><span class="btn line sk-g">Delete</span></div></div></div>';
    }
    /* ---- Equipment: the card holds a table with the real 11 columns; the first one is thumbnail + name + one line ---- */
    function aeq() {
        var eqc = '<div class="eqc"><div class="eqthumb sk-b"></div><div>' + cb(120, 0) + '<div class="mut eqd">' + cb(150, 1) + '</div></div></div>';
        var chips = '<div class="stk"><span class="chip sk-g">Add-on</span><span class="chip sk-g">Outside</span></div>';
        return adm(gtable([['Equipment', eqc], ['Category', 70], ['Owned', 24], ['Out of service', 24], ['Avail.', 24], ['In use', 24], ['Add-on price', 56], ['Outside price', 56], ['Rent options', chips], ['Status', 'badge'], ['', '<span class="btn sm line menu-btn eq-more sk-g"><svg viewBox="0 0 24 24" aria-hidden="true"></svg></span>']],
            { rows: 6 }), 'Loading equipment');
    }
    /* ---- Rentals (#arn is not a card): source dropdown, status tabs, then a card holding the grouped table ---- */
    function arn() {
        return adm(gselects([190], 'margin-bottom:10px;justify-content:flex-start')
            + gtabs(['All', 'Pending', 'To issue', 'In Use', 'Due today', 'Overdue', 'Returned', 'Rejected'])
            + '<div class="card" aria-hidden="true">' + gtable([['Order', 78], ['Customer', 110], ['Items', 96], ['Rent type', 76], ['Pick-up', 80], ['Return', 80], ['Status', 'badge'], ['Actions', 'btn:Actions &#9662;']],
                { rows: 5, open: 'In use and upcoming', closed: 'Past and closed' }) + '</div>', 'Loading rentals');
    }
    /* ---- Payments (#apy is the card): three dropdowns, status tabs, grouped table ---- */
    function apy() {
        return adm(gselects([200, 200, 200]) + gtabs(['All', 'Pending', 'Unpaid', 'Verified', 'Rejected'])
            + gtable([['Reference', 78], ['Customer', 110], ['Amount', 60], ['Method', 56], ['Payment reference', 100], ['Status', 'badge'], ['Actions', 'btn:Verify']],
                { rows: 5, open: 'Open payments', closed: 'Past and closed' }), 'Loading payments');
    }
    /* ---- Customers (#acu is the card) ---- */
    function acu() {
        return adm(gtable([['Name', 112], ['Phone', 90], ['Account', 70], ['Bookings', 24], ['Rentals', 24], ['Total spent', 60], ['Status', 44], ['', 'btn:History']], { rows: 8 }), 'Loading customers');
    }
    /* ---- Settings > Staff accounts: owner sees Name, Email, Role, Status, Actions; staff see the first, third and fourth ---- */
    function stf() {
        var owner = true;
        try { owner = (JSON.parse(localStorage.getItem('tod_user') || 'null') || {}).role !== 'staff'; } catch (e) { /* storage blocked: draw the owner table */ }
        var cols = owner ? [['Name', 104], ['Email', 150], ['Role', 90], ['Status', 44], ['Actions', '<span class="sk-btns">' + gbtn('Reset password') + gbtn('Deactivate') + '</span>']]
            : [['Name', 104], ['Role', 90], ['Status', 44]];
        return adm(gtable(cols, { rows: 3 }), 'Loading staff accounts');
    }
    /* ---- Reports: Period tabs, Report tabs, title card, four number cards, trend chart, two ring panels (Analytics, the first report) ---- */
    function rpTabs(lbl, list) {
        return '<span class="mut sk-ln" style="align-self:center;margin-right:4px;width:' + (lbl.length * 8) + 'px" aria-hidden="true">&#8203;<i class="sk-b" style="width:100%"></i></span>'
            + list.map(function (t) { return '<button type="button" tabindex="-1" class="sk-g" aria-hidden="true">' + t + '</button>'; }).join('');
    }
    function rpHead() {
        return '<div class="card sk-rphead" style="margin-bottom:16px" aria-hidden="true"><div class="row" style="align-items:flex-start;gap:12px;flex-wrap:wrap"><div style="min-width:0;flex:1 1 320px">'
            + '<h2 class="sk-ln" style="width:200px">&#8203;<i class="sk-b" style="width:100%;height:18px"></i></h2><p class="mut sk-ln" style="width:min(520px,90%)">&#8203;<i class="sk-b" style="width:100%"></i></p></div>'
            + '<div class="rp-export no-print">' + gbtn('Download CSV') + gbtn('Save as PDF') + '</div></div></div>';
    }
    function rpKpi(i) {
        return '<div class="card kpi sk" aria-hidden="true">' + lni('50%') + '<div class="num sk-ln">&#8203;<i class="sk-b" style="width:46%;height:26px"></i></div>' + lni('72%') + '</div>';
    }
    function rpChart() {
        return '<div class="card tc" style="margin-top:16px" aria-hidden="true"><div class="tc-hd"><div><h3 class="sk-ln" style="width:180px">&#8203;<i class="sk-b" style="width:100%"></i></h3><div class="tc-row"><div class="tc-val sk-ln" style="width:90px">&#8203;<i class="sk-b" style="width:100%;height:26px"></i></div></div></div></div><div class="tc-plot sk-plot">' + chartShape() + '</div></div>';
    }
    function rpPanel() {
        return '<div class="card" aria-hidden="true"><h3 class="sk-ln" style="width:150px">&#8203;<i class="sk-b" style="width:100%"></i></h3><p class="mut sk-ln" style="margin:2px 0 8px;width:70%">&#8203;<i class="sk-b" style="width:100%"></i></p>'
            + '<div class="sk-ring"><i class="sk-b sk-donut"></i><span class="sk-legend">' + many(3, function (i) { return cb(110, i); }) + '</span></div></div>';
    }
    function rp() {
        return adm(rpHead() + '<div class="grid g4">' + many(4, rpKpi) + '</div>' + rpChart() + '<div class="grid ge" style="margin-top:16px">' + rpPanel() + rpPanel() + '</div>', 'Loading report');
    }
    /* the line / area chart shape used in Overview and Reports: grid lines and a soft wave, in the real .tc-plot box */
    function chartShape() {
        return '<svg viewBox="0 0 700 150" preserveAspectRatio="none" aria-hidden="true">'
            + [30, 70, 110, 150].map(function (y) { return '<line class="tc-grid" x1="0" x2="700" y1="' + y + '" y2="' + y + '"/>'; }).join('')
            + '<path class="sk-wave" d="M0 120 C70 100 110 70 175 82 S290 120 350 78 S470 30 540 60 S650 90 700 50 L700 150 L0 150 Z"/></svg>';
    }
    /* ---- Transaction Records: date presets + step bar, then the records table (real .cr-tbl columns and cell classes) ---- */
    function crPre() {
        var P = ['All dates', 'Today', 'Yesterday', 'This week', 'This month', 'Custom range'];
        return '<div class="sk-q" aria-hidden="true" style="display:contents"><div class="rp-chips">' + P.map(function (t) { return '<span class="rp-pill sk-g">' + t + '</span>'; }).join('') + '</div>'
            + '<div class="rp-step"><span class="rp-btn rp-stp sk-g">&lsaquo;</span><span class="rp-rng sk-ln" style="width:170px">&#8203;<i class="sk-b" style="width:100%"></i></span><span class="rp-btn rp-stp sk-g">&rsaquo;</span></div></div>';
    }
    function crBox() {
        var cus = '<b class="sk-ln" style="display:block;width:100px">&#8203;<i class="sk-b" style="width:100%"></i></b>';
        var sub = function (w, r) { return '<span class="rc-sub mut">' + cb(w, r) + '</span>'; };
        return adm(gtable([['Reference', 76, 'c-ref'], ['Customer', cus, 'c-cus'], ['Channel', 48, 'c-chn'], ['Service type', '<span class="cr-chip sk-g">Studio Booking</span>', 'c-svc'], ['Studio', 56, 'c-stu'],
            ['Date', 56, 'c-dat'], ['Status', 'badge:Completed', 'c-sta'], ['Total', 60, 'c-amt c-tot'], ['', 'btn:Details', 'c-det']],
            { rows: 10, wrap: 'cr-scroll', cls: 'cr-tbl', rowCls: 'cr-r' }), 'Loading transaction records');
    }
    /* ---- Audit trail: the same real .al-tbl columns; rows = one page (js/admin/audit.js) ---- */
    function auditBox(n) {
        var who = '<span class="al-name sk-ln" style="display:inline-block;width:90px">&#8203;<i class="sk-b" style="width:100%"></i></span>';
        var when = '<b class="sk-ln" style="display:block;width:70px">&#8203;<i class="sk-b" style="width:100%"></i></b><span class="mut sk-ln" style="display:block;width:50px">&#8203;<i class="sk-b" style="width:100%"></i></span>';
        return adm(gtable([['Time', when, 'c-time'], ['Staff', who, 'c-who'], ['Action', '<span class="al-chip sk-g">Payment verified</span>', 'c-act'], ['Description', 220, 'c-desc'], ['Reference', 76, 'c-ref'], ['', 'btn:Details', 'c-det']],
            { rows: n || 10, wrap: 'al-scroll', cls: 'al-tbl', rowCls: 'al-r' }), 'Loading the audit trail');
    }

    var PLAN = [
        // admin
        ['#ovk', function () { return many(4, ovKpi); }],
        ['#bars', function () { return '<div class="sk tc-sk" aria-hidden="true">' + SR + chartShape() + '</div>'; }],   // the line chart: grid lines and a soft wave
        ['#rkpi', function () { return many(3, ovRet); }],
        ['#ost', function () { return many(4, ovStudio); }],      // four studio tiles (the real list is drawn from the studios table)
        ['#ovl', function () { return many(8, ovRow); }],         // Needs attention always has 8 rows
        ['#abk', abk],
        ['#asess', asess],
        ['#ast', function () { return many(4, sxCard); }],
        ['#aeq', aeq],
        ['#arn', arn],
        ['#apy', apy],
        // admin: Transaction Records, Onsite booking, Onsite rental
        ['#cr-kp', function () { return many(5, crKpi); }],
        ['#cr-pre', crPre, true],   // the date presets and the period stepper (quiet: cleared, not replaced by a message, when loading fails)
        ['#cr-box', crBox],
        ['#ob-studios', function () { return many(4, wiTile); }],
        ['#ob-slots', wiSlots],
        ['#or-cats', function () { return many(5, wiCat); }],
        ['#or-eq', function () { return many(6, wiEq); }],
        ['#acu', acu],
        ['#stf', stf],
        ['#cal', acal],
        ['#aud', function () { return auditBox(25); }],
        ['#rp-p', function () { return adm(rpTabs('Period', ['Today', 'Week', 'Month', 'Custom range']), 'Loading').replace('class="sk sk-adm"', 'class="sk-q sk-adm"'); }, true],   // Reports: the "Period" tabs
        ['#rp-t', function () { return adm(rpTabs('Report', ['Analytics', 'Booking', 'Sales', 'Rental', 'Customer', 'Inventory', 'Returns']), 'Loading').replace('class="sk sk-adm"', 'class="sk-q sk-adm"'); }, true],   // Reports: the "Report" tabs
        ['#rp', rp],
        // customer
        ['#cs', function () { return many(4, roomTab); }],            // the four room tabs of Book a studio
        ['#eq', function () { return many(6, card); }],
        ['#mybk', function () { return many(3, panel); }],
        ['#myrent', function () { return many(3, panel); }],
        ['#c-rent #eq-toolbar', rentTools, true],            // the search box + "In stock only" switch (third item: quiet)
        ['#c-rent #eq-cats', rentCats, true],                // the category chips
        // My account page (the profile forms are drawn by js/account/profilePanel.js)
        ['#account-profile', accountPanel],
        // home page
        ['#rs-detail', function () { return slide(0); }],     // the "Our rooms" gallery (drawn by js/home/carousel.js)
        ['#equipment-grid', function () { return many(4, card); }],
        // Contact Us: the three info lists (filled by js/home/contact.js)
        ['#ct-touch', function () { return many(2, ctRow); }],
        ['#ct-follow', function () { return many(2, ctRow); }],
        ['#ct-visit', function () { return many(3, ctRow); }]
    ];

    /* the Overview shows today's date at once (admin/overview.js writes the same text later) */
    var ovSub = document.querySelector('#a-over .sub');
    if (ovSub)
        ovSub.textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + '. Here is what is happening right now.';

    var found = [], quiet = [];
    PLAN.forEach(function (p) {
        var el = document.querySelector(p[0]);
        if (el && !el.firstElementChild) {   // only an empty container: never touch anything already drawn
            el.innerHTML = p[1]();
            (p[2] ? quiet : found).push(el);
        }
    });

    /* ---- Rent tab: the Rental summary card shows a placeholder until the equipment list has been drawn ---- */
    var rsum = document.querySelector('#c-rent .rsum-card'), eqBox = document.getElementById('eq');
    function releaseSummary() {
        if (!rsum)
            return;
        var ph = rsum.querySelector(':scope > .sk-in');
        if (ph)
            ph.remove();
        rsum.classList.remove('sk-hold');
        rsum.removeAttribute('aria-busy');
    }
    if (rsum && eqBox && eqBox.firstElementChild && eqBox.firstElementChild.classList.contains('sk')) {
        rsum.classList.add('sk-hold');   // css/skeleton-extra.css hides the real card content while this is set
        rsum.setAttribute('aria-busy', 'true');
        rsum.insertAdjacentHTML('afterbegin', rentSummary());
        new MutationObserver(function (_, mo) {
            if (eqBox.firstElementChild && !eqBox.querySelector('.sk')) {   // the real cards (or the failure message) replaced the placeholders
                releaseSummary();
                mo.disconnect();
            }
        }).observe(eqBox, { childList: true });
    }

    /* ---- Book a studio: the left column and the booking panel show placeholders until the studios are drawn ---- */
    var bkLay = document.querySelector('#c-book .bk-layout'), bkTabs = document.getElementById('cs');
    function releaseBook() {
        if (!bkLay)
            return;
        bkLay.classList.remove('bk-sk');
        Array.prototype.forEach.call(bkLay.querySelectorAll('.sk-bk'), function (el) { el.remove(); });
    }
    if (bkLay && bkTabs && bkTabs.firstElementChild && bkTabs.firstElementChild.classList.contains('sk')) {
        bkLay.classList.add('bk-sk');   // css/skeleton-extra.css hides the real (still empty) content while this is set
        bkLay.querySelector('.bk-left').insertAdjacentHTML('afterbegin', bkLeft());
        bkLay.querySelector('.bk-panel').insertAdjacentHTML('afterbegin', bkPanel());
        new MutationObserver(function (_, mo) {
            if (bkTabs.firstElementChild && !bkTabs.querySelector('.sk')) {   // the real tabs (or the failure message) replaced the placeholders
                releaseBook();
                mo.disconnect();
            }
        }).observe(bkTabs, { childList: true });
    }

    /* ---- Contact Us map: shimmer over the frame until the map iframe has loaded (js/home/contact.js removes it) ---- */
    var ctMap = document.getElementById('ct-map');
    if (ctMap && !ctMap.firstElementChild) {
        ctMap.classList.add('sk-map');
        ctMap.setAttribute('aria-busy', 'true');
        setTimeout(function () {   // safety: never shimmer forever
            ctMap.classList.remove('sk-map');
            ctMap.removeAttribute('aria-busy');
        }, 25000);
    }

    /* ---- the studio picker in the hero's "Check a time" card: shimmer until its options are drawn ---- */
    var qs = document.getElementById('qs');
    if (qs && !qs.firstElementChild) {
        qs.classList.add('sk-field');
        qs.setAttribute('aria-busy', 'true');
        new MutationObserver(function (_, mo) {
            if (!qs.firstElementChild)
                return;
            qs.classList.remove('sk-field');
            qs.removeAttribute('aria-busy');
            mo.disconnect();
        }).observe(qs, { childList: true });
    }

    /* ---- pictures: studio photos, equipment photos, slide photos, reviewer faces ----
       css/components.css shows a shimmer until the photo has really loaded. Here we only mark each <img>.
       The "load" and "error" events do not bubble, so they are caught in the capture phase, which also covers
       pictures that are drawn later by the render code. The class on <html> keeps the pictures visible if this
       script never runs. */
    var root = document.documentElement;
    root.classList.add('sk-imgs');
    function mark(img) {
        if (!img.complete)
            return;
        img.classList.add(img.naturalWidth ? 'is-loaded' : 'is-failed');
    }
    function sweep() {   // safety net for a picture whose event was missed (cached images, a very fast load)
        Array.prototype.forEach.call(document.querySelectorAll('img:not(.is-loaded):not(.is-failed)'), mark);
    }
    document.addEventListener('load', function (e) {
        if (e.target && e.target.tagName === 'IMG') {
            e.target.classList.remove('is-failed');
            e.target.classList.add('is-loaded');
        }
    }, true);
    document.addEventListener('error', function (e) {
        if (e.target && e.target.tagName === 'IMG')
            e.target.classList.add('is-failed');
    }, true);
    sweep();
    var sweeps = 0, sweeper = setInterval(function () {
        sweep();
        if (++sweeps >= 20)
            clearInterval(sweeper);
    }, 500);

    function pending() {
        return found.filter(function (el) { return el.isConnected && el.firstElementChild && el.firstElementChild.classList.contains('sk'); });
    }

    /* Replace whatever placeholders are still showing with a message and a retry button. */
    function fail() {
        quiet.forEach(function (el) {
            if (el.isConnected && el.firstElementChild && (el.firstElementChild.classList.contains('sk-b') || el.firstElementChild.classList.contains('sk-q')))
                el.innerHTML = '';
        });
        releaseSummary();
        releaseBook();
        if (qs)
            qs.classList.remove('sk-field');
        pending().forEach(function (el) {
            el.innerHTML = '<div class="sk-fail" role="alert"><span>Could not load this yet. Check your connection.</span>'
                + '<button type="button" class="btn sm line" data-sk-retry>Try again</button></div>';
        });
    }

    document.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('[data-sk-retry]'))
            location.reload();
    });

    window.todSkeleton = { fail: fail, avail: avail, account: accountPanel, slots: wiSlots, audit: auditBox };
    if (found.length)
        setTimeout(fail, 25000);
})();