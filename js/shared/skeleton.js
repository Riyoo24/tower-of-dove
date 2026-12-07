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

    /* ---- Reports: tab rows, then the title card, four number cards and a table (same boxes as admin/reports.js) ---- */
    function rpTabs(n) {
        return bar('44px', 'sk-h') + many(n, function (i) { return bar(['58px', '70px', '84px', '104px', '92px'][i % 5], 'sk-tabpill'); });
    }
    function rpBody() {
        return '<div class="card sk" aria-hidden="true">' + SR + '<div class="row" style="align-items:flex-start;gap:12px;flex-wrap:wrap">'
            + '<div style="min-width:0;flex:1 1 320px">' + bar('26%', 'sk-h') + bar('64%') + '</div>'
            + '<div class="sk-row">' + bar('112px', 'sk-btn') + bar('112px', 'sk-btn') + '</div></div></div>'
            + '<div class="grid g4" style="margin-top:16px" aria-hidden="true">' + many(4, ovKpi) + '</div>'
            + '<div class="card" style="margin-top:16px">' + table(5, 6) + '</div>';
    }

    /* ---- Calendar: toolbar, date title and the Day grid of four studios (same boxes as admin/calendar.js, 12 hours of 52px) ---- */
    function calBoard() {
        var blocks = [[10, 70], [150, 104], [330, 52], [28, 52], [210, 70], [400, 104], [90, 52], [270, 70]];
        var cols = many(4, function (c) {
            var b = '';
            [c * 2, c * 2 + 1].forEach(function (k) {
                var q = blocks[k % blocks.length];
                b += '<i class="sk-b" style="position:absolute;left:6px;right:6px;top:' + q[0] + 'px;height:' + q[1] + 'px;border-radius:8px"></i>';
            });
            return '<div class="cal-col"><div class="cal-colh" aria-hidden="true">' + bar(['58%', '52%', '62%', '56%'][c], 'sk-h') + bar('44%') + '</div>'
                + '<div class="cal-plot" style="height:624px">' + b + '</div></div>';
        });
        var hrs = many(12, function () { return '<span style="height:52px">' + bar('34px') + '</span>'; });
        return '<div class="sk" role="status" aria-label="Loading the calendar">' + SR
            + '<div class="cal-bar" aria-hidden="true"><div class="cal-nav">' + bar('34px', 'sk-btn') + bar('62px', 'sk-btn') + bar('34px', 'sk-btn') + bar('140px', 'sk-btn') + '</div>'
            + bar('128px', 'sk-btn') + bar('96px', 'sk-btn') + '<span style="margin-left:auto">' + bar('104px', 'sk-btn') + '</span></div>'
            + '<div class="row cal-title" style="justify-content:flex-start;gap:14px" aria-hidden="true">' + bar('220px', 'sk-h') + bar('300px') + '</div>'
            + '<div class="tw cal-scroll" aria-hidden="true"><div class="cal-day" style="--n:4;--row:52px">'
            + '<div class="cal-time"><div class="cal-colh"><b>&nbsp;</b><span>&nbsp;</span></div><div class="cal-hours">' + hrs + '</div></div>' + cols + '</div></div></div>';
    }
    /* ---- Audit Trail: same table as admin/audit.js draws while it loads (25 rows of 6 cells) ---- */
    function auditRows() {
        return '<div class="sk sk-table al-sk" role="status" aria-label="Loading the audit trail">' + SR
            + '<div class="sk-tr sk-th" aria-hidden="true">' + many(6, function () { return bar('52%'); }) + '</div>'
            + many(25, function (r) {
                return '<div class="sk-tr" aria-hidden="true">' + many(6, function (c) { return bar(W[(r * 3 + c * 5) % W.length]); }) + '</div>';
            }) + '</div>';
    }

    /* ---- Equipment Management: the real table (same headings, 52px thumbnail rows), cells shimmer ---- */
    function eqTable() {
        var heads = ['Equipment', 'Category', 'Owned', 'Out of service', 'Avail.', 'In use', 'Add-on price', 'Outside price', 'Rent options', 'Status', '<span class="eq-sr">More actions</span>'];
        var row = function (r) {
            return '<tr aria-hidden="true">'
                + '<td><div class="eqc"><i class="sk-b" style="width:52px;height:52px;border-radius:8px;flex:none"></i><div style="flex:1;min-width:0">'
                + bar(['78%', '64%', '86%', '70%'][r % 4], 'sk-h') + '<div style="height:6px"></div>' + bar(['56%', '72%', '48%', '62%'][r % 4]) + '</div></div></td>'
                + '<td>' + bar('70%') + '</td><td>' + bar('24px') + '</td><td>' + bar('24px') + '</td><td>' + bar('24px') + '</td><td>' + bar('24px') + '</td>'
                + '<td>' + bar('80%') + '</td><td>' + bar('80%') + '</td>'
                + '<td><div class="stk">' + bar('64px', 'sk-pill') + bar('64px', 'sk-pill') + '</div></td>'
                + '<td>' + bar('64px', 'sk-pill') + '</td><td>' + bar('28px', 'sk-pill') + '</td></tr>';
        };
        return '<div class="tw sk" role="status" aria-label="Loading equipment">' + SR + '<table><thead><tr>'
            + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + many(7, row) + '</tbody></table></div>';
    }
    /* ---- Studio management: the real studio card (photo, name + badge, text, size line, price + grip, three buttons) ---- */
    function studioCard(i) {
        return '<div class="card sx-card sk" aria-hidden="true">' + (i ? '' : SR)
            + '<div class="ph sk-b"></div>'
            + '<div class="row">' + bar('46%', 'sk-h') + bar('64px', 'sk-pill') + '</div>'
            + '<p class="mut">' + bar('92%') + '</p>'
            + '<div class="mut sx-meta">' + bar('34%') + bar('46%') + '</div>'
            + '<div class="sx-foot"><div class="sx-top">' + bar('28%', 'sk-h') + bar('72px', 'sk-btn') + '</div>'
            + '<div class="sx-act">' + many(3, function () { return bar('100%', 'sk-btn'); }) + '</div></div></div>';
    }

    var PLAN = [
        // admin
        ['#ovk', function () { return many(4, ovKpi); }],
        ['#bars', function () { return '<div class="sk tc-sk" aria-hidden="true">' + SR + '<span class="sk-b" style="display:block;height:100%;border-radius:8px"></span></div>'; }],   // the line chart: one shimmer block
        ['#rkpi', function () { return many(3, ovRet); }],
        ['#ost', function () { return many(4, ovStudio); }],      // four studio tiles (the real list is drawn from the studios table)
        ['#ovl', function () { return many(8, ovRow); }],         // Needs attention always has 8 rows
        ['#abk', function () { return table(7, 7, 5); }],
        ['#asess', function () { return many(2, panel); }],
        ['#ast', function () { return many(4, studioCard); }],
        ['#aeq', eqTable],
        ['#arn', function () { return '<div class="card">' + table(7, 7, 5) + '</div>'; }],   // same boxes as Bookings: a card with filter tabs and a 7-column table
        ['#apy', function () { return table(7, 6, 4); }],
        // admin: Transaction Records, Onsite booking, Onsite rental
        ['#cr-kp', function () { return many(5, crKpi); }],
        ['#cr-box', function () { return table(9, 10); }],
        ['#ob-studios', function () { return many(4, wiTile); }],
        ['#ob-slots', wiSlots],
        ['#or-cats', function () { return many(5, wiCat); }],
        ['#or-eq', function () { return many(6, wiEq); }],
        ['#acu', function () { return table(6, 6); }],
        ['#stf', function () { return table(4, 3); }],
        ['#cal', calBoard],
        ['#aud', auditRows],
        ['#rp-p', function () { return rpTabs(4); }, true],   // Reports: the "Period" tabs
        ['#rp-t', function () { return rpTabs(5); }, true],   // Reports: the "Report" tabs
        ['#rp', rpBody],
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

    window.todSkeleton = { fail: fail, avail: avail, account: accountPanel, slots: wiSlots };
    if (found.length)
        setTimeout(fail, 25000);
})();