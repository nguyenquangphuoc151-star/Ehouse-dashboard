/*
 * render.js – Vẽ dashboard E-House từ data.json (dùng chung cho index.html và bản xem trước ở admin.html).
 *   EHouseRender.render(rootElement, data, history, images, opts)
 *     images = data/images.json ({ cover, chw: { STT: [..] } }), opts.nav = 'hash' (index.html: tab theo địa chỉ #…)
 *     hoặc mặc định 'var' (admin: chuyển tab bằng biến, không đổi địa chỉ trang).
 * Mỗi tab là 1 trang (<section class="page" data-page="…">); biểu đồ Chart.js chỉ tạo khi tab đó hiện.
 * Cần Chart.js 4 được nạp trước (S-curve).
 */
(function (root) {
  'use strict';

  var STATUS_ORDER = ['CHẬM', 'CHẬM NHẸ', 'ĐÚNG KH', 'XONG', 'CHƯA ĐẾN', 'CHƯA CÓ KH'];
  var STATUS = {
    'XONG': { cls: 'st-XONG', icon: '✓', color: '#0ca30c' },
    'ĐÚNG KH': { cls: 'st-DUNGKH', icon: '●', color: '#2a78d6' },
    'CHẬM NHẸ': { cls: 'st-CHAMNHE', icon: '▲', color: '#eb6834' },
    'CHẬM': { cls: 'st-CHAM', icon: '▼', color: '#d03b3b' },
    'CHƯA ĐẾN': { cls: 'st-CHUADEN', icon: '○', color: '#a9a79f' },
    'CHƯA CÓ KH': { cls: 'st-CHUACOKH', icon: '–', color: '#d3d1c9' }
  };
  var C = { blue: '#2a78d6', teal: '#0e9f8f', plan: '#a9a79f', red: '#d03b3b', amber: '#c98500', grid: '#e9edf3', axis: '#cfd6e0', muted: '#8a93a3', ink: '#141a24' };
  // Màu theo phòng: gán theo thứ tự khu vực trong dữ liệu, từ phòng thứ 4 quay vòng thêm màu
  var AREA_COL = [['#2a78d6', '#e6f0fc'], ['#0e9f8f', '#e1f5f2'], ['#7a5af5', '#efebfe'], ['#d9822b', '#fdf0e3'], ['#c2417a', '#fbe6ef'], ['#5b6b7f', '#eceff3']];
  var PAGES = [
    { id: 'tong-quan', t: 'Tổng quan', ic: 'home' }, { id: 'moc-chinh', t: 'Mốc chính', ic: 'flag' },
    { id: 'clear-hot-work', t: 'Clear Hot Work', ic: 'fire' }, { id: 'tien-do', t: 'S-curve & Discipline', ic: 'chart' },
    { id: 'can-chu-y', t: 'Cần chú ý', ic: 'bell' }, { id: 'chi-tiet', t: 'Chi tiết', ic: 'list' }, { id: 'gantt', t: 'Gantt', ic: 'gantt' }
  ];
  // Địa chỉ cũ (một cột dài) → tab mới
  var OLD_HASH = { kpi: 'tong-quan', khu: 'tong-quan', moc: 'moc-chinh', chw: 'clear-hot-work', scurve: 'tien-do', disc: 'tien-do', chuy: 'can-chu-y', vande: 'can-chu-y', bang: 'chi-tiet' };
  var ICON = {
    home: '<path d="M3 11 12 4l9 7M5 10v10h14V10"/>', flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    chart: '<path d="M4 20V4M4 20h16M7 15l4-5 3 3 5-7"/>', bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>', gantt: '<path d="M4 6h9M8 12h10M6 18h7"/>',
    fire: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-6 1 2 2 2 2 2s-1-4 1-7z"/>', check: '<path d="M5 12l5 5 9-10"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/>', alert: '<path d="M12 4 2 20h20zM12 10v4M12 17v.5"/>',
    box: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>', play: '<path d="M7 5v14l11-7z"/>', end: '<path d="M6 4v16M6 5h11l-2 4 2 4H6"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6"/>', issue: '<path d="M4 5h16v11H8l-4 4zM9 9h6M9 12h4"/>'
  };

  var charts = [];
  var cleanups = [];
  var varPage = 'tong-quan';   // tab đang xem ở chế độ 'var' (admin) – giữ khi vẽ lại bản xem trước
  var renderMode = 'var';      // 'hash' = index.html; 'var' = bản xem trước trong admin (hiện thêm địa chỉ ô Excel của mốc)

  // ---------- Định dạng ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function dayNum(iso) { if (!iso) return null; var p = iso.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
  function isoOf(n) { var d = new Date(Math.round(n) * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  /** Ngày hôm nay theo giờ máy người xem (số ngày kiểu UTC để so với dayNum). */
  function todayNum() {
    // ?today=YYYY-MM-DD trên địa chỉ trang: giả lập ngày (chỉ để xem thử)
    var q = (typeof location !== 'undefined') ? new URLSearchParams(location.search).get('today') : null;
    if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return dayNum(q);
    var n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 86400000;
  }
  function fmtDate(iso) { if (!iso) return '—'; var p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function fmtShort(iso) { if (!iso) return '—'; var p = iso.split('-'); return p[2] + '/' + p[1]; }
  function fmtPct(v, dg) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return (v * 100).toFixed(dg === undefined ? 1 : dg).replace('.', ',') + '%';
  }
  function fmtDev(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    var s = (v * 100).toFixed(1);
    if (s === '-0.0') s = '0.0';
    return (v > 0 && s !== '0.0' ? '+' : '') + s.replace('.', ',') + '%';
  }
  function devCls(v) { if (v === null || v === undefined) return ''; return v >= -0.02 ? 'dev-ok' : (v >= -0.1 ? 'dev-warn' : 'dev-bad'); }
  function fmtNum(n) { if (n === null || n === undefined) return '—'; return Number(n).toLocaleString('vi-VN', { maximumFractionDigits: 2 }); }
  function fmtDateTime(s) {
    if (!s) return '—';
    var d = new Date(s); if (isNaN(d)) return esc(s);
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function clamp01(v) { return Math.max(0, Math.min(1, v || 0)); }
  function stInfo(s) { return STATUS[s] || { cls: '', icon: '·', color: C.plan }; }
  /** Nhãn trạng thái: viền + chấm màu. */
  function badge(s) {
    if (!s) return '<span class="qty-na">—</span>';
    return '<span class="badge ' + stInfo(s).cls + '">' + esc(s) + '</span>';
  }
  function devHtml(v) { return '<span class="dev ' + devCls(v) + '">' + fmtDev(v) + '</span>'; }
  function devPill(v) { return '<span class="dev-pill ' + devCls(v) + '">' + fmtDev(v) + '</span>'; }
  function svg(k, w) { w = w || 18; return '<svg viewBox="0 0 24 24" width="' + w + '" height="' + w + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[k] + '</svg>'; }
  /** Vòng % (SVG), p = 0..1 */
  function ring(p, col, r, sw) {
    r = r || 46; sw = sw || 10;
    var c = 2 * Math.PI * r, s = r + sw / 2;
    return '<svg viewBox="0 0 ' + (2 * s) + ' ' + (2 * s) + '" aria-hidden="true"><circle cx="' + s + '" cy="' + s + '" r="' + r + '" fill="none" stroke="#e9edf3" stroke-width="' + sw + '"/>' +
      (clamp01(p) <= 0 ? '' : '<circle cx="' + s + '" cy="' + s + '" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-dasharray="' +
      (c * clamp01(p)).toFixed(2) + ' ' + c.toFixed(2) + '"/>') + '</svg>';
  }
  function areaIndex(d, name) {
    var i = -1;
    (d.areas || []).forEach(function (a, k) { if (i < 0 && a.name === name) i = k; });
    return i;
  }
  function areaCol(d, name) { var i = areaIndex(d, name); return AREA_COL[(i < 0 ? AREA_COL.length - 1 : i) % AREA_COL.length]; }
  /** style="--ac:…;--as:…" theo phòng */
  function acStyle(d, name) { var c = areaCol(d, name); return '--ac:' + c[0] + ';--as:' + c[1]; }
  function shortArea(name, data) {
    var a = (data.areas || []).filter(function (x) { return x.name === name; })[0];
    return a ? a.short : (name || '');
  }
  function aChip(d, name) { return '<span class="a-chip" style="' + acStyle(d, name) + '">' + esc(shortArea(name, d)) + '</span>'; }
  function pageHead(title, sub) { return '<div class="ph-t"><h2>' + title + '</h2>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>'; }
  /** Ô (thẻ) có tiêu đề + icon; more = id tab cho link "Xem chi tiết →" */
  function tile(cls, icon, title, body, more, moreTxt, style) {
    return '<section class="c ' + cls + '"' + (style ? ' style="' + style + '"' : '') + '><h3><span class="ic">' + svg(icon, 16) + '</span><span class="h3t">' + title + '</span>' +
      (more ? '<a class="more" href="#' + more + '" data-go="' + more + '">' + (moreTxt || 'Xem chi tiết →') + '</a>' : '') + '</h3>' + body + '</section>';
  }

  // Danh sách phẳng: activity cấp 1 + task con (có tên cha)
  function flatten(data) {
    var out = [];
    (data.activities || []).forEach(function (a) {
      out.push(a);
      (a.children || []).forEach(function (c) { out.push(Object.assign({ parentName: a.name }, c, { area: c.area || a.area })); });
    });
    return out;
  }
  function isSlow(s) { return s === 'CHẬM' || s === 'CHẬM NHẸ'; }
  function slowList(d) { return flatten(d).filter(function (a) { return isSlow(a.status); }).sort(function (x, y) { return (x.dev || 0) - (y.dev || 0); }); }

  // ---------- Đầu trang + menu tab ----------
  function renderHeader(d) {
    var m = d.meta || {};
    return '<header class="top"><div class="top-in"><div class="top-t"><small>DASHBOARD TIẾN ĐỘ E-HOUSE · STTP2B</small><h1>' + esc(m.project) + '</h1></div>' +
      '<div class="pills"><span class="pill cut">Cut-off <b>' + fmtDate(m.cutoff) + '</b></span>' +
      '<span class="pill">Hôm nay <b>' + fmtDate(isoOf(todayNum())) + '</b></span>' +
      '<span class="pill">Cập nhật lúc <b>' + fmtDateTime(m.generatedAt) + '</b></span>' +
      (m.preparedBy ? '<span class="pill">Người lập <b>' + esc(m.preparedBy) + '</b></span>' : '') +
      '</div></div></header>';
  }
  function pageList(d) {
    return PAGES.filter(function (p) {
      if (p.id === 'moc-chinh') return (d.milestones || []).length > 0;
      if (p.id === 'clear-hot-work') return chwRooms(d).length > 0;
      return true;
    });
  }
  function renderNav(d, pages) {
    var nSlow = slowList(d).length;
    return '<nav class="tabs" aria-label="Các trang dashboard"><div class="tabs-in">' + pages.map(function (p) {
      return '<a href="#' + p.id + '" data-go="' + p.id + '" data-tab="' + p.id + '">' + svg(p.ic) + '<span>' + p.t + '</span>' +
        (p.id === 'can-chu-y' && nSlow ? '<span class="cnt" title="' + nSlow + ' activity / task con đang CHẬM hoặc CHẬM NHẸ">' + nSlow + '</span>' : '') + '</a>';
    }).join('') + '</div></nav>';
  }

  // ---------- Mốc chính: dữ liệu ----------
  function findAct(d, ms) {
    var acts = d.activities || [];
    if (ms.parentId) {
      var p = acts.filter(function (a) { return a.id === ms.parentId; })[0];
      return p ? (p.children || []).filter(function (c) { return c.row === ms.activityRow; })[0] : null;
    }
    return acts.filter(function (a) { return a.id === ms.activityId; })[0] || null;
  }
  /**
   * Danh sách mốc (sắp theo ngày) kèm trạng thái:
   *  done  = đã đạt: mốc Kết thúc → activity XONG; mốc Bắt đầu → activity đã có % HT > 0 (hoặc XONG)
   *  alert = chưa đạt và (đã qua ngày mốc, hoặc activity CHẬM/CHẬM NHẸ, hoặc có task con CHẬM/CHẬM NHẸ)
   *  todo  = còn lại
   */
  function milestoneItems(d) {
    var today = todayNum();
    var list = (d.milestones || []).map(function (ms, i) { return { ms: ms, i: i }; })
      .sort(function (x, y) { return (x.ms.date || '').localeCompare(y.ms.date || '') || x.i - y.i; });
    return list.map(function (o, k) {
      var ms = o.ms, a = findAct(d, ms);
      var day = dayNum(ms.date), diff = day - today;
      var slowKids = a ? (a.children || []).filter(function (c) { return isSlow(c.status); }) : [];
      var reached = !!a && (a.status === 'XONG' || (ms.type === 'start' && (a.pct || 0) > 0));
      var state = reached ? 'done' : ((diff < 0 || (a && isSlow(a.status)) || slowKids.length) ? 'alert' : 'todo');
      return {
        n: k + 1, ms: ms, a: a, day: day, diff: diff, slowKids: slowKids, state: state,
        icon: ms.type === 'start' ? '▶' : (ms.type === 'end' ? '■' : '◆'),
        name: String(ms.title || '').replace(/^(Bắt đầu|Kết thúc)\s+/i, '')
      };
    });
  }
  function msChip(it) {
    // Activity XONG → DONE; mốc Bắt đầu đã khởi công (HT > 0) nhưng activity chưa xong → ĐÃ BẮT ĐẦU
    if (it.state === 'done') return '<span class="mx-chip ok">✓ ' + (it.a && it.a.status === 'XONG' ? 'DONE' : 'ĐÃ BẮT ĐẦU') + '</span>';
    if (it.diff < 0) return '<span class="mx-chip bad">Trễ ' + (-it.diff) + ' ngày</span>';
    if (it.diff === 0) return '<span class="mx-chip bad">Hôm nay</span>';
    return '<span class="mx-chip' + (it.state === 'alert' ? ' warn' : '') + '">Còn ' + it.diff + ' ngày</span>';
  }
  function msStateText(it) {
    if (it.state === 'done') return 'đã đạt';
    var t = it.diff < 0 ? 'trễ ' + (-it.diff) + ' ngày' : (it.diff === 0 ? 'đến hạn hôm nay' : 'còn ' + it.diff + ' ngày');
    return it.state === 'alert' ? 'cần chú ý, ' + t : t;
  }
  function msBar(pct, plan) {
    return '<div class="mx-bar"><i class="mx-fill" style="width:' + (clamp01(pct) * 100).toFixed(1) + '%"></i>' +
      (plan !== null && plan !== undefined ? '<b class="mx-plan" style="left:' + (clamp01(plan) * 100).toFixed(1) + '%"></b>' : '') + '</div>';
  }
  /**
   * Mốc tiếp theo: ưu tiên (1) mốc trễ sớm nhất chưa đạt, (2) mốc chưa đạt gần nhất trong tương lai, (3) tất cả đã đạt (it = null).
   * tp = % thời gian đã trôi từ mốc trước (ngày khác) tới mốc này (vòng đếm ngược).
   */
  function msHero(items) {
    var today = todayNum();
    var late = items.filter(function (it) { return it.state !== 'done' && it.diff < 0; })[0];
    var h = late || items.filter(function (it) { return it.state !== 'done' && it.diff >= 0; })[0];
    if (!h) return { it: null, late: false, tp: 1 };
    var lo = Math.min.apply(null, items.map(function (it) { return it.day; }).concat([today])) - 6, prev = lo;
    items.forEach(function (it) { if (it.day < h.day && it.day > prev) prev = it.day; });
    var tp = late ? 1 : (h.day > prev ? Math.max(0, Math.min(1, (today - prev) / (h.day - prev))) : 1);
    return { it: h, late: !!late, tp: tp };
  }
  function cdText(h) { return h.diff < 0 ? 'Trễ ' + (-h.diff) + ' ngày' : (h.diff === 0 ? 'Hôm nay' : h.diff + ' ngày nữa'); }

  // ---------- Ảnh bìa + ảnh Clear hot work ----------
  function coverInfo(d, images) {
    var im = chwImages(images);
    if (im.cover) return { url: chwImgUrl(im.cover), kind: 'cover', ar: imgRatio(im.cover) };
    var keys = Object.keys(im.byStt).sort(sttCmp);
    for (var i = 0; i < keys.length; i++) {
      var e = (im.byStt[keys[i]] || []).filter(function (x) { return x && (x.url || x.path) && !chwFailed[chwImgUrl(x)]; })[0];
      if (e) return { url: chwImgUrl(e), kind: 'chw', stt: keys[i], ar: imgRatio(e) };
    }
    return null;
  }
  /** Tỉ lệ khung ảnh "w / h" theo kích thước thật trong images.json; không có → 16 / 9 */
  function imgRatio(e) {
    var w = e && +e.w, h = e && +e.h;
    return w > 0 && h > 0 ? Math.round(w) + ' / ' + Math.round(h) : '16 / 9';
  }
  // Hình E-House vẽ đơn giản (khi chưa có ảnh nào)
  var EHOUSE_SVG = '<svg class="ov-fallback" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
    '<defs><linearGradient id="ov-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f2f5c"/><stop offset=".6" stop-color="#1c5cab"/><stop offset="1" stop-color="#0e9f8f"/></linearGradient></defs>' +
    '<rect width="400" height="260" fill="url(#ov-bg)"/>' +
    '<g fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2" stroke-linejoin="round">' +
    '<path d="M90 170 L200 120 L320 150 L210 205 Z" fill="rgba(255,255,255,.10)"/><path d="M90 170 V110 L200 62 V120"/><path d="M200 62 L320 92 V150"/>' +
    '<path d="M90 110 L210 140 L320 92"/><path d="M210 140 V205"/><path d="M120 128 V170 M150 141 V184 M180 154 V197"/>' +
    '<path d="M235 133 V196 M265 122 V183 M295 110 V168"/><path d="M60 190 L210 228 L350 175" stroke-dasharray="6 6"/></g></svg>';

  // ---------- Trang Tổng quan ----------
  var KPI_TILES = [
    ['k2', 'XONG', 'check', 'activity đã hoàn thành'], ['k1', 'ĐÚNG KH', 'clock', 'đang thi công đúng tiến độ'],
    ['k3', 'CHẬM / CHẬM NHẸ', 'alert', ''], ['k4', 'CHƯA ĐẾN', 'box', 'chưa tới ngày bắt đầu']
  ];
  function statusStack(counts, total) {
    var segs = '', leg = '';
    STATUS_ORDER.forEach(function (s) {
      var n = (counts && counts[s]) || 0;
      if (!n) return;
      segs += '<i class="' + stInfo(s).cls + '" style="flex:' + n + '" title="' + esc(s) + ': ' + n + '"></i>';
      leg += '<span class="' + stInfo(s).cls + '"><i></i>' + esc(s) + ' <b>' + n + '</b></span>';
    });
    return '<div class="stack" role="img" aria-label="Phân bố trạng thái trên ' + total + ' activity">' + segs + '</div><div class="stack-legend">' + leg + '</div>';
  }
  function areaCard(d, a) {
    var col = areaCol(d, a.name);
    return '<section class="c area s4" style="' + acStyle(d, a.name) + '"><div class="ah"><div><div class="an">' + esc(a.short) + '</div>' +
      '<div class="al">' + a.count + ' activity · ' + fmtShort(a.start) + ' → ' + fmtDate(a.end) + '</div></div>' +
      '<div class="gauge" role="img" aria-label="Hoàn thành ' + fmtPct(a.pct) + '">' + ring(a.pct, col[0], 30, 8) + '<b>' + fmtPct(a.pct, 0) + '</b></div></div>' +
      statusStack(a.counts, a.count) +
      '<div class="ar"><span>Kế hoạch <b>' + fmtPct(a.plan) + '</b></span><span>Lệch ' + devHtml(a.dev) + '</span></div></section>';
  }
  function discColor(i) { return 'hsl(' + ((205 + i * 47) % 360) + ' 62% 46%)'; }
  function discRows(list) {
    return list.map(function (x, i) {
      return '<div class="drow" style="--dc:' + discColor(i) + '"><span class="dn">' + esc(x.disc) + '</span>' +
        '<div class="dbar" role="img" aria-label="' + esc(x.disc) + ': KH ' + fmtPct(x.plan) + ', hoàn thành ' + fmtPct(x.pct) + '"><span class="p" style="width:' + (clamp01(x.plan) * 100).toFixed(1) + '%"></span>' +
        '<span class="a" style="width:' + (clamp01(x.pct) * 100).toFixed(1) + '%"></span></div><span class="dv">' + fmtPct(x.pct, 0) + '</span></div>';
    }).join('');
  }
  var DISC_LG = '<div class="lg"><span><i class="lg-plan"></i>% kế hoạch</span><span><i style="background:linear-gradient(90deg,' + discColor(0) + ',' + discColor(1) + ',' + discColor(2) + ')"></i>% hoàn thành (màu theo Discipline)</span></div>';
  var SC_LG = '<div class="lg"><span><i class="lg-dash"></i>% kế hoạch (theo tuần)</span><span><i style="background:' + C.teal + '"></i>% hoàn thành</span>' +
    '<span><i style="background:' + C.red + ';width:3px;height:12px"></i>Cut-off</span><span><i class="lg-now"></i>Hôm nay</span><span><b style="color:' + C.amber + '">◆</b> Mốc chính</span></div>';
  function attInfo(d, a) {
    var parts = [shortArea(a.area, d), 'STT ' + a.stt];
    if (a.level === 2) parts.push('task con của ' + (a.parentName || a.parent));
    if (a.disc) parts.push(a.disc);
    return esc(parts.join(' · '));
  }
  function attList(d, list, val, max, emptyTxt) {
    if (!list.length) return '<div class="empty">' + emptyTxt + '</div>';
    var shown = max ? list.slice(0, max) : list;
    return '<div class="att">' + shown.map(function (a) {
      return '<div class="ai ' + stInfo(a.status).cls + '"><div><div class="t">' + esc(a.name) + '</div><div class="m">' + attInfo(d, a) + '</div></div><div class="v">' + val(a) + '</div></div>';
    }).join('') + '</div>' + (max && list.length > max ? '<div class="att-more">+ ' + (list.length - max) + ' việc khác</div>' : '');
  }
  /** Danh sách "Việc cần chú ý" (tính từ ngày cut-off, gồm cả task con) */
  function attData(d) {
    var cut = dayNum(d.meta.cutoff), all = flatten(d);
    return {
      cut: cut, late: slowList(d),
      starting: all.filter(function (a) { var s = dayNum(a.start); return s !== null && s > cut && s <= cut + 7; }).sort(function (x, y) { return x.start.localeCompare(y.start); }),
      ending: all.filter(function (a) { var e = dayNum(a.end); return e !== null && e >= cut && e <= cut + 7 && a.status !== 'XONG'; }).sort(function (x, y) { return x.end.localeCompare(y.end); })
    };
  }
  var VAL = {
    late: function (a) { return badge(a.status) + '<div class="vs">' + fmtPct(a.pct, 0) + ' / KH ' + fmtPct(a.plan, 0) + ' · ' + devHtml(a.dev) + '</div>'; },
    start: function (cut) { return function (a) { return '<b>' + fmtShort(a.start) + '</b><div class="vs">còn ' + (dayNum(a.start) - cut) + ' ngày</div>'; }; },
    end: function (cut) {
      return function (a) {
        var n = dayNum(a.end) - cut;
        return '<b>' + fmtShort(a.end) + '</b><div class="vs">' + (n === 0 ? 'hôm cut-off' : 'còn ' + n + ' ngày') + ' · HT ' + fmtPct(a.pct, 0) + '</div>';
      };
    }
  };
  function nextMsTile(d, items) {
    if (!items.length) return tile('s4', 'flag', 'Mốc tiếp theo', '<div class="empty">Chưa có mốc chính.</div>');
    var h = msHero(items), it = h.it;
    var link = '<a class="more" href="#moc-chinh" data-go="moc-chinh">Tất cả ' + items.length + ' mốc →</a>';
    if (!it) {
      return '<section class="c ov-next s4"><div class="ring">' + ring(1, '#0ca30c') + '<div class="rv"><div><b>✓</b><span>hoàn tất</span></div></div></div>' +
        '<div><div class="nk ok">MỐC CHÍNH · HOÀN TẤT</div><div class="nt">Đã đạt tất cả ' + items.length + ' mốc chính</div><div class="nd">Mốc cuối ' + fmtDate(items[items.length - 1].ms.date) + '</div>' + link + '</div></section>';
    }
    var num = h.late ? (-it.diff) : it.diff;
    return '<section class="c ov-next s4' + (h.late ? ' late' : '') + '"><div class="ring" role="img" aria-label="' + esc(cdText(it)) + '">' + ring(h.tp, h.late ? C.red : '#14b8d4') +
      '<div class="rv"><div><b>' + num + '</b><span>' + (h.late ? 'ngày trễ' : (it.diff === 0 ? 'hôm nay' : 'ngày còn lại')) + '</span></div></div></div>' +
      '<div><div class="nk">' + (h.late ? 'MỐC ĐANG TRỄ' : 'MỐC TIẾP THEO') + '</div><div class="nt">' + esc(it.ms.title) + '</div>' +
      '<div class="nd">' + fmtDate(it.ms.date) + ' · ' + aChip(d, it.ms.area) + '</div>' + link + '</div></section>';
  }
  function chwTile(d, images) {
    var rooms = chwRooms(d);
    if (!rooms.length) return '';
    var cv = coverInfo(d, { chw: chwImages(images).byStt });   // ảnh Clear hot work đầu tiên (không lấy ảnh bìa)
    var pic = cv ? '<img class="ov-chw-img" src="' + esc(cv.url) + '" alt="Ảnh 3D Clear hot work ' + esc(cv.stt) + '" loading="lazy" decoding="async">' : '<div class="ov-chw-ph">Chưa có ảnh</div>';
    return tile('s4', 'fire', 'Clear Hot Work', '<div class="ov-chw">' + pic + '<div>' + rooms.map(function (r) {
      return '<div class="cr" style="' + acStyle(d, r.area) + '"><div class="crh"><span>' + esc(r.short) + '</span><b>' + fmtPct(r.act.pct) + '</b></div><div class="bar"><i style="width:' + (clamp01(r.act.pct) * 100).toFixed(1) + '%"></i></div></div>';
    }).join('') + '</div></div>', 'clear-hot-work');
  }
  function renderOverview(d, images) {
    var k = d.kpi || {}, c = k.counts || {};
    var cv = coverInfo(d, images), att = attData(d), items = milestoneItems(d);
    var slowKids = att.late.filter(function (a) { return a.level === 2; }).length;
    // Ô ảnh giữ đúng tỉ lệ ảnh (không cắt); máy tính: số liệu đè ở đáy ảnh; điện thoại: số liệu xuống dải xanh dưới ảnh
    var hero = '<section class="c hero s7"><div class="hero-pic" style="aspect-ratio:' + (cv ? cv.ar : '16 / 9') + '">' + EHOUSE_SVG +
      (cv ? '<img class="ov-cover" src="' + esc(cv.url) + '" alt="Model 3D E-House STTP2B" decoding="async">' : '') +
      '<span class="tag">STTP2B_E-House</span></div>' +
      '<div class="hero-in"><div><div class="lbl">% hoàn thành tổng</div><div class="big">' + fmtPct(k.pct) + '</div></div>' +
      '<div class="vs"><span>Kế hoạch<b>' + fmtPct(k.plan) + '</b></span><span>Lệch<b>' + devPill(k.dev) + '</b></span><span>Activity<b>' + (k.activityCount || 0) + '</b></span></div></div></section>';
    var kpis = '<section class="s5"><div class="kpis">' + KPI_TILES.map(function (t) {
      var v = t[1] === 'CHẬM / CHẬM NHẸ' ? (c['CHẬM'] || 0) + (c['CHẬM NHẸ'] || 0) : (c[t[1]] || 0);
      var sub = t[3] || ('activity · ' + slowKids + ' task con đang chậm');
      return '<div class="k ' + t[0] + '"><div class="kt">' + t[1] + svg(t[2], 22) + '</div><div class="kv">' + v + '</div><div class="ks">' + sub + '</div></div>';
    }).join('') + '</div></section>';
    return '<div class="bento">' + hero + kpis +
      (d.areas || []).map(function (a) { return areaCard(d, a); }).join('') +
      nextMsTile(d, items) + chwTile(d, images) +
      tile('s4', 'grid', 'Theo Discipline', discRows(d.disc || []) + DISC_LG, 'tien-do') +
      tile('s8', 'chart', 'S-curve tiến độ tổng', '<div class="fig"><canvas id="cv-scurve-ov" role="img" aria-label="S-curve % kế hoạch và % hoàn thành theo tuần"></canvas></div>' + SC_LG, 'tien-do') +
      tile('s4', 'alert', 'Đang chậm', attList(d, att.late, VAL.late, 5, 'Không có việc nào đang chậm.'), 'can-chu-y') +
      tile('s6', 'play', 'Bắt đầu trong 7 ngày tới', attList(d, att.starting, VAL.start(att.cut), 5, 'Không có việc bắt đầu trong 7 ngày tới.'), 'can-chu-y') +
      tile('s6', 'end', 'Phải kết thúc trong 7 ngày tới', attList(d, att.ending, VAL.end(att.cut), 5, 'Không có việc phải kết thúc trong 7 ngày tới.'), 'can-chu-y') +
      '</div>';
  }

  // ---------- Trang Mốc chính ----------
  function renderMilestones(d) {
    var items = milestoneItems(d);
    if (!items.length) return '';
    var today = todayNum(), h = msHero(items), it = h.it;
    var doneCount = items.filter(function (x) { return x.state === 'done'; }).length;
    var head;
    if (!it) {
      head = '<div class="tl-next done"><span class="tl-k">MỐC CHÍNH · HOÀN TẤT</span><b>Đã đạt tất cả ' + items.length + ' mốc chính ✓</b><span>Mốc cuối ' + fmtDate(items[items.length - 1].ms.date) + '</span></div>' +
        '<div class="tl-cd ok"><b class="num">✓</b><span>hoàn tất</span></div>';
    } else {
      var a = it.a || {};
      head = '<div class="tl-next" style="' + acStyle(d, it.ms.area) + '"><span class="tl-k' + (h.late ? ' bad' : '') + '">' + (h.late ? 'MỐC ĐANG TRỄ' : 'MỐC TIẾP THEO') + ' · #' + it.n + ' / ' + items.length + '</span>' +
        '<b>' + esc(it.ms.title) + '</b><span>' + fmtDate(it.ms.date) + ' · ' + aChip(d, it.ms.area) + '</span>' +
        '<span class="tl-pct">% hoàn thành activity: <b>' + fmtPct(a.pct) + '</b></span>' +
        (it.slowKids.length ? '<span class="mx-warn">⚠ ' + it.slowKids.length + ' task con đang chậm: ' + it.slowKids.map(function (c) { return esc(c.stt + ' ' + c.name); }).join(' · ') + '</span>' : '') + '</div>' +
        '<div class="tl-cd' + (h.late || it.diff === 0 ? ' bad' : '') + '">' +
        (h.late ? '<span>Trễ</span><b class="num">' + (-it.diff) + '</b><span>ngày</span>' : (it.diff === 0 ? '<b class="num">0</b><span>hôm nay</span>' : '<b class="num">' + it.diff + '</b><span>ngày nữa</span>')) + '</div>';
    }
    var key = '<div class="tl-key"><span><i class="kd s"></i>Bắt đầu</span><span><i class="kd e"></i>Kết thúc</span><span><i class="kd ok"></i>Đã đạt</span><span><i class="kd td"></i>Hôm nay</span></div>';
    var cards = '<div class="mx-cards">' + items.map(function (x) {
      var a = x.a || {};
      return '<div class="mx-card ' + x.state + (x === it ? ' next' : '') + '" id="mx-card-' + x.n + '" style="' + acStyle(d, x.ms.area) + '">' +
        '<div class="mx-card-top"><span class="mx-num">' + x.n + '</span><span class="num mx-date">' + fmtDate(x.ms.date) + '</span>' + msChip(x) + '</div>' +
        '<div class="mx-card-title">' + x.icon + ' ' + esc(x.ms.title) + '</div>' +
        '<div class="mx-card-area">' + aChip(d, x.ms.area) + (renderMode === 'var' && x.ms.cell ? ' <span class="muted">ô ' + esc(x.ms.cell) + '</span>' : '') + '</div>' +
        '<div class="mx-mini">' + msBar(a.pct, a.plan) + '<span class="num">HT ' + fmtPct(a.pct) + ' · KH ' + fmtPct(a.plan) + '</span></div>' +
        (x.slowKids.length ? '<div class="mx-warn sm">⚠ ' + x.slowKids.length + ' task con chậm</div>' : '') +
        '</div>';
    }).join('') + '</div>';
    return pageHead('Mốc chính', doneCount + '/' + items.length + ' mốc đã đạt · đếm ngược tính từ hôm nay ' + fmtDate(isoOf(today))) +
      '<section class="c tlc"><div class="tl-top">' + head + key + '</div><div class="tlw" id="mx-tl"></div>' +
      '<div class="tl-foot">Bấm vào ký hiệu hoặc thẻ mốc để xem chi tiết bên dưới</div></section>' +
      '<div class="ph-t sub"><h2>Chi tiết từng mốc</h2></div>' + cards;
  }
  /** Thẻ chú thích 1 mốc trên đường thời gian */
  function tlCard(d, x, heroIt) {
    var st;
    if (x.state === 'done') st = '<span class="tl-pill ok">✓ Đã đạt</span>';
    else if (x.diff < 0) st = '<span class="tl-pill bad">Trễ ' + (-x.diff) + ' ngày</span>';
    else if (x.diff === 0) st = '<span class="tl-pill bad">Hôm nay</span>';
    else st = '<span class="tl-pill' + (x.state === 'alert' ? ' warn' : '') + '">Còn ' + x.diff + ' ngày</span>';
    var ty = x.ms.type === 'start' ? '▶ BẮT ĐẦU' : (x.ms.type === 'end' ? '■ KẾT THÚC' : '◆ MỐC');
    return '<div class="tl-card' + (x === heroIt ? ' nx' : '') + '" style="' + acStyle(d, x.ms.area) + '" data-n="' + x.n + '" role="button" tabindex="0" ' +
      'aria-label="' + esc('Mốc ' + x.n + ': ' + x.ms.title + ', ngày ' + fmtDate(x.ms.date) + ', ' + msStateText(x)) + '">' +
      '<div class="tl-ch"><span class="tl-ty">' + ty + '</span><span class="tl-cdt num">' + fmtShort(x.ms.date) + '</span></div>' +
      '<div class="tl-ct">' + esc(x.name) + '</div><div class="tl-cf">' + aChip(d, x.ms.area) + st + '</div></div>';
  }
  /** Vẽ đường thời gian theo tháng (≥ 640 px) hoặc dọc (điện thoại); đo chiều cao thẻ rồi xếp trên/dưới không chồng nhau. */
  function drawTimeline(box, d, items, heroIt) {
    var W = box.clientWidth;
    if (!W) return;
    var today = todayNum(), groups = [];
    items.forEach(function (x) {
      var g = groups.filter(function (q) { return q.day === x.day; })[0];
      if (g) g.items.push(x); else groups.push({ day: x.day, items: [x] });
    });
    function cardsOf(g) { return g.items.map(function (x) { return tlCard(d, x, heroIt); }).join(''); }
    function ns(g) { return g.items.map(function (x) { return x.n; }).join(','); }
    function allDone(g) { return g.items.every(function (x) { return x.state === 'done'; }); }
    if (W < 640) {
      var rows = [], put = false, todayRow = '<div class="vt-today"><span>Hôm nay · ' + fmtDate(isoOf(today)) + '</span></div>';
      groups.forEach(function (g) {
        if (!put && g.day > today) { rows.push(todayRow); put = true; }
        var iso = isoOf(g.day);
        rows.push('<div class="vt-row"><div class="vt-d"><b class="num">' + fmtShort(iso) + '</b><span>' + iso.slice(0, 4) + '</span></div>' +
          '<div class="vt-rail"><i class="vt-dot' + (allDone(g) ? ' ok' : '') + (g.items[0].ms.type === 'end' ? ' end' : '') + '" style="' + acStyle(d, g.items[0].ms.area) + '"></i></div>' +
          '<div class="vt-cards">' + cardsOf(g) + '</div></div>');
      });
      if (!put) rows.push(todayRow);
      box.innerHTML = '<div class="vt">' + rows.join('') + '</div>';
      return;
    }
    var first = Math.min(groups[0].day, today), last = Math.max(groups[groups.length - 1].day, today);
    var fd = new Date(first * 86400000), ld = new Date(last * 86400000);
    var t0 = Date.UTC(fd.getUTCFullYear(), fd.getUTCMonth(), 1) / 86400000, t1 = Date.UTC(ld.getUTCFullYear(), ld.getUTCMonth() + 1, 1) / 86400000;
    var PAD = 16, GAP = 24, SEP = 10, BAND = 30;
    var X = function (day) { return PAD + (W - 2 * PAD) * (day - t0) / (t1 - t0); };
    var CW = Math.round(Math.min(220, Math.max(165, (W - 2 * PAD) / 4.3)));
    // 1) vẽ tạm để đo chiều cao thật của từng cột thẻ
    box.innerHTML = '<div class="tlx" style="height:0">' + groups.map(function (g) { return '<div class="tl-stack" style="width:' + CW + 'px;visibility:hidden">' + cardsOf(g) + '</div>'; }).join('') + '</div>';
    var hs = [].map.call(box.querySelectorAll('.tl-stack'), function (n) { return n.offsetHeight; });
    // 2) xếp: phía (trên/dưới) có chỗ trống gần trục nhất; trùng theo chiều ngang thì đẩy ra xa trục
    var boxes = { up: [], down: [] };
    groups.forEach(function (g, i) {
      g.cx = X(g.day); g.left = Math.max(0, Math.min(W - CW, g.cx - CW / 2)); g.h = hs[i];
      function off(side) {
        var o = GAP, moved = true;
        while (moved) {
          moved = false;
          boxes[side].forEach(function (b) {
            if (b.l < g.left + CW + 8 && g.left < b.r + 8 && o < b.o + b.h + SEP && o + g.h + SEP > b.o) { o = b.o + b.h + SEP; moved = true; }
          });
        }
        return o;
      }
      var pref = i % 2 ? 'down' : 'up', other = pref === 'up' ? 'down' : 'up', op = off(pref), oo = off(other);
      g.side = op <= oo ? pref : other; g.o = g.side === pref ? op : oo;
      boxes[g.side].push({ l: g.left, r: g.left + CW, o: g.o, h: g.h });
    });
    function ext(list) { return list.reduce(function (m, b) { return Math.max(m, b.o + b.h); }, 0); }
    var up = Math.max(48, ext(boxes.up)), down = Math.max(40, ext(boxes.down));
    var AX = up + 8 + BAND / 2, H = AX + BAND / 2 + down + 34;
    var html = '<div class="tlx" style="height:' + Math.ceil(H) + 'px">' +
      '<div class="band" style="top:' + (AX - BAND / 2) + 'px;left:' + PAD + 'px;right:' + PAD + 'px;height:' + BAND + 'px"></div>';
    // Nhãn tháng né ký hiệu mốc: bên trái ô tháng có ký hiệu → đặt nhãn ở mép phải (nếu bên phải trống)
    function markNear(a, b) { return groups.some(function (g) { return g.cx > a - 14 && g.cx < b + 14; }); }
    for (var m = t0, k = 0; m < t1; k++) {
      var md = new Date(m * 86400000), nx = Date.UTC(md.getUTCFullYear(), md.getUTCMonth() + 1, 1) / 86400000;
      var xl = X(m), xr = X(nx), LW = 74;
      var side = markNear(xl, xl + LW) && !markNear(xr - LW, xr) && xr - xl > 2 * LW ? ' lr' : '';
      html += '<div class="tm' + (k % 2 ? ' alt' : '') + side + '" style="left:' + xl.toFixed(1) + 'px;width:' + (xr - xl).toFixed(1) + 'px;top:' + (AX - BAND / 2) + 'px;height:' + BAND + 'px">' +
        '<span>' + MONTHS[md.getUTCMonth()] + '/' + md.getUTCFullYear() + '</span></div>';
      m = nx;
    }
    var tx = X(today);
    html += '<div class="axis-done" style="top:' + (AX + BAND / 2 - 5) + 'px;left:' + PAD + 'px;width:' + Math.max(0, tx - PAD).toFixed(1) + 'px"></div>' +
      '<div class="tnow" style="left:' + tx.toFixed(1) + 'px"><span>HÔM NAY ' + fmtShort(isoOf(today)) + '</span></div>';
    groups.forEach(function (g) {
      var top = g.side === 'up' ? AX - BAND / 2 - g.o - g.h : AX + BAND / 2 + g.o;
      var st = g.side === 'up' ? top + g.h : AX + 12, sh = g.side === 'up' ? AX - 12 - (top + g.h) : top - AX - 12;
      var lead = g.items[0], sty = acStyle(d, lead.ms.area);
      var aria = g.items.map(function (x) { return 'Mốc ' + x.n + ': ' + x.ms.title + ', ngày ' + fmtDate(x.ms.date) + ', ' + msStateText(x); }).join('; ');
      html += '<div class="stem" style="' + sty + ';left:' + g.cx.toFixed(1) + 'px;top:' + st.toFixed(1) + 'px;height:' + Math.max(0, sh).toFixed(1) + 'px"></div>' +
        '<button type="button" class="mk ' + (lead.ms.type === 'end' ? 'end' : 'start') + (allDone(g) ? ' ok' : '') + (g.items.indexOf(heroIt) >= 0 ? ' nx' : '') + '" style="' + sty + ';left:' + g.cx.toFixed(1) + 'px;top:' + AX + 'px" data-n="' + ns(g) + '" aria-label="' + esc(aria) + '">' +
        (g.items.length > 1 ? '<b>' + g.items.length + '</b>' : '') + '</button>' +
        '<div class="mcard" style="left:' + g.left.toFixed(1) + 'px;top:' + top.toFixed(1) + 'px;width:' + CW + 'px">' + cardsOf(g) + '</div>';
    });
    box.innerHTML = html + '</div>';
  }
  function initMilestones(d) {
    var box = document.getElementById('mx-tl');
    if (!box) return;
    var items = milestoneItems(d), heroIt = msHero(items).it;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function go(el) {
      var nsAttr = el.getAttribute('data-n');
      nsAttr.split(',').forEach(function (n, i) {
        var c = document.getElementById('mx-card-' + n);
        if (!c) return;
        if (i === 0) c.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
        c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash');
        setTimeout(function () { c.classList.remove('flash'); }, 1600);
      });
    }
    box.addEventListener('click', function (e) { var el = e.target.closest('[data-n]'); if (el) go(el); });
    box.addEventListener('keydown', function (e) {
      var el = e.target.closest('.tl-card');
      if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(el); }
    });
    var lastW = -1;
    function redraw(force) {
      var w = box.clientWidth;
      if (!w || (w === lastW && !force)) return;
      lastW = w; drawTimeline(box, d, items, heroIt);
    }
    if (typeof ResizeObserver !== 'undefined') {
      // vẽ lại ở khung hình sau (tránh lỗi "ResizeObserver loop" vì vẽ lại làm đổi chiều cao khung)
      var raf = 0, ro = new ResizeObserver(function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(function () { redraw(false); }); });
      ro.observe(box);
      cleanups.push(function () { cancelAnimationFrame(raf); ro.disconnect(); });
    } else {
      var onR = function () { redraw(false); };
      window.addEventListener('resize', onR);
      cleanups.push(function () { window.removeEventListener('resize', onR); });
    }
    redraw(true);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { redraw(true); });
    return function () { redraw(false); };
  }

  // ---------- S-curve & Discipline ----------
  function renderProgress(d) {
    var k = d.kpi || {};
    var rows = (d.disc || []).map(function (x, i) {
      return '<tr><td><span class="dtag" style="--dc:' + discColor(i) + '">' + esc(x.disc) + '</span></td><td>' + fmtNum(x.count) + '</td><td>' + fmtPct(x.plan) + '</td><td>' + fmtPct(x.pct) + '</td><td>' + devHtml(x.dev) + '</td></tr>';
    }).join('') + '<tr class="total"><td>TỔNG</td><td>' + fmtNum(k.activityCount) + '</td><td>' + fmtPct(k.plan) + '</td><td>' + fmtPct(k.pct) + '</td><td>' + devHtml(k.dev) + '</td></tr>';
    return pageHead('S-curve &amp; Discipline', '% kế hoạch (theo tuần, thứ Sáu) và % hoàn thành · theo Discipline') + '<div class="bento">' +
      tile('s12', 'chart', 'S-curve tiến độ tổng', '<div class="fig big"><canvas id="cv-scurve" role="img" aria-label="S-curve % kế hoạch và % hoàn thành theo tuần"></canvas></div>' + SC_LG) +
      tile('s6', 'grid', 'Theo Discipline', discRows(d.disc || []) + DISC_LG) +
      tile('s6', 'list', 'Bảng Discipline', '<div class="tw"><table class="mini-tbl"><thead><tr><th>Discipline</th><th>Số act.</th><th>% KH</th><th>% HT</th><th>Lệch</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      '</div>';
  }
  function sCurveData(d, history) {
    var plan = (d.weekly || []).filter(function (w) { return w.plan !== null; }).map(function (w) { return { x: dayNum(w.date), y: w.plan * 100 }; });
    var act = {};
    (d.weekly || []).forEach(function (w) { if (w.locked !== null && w.locked !== undefined) act[w.date] = w.locked; });
    (history || []).forEach(function (h) { if (h && h.cutoff && h.pct !== null && h.pct !== undefined) act[h.cutoff] = h.pct; });
    if (d.meta.cutoff && d.kpi && d.kpi.pct !== null) act[d.meta.cutoff] = d.kpi.pct;
    var actual = Object.keys(act).sort().map(function (k) { return { x: dayNum(k), y: act[k] * 100 }; });
    return { plan: plan, actual: actual };
  }
  function planAt(planPts, x) {
    if (!planPts.length) return 0;
    if (x <= planPts[0].x) return planPts[0].y;
    for (var i = 1; i < planPts.length; i++) {
      if (x <= planPts[i].x) { var a = planPts[i - 1], b = planPts[i]; return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x); }
    }
    return planPts[planPts.length - 1].y;
  }
  /** Tạo S-curve trên canvas (chỉ gọi khi tab đang hiện). */
  function makeSCurve(el, d, history) {
    if (typeof Chart === 'undefined' || !el) return null;
    Chart.defaults.font.family = '"Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.color = C.muted;
    var sc = sCurveData(d, history);
    var cut = dayNum(d.meta.cutoff);
    var xs = sc.plan.map(function (p) { return p.x; }).concat(sc.actual.map(function (p) { return p.x; }));
    if (!xs.length) return null;
    var xmin = Math.min.apply(null, xs), xmax = Math.max.apply(null, xs);
    var msPts = (d.milestones || []).map(function (m) { var x = dayNum(m.date); return { x: x, y: planAt(sc.plan, x), title: m.title, date: m.date }; });
    var markers = {
      id: 'ehouseMarkers',
      // Vẽ trước các đường số liệu để điểm % hoàn thành không bị ◆ che
      beforeDatasetsDraw: function (chart) {
        var ctx = chart.ctx, xa = chart.scales.x, ya = chart.scales.y, area = chart.chartArea;
        ctx.save();
        var tn = todayNum();
        if (tn >= xa.min && tn <= xa.max) {
          var tx = xa.getPixelForValue(tn);
          ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(tx, area.top); ctx.lineTo(tx, area.bottom); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = C.ink; ctx.font = '600 11px ' + Chart.defaults.font.family;
          var tl = 'Hôm nay ' + fmtShort(isoOf(tn)), tw2 = ctx.measureText(tl).width;
          ctx.fillText(tl, tx + 4 + tw2 > area.right ? tx - 4 - tw2 : tx + 4, area.top + 27);
        }
        if (cut >= xa.min && cut <= xa.max) {
          var cx = xa.getPixelForValue(cut);
          ctx.strokeStyle = C.red; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(cx, area.top); ctx.lineTo(cx, area.bottom); ctx.stroke();
          ctx.fillStyle = C.red; ctx.font = '700 11px ' + Chart.defaults.font.family;
          var lbl = 'Cut-off ' + fmtShort(d.meta.cutoff), tw = ctx.measureText(lbl).width;
          ctx.fillText(lbl, cx + 4 + tw > area.right ? cx - 4 - tw : cx + 4, area.top + 12);
        }
        msPts.forEach(function (m) {
          if (m.x < xa.min || m.x > xa.max) return;
          var px = xa.getPixelForValue(m.x), py = ya.getPixelForValue(m.y), r = 6;
          ctx.beginPath(); ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath();
          ctx.fillStyle = C.amber; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
        });
        ctx.restore();
      }
    };
    var weekTicks = (d.weekly || []).map(function (w) { return dayNum(w.date); });
    // Vùng dưới đường kế hoạch: gradient xanh nhạt
    function planFill(ctx) {
      var ch = ctx.chart, a = ch.chartArea;
      if (!a) return 'rgba(42,120,214,.12)';
      var g = ch.ctx.createLinearGradient(0, a.top, 0, a.bottom);
      g.addColorStop(0, 'rgba(42,120,214,.24)'); g.addColorStop(1, 'rgba(42,120,214,0)');
      return g;
    }
    return new Chart(el, {
      type: 'line',
      data: {
        datasets: [
          { label: '% KH', data: sc.plan, borderColor: C.blue, borderDash: [6, 4], borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: C.blue, tension: 0, fill: 'origin', backgroundColor: planFill },
          { label: '% hoàn thành', data: sc.actual, borderColor: C.teal, backgroundColor: C.teal, borderWidth: 3, pointRadius: 5, pointHoverRadius: 7, pointBorderColor: '#fff', pointBorderWidth: 2, tension: 0, fill: false },
          { label: 'Mốc chính', data: msPts, showLine: false, pointRadius: 9, pointHoverRadius: 9, pointStyle: 'rectRot', backgroundColor: 'rgba(0,0,0,0)', borderColor: 'rgba(0,0,0,0)', fill: false }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'nearest', intersect: false, axis: 'x' },
        layout: { padding: { top: 4, right: 8 } },
        scales: {
          x: {
            type: 'linear', min: xmin, max: xmax,
            grid: { color: C.grid }, border: { color: C.axis },
            afterBuildTicks: function (axis) {
              var step = axis.width < 420 ? 6 : (axis.width < 700 ? 4 : 2);
              axis.ticks = weekTicks.filter(function (v, i) { return i % step === 0; }).map(function (v) { return { value: v }; });
            },
            ticks: { maxRotation: 0, autoSkip: false, callback: function (v) { return fmtShort(isoOf(v)); } }
          },
          y: {
            min: 0, max: 100, grid: { color: C.grid }, border: { display: false },
            ticks: { stepSize: 25, callback: function (v) { return v + '%'; } }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: function (its) { return its.length ? fmtDate(isoOf(its[0].parsed.x)) : ''; },
              label: function (it) {
                if (it.datasetIndex === 2) return '◆ ' + it.raw.title;
                return it.dataset.label + ': ' + fmtPct(it.parsed.y / 100);
              }
            }
          }
        }
      },
      plugins: [markers]
    });
  }

  // ---------- Trang Cần chú ý ----------
  function renderIssues(d) {
    var list = d.issues || [];
    if (!list.length) return '';
    var items = list.map(function (i) {
      return '<li><div>' + esc(i.text || '') + '</div><div class="who">' + (i.owner ? 'Phụ trách: <b>' + esc(i.owner) + '</b>' : '') +
        (i.due ? (i.owner ? ' · ' : '') + 'Hạn: <b>' + (/^\d{4}-\d{2}-\d{2}$/.test(i.due) ? fmtDate(i.due) : esc(i.due)) + '</b>' : '') + '</div></li>';
    }).join('');
    return tile('s12', 'issue', 'Vấn đề / hành động tuần', '<ul class="issue-list">' + items + '</ul>');
  }
  function renderAttention(d) {
    var att = attData(d);
    function n(x) { return ' <span class="n">' + x.length + '</span>'; }
    return pageHead('Việc cần chú ý', 'Tính từ ngày cut-off ' + fmtDate(d.meta.cutoff) + ', gồm cả task con') + '<div class="bento">' +
      tile('s4', 'alert', 'Đang CHẬM / CHẬM NHẸ' + n(att.late), attList(d, att.late, VAL.late, 0, 'Không có việc nào đang chậm.')) +
      tile('s4', 'play', 'Bắt đầu trong 7 ngày tới' + n(att.starting), attList(d, att.starting, VAL.start(att.cut), 0, 'Không có việc bắt đầu trong 7 ngày tới.')) +
      tile('s4', 'end', 'Phải kết thúc trong 7 ngày tới' + n(att.ending), attList(d, att.ending, VAL.end(att.cut), 0, 'Không có việc phải kết thúc trong 7 ngày tới.')) +
      renderIssues(d) + '</div>';
  }

  // ---------- Trang Chi tiết (bảng) ----------
  function qtyCell(a) {
    if (a.qtyTotal !== null && a.qtyTotal !== undefined && a.qtyTotal !== 0) {
      var r = clamp01((a.qtyDone || 0) / a.qtyTotal);
      return '<div class="qty ' + stInfo(a.status).cls + '"><span class="num">' + fmtNum(a.qtyDone || 0) + '/' + fmtNum(a.qtyTotal) + '</span> ' + esc(a.unit || '') +
        '<div class="mb"><i style="width:' + (r * 100).toFixed(1) + '%"></i></div></div>';
    }
    if (a.method === 'Con') return '<span class="qty-na">Tính từ task con</span>';
    if (a.method === 'ARC') return '<span class="qty-na">Theo ARC</span>';
    if (a.method === '%') return '<span class="qty-na">Nhập %</span>';
    return '<span class="qty-na">—</span>';
  }
  function rowHtml(d, a, isChild, parentId) {
    var kids = (a.children || []).length;
    var act = '<td class="act" data-label="Activity">' +
      (kids ? '<button type="button" class="tog" aria-expanded="false" aria-label="Mở/đóng ' + kids + ' task con" data-tog="' + esc(a.id) + '">▶</button>' : '') +
      '<span class="nm">' + esc(a.name) + '</span>' + (kids ? '<span class="nkids">(' + kids + ' task con)</span>' : '') +
      (isChild && a.weight !== null && a.weight !== undefined ? '<div class="w">Tỉ trọng: ' + fmtPct(a.weight) + '</div>' : '') + '</td>';
    return '<tr class="' + (isChild ? 'lv2' : 'lv1') + ' ' + stInfo(a.status).cls + '"' + (isChild ? ' data-parent="' + esc(parentId) + '" hidden' : ' data-id="' + esc(a.id) + '"') +
      ' data-area="' + esc(a.area || '') + '" style="' + acStyle(d, a.area) + '">' +
      '<td class="stt" data-label="STT">' + esc(a.stt) + '</td>' + act +
      '<td data-label="Disc"><span class="dtag">' + esc(a.disc || '—') + '</span></td>' +
      '<td class="num" data-label="Bắt đầu">' + fmtDate(a.start) + '</td>' +
      '<td class="num" data-label="Kết thúc">' + fmtDate(a.end) + '</td>' +
      '<td class="qcell" data-label="Q\'ty done/total">' + qtyCell(a) + '</td>' +
      '<td class="r num pc" data-label="% HT"><b>' + fmtPct(a.pct) + '</b><div class="mb"><i style="width:' + (clamp01(a.pct) * 100).toFixed(1) + '%"></i></div></td>' +
      '<td class="r num" data-label="% KH">' + fmtPct(a.plan) + '</td>' +
      '<td class="r" data-label="Lệch">' + devHtml(a.dev) + '</td>' +
      '<td class="st" data-label="Trạng thái">' + badge(a.status) + '</td></tr>';
  }
  function renderTable(d) {
    var discs = [], sts = [];
    flatten(d).forEach(function (a) {
      if (a.disc && discs.indexOf(a.disc) < 0) discs.push(a.disc);
      if (a.status && sts.indexOf(a.status) < 0) sts.push(a.status);
    });
    sts.sort(function (a, b) { return STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b); });
    function opts(list, all, lab) { return '<option value="">' + all + '</option>' + list.map(function (x) { return '<option value="' + esc(x) + '">' + esc(lab ? lab(x) : x) + '</option>'; }).join(''); }
    var filters = '<div class="filters">' +
      '<select id="f-area" aria-label="Lọc khu vực">' + opts((d.areas || []).map(function (a) { return a.name; }), 'Tất cả khu vực', function (x) { return shortArea(x, d); }) + '</select>' +
      '<select id="f-disc" aria-label="Lọc Discipline">' + opts(discs, 'Tất cả Discipline') + '</select>' +
      '<select id="f-st" aria-label="Lọc trạng thái">' + opts(sts, 'Tất cả trạng thái') + '</select>' +
      '<input id="f-q" class="search" type="search" placeholder="Tìm activity, ID, STT…" aria-label="Tìm kiếm">' +
      '<span class="count" id="f-count"></span></div>';
    var body = '', curArea = null;
    (d.activities || []).forEach(function (a) {
      if (a.area !== curArea) {
        curArea = a.area;
        var n = (d.activities || []).filter(function (x) { return x.area === a.area; }).length;
        body += '<tr class="grp" data-grp="' + esc(a.area || '') + '" style="' + acStyle(d, a.area) + '"><td colspan="10">' + esc(a.area || 'Khác') + ' <span class="gn">· ' + n + ' activity</span></td></tr>';
      }
      body += rowHtml(d, a, false);
      (a.children || []).forEach(function (c) { body += rowHtml(d, Object.assign({}, c, { area: c.area || a.area }), true, a.id); });
    });
    var head = '<thead><tr><th>STT</th><th>Activity</th><th>Disc</th><th>Bắt đầu</th><th>Kết thúc</th><th>Q\'ty done/total</th><th class="r">% HT</th><th class="r">% KH</th><th class="r">Lệch</th><th>Trạng thái</th></tr></thead>';
    return pageHead('Bảng chi tiết', 'Lọc theo khu vực, Discipline, trạng thái hoặc tìm kiếm · bấm ▶ để xem task con') +
      '<section class="c tbl-card">' + filters + '<div class="tbl-wrap"><table class="dt" id="dt">' + head + '<tbody>' + body + '</tbody></table></div></section>';
  }
  function initTable(d) {
    var tbl = document.getElementById('dt');
    if (!tbl) return;
    var byId = {};
    (d.activities || []).forEach(function (a) { byId[a.id] = a; });
    var expanded = {};
    var fArea = document.getElementById('f-area'), fDisc = document.getElementById('f-disc'), fSt = document.getElementById('f-st'), fQ = document.getElementById('f-q'), fCount = document.getElementById('f-count');

    function match(a, q) {
      if (fArea.value && a.area !== fArea.value) return false;
      if (fDisc.value && a.disc !== fDisc.value) return false;
      if (fSt.value && a.status !== fSt.value) return false;
      if (q) {
        var hay = (a.name + ' ' + (a.id || '') + ' ' + (a.parent || '') + ' ' + a.stt).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }
    function apply() {
      var q = fQ.value.trim().toLowerCase();
      var active = !!(fArea.value || fDisc.value || fSt.value || q);
      var shown = 0, total = 0, areasShown = {};
      tbl.querySelectorAll('tr.lv1').forEach(function (tr) {
        var a = byId[tr.getAttribute('data-id')];
        total++;
        var selfOk = match(a, q);
        var kidOk = (a.children || []).map(function (c) { return match(Object.assign({}, c, { area: c.area || a.area }), q); });
        var anyKid = kidOk.some(Boolean);
        var vis = selfOk || anyKid;
        tr.hidden = !vis;
        if (vis) { shown++; areasShown[a.area || ''] = true; }
        var isOpen = expanded[a.id] || (active && anyKid && !selfOk);
        var btn = tr.querySelector('.tog');
        if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        tbl.querySelectorAll('tr.lv2[data-parent="' + cssEsc(a.id) + '"]').forEach(function (k, i) {
          k.hidden = !(vis && isOpen && (!active || selfOk || kidOk[i]));
        });
      });
      tbl.querySelectorAll('tr.grp').forEach(function (g) { g.hidden = !areasShown[g.getAttribute('data-grp')]; });
      fCount.textContent = 'Hiển thị ' + shown + '/' + total + ' activity';
    }
    function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }
    tbl.addEventListener('click', function (e) {
      var b = e.target.closest('.tog');
      if (!b) return;
      var id = b.getAttribute('data-tog');
      expanded[id] = b.getAttribute('aria-expanded') !== 'true';
      apply();
    });
    [fArea, fDisc, fSt].forEach(function (el) { el.addEventListener('change', apply); });
    fQ.addEventListener('input', apply);
    apply();
  }

  // ---------- Trang Gantt ----------
  function renderGantt(d) {
    var areas = (d.areas || []).map(function (a) { return '<span><i class="sw" style="background:' + areaCol(d, a.name)[0] + '"></i>' + esc(a.short) + '</span>'; }).join('');
    return pageHead('Gantt', 'Thanh nhạt = kế hoạch, phần đậm = đã hoàn thành · vạch màu đầu thanh = trạng thái') +
      '<section class="c"><div class="gantt-tools"><div class="seg" role="group" aria-label="Thang thời gian">' +
      '<button type="button" class="btn active" data-scale="week">Theo tuần</button><button type="button" class="btn" data-scale="month">Theo tháng</button></div>' +
      '<div class="legend-row">' + areas + '<span><i class="sw ms">◆</i>Mốc chính</span><span><i class="sw cut"></i>Cut-off</span><span><i class="sw now"></i>Hôm nay</span></div></div>' +
      '<div class="gantt-wrap"><div class="gantt-scroll" id="gantt-scroll"></div></div>' +
      '<div class="g-hint">Vuốt ngang để xem thêm.</div></section>';
  }
  var MONTHS = ['Th1', 'Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'Th8', 'Th9', 'Th10', 'Th11', 'Th12'];
  function buildGantt(d, scale) {
    var box = document.getElementById('gantt-scroll');
    if (!box) return;
    var px = scale === 'month' ? 4 : 14;
    var all = flatten(d);
    var starts = all.map(function (a) { return dayNum(a.start); }).filter(function (x) { return x !== null; });
    var ends = all.map(function (a) { return dayNum(a.end); }).filter(function (x) { return x !== null; });
    var cut = dayNum(d.meta.cutoff);
    if (!starts.length) { box.innerHTML = '<div class="empty" style="padding:16px">Chưa có ngày kế hoạch.</div>'; return; }
    var tdy = todayNum();
    var min = Math.min(Math.min.apply(null, starts), cut, tdy) - 3;
    var dow = (new Date(min * 86400000).getUTCDay() + 6) % 7; // 0 = thứ Hai
    min -= dow;
    var max = Math.max(Math.max.apply(null, ends), cut, tdy) + 10;
    var W = (max - min) * px;
    function X(day) { return (day - min) * px; }
    var msMap = {};
    (d.milestones || []).forEach(function (m) { var k = m.activityRow; (msMap[k] = msMap[k] || []).push(m); });

    // Tiêu đề thời gian
    var head = '<div class="g-row g-head"><div class="g-name">Activity</div><div class="g-track" style="width:' + W + 'px">';
    var dt = new Date(min * 86400000);
    var m0 = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) / 86400000;
    for (var m = m0; m < max;) {
      var md = new Date(m * 86400000), next = Date.UTC(md.getUTCFullYear(), md.getUTCMonth() + 1, 1) / 86400000;
      var l = Math.max(X(m), 0), r = X(Math.min(next, max));
      if (r - l > 24) head += '<div class="g-mon" style="left:' + l + 'px;width:' + (r - l) + 'px">' + MONTHS[md.getUTCMonth()] + '/' + md.getUTCFullYear() + '</div>';
      m = next;
    }
    if (scale !== 'month') {
      for (var w = min; w < max; w += 7) head += '<div class="g-wk" style="left:' + X(w) + 'px;width:' + (7 * px) + 'px">' + fmtShort(isoOf(w)) + '</div>';
    }
    head += '</div></div>';

    var gridBg = 'background-image:repeating-linear-gradient(to right, #eef1f5 0, #eef1f5 1px, transparent 1px, transparent ' + (7 * px) + 'px);';
    function bar(a, isChild, area) {
      var s = dayNum(a.start), e = dayNum(a.end), h = '';
      if (s !== null && e !== null) {
        var bw = Math.max(1, e - s) * px;
        var tip = a.name + ': ' + fmtDate(a.start) + ' → ' + fmtDate(a.end) + ' · HT ' + fmtPct(a.pct) + ' · KH ' + fmtPct(a.plan) + ' · ' + (a.status || '');
        h += '<div class="g-bar ' + stInfo(a.status).cls + '" style="left:' + X(s) + 'px;width:' + bw + 'px" title="' + esc(tip) + '">' +
          '<div class="gf" style="width:' + (clamp01(a.pct) * 100).toFixed(1) + '%"></div></div>';
      }
      (msMap[a.row] || []).forEach(function (m) {
        h += '<span class="g-ms" style="left:' + X(dayNum(m.date)) + 'px" title="' + esc('◆ ' + m.title + ' – ' + fmtDate(m.date)) + '">◆</span>';
      });
      return '<div class="g-row ' + (isChild ? 'lv2' : 'lv1') + '" style="' + acStyle(d, area) + '"><div class="g-name" title="' + esc(a.stt + ' ' + a.name) + '"><span class="s">' + esc(a.stt) + '</span>' + esc(a.name) + '</div>' +
        '<div class="g-track" style="width:' + W + 'px;' + gridBg + 'background-position:' + (X(min) % (7 * px)) + 'px 0">' + h + '</div></div>';
    }
    var rows = '', cur = null;
    (d.activities || []).forEach(function (a) {
      if (a.area !== cur) {
        cur = a.area;
        rows += '<div class="g-row grp" style="' + acStyle(d, a.area) + '"><div class="g-name">' + esc(shortArea(a.area, d) || 'Khác') + '</div><div class="g-track" style="width:' + W + 'px"></div></div>';
      }
      rows += bar(a, false, a.area);
      (a.children || []).forEach(function (c) { rows += bar(c, true, c.area || a.area); });
    });
    var cutLine = (cut >= min && cut <= max) ? '<div class="g-cut" style="left:calc(var(--gname) + ' + X(cut) + 'px)"><span>Cut-off ' + fmtShort(d.meta.cutoff) + '</span></div>' : '';
    var todayLine = (tdy >= min && tdy <= max) ? '<div class="g-now" style="left:calc(var(--gname) + ' + X(tdy) + 'px)"><span>Hôm nay ' + fmtShort(isoOf(tdy)) + '</span></div>' : '';
    box.innerHTML = '<div class="g-body">' + head + rows + cutLine + todayLine + '</div>';
    // Cuộn tới gần ngày cut-off
    var nameW = box.querySelector('.g-name') ? box.querySelector('.g-name').offsetWidth : 0;
    box.scrollLeft = Math.max(0, X(cut) - (box.clientWidth - nameW) * 0.3);
  }
  function initGantt(d) {
    var box = document.getElementById('gantt-scroll');
    if (!box) return;
    var sec = box.closest('.page'), scale = 'week';
    buildGantt(d, scale);
    sec.querySelectorAll('[data-scale]').forEach(function (b) {
      b.addEventListener('click', function () {
        scale = b.getAttribute('data-scale');
        sec.querySelectorAll('[data-scale]').forEach(function (x) { x.classList.toggle('active', x === b); });
        buildGantt(d, scale);
      });
    });
  }

  // ---------- Clear Hot Work (task con theo phòng + ảnh 3D) ----------
  // Ảnh: data/images.json = { cover, chw: { "<STT>": [ { path, w, h, bytes, src, url? } ] } } – STT duy nhất toàn E-House (A1, B1…).
  // "url" chỉ có ở bản xem trước trong admin (ảnh trên máy, chưa đăng).
  var CHW_DISC = { STR: 1, HVAC: 1, MEC: 1, PIP: 1, ELE: 1 };
  var CHW_ORD = { 'CHẬM': 0, 'CHẬM NHẸ': 1, 'ĐÚNG KH': 2, 'CHƯA ĐẾN': 3, 'XONG': 4 };
  var chwFailed = {};   // ảnh tải lỗi (theo địa chỉ) → coi như chưa có ảnh
  function chwNorm(s) { return String(s || '').toLowerCase().replace(/[\s&]+/g, ''); }
  function chwSlug(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'phong';
  }
  /** Chuỗi ngắn từ "chữ ký" file gốc – gắn vào ?v= để điện thoại không giữ ảnh cũ. */
  function chwHash(s) {
    var h = 5381; s = String(s || '');
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function isChwName(name) { return chwNorm(name).indexOf('clearhotwork') >= 0; }
  /** So sánh STT kiểu tự nhiên: theo chữ rồi theo số – A2 < A10 < B1, 7.2 < 7.10; số đứng trước chữ. */
  function sttParts(s) { return String(s === null || s === undefined ? '' : s).trim().toUpperCase().match(/\d+|[^\d.\s_-]+/g) || []; }
  function sttCmp(a, b) {
    var x = sttParts(a), y = sttParts(b);
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] === undefined) return -1;
      if (y[i] === undefined) return 1;
      var nx = /^\d/.test(x[i]), ny = /^\d/.test(y[i]);
      if (nx && ny) { var df = +x[i] - +y[i]; if (df) return df; }
      else if (nx !== ny) return nx ? -1 : 1;
      else if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    }
    return String(a).localeCompare(String(b));
  }
  function bySTT(a, b) { return sttCmp(a.stt, b.stt); }
  /**
   * data/images.json = { "cover": { path, w, h, bytes, src }, "chw": { "<STT>": [ { path, w, h, bytes, src, url? } ] } }
   * STT không phân biệt hoa/thường. Bản cũ (theo thư mục phòng) bị bỏ qua.
   */
  function chwImages(images) {
    var o = images && typeof images === 'object' ? images : {}, map = {};
    var src = o.chw && typeof o.chw === 'object' ? o.chw : {};
    Object.keys(src).forEach(function (k) { if (Array.isArray(src[k])) map[String(k).toUpperCase()] = src[k]; });
    return { cover: o.cover && (o.cover.path || o.cover.url) ? o.cover : null, byStt: map };
  }
  /** Các phòng có activity cấp 1 Clear hotwork (theo thứ tự khu vực), kèm task con. */
  function chwRooms(d) {
    var acts = (d.activities || []).filter(function (a) { return isChwName(a.name); });
    var areas = (d.areas || []).slice();
    acts.forEach(function (a) { if (!areas.some(function (x) { return x.name === a.area; })) areas.push({ name: a.area, short: a.area }); });
    var out = [];
    areas.forEach(function (ar) {
      acts.filter(function (a) { return a.area === ar.name; }).forEach(function (a) {
        out.push({ area: ar.name, short: ar.short || ar.name, code: chwSlug(ar.short || ar.name), act: a,
          tasks: (a.children || []).map(function (c) {
            var noQty = !c.status || (c.method === "Q'ty" && (c.qtyTotal === null || c.qtyTotal === undefined));
            return { c: c, stt: String(c.stt), name: c.name, disc: c.disc || '—', pct: c.pct, status: c.status,
              cls: noQty ? 'st-NONE' : stInfo(c.status).cls, stTxt: noQty ? "CHƯA CÓ Q'TY" : c.status };
          }) });
      });
    });
    return out;
  }
  function chwDiscCls(dc) { var k = String(dc).toUpperCase(); return 'chw-d-' + (CHW_DISC[k] ? k : 'X'); }
  function chwDiscTag(dc) { return '<span class="chw-disc ' + chwDiscCls(dc) + '">' + esc(dc) + '</span>'; }
  function chwQty(c) {
    if (c.qtyTotal === null || c.qtyTotal === undefined) return "Chưa có Q'ty";
    return fmtNum(c.qtyDone || 0) + '/' + fmtNum(c.qtyTotal) + (c.unit ? ' ' + c.unit : '');
  }
  function chwImgUrl(im) { return im.url || (im.path + (im.src ? '?v=' + chwHash(im.src) : '')); }
  function renderChw(d) {
    if (!chwRooms(d).length) return '';
    var legend = ['XONG', 'ĐÚNG KH', 'CHẬM NHẸ', 'CHẬM', 'CHƯA ĐẾN'].map(function (s) {
      return '<span><i style="background:' + stInfo(s).color + '"></i>' + s + '</span>';
    }).join('') + '<span><i style="background:#cfcdc5"></i>Chưa có Q\'ty</span>';
    var tools = '<div class="chw-tools c" aria-label="Lọc và sắp xếp">' +
      '<div class="chw-trow" role="group" aria-label="Lọc theo Disc"><span class="chw-lbl">Disc</span><span class="chw-discs"></span></div>' +
      '<div class="chw-trow"><span class="chw-lbl">Sắp xếp</span>' +
      '<select class="chw-sort" aria-label="Sắp xếp task"><option value="stt">Theo STT</option>' +
      '<option value="st">Theo trạng thái (chậm trước)</option><option value="pct">Theo % hoàn thành (thấp trước)</option></select>' +
      '<label class="chw-sw"><input type="checkbox" class="chw-grp"> Nhóm theo Disc</label></div>' +
      '<div class="chw-legend">' + legend + '</div></div>';
    return pageHead('Clear Hot Work E-House', 'Task con Clear hot work theo phòng · ảnh model 3D') + '<div id="chw">' + tools + '<div class="chw-rooms"></div></div>';
  }
  function initChw(d, images) {
    var sec = document.getElementById('chw');
    if (!sec) return;
    var store = chwImages(images).byStt;
    var rooms = chwRooms(d);
    var stt = { disc: 'ALL', sort: 'stt', group: false, sel: {}, idx: {}, open: {} };
    rooms.forEach(function (r) { stt.open[r.code] = true; });
    function imgsOf(r, t) {
      var list = store[String(t.stt).toUpperCase()] || [];
      return list.filter(function (im) { return im && (im.url || im.path) && !chwFailed[chwImgUrl(im)]; });
    }
    var all = [];
    rooms.forEach(function (r) { all = all.concat(r.tasks); });
    var discs = [];
    all.forEach(function (t) { if (discs.indexOf(t.disc) < 0) discs.push(t.disc); });
    discs.sort();
    var discBox = sec.querySelector('.chw-discs');
    discBox.innerHTML = ['ALL'].concat(discs).map(function (dc) {
      var n = dc === 'ALL' ? all.length : all.filter(function (t) { return t.disc === dc; }).length;
      return '<button type="button" class="chw-dchip ' + (dc === 'ALL' ? 'chw-d-ALL' : chwDiscCls(dc)) + '" data-d="' + esc(dc) + '" aria-pressed="' + (dc === 'ALL') + '">' +
        (dc === 'ALL' ? 'Tất cả' : esc(dc)) + '<small>' + n + '</small></button>';
    }).join('');

    function cmp(a, b) {
      if (stt.sort === 'st') return ((a.status in CHW_ORD ? CHW_ORD[a.status] : 9) - (b.status in CHW_ORD ? CHW_ORD[b.status] : 9)) || bySTT(a, b);
      if (stt.sort === 'pct') {
        var x = a.pct === null || a.pct === undefined ? -1 : a.pct, y = b.pct === null || b.pct === undefined ? -1 : b.pct;
        return (x - y) || bySTT(a, b);
      }
      return bySTT(a, b);
    }
    function view(r) {
      var ts = r.tasks.filter(function (t) { return stt.disc === 'ALL' || t.disc === stt.disc; }).slice().sort(cmp);
      if (stt.group) ts.sort(function (a, b) { return String(a.disc).localeCompare(String(b.disc)) || cmp(a, b); });
      return ts;
    }
    function avg(ts) { return ts.length ? ts.reduce(function (s, t) { return s + (t.pct || 0); }, 0) / ts.length : 0; }
    function current(r, ts) {
      var s = ts.filter(function (t) { return t.stt === stt.sel[r.code]; })[0];
      return s || ts.filter(function (t) { return imgsOf(r, t).length; })[0] || ts[0];
    }
    function head(r, ts) {
      var done = ts.filter(function (t) { return t.status === 'XONG'; }).length;
      var p = stt.disc === 'ALL' ? r.act.pct : avg(ts);
      var scope = stt.disc === 'ALL' ? '' : ' · Disc ' + esc(stt.disc);
      return '<summary><div class="chw-rt"><h3>' + esc(r.short) + '</h3><div class="chw-sub">' +
        (r.tasks.length ? done + '/' + ts.length + ' task xong' : 'Chưa có task con') + ' · <span class="chw-caret"></span></div></div>' +
        '<div class="chw-big"><span class="chw-bl">Khối lượng hoàn thành tổng' + scope + ':</span><span class="chw-bn">' + fmtPct(p) + '</span></div>' +
        '<div class="chw-rbar"><b style="width:' + (clamp01(p) * 100).toFixed(1) + '%"></b></div></summary>';
    }
    function item(r, t, s) {
      var n = imgsOf(r, t).length;
      return '<button type="button" class="chw-task ' + t.cls + (t === s ? ' sel' : '') + '" data-room="' + esc(r.code) + '" data-stt="' + esc(t.stt) + '"' +
        (t === s ? ' aria-current="true"' : '') + '><span class="chw-stt">' + esc(t.stt) + '</span>' +
        '<span><span class="chw-tn">' + esc(t.name) + '</span><span class="chw-tg">' + chwDiscTag(t.disc) +
        '<span class="chw-chip ' + t.cls + '">' + esc(t.stTxt) + '</span>' + (n ? '<span class="chw-cam" title="' + n + ' ảnh">📷 ' + n + '</span>' : '') + '</span></span>' +
        '<span class="chw-pct">' + fmtPct(t.pct) + '</span></button>';
    }
    function list(r, ts, s) {
      if (!stt.group) return ts.map(function (t) { return item(r, t, s); }).join('');
      var out = '', cur = null;
      ts.forEach(function (t) {
        if (t.disc !== cur) {
          cur = t.disc;
          var g = ts.filter(function (x) { return x.disc === cur; });
          out += '<div class="chw-gh ' + chwDiscCls(cur) + '"><span>' + chwDiscTag(cur) + ' ' + g.length + ' task</span><span class="chw-gp">' + fmtPct(avg(g)) + '</span></div>';
        }
        out += item(r, t, s);
      });
      return out;
    }
    var ZOOM = svg('zoom', 20).replace('stroke-width="2"', 'stroke-width="2.2"');
    function stage(r, s) {
      var ims = imgsOf(r, s), n = ims.length;
      if (!n) return '<div class="chw-stage"><div class="chw-ph">Chưa có ảnh cho task ' + esc(s.stt) + '</div></div>';
      var i = Math.min(stt.idx[r.code + '|' + s.stt] || 0, n - 1);
      var h = '<div class="chw-stage" data-room="' + esc(r.code) + '" data-stt="' + esc(s.stt) + '">' +
        '<img class="chw-main" src="' + esc(chwImgUrl(ims[i])) + '" alt="Ảnh 3D task ' + esc(s.stt) + (n > 1 ? ' (' + (i + 1) + '/' + n + ')' : '') + '" loading="lazy" decoding="async">' +
        '<button type="button" class="chw-zoom" data-act="zoom" aria-label="Phóng to ảnh task ' + esc(s.stt) + '">' + ZOOM + '</button>';
      if (n > 1) {
        h += '<button type="button" class="chw-nav prev" data-act="prev" aria-label="Ảnh trước">‹</button>' +
          '<button type="button" class="chw-nav next" data-act="next" aria-label="Ảnh sau">›</button>' +
          '<span class="chw-count">' + (i + 1) + '/' + n + '</span>';
      }
      h += '</div>';
      if (n > 1) {
        h += '<div class="chw-thumbs" role="group" aria-label="Các ảnh của task ' + esc(s.stt) + '">' + ims.map(function (im, k) {
          return '<button type="button" class="chw-th' + (k === i ? ' on' : '') + '" data-act="pic" data-k="' + k + '" aria-label="Ảnh ' + (k + 1) + '"' + (k === i ? ' aria-current="true"' : '') + '>' +
            '<img src="' + esc(chwImgUrl(im)) + '" alt="" loading="lazy" decoding="async"></button>';
        }).join('') + '</div>';
      }
      return h;
    }
    function body(r) {
      if (!r.tasks.length) return '<div class="chw-empty">Phòng này chưa có task con Clear hot work trong Mini Schedule.</div>';
      var ts = view(r);
      if (!ts.length) return '<div class="chw-empty">Phòng này không có task thuộc Disc ' + esc(stt.disc) + '.</div>';
      var s = current(r, ts);
      return '<div class="chw-split"><div class="chw-left" data-room="' + esc(r.code) + '" data-stt="' + esc(s.stt) + '">' + stage(r, s) +
        '<div class="chw-info ' + s.cls + '"><div class="chw-nm">' + esc(s.stt) + ' · ' + esc(s.name) + '</div>' +
        '<div class="chw-row">' + chwDiscTag(s.disc) + '<span class="chw-qty">' + esc(chwQty(s.c)) + '</span><span class="chw-pc">' + fmtPct(s.pct) + '</span></div>' +
        '<div class="chw-bar"><b style="width:' + (clamp01(s.pct) * 100).toFixed(1) + '%"></b></div></div></div>' +
        '<div class="chw-list">' + list(r, ts, s) + '</div></div>';
    }
    var box = sec.querySelector('.chw-rooms');
    function draw() {
      box.innerHTML = rooms.map(function (r) {
        return '<details class="chw-room" data-room="' + esc(r.code) + '" style="' + acStyle(d, r.area) + '"' + (stt.open[r.code] ? ' open' : '') + '>' + head(r, view(r)) + body(r) + '</details>';
      }).join('');
    }
    function roomOf(code) { return rooms.filter(function (r) { return r.code === code; })[0]; }
    function taskOf(r, s) { return r.tasks.filter(function (t) { return t.stt === s; })[0]; }
    function step(code, s, dlt) {
      var r = roomOf(code), t = taskOf(r, s), n = imgsOf(r, t).length, k = code + '|' + s;
      if (n < 2) return;
      stt.idx[k] = ((stt.idx[k] || 0) + dlt + n) % n;
      draw();
    }

    discBox.addEventListener('click', function (e) {
      var b = e.target.closest('.chw-dchip'); if (!b) return;
      stt.disc = b.getAttribute('data-d');
      discBox.querySelectorAll('.chw-dchip').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      draw();
    });
    sec.querySelector('.chw-sort').addEventListener('change', function (e) { stt.sort = e.target.value; draw(); });
    sec.querySelector('.chw-grp').addEventListener('change', function (e) { stt.group = e.target.checked; draw(); });
    box.addEventListener('toggle', function (e) {
      var dt = e.target; if (dt.classList && dt.classList.contains('chw-room')) stt.open[dt.getAttribute('data-room')] = dt.open;
    }, true);
    box.addEventListener('click', function (e) {
      var t = e.target.closest('.chw-task');
      if (t) { stt.sel[t.getAttribute('data-room')] = t.getAttribute('data-stt'); draw(); return; }
      var left = e.target.closest('.chw-left'); if (!left) return;
      var code = left.getAttribute('data-room'), s = left.getAttribute('data-stt'), b = e.target.closest('[data-act]');
      var act = b ? b.getAttribute('data-act') : (e.target.closest('.chw-main') ? 'zoom' : null);
      if (act === 'prev') step(code, s, -1);
      else if (act === 'next') step(code, s, 1);
      else if (act === 'pic') { stt.idx[code + '|' + s] = +b.getAttribute('data-k'); draw(); }
      else if (act === 'zoom') { var r = roomOf(code); openLb(r, taskOf(r, s), stt.idx[code + '|' + s] || 0); }
    });
    // Vuốt ngang trên ảnh lớn (điện thoại)
    var tx = null, ty = null;
    box.addEventListener('touchstart', function (e) {
      if (!e.target.closest('.chw-stage')) { tx = null; return; }
      tx = e.touches[0].clientX; ty = e.touches[0].clientY;
    }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (tx === null) return;
      var st = e.target.closest('.chw-stage'), dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
      tx = null;
      if (st && st.getAttribute('data-room') && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        step(st.getAttribute('data-room'), st.getAttribute('data-stt'), dx < 0 ? 1 : -1);
      }
    });
    // Ảnh tải lỗi → "Chưa có ảnh" + cảnh báo Console
    box.addEventListener('error', function (e) {
      var im = e.target; if (!im || im.tagName !== 'IMG') return;
      var u = im.getAttribute('src');
      if (chwFailed[u]) return;
      chwFailed[u] = true;
      if (window.console) console.warn('Clear Hot Work: không tải được ảnh ' + u);
      draw();
    }, true);

    // ---- Popup phóng to (chỉ các ảnh của 1 task) ----
    var lb = null, lbPics = [], lbTask = null, lbLast = null, lbI = 0;
    function lbEl() {
      if (lb) return lb;
      lb = document.createElement('div');
      lb.className = 'chw-lb'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Xem ảnh');
      lb.hidden = true;
      lb.innerHTML = '<div class="chw-lb-top"><div class="chw-lb-t"></div><button type="button" class="chw-lb-x" aria-label="Đóng">✕</button></div>' +
        '<div class="chw-lb-track"></div><div class="chw-lb-nav"><button type="button" class="chw-lb-p" aria-label="Ảnh trước">‹</button>' +
        '<span class="chw-lb-n"></span><button type="button" class="chw-lb-f" aria-label="Ảnh sau">›</button></div>';
      document.body.appendChild(lb);
      var track = lb.querySelector('.chw-lb-track');
      lb.querySelector('.chw-lb-x').addEventListener('click', closeLb);
      lb.querySelector('.chw-lb-p').addEventListener('click', function () { lbGo(-1); });
      lb.querySelector('.chw-lb-f').addEventListener('click', function () { lbGo(1); });
      // Vuốt ngang trong popup
      var sx = null, sy = null;
      track.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      track.addEventListener('touchend', function (e) {
        if (sx === null) return;
        var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) lbGo(dx < 0 ? 1 : -1);
      });
      return lb;
    }
    function lbShow() {
      var t = lbTask, n = lbPics.length, many = n > 1, i = lbI;
      lb.querySelector('.chw-lb-strip').style.transform = 'translateX(' + (-i * 100) + '%)';
      lb.querySelector('.chw-lb-t').textContent = t.stt + ' – ' + t.name + ' – ' + t.disc + ' – ' + chwQty(t.c) + ' – ' + fmtPct(t.pct) +
        (many ? ' – ảnh ' + (i + 1) + '/' + n : '');
      lb.querySelector('.chw-lb-n').textContent = many ? (i + 1) + '/' + n : '';
      lb.querySelector('.chw-lb-p').hidden = !many; lb.querySelector('.chw-lb-f').hidden = !many;
      lb.querySelector('.chw-lb-p').disabled = i === 0; lb.querySelector('.chw-lb-f').disabled = i === n - 1;
      // chỉ tải ảnh đang xem và 2 ảnh kề bên
      [].forEach.call(lb.querySelectorAll('.chw-lb-slide img'), function (im, k) {
        if (Math.abs(k - i) <= 1 && !im.getAttribute('src')) im.setAttribute('src', im.getAttribute('data-src'));
      });
    }
    function lbGo(dlt) {
      var i = Math.max(0, Math.min(lbPics.length - 1, lbI + dlt));
      if (i === lbI) return;
      lbI = i; lbShow();
    }
    function lbKey(e) {
      if (!lb || lb.hidden) return;
      if (e.key === 'Escape') closeLb();
      else if (e.key === 'ArrowLeft') lbGo(-1);
      else if (e.key === 'ArrowRight') lbGo(1);
    }
    function openLb(r, t, i) {
      lbPics = imgsOf(r, t); if (!lbPics.length) return;
      lbTask = t; lbLast = document.activeElement;
      lbEl();
      lb.querySelector('.chw-lb-track').innerHTML = '<div class="chw-lb-strip">' + lbPics.map(function (im, k) {
        return '<div class="chw-lb-slide"><img data-src="' + esc(chwImgUrl(im)) + '" alt="Ảnh 3D task ' + esc(t.stt) + ' (' + (k + 1) + '/' + lbPics.length + ')"></div>';
      }).join('') + '</div>';
      lb.hidden = false;
      document.documentElement.classList.add('chw-lock');
      lbI = Math.max(0, Math.min(lbPics.length - 1, i || 0));
      lbShow();
      lb.querySelector('.chw-lb-x').focus();
    }
    function closeLb() {
      if (!lb || lb.hidden) return;
      lb.hidden = true; lb.querySelector('.chw-lb-track').innerHTML = '';
      document.documentElement.classList.remove('chw-lock');
      if (lbLast && lbLast.focus) try { lbLast.focus(); } catch (e) { /* bỏ qua */ }
    }
    document.addEventListener('keydown', lbKey);
    cleanups.push(function () {
      document.removeEventListener('keydown', lbKey);
      document.documentElement.classList.remove('chw-lock');
      if (lb && lb.parentNode) lb.parentNode.removeChild(lb);
    });
    draw();
  }

  // ---------- Điều hướng tab ----------
  function initPages(rootEl, d, history, images, mode, pages) {
    var ids = pages.map(function (p) { return p.id; }), cur = null, onShow = {};
    function chartOnce(canvasId) {
      var made = null;
      return function () {
        if (made) { try { made.resize(); } catch (e) { /* bỏ qua */ } return; }
        made = makeSCurve(document.getElementById(canvasId), d, history);
        if (made) charts.push(made);
      };
    }
    function once(fn) { var done = false; return function () { if (!done) { done = true; fn(); } }; }
    onShow['tong-quan'] = chartOnce('cv-scurve-ov');
    onShow['tien-do'] = chartOnce('cv-scurve');
    onShow.gantt = once(function () { initGantt(d); });
    function parse(h) {
      h = String(h || '').replace(/^#/, '');
      if (OLD_HASH[h]) h = OLD_HASH[h];
      return ids.indexOf(h) >= 0 ? h : 'tong-quan';
    }
    function show(id) {
      id = parse(id);
      var changed = cur !== null && id !== cur;
      cur = id;
      if (mode === 'var') varPage = id;
      rootEl.querySelectorAll('.page').forEach(function (p) { p.hidden = p.getAttribute('data-page') !== id; });
      var nav = rootEl.querySelector('.tabs-in'), act = null;
      rootEl.querySelectorAll('[data-tab]').forEach(function (a) {
        var on = a.getAttribute('data-tab') === id;
        if (on) { a.setAttribute('aria-current', 'page'); act = a; } else a.removeAttribute('aria-current');
      });
      // Tab đang chọn tự cuộn vào giữa menu (điện thoại)
      if (nav && act && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, act.offsetLeft - (nav.clientWidth - act.offsetWidth) / 2);
      if (onShow[id]) onShow[id]();
      if (changed) {
        if (mode === 'hash') window.scrollTo(0, 0);
        else { var top = rootEl.getBoundingClientRect().top; if (top < 0) rootEl.scrollIntoView({ block: 'start' }); }
      }
    }
    rootEl.addEventListener('click', function (e) {
      var a = e.target.closest('[data-go]');
      if (!a || !rootEl.contains(a)) return;
      var id = a.getAttribute('data-go');
      if (mode === 'hash') {
        if (location.hash.replace(/^#/, '') === id) { e.preventDefault(); show(id); }
        return;   // để trình duyệt đổi #… → hashchange → show (nút Back hoạt động)
      }
      e.preventDefault();
      show(id);
    });
    if (mode === 'hash') {
      var onHash = function () { show(location.hash); };
      window.addEventListener('hashchange', onHash);
      cleanups.push(function () { window.removeEventListener('hashchange', onHash); });
      show(location.hash);
    } else {
      show(varPage);
    }
  }

  // ---------- Chính ----------
  function destroy() {
    charts.forEach(function (c) { try { c.destroy(); } catch (e) { /* bỏ qua */ } });
    charts = [];
    cleanups.forEach(function (f) { f(); });
    cleanups = [];
  }
  /**
   * images (không bắt buộc) = nội dung data/images.json – thiếu thì Clear Hot Work hiện "Chưa có ảnh", ảnh bìa dùng hình vẽ.
   * opts.nav = 'hash' → tab theo địa chỉ #… (index.html); mặc định 'var' (bản xem trước trong admin).
   */
  function render(rootEl, data, history, images, opts) {
    destroy();
    if (!data || !data.meta) { rootEl.innerHTML = '<div class="load-error">Dữ liệu không hợp lệ.</div>'; return; }
    var mode = renderMode = opts && opts.nav === 'hash' ? 'hash' : 'var';
    var pages = pageList(data);
    var html = {
      'tong-quan': function () { return renderOverview(data, images); },
      'moc-chinh': function () { return renderMilestones(data); },
      'clear-hot-work': function () { return renderChw(data); },
      'tien-do': function () { return renderProgress(data); },
      'can-chu-y': function () { return renderAttention(data); },
      'chi-tiet': function () { return renderTable(data); },
      gantt: function () { return renderGantt(data); }
    };
    rootEl.classList.add('eh');
    rootEl.innerHTML = renderHeader(data) + renderNav(data, pages) + '<div class="pages">' +
      pages.map(function (p) { return '<section class="page" data-page="' + p.id + '" hidden>' + html[p.id]() + '</section>'; }).join('') +
      '<div class="foot">Số liệu từ sheet Mini Schedule · Plan_TH · Cai_Dat. Cut-off ' + fmtDate(data.meta.cutoff) + '.</div></div>';
    // Ảnh bìa tải lỗi → bỏ ảnh, để lại hình vẽ
    var cov = rootEl.querySelector('.ov-cover');
    if (cov) cov.addEventListener('error', function () { if (window.console) console.warn('Ảnh bìa: không tải được ' + cov.getAttribute('src')); cov.remove(); });
    initTable(data);
    initChw(data, images);
    initMilestones(data);
    initPages(rootEl, data, history || [], images, mode, pages);
  }

  root.EHouseRender = {
    render: render, destroy: destroy, fmtPct: fmtPct, fmtDev: fmtDev, fmtDate: fmtDate, fmtDateTime: fmtDateTime, esc: esc, badge: badge,
    chw: { rooms: chwRooms, slug: chwSlug, norm: chwNorm, hash: chwHash, bySTT: bySTT, sttCmp: sttCmp, images: chwImages }
  };
})(typeof window !== 'undefined' ? window : this);
