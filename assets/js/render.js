/*
 * render.js – Vẽ dashboard E-House từ data.json (dùng chung cho index.html và admin.html).
 *   EHouseRender.render(rootElement, data, history)
 * Cần Chart.js 4 được nạp trước (S-curve, biểu đồ bộ môn).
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
  var C = { blue: '#2a78d6', plan: '#a9a79f', planBar: '#c9c7bf', red: '#d03b3b', amber: '#c98500', grid: '#eeede8', axis: '#c3c2b7', muted: '#7d7b75', ink: '#161615' };

  var charts = [];
  var cleanups = [];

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
  function stInfo(s) { return STATUS[s] || { cls: '', icon: '·', color: C.plan }; }
  function badge(s) {
    if (!s) return '<span class="qty-na">—</span>';
    var i = stInfo(s);
    return '<span class="badge ' + i.cls + '"><i aria-hidden="true">' + i.icon + '</i>' + esc(s) + '</span>';
  }
  function devHtml(v) { return '<span class="dev ' + devCls(v) + '">' + fmtDev(v) + '</span>'; }
  function pbar(pct, plan, sm, extraCls) {
    var w = Math.max(0, Math.min(1, pct || 0)) * 100;
    var h = '<div class="pbar' + (sm ? ' sm' : '') + (extraCls ? ' ' + extraCls : '') + '" role="img" aria-label="Hoàn thành ' + fmtPct(pct) +
      (plan !== null && plan !== undefined ? ', kế hoạch ' + fmtPct(plan) : '') + '"><div class="fill" style="width:' + w.toFixed(2) + '%"></div>';
    if (plan !== null && plan !== undefined) h += '<div class="mark" style="left:' + (Math.max(0, Math.min(1, plan)) * 100).toFixed(2) + '%" title="% KH ' + fmtPct(plan) + '"></div>';
    return h + '</div>';
  }
  function shortArea(name, data) {
    var a = (data.areas || []).filter(function (x) { return x.name === name; })[0];
    return a ? a.short : (name || '');
  }
  function section(id, title, sub, body) {
    return '<section class="sec" id="' + id + '"><div class="sec-head"><h2>' + title + '</h2>' +
      (sub ? '<span class="sub">' + sub + '</span>' : '') + '</div>' + body + '</section>';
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

  // ---------- 1. Đầu trang ----------
  function renderHeader(d) {
    var m = d.meta || {};
    return '<header class="hdr"><div class="eyebrow">Dashboard tiến độ E-House</div>' +
      '<h1>' + esc(m.project) + '</h1><div class="meta">' +
      '<span class="cut">Cut-off: ' + fmtDate(m.cutoff) + '</span>' +
      '<span class="today">Hôm nay: ' + fmtDate(isoOf(todayNum())) + '</span>' +
      '<span>Cập nhật lúc: <b>' + fmtDateTime(m.generatedAt) + '</b></span>' +
      (m.preparedBy ? '<span>Người lập: <b>' + esc(m.preparedBy) + '</b></span>' : '') +
      '</div></header>';
  }
  function renderNav(d) {
    var items = [['kpi', 'Tổng quan']];
    if ((d.milestones || []).length) items.push(['moc', 'Mốc chính']);
    items.push(['khu', 'Khu vực'], ['scurve', 'S-curve'], ['disc', 'Bộ môn'], ['chuy', 'Cần chú ý']);
    if ((d.issues || []).length) items.push(['vande', 'Vấn đề']);
    items.push(['bang', 'Chi tiết'], ['gantt', 'Gantt']);
    return '<nav class="nav" aria-label="Mục lục">' + items.map(function (i) { return '<a href="#' + i[0] + '">' + i[1] + '</a>'; }).join('') + '</nav>';
  }

  // ---------- 2. KPI ----------
  function statusStack(counts, total) {
    var segs = '', leg = '';
    STATUS_ORDER.forEach(function (s) {
      var n = (counts && counts[s]) || 0;
      if (n > 0) segs += '<span class="' + stInfo(s).cls + '" style="flex:' + n + '" title="' + esc(s) + ': ' + n + '"></span>';
      if (n > 0) leg += '<span class="' + stInfo(s).cls + '"><i></i>' + esc(s) + ' <b>' + n + '</b></span>';
    });
    return '<div class="stack" role="img" aria-label="Phân bố trạng thái trên ' + total + ' activity">' + segs + '</div><div class="stack-legend">' + leg + '</div>';
  }
  function renderKpi(d) {
    var k = d.kpi || {}, c = k.counts || {};
    var main = '<div class="card"><div class="kpi-label">% hoàn thành tổng</div>' +
      '<div class="kpi-hero num">' + fmtPct(k.pct) + '</div>' +
      '<div class="kpi-sub">Kế hoạch tại cut-off: <b class="num">' + fmtPct(k.plan) + '</b> · Lệch ' + devHtml(k.dev) + '</div>' +
      pbar(k.pct, k.plan) +
      '<div class="legend-row"><span><i class="sw"></i>Hoàn thành</span><span><i class="sw plan-mark"></i>Kế hoạch</span></div></div>';
    function tile(label, v, s) {
      return '<div class="tile ' + (s ? stInfo(s).cls : '') + '"><div class="v num">' + v + '</div><div class="l">' +
        (s ? '<i aria-hidden="true">' + stInfo(s).icon + '</i>' : '') + label + '</div></div>';
    }
    var side = '<div class="card"><div class="tiles">' +
      tile('Activity', k.activityCount || 0) + tile('XONG', c['XONG'] || 0, 'XONG') +
      tile('CHẬM', c['CHẬM'] || 0, 'CHẬM') + tile('CHẬM NHẸ', c['CHẬM NHẸ'] || 0, 'CHẬM NHẸ') + '</div>' +
      statusStack(c, k.activityCount || 0) + '</div>';
    return section('kpi', 'Tổng quan', 'Trọng số bằng nhau giữa ' + (k.activityCount || 0) + ' activity cấp 1', '<div class="grid kpi">' + main + side + '</div>');
  }

  // ---------- 3. Mốc chính ----------
  function findAct(d, ms) {
    var acts = d.activities || [];
    if (ms.parentId) {
      var p = acts.filter(function (a) { return a.id === ms.parentId; })[0];
      return p ? (p.children || []).filter(function (c) { return c.row === ms.activityRow; })[0] : null;
    }
    return acts.filter(function (a) { return a.id === ms.activityId; })[0] || null;
  }
  function isSlow(s) { return s === 'CHẬM' || s === 'CHẬM NHẸ'; }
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
  function msBar(pct, plan, sm) {
    return '<div class="mx-bar' + (sm ? ' sm' : '') + '"><i class="mx-fill" style="width:' + (Math.max(0, Math.min(1, pct || 0)) * 100).toFixed(1) + '%"></i>' +
      (plan !== null && plan !== undefined ? '<b class="mx-plan" style="left:' + (Math.max(0, Math.min(1, plan)) * 100).toFixed(1) + '%"></b>' : '') + '</div>';
  }

  // Thẻ "Mốc tiếp theo": ưu tiên (1) mốc trễ sớm nhất chưa đạt, (2) mốc chưa đạt gần nhất trong tương lai, (3) tất cả đã đạt
  function msHero(items, d, lo) {
    var today = todayNum(), total = items.length;
    var late = items.filter(function (it) { return it.state !== 'done' && it.diff < 0; })[0];
    var h = late || items.filter(function (it) { return it.state !== 'done' && it.diff >= 0; })[0];
    if (!h) {
      return { it: null, html: '<div class="mx-hero all-done"><div class="mx-hero-l"><div class="mx-eyebrow"><span class="mx-live"></span>MỐC CHÍNH · HOÀN TẤT</div>' +
        '<div class="mx-hero-title">Đã đạt tất cả ' + total + ' mốc chính ✓</div>' +
        '<div class="mx-hero-meta"><span class="mx-mono">Mốc cuối ◆ ' + fmtDate(items[total - 1].ms.date) + '</span></div></div></div>' };
    }
    var a = h.a || {};
    // % thời gian đã trôi: từ mốc trước (ngày khác) tới mốc này
    var prev = lo;
    items.forEach(function (it) { if (it.day < h.day && it.day > prev) prev = it.day; });
    var tp = late ? 1 : (h.day > prev ? Math.max(0, Math.min(1, (today - prev) / (h.day - prev))) : 1);
    var R = 46, CIRC = 2 * Math.PI * R;
    var count = late
      ? '<span class="mx-count-top">TRỄ</span><b class="mx-mono">' + (-h.diff) + '</b><span>NGÀY</span>'
      : '<b class="mx-mono">' + h.diff + '</b><span>NGÀY CÒN LẠI</span>';
    var html = '<div class="mx-hero' + (late ? ' late' : '') + '">' +
      '<div class="mx-hero-l">' +
      '<div class="mx-eyebrow"><span class="mx-live"></span>' + (late ? 'MỐC ĐANG TRỄ' : 'MỐC TIẾP THEO') + ' · #' + h.n + ' / ' + total + '</div>' +
      '<div class="mx-hero-title">' + esc(h.ms.title) + '</div>' +
      '<div class="mx-hero-meta"><span class="mx-tag">' + esc(shortArea(h.ms.area, d)) + '</span>' +
      '<span class="mx-mono">◆ ' + fmtDate(h.ms.date) + '</span>' +
      (a.status ? '<span class="muted">' + esc(a.status) + '</span>' : '') + '</div>' +
      '<div class="mx-bars">' +
      '<div class="mx-bar-row"><span>Hoàn thành</span>' + msBar(a.pct, a.plan) + '<span class="mx-mono">' + fmtPct(a.pct) + '</span></div>' +
      '<div class="mx-bar-row"><span>Thời gian*</span><div class="mx-bar"><i class="mx-fill time" style="width:' + (tp * 100).toFixed(1) + '%"></i></div>' +
      '<span class="mx-mono">' + Math.round(tp * 100) + '%</span></div></div>' +
      '<div class="mx-note">* Thời gian đã trôi tính từ mốc trước đến mốc này' + (a.plan !== undefined && a.plan !== null ? ' · vạch đen = % KH ' + fmtPct(a.plan) : '') + '</div>' +
      (h.slowKids.length ? '<div class="mx-warn">⚠ ' + h.slowKids.length + ' task con đang chậm: ' +
        h.slowKids.map(function (c) { return esc(c.stt + ' ' + c.name); }).join(' · ') + '</div>' : '') +
      '</div>' +
      '<div class="mx-hero-r"><svg viewBox="0 0 120 120" class="mx-ring" aria-hidden="true">' +
      '<defs><linearGradient id="mx-ring-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>' +
      '<circle cx="60" cy="60" r="' + R + '" class="mx-ring-bg"/>' +
      '<circle cx="60" cy="60" r="' + R + '" class="mx-ring-fg" stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="' + (CIRC * (1 - tp)).toFixed(2) + '"/></svg>' +
      '<div class="mx-count">' + count + '</div></div></div>';
    return { it: h, html: html };
  }

  function renderMilestones(d) {
    var items = milestoneItems(d);
    if (!items.length) return '';   // không có mốc → ẩn cả mục (nút menu cũng ẩn trong renderNav)
    var today = todayNum(), cut = dayNum(d.meta.cutoff);

    // Khoảng thời gian của đường ray
    var days = items.map(function (it) { return it.day; }).concat([today, cut]);
    var lo = Math.min.apply(null, days) - 6, hi = Math.max.apply(null, days) + 6;
    function X(x) { return (x - lo) / (hi - lo) * 100; }
    function edgeCls(x) { return x < 14 ? ' edge-l' : (x > 86 ? ' edge-r' : ''); }

    var hero = msHero(items, d, lo);

    // Gộp các mốc cùng ngày thành một nút
    var groups = [];
    items.forEach(function (it) {
      var g = groups.filter(function (x) { return x.day === it.day; })[0];
      if (g) g.items.push(it); else groups.push({ day: it.day, items: [it] });
    });
    // Chọn phía nhãn: so le trên/dưới, nếu phía đó đã chật (cách < 17%) mà phía kia trống thì đổi phía.
    // Khoảng cách theo chiều dọc giữa các nhãn cùng phía được đo lại sau khi vẽ (layoutRail).
    var placed = { up: [], down: [] };
    groups.forEach(function (g, i) {
      g.x = X(g.day);
      g.state = g.items.some(function (t) { return t.state === 'alert'; }) ? 'alert' :
        (g.items.every(function (t) { return t.state === 'done'; }) ? 'done' : 'todo');
      g.hero = hero.it && g.items.indexOf(hero.it) >= 0;
      var side = i % 2 === 0 ? 'up' : 'down', other = side === 'up' ? 'down' : 'up';
      function near(s) { return placed[s].some(function (o) { return Math.abs(o.x - g.x) < 17; }); }
      if (near(side) && !near(other)) side = other;
      g.side = side; placed[side].push(g);
    });

    var doneCount = items.filter(function (it) { return it.state === 'done'; }).length;
    var tx = X(today);
    var passV = items.filter(function (it) { return it.day <= today; }).length / items.length * 100;

    var rail = '<div class="mx-rail-card">' +
      '<div class="mx-rail-head"><span><b class="mx-mono">' + doneCount + '/' + items.length + '</b> mốc đã đạt</span>' +
      '<span class="mx-legend"><span><i class="lg done"></i>Đạt</span><span><i class="lg todo"></i>Sắp tới</span><span><i class="lg alert"></i>Cần chú ý</span><span><i class="lg today"></i>Hôm nay</span></span></div>' +
      '<div class="mx-rail">' +
      '<div class="mx-track"><div class="mx-track-pass" style="width:' + tx.toFixed(2) + '%;--pass-v:' + passV.toFixed(1) + '%"></div></div>';
    // vạch đầu tháng
    var md = new Date(lo * 86400000), m = Date.UTC(md.getUTCFullYear(), md.getUTCMonth() + 1, 1) / 86400000;
    while (m < hi) {
      var mdt = new Date(m * 86400000);
      rail += '<div class="mx-month" style="left:' + X(m).toFixed(2) + '%"><span>' + MONTHS[mdt.getUTCMonth()] +
        (mdt.getUTCMonth() === 0 ? '/' + mdt.getUTCFullYear() : '') + '</span></div>';
      m = Date.UTC(mdt.getUTCFullYear(), mdt.getUTCMonth() + 1, 1) / 86400000;
    }
    rail += '<div class="mx-today' + edgeCls(tx) + '" style="left:' + tx.toFixed(2) + '%"><span class="mx-today-dot"></span>' +
      '<span class="mx-today-lbl">HÔM NAY ' + fmtShort(isoOf(today)) + (today === cut ? ' · cut-off' : '') + '</span></div>';
    if (today !== cut) rail += '<div class="mx-cut' + edgeCls(X(cut)) + '" style="left:' + X(cut).toFixed(2) + '%"><span>cut-off ' + fmtShort(d.meta.cutoff) + '</span></div>';

    groups.forEach(function (g) {
      var nums = g.items.map(function (t) { return t.n; });
      var lead = g.items.filter(function (t) { return t.state === 'alert'; })[0] || g.items[0];
      var aria = g.items.map(function (t) { return 'Mốc ' + t.n + ': ' + t.ms.title + ', ngày ' + fmtDate(t.ms.date) + ', ' + msStateText(t); }).join('; ');
      var cls = g.state + (g.hero ? ' next' : '');
      rail += '<button type="button" class="mx-node ' + cls + '" style="left:' + g.x.toFixed(2) + '%" data-n="' + nums.join(',') + '"' +
        ' aria-label="' + esc(aria) + '" title="' + esc(g.items.map(function (t) { return t.n + '. ' + t.ms.title + ' – ' + fmtDate(t.ms.date); }).join('\n')) + '">' +
        '<span class="mx-node-dot" aria-hidden="true">' + nums.join('·') + '</span></button>' +
        '<div class="mx-lbl ' + g.side + ' ' + cls + '" style="left:' + g.x.toFixed(2) + '%" aria-hidden="true"><span class="mx-stem"></span>' +
        '<div class="mx-lbl-box' + edgeCls(g.x) + '"><div class="mx-lbl-date mx-mono">' + fmtDate(g.items[0].ms.date) + '</div>' +
        g.items.map(function (t) { return '<div class="mx-lbl-name"><b>' + t.n + '</b> ' + t.icon + ' ' + esc(t.name) + '</div>'; }).join('') +
        msChip(lead) + '</div></div>';
    });
    rail += '</div><div class="mx-rail-foot"><span>▶ Bắt đầu</span><span>■ Kết thúc</span><span>Bấm vào mốc để xem chi tiết</span></div></div>';

    var cards = '<div class="mx-cards">' + items.map(function (it) {
      var a = it.a || {};
      return '<div class="mx-card ' + it.state + (it === hero.it ? ' next' : '') + '" id="mx-card-' + it.n + '">' +
        '<div class="mx-card-top"><span class="mx-num">' + it.n + '</span><span class="mx-mono">' + fmtDate(it.ms.date) + '</span>' + msChip(it) + '</div>' +
        '<div class="mx-card-title">' + esc(it.ms.title) + '</div>' +
        '<div class="mx-card-area">' + esc(shortArea(it.ms.area, d)) + ' · ô ' + esc(it.ms.cell) + '</div>' +
        '<div class="mx-mini">' + msBar(a.pct, a.plan, true) + '<span class="mx-mono">HT ' + fmtPct(a.pct) + ' · KH ' + fmtPct(a.plan) + '</span></div>' +
        (it.slowKids.length ? '<div class="mx-warn sm">⚠ ' + it.slowKids.length + ' task con chậm</div>' : '') +
        '</div>';
    }).join('') + '</div>';

    return section('moc', 'Mốc chính', 'Đếm ngược tính từ hôm nay · ' + fmtDate(isoOf(today)), hero.html + rail + cards);
  }

  // Đo nhãn sau khi vẽ: nhãn cùng phía mà chồng nhau thì đẩy ra xa đường ray, rồi nới chiều cao ray cho vừa.
  function layoutRail(rail) {
    var lbls = rail.querySelectorAll('.mx-lbl');
    lbls.forEach(function (l) { l.style.removeProperty('--off'); });
    rail.style.height = '';
    if (window.matchMedia('(max-width: 700px)').matches) return;
    var placed = { up: [], down: [] }, maxH = 0, BASE = 36, GAP = 8;
    lbls.forEach(function (l) {
      var side = l.classList.contains('up') ? 'up' : 'down';
      var r = l.querySelector('.mx-lbl-box').getBoundingClientRect();
      var off = BASE, moved = true;
      while (moved) {
        moved = false;
        placed[side].forEach(function (p) {
          if (r.left < p.right + GAP && r.right > p.left - GAP && off < p.off + p.h + GAP && off + r.height + GAP > p.off) { off = p.off + p.h + GAP; moved = true; }
        });
      }
      placed[side].push({ left: r.left, right: r.right, off: off, h: r.height });
      l.style.setProperty('--off', off + 'px');
      maxH = Math.max(maxH, off + r.height);
    });
    // + 2×20px ở hai mép cho nhãn cut-off (trên) và HÔM NAY (dưới)
    rail.style.height = Math.max(280, Math.ceil(2 * (maxH + 32))) + 'px';
  }
  function initMilestones() {
    var sec = document.getElementById('moc');
    if (!sec) return;
    var rail = sec.querySelector('.mx-rail');
    if (!rail) return;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.addEventListener('click', function (e) {
      var b = e.target.closest('.mx-node');
      if (!b) return;
      b.getAttribute('data-n').split(',').forEach(function (n, i) {
        var c = document.getElementById('mx-card-' + n);
        if (!c || !c.offsetParent) return;   // thẻ chi tiết ẩn trên điện thoại
        if (i === 0) c.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
        c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash');
        setTimeout(function () { c.classList.remove('flash'); }, 1600);
      });
    });
    var relayout = function () { layoutRail(rail); };
    relayout();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout);
    window.addEventListener('resize', relayout);
    cleanups.push(function () { window.removeEventListener('resize', relayout); });
  }

  // ---------- 4. Khu vực ----------
  function renderAreas(d) {
    var cards = (d.areas || []).map(function (a) {
      return '<div class="card"><div class="area-name">' + esc(a.short) + '</div><div class="area-full">' + esc(a.name) + ' · ' + a.count + ' activity</div>' +
        '<div class="area-nums"><span class="big num">' + fmtPct(a.pct) + '</span><span class="sm">KH <b class="num">' + fmtPct(a.plan) + '</b></span>' + devHtml(a.dev) + '</div>' +
        pbar(a.pct, a.plan) + statusStack(a.counts, a.count) +
        '<div class="area-dates">Kế hoạch: ' + fmtDate(a.start) + ' → ' + fmtDate(a.end) + '</div></div>';
    }).join('');
    return section('khu', 'Theo khu vực', '', '<div class="grid areas">' + cards + '</div>');
  }

  // ---------- 5 & 6. S-curve + Bộ môn ----------
  function renderCharts(d) {
    var s = '<div class="card"><div class="chart-box"><canvas id="cv-scurve" aria-label="S-curve % kế hoạch và % hoàn thành theo tuần" role="img"></canvas></div>' +
      '<div class="legend-row"><span><i class="sw plan-line"></i>% KH (theo tuần)</span><span><i class="sw dot"></i>% hoàn thành</span>' +
      '<span><i class="sw cut"></i>Cut-off</span><span><i class="sw now"></i>Hôm nay</span><span><i class="sw ms">◆</i>Mốc chính</span></div></div>';
    var rows = (d.disc || []).map(function (x) {
      return '<tr><td>' + esc(x.disc) + '</td><td>' + fmtNum(x.count) + '</td><td>' + fmtPct(x.plan) + '</td><td>' + fmtPct(x.pct) + '</td><td>' + devHtml(x.dev) + '</td></tr>';
    }).join('');
    var k = d.kpi || {};
    rows += '<tr class="total"><td>TỔNG</td><td>' + fmtNum(k.activityCount) + '</td><td>' + fmtPct(k.plan) + '</td><td>' + fmtPct(k.pct) + '</td><td>' + devHtml(k.dev) + '</td></tr>';
    var n = (d.disc || []).length;
    var disc = '<div class="card"><div class="chart-box" style="height:' + (60 + n * 38) + 'px"><canvas id="cv-disc" role="img" aria-label="% KH và % hoàn thành theo bộ môn"></canvas></div>' +
      '<div class="legend-row"><span><i class="sw" style="background:' + C.planBar + '"></i>% KH</span><span><i class="sw"></i>% hoàn thành</span></div>' +
      '<table class="mini-tbl"><thead><tr><th>Disc</th><th>Số act.</th><th>% KH</th><th>% HT</th><th>Lệch</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    return '<div class="grid charts">' + section('scurve', 'S-curve', '% KH theo tuần (thứ Sáu)', s) +
      section('disc', 'Theo bộ môn (Disc)', '', disc) + '</div>';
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

  function initCharts(d, history) {
    if (typeof Chart === 'undefined') return;
    Chart.defaults.font.family = '"Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.color = C.muted;

    // S-curve
    var el = document.getElementById('cv-scurve');
    if (el) {
      var sc = sCurveData(d, history);
      var cut = dayNum(d.meta.cutoff);
      var xs = sc.plan.map(function (p) { return p.x; }).concat(sc.actual.map(function (p) { return p.x; }));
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
            ctx.fillStyle = C.red; ctx.font = '600 11px ' + Chart.defaults.font.family;
            var lbl = 'Cut-off ' + fmtShort(d.meta.cutoff), tw = ctx.measureText(lbl).width;
            var lx = cx + 4 + tw > area.right ? cx - 4 - tw : cx + 4;
            ctx.fillText(lbl, lx, area.top + 12);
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
      charts.push(new Chart(el, {
        type: 'line',
        data: {
          datasets: [
            { label: '% KH', data: sc.plan, borderColor: C.plan, borderDash: [6, 4], borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: C.plan, tension: 0 },
            { label: '% hoàn thành', data: sc.actual, borderColor: C.blue, backgroundColor: C.blue, borderWidth: 2, pointRadius: 5, pointHoverRadius: 7, pointBorderColor: '#fff', pointBorderWidth: 2, tension: 0 },
            { label: 'Mốc chính', data: msPts, showLine: false, pointRadius: 9, pointHoverRadius: 9, pointStyle: 'rectRot', backgroundColor: 'rgba(0,0,0,0)', borderColor: 'rgba(0,0,0,0)' }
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
                title: function (items) { return items.length ? fmtDate(isoOf(items[0].parsed.x)) : ''; },
                label: function (it) {
                  if (it.datasetIndex === 2) return '◆ ' + it.raw.title;
                  return it.dataset.label + ': ' + fmtPct(it.parsed.y / 100);
                }
              }
            }
          }
        },
        plugins: [markers]
      }));
    }

    // Bộ môn – cột ngang
    var el2 = document.getElementById('cv-disc');
    if (el2) {
      var disc = d.disc || [];
      charts.push(new Chart(el2, {
        type: 'bar',
        data: {
          labels: disc.map(function (x) { return x.disc + ' (' + (x.count || 0) + ')'; }),
          datasets: [
            { label: '% KH', data: disc.map(function (x) { return (x.plan || 0) * 100; }), backgroundColor: C.planBar, borderRadius: 4, borderSkipped: 'start', categoryPercentage: 0.72, barPercentage: 0.9 },
            { label: '% hoàn thành', data: disc.map(function (x) { return (x.pct || 0) * 100; }), backgroundColor: C.blue, borderRadius: 4, borderSkipped: 'start', categoryPercentage: 0.72, barPercentage: 0.9 }
          ]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
          interaction: { mode: 'index', axis: 'y', intersect: false },
          scales: {
            x: { min: 0, max: 100, grid: { color: C.grid }, border: { display: false }, ticks: { stepSize: 25, callback: function (v) { return v + '%'; } } },
            y: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.ink } }
          },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: function (it) { return it.dataset.label + ': ' + fmtPct(it.parsed.x / 100); } } }
          }
        }
      }));
    }
  }

  // ---------- 7. Việc cần chú ý ----------
  function renderAttention(d) {
    var cut = dayNum(d.meta.cutoff);
    var all = flatten(d);
    function info(a) {
      var parts = [shortArea(a.area, d), 'STT ' + a.stt];
      if (a.level === 2) parts.push('task con của ' + (a.parentName || a.parent));
      if (a.disc) parts.push(a.disc);
      return esc(parts.join(' · '));
    }
    var late = all.filter(function (a) { return a.status === 'CHẬM' || a.status === 'CHẬM NHẸ'; })
      .sort(function (x, y) { return (x.dev || 0) - (y.dev || 0); });
    var starting = all.filter(function (a) { var s = dayNum(a.start); return s !== null && s > cut && s <= cut + 7; })
      .sort(function (x, y) { return x.start.localeCompare(y.start); });
    var ending = all.filter(function (a) { var e = dayNum(a.end); return e !== null && e >= cut && e <= cut + 7 && a.status !== 'XONG'; })
      .sort(function (x, y) { return x.end.localeCompare(y.end); });

    function card(title, icon, list, rightFn, emptyTxt) {
      var items = list.length ? list.map(function (a) {
        return '<li><div class="main"><div class="nm">' + esc(a.name) + '</div><div class="info">' + info(a) + '</div><div style="margin-top:4px">' + badge(a.status) + '</div></div><div class="right">' + rightFn(a) + '</div></li>';
      }).join('') : '<li class="empty">' + emptyTxt + '</li>';
      return '<div class="card att-card"><h3><span aria-hidden="true">' + icon + '</span>' + title + '<span class="n">' + list.length + '</span></h3><ul class="att-list">' + items + '</ul></div>';
    }
    var body = '<div class="grid att">' +
      card('Đang CHẬM / CHẬM NHẸ', '⚠', late, function (a) {
        return devHtml(a.dev) + '<div class="info">HT ' + fmtPct(a.pct) + ' / KH ' + fmtPct(a.plan) + '</div>';
      }, 'Không có việc nào đang chậm.') +
      card('Bắt đầu trong 7 ngày tới', '▶', starting, function (a) {
        var n = dayNum(a.start) - cut;
        return '<b class="num">' + fmtShort(a.start) + '</b><div class="info">còn ' + n + ' ngày</div>';
      }, 'Không có việc bắt đầu trong 7 ngày tới.') +
      card('Phải kết thúc trong 7 ngày tới (chưa XONG)', '⏱', ending, function (a) {
        var n = dayNum(a.end) - cut;
        return '<b class="num">' + fmtShort(a.end) + '</b><div class="info">' + (n === 0 ? 'hôm cut-off' : 'còn ' + n + ' ngày') + ' · HT ' + fmtPct(a.pct) + '</div>';
      }, 'Không có việc phải kết thúc trong 7 ngày tới.') +
      '</div>';
    return section('chuy', 'Việc cần chú ý', 'Tính từ ngày cut-off ' + fmtDate(d.meta.cutoff) + ', gồm cả task con', body);
  }

  // ---------- 8. Vấn đề / hành động ----------
  function renderIssues(d) {
    var list = d.issues || [];
    if (!list.length) return '';
    var items = list.map(function (i) {
      return '<li><div>' + esc(i.text || '') + '</div><div class="who">' + (i.owner ? 'Phụ trách: <b>' + esc(i.owner) + '</b>' : '') +
        (i.due ? (i.owner ? ' · ' : '') + 'Hạn: <b>' + (/^\d{4}-\d{2}-\d{2}$/.test(i.due) ? fmtDate(i.due) : esc(i.due)) + '</b>' : '') + '</div></li>';
    }).join('');
    return section('vande', 'Vấn đề / hành động tuần', '', '<div class="card"><ul class="issue-list">' + items + '</ul></div>');
  }

  // ---------- 9. Bảng chi tiết ----------
  function qtyCell(a) {
    if (a.qtyTotal !== null && a.qtyTotal !== undefined && a.qtyTotal !== 0) {
      var r = Math.max(0, Math.min(1, (a.qtyDone || 0) / a.qtyTotal));
      return '<div class="qty ' + stInfo(a.status).cls + '"><span class="num">' + fmtNum(a.qtyDone || 0) + '/' + fmtNum(a.qtyTotal) + '</span> ' + esc(a.unit || '') +
        '<div class="pbar sm"><div class="fill" style="width:' + (r * 100).toFixed(1) + '%"></div></div></div>';
    }
    if (a.method === 'Con') return '<span class="qty-na">Tính từ task con</span>';
    if (a.method === 'ARC') return '<span class="qty-na">Theo ARC</span>';
    if (a.method === '%') return '<span class="qty-na">Nhập %</span>';
    return '<span class="qty-na">—</span>';
  }
  function rowHtml(a, isChild, parentId) {
    var kids = (a.children || []).length;
    var act = '<td class="act" data-label="Activity">' +
      (kids ? '<button type="button" class="tog" aria-expanded="false" aria-label="Mở/đóng ' + kids + ' task con" data-tog="' + esc(a.id) + '">▶</button>' : '') +
      '<span class="nm">' + esc(a.name) + '</span>' + (kids ? '<span class="nkids">(' + kids + ' task con)</span>' : '') +
      (isChild && a.weight !== null && a.weight !== undefined ? '<div class="w">Tỉ trọng: ' + fmtPct(a.weight) + '</div>' : '') + '</td>';
    return '<tr class="' + (isChild ? 'lv2' : 'lv1') + '"' + (isChild ? ' data-parent="' + esc(parentId) + '" hidden' : ' data-id="' + esc(a.id) + '"') +
      ' data-area="' + esc(a.area || '') + '">' +
      '<td class="stt" data-label="STT">' + esc(a.stt) + (isChild ? '' : '') + '</td>' + act +
      '<td data-label="Disc">' + esc(a.disc || '—') + '</td>' +
      '<td class="num" data-label="Bắt đầu">' + fmtDate(a.start) + '</td>' +
      '<td class="num" data-label="Kết thúc">' + fmtDate(a.end) + '</td>' +
      '<td class="qcell" data-label="Q\'ty done/total">' + qtyCell(a) + '</td>' +
      '<td class="r num" data-label="% HT"><b>' + fmtPct(a.pct) + '</b></td>' +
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
      '<select id="f-disc" aria-label="Lọc bộ môn">' + opts(discs, 'Tất cả Disc') + '</select>' +
      '<select id="f-st" aria-label="Lọc trạng thái">' + opts(sts, 'Tất cả trạng thái') + '</select>' +
      '<input id="f-q" class="search" type="search" placeholder="Tìm activity, ID, STT…" aria-label="Tìm kiếm">' +
      '<span class="count" id="f-count"></span></div>';
    var body = '', curArea = null;
    (d.activities || []).forEach(function (a) {
      if (a.area !== curArea) {
        curArea = a.area;
        body += '<tr class="grp" data-grp="' + esc(a.area || '') + '"><td colspan="10">' + esc(a.area || 'Khác') + '</td></tr>';
      }
      body += rowHtml(a, false);
      (a.children || []).forEach(function (c) { body += rowHtml(Object.assign({}, c, { area: c.area || a.area }), true, a.id); });
    });
    var head = '<thead><tr><th>STT</th><th>Activity</th><th>Disc</th><th>Bắt đầu</th><th>Kết thúc</th><th>Q\'ty done/total</th><th class="r">% HT</th><th class="r">% KH</th><th class="r">Lệch</th><th>Trạng thái</th></tr></thead>';
    return section('bang', 'Bảng chi tiết', 'Bấm ▶ ở dòng Clear Hotwork để xem task con',
      filters + '<div class="tbl-wrap"><table class="dt" id="dt">' + head + '<tbody>' + body + '</tbody></table></div>');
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

  // ---------- 10. Gantt ----------
  function renderGantt() {
    return section('gantt', 'Gantt', '',
      '<div class="gantt-tools"><div class="seg" role="group" aria-label="Thang thời gian">' +
      '<button type="button" class="btn active" data-scale="week">Theo tuần</button><button type="button" class="btn" data-scale="month">Theo tháng</button></div>' +
      '<div class="legend-row" style="margin:0">' + STATUS_ORDER.map(function (s) {
        return '<span class="' + stInfo(s).cls + '"><i class="sw" style="background:var(--st)"></i>' + s + '</span>';
      }).join('') + '<span><i class="sw ms">◆</i>Mốc chính</span><span><i class="sw cut"></i>Cut-off</span><span><i class="sw now"></i>Hôm nay</span></div></div>' +
      '<div class="gantt-wrap"><div class="gantt-scroll" id="gantt-scroll"></div></div>' +
      '<div class="g-hint">Vuốt ngang để xem thêm; phần tô đậm trên thanh = % hoàn thành.</div>');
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

    var gridBg = 'background-image:repeating-linear-gradient(to right, #f0efea 0, #f0efea 1px, transparent 1px, transparent ' + (7 * px) + 'px);';
    function bar(a, isChild) {
      var s = dayNum(a.start), e = dayNum(a.end), h = '';
      if (s !== null && e !== null) {
        var bw = Math.max(1, e - s) * px;
        var tip = a.name + ': ' + fmtDate(a.start) + ' → ' + fmtDate(a.end) + ' · HT ' + fmtPct(a.pct) + ' · KH ' + fmtPct(a.plan) + ' · ' + (a.status || '');
        h += '<div class="g-bar ' + stInfo(a.status).cls + '" style="left:' + X(s) + 'px;width:' + bw + 'px" title="' + esc(tip) + '">' +
          '<div class="gf" style="width:' + (Math.max(0, Math.min(1, a.pct || 0)) * 100).toFixed(1) + '%"></div></div>';
      }
      (msMap[a.row] || []).forEach(function (m) {
        h += '<span class="g-ms" style="left:' + X(dayNum(m.date)) + 'px" title="' + esc('◆ ' + m.title + ' – ' + fmtDate(m.date)) + '">◆</span>';
      });
      return '<div class="g-row ' + (isChild ? 'lv2' : 'lv1') + '"><div class="g-name" title="' + esc(a.stt + ' ' + a.name) + '"><span class="s">' + esc(a.stt) + '</span>' + esc(a.name) + '</div>' +
        '<div class="g-track" style="width:' + W + 'px;' + gridBg + 'background-position:' + (X(min) % (7 * px)) + 'px 0">' + h + '</div></div>';
    }
    var rows = '', cur = null;
    (d.activities || []).forEach(function (a) {
      if (a.area !== cur) {
        cur = a.area;
        rows += '<div class="g-row grp"><div class="g-name">' + esc(shortArea(a.area, d) || 'Khác') + '</div><div class="g-track" style="width:' + W + 'px"></div></div>';
      }
      rows += bar(a, false);
      (a.children || []).forEach(function (c) { rows += bar(c, true); });
    });
    var cutLine = (cut >= min && cut <= max) ? '<div class="g-cut" style="left:calc(var(--gname) + ' + X(cut) + 'px)"><span>Cut-off ' + fmtShort(d.meta.cutoff) + '</span></div>' : '';
    var todayLine = (tdy >= min && tdy <= max) ? '<div class="g-now" style="left:calc(var(--gname) + ' + X(tdy) + 'px)"><span>Hôm nay ' + fmtShort(isoOf(tdy)) + '</span></div>' : '';
    box.innerHTML = '<div class="g-body">' + head + rows + cutLine + todayLine + '</div>';
    // Cuộn tới gần ngày cut-off
    var nameW = box.querySelector('.g-name') ? box.querySelector('.g-name').offsetWidth : 0;
    box.scrollLeft = Math.max(0, X(cut) - (box.clientWidth - nameW) * 0.3);
  }
  function initGantt(d) {
    var scale = 'week';
    buildGantt(d, scale);
    var sec = document.getElementById('gantt');
    if (!sec) return;
    sec.querySelectorAll('[data-scale]').forEach(function (b) {
      b.addEventListener('click', function () {
        scale = b.getAttribute('data-scale');
        sec.querySelectorAll('[data-scale]').forEach(function (x) { x.classList.toggle('active', x === b); });
        buildGantt(d, scale);
      });
    });
  }

  // ---------- Chính ----------
  function destroy() {
    charts.forEach(function (c) { try { c.destroy(); } catch (e) { /* bỏ qua */ } });
    charts = [];
    cleanups.forEach(function (f) { f(); });
    cleanups = [];
  }
  function render(rootEl, data, history) {
    destroy();
    if (!data || !data.meta) { rootEl.innerHTML = '<div class="load-error">Dữ liệu không hợp lệ.</div>'; return; }
    rootEl.innerHTML =
      renderHeader(data) + renderNav(data) + renderKpi(data) + renderMilestones(data) + renderAreas(data) +
      renderCharts(data) + renderAttention(data) + renderIssues(data) + renderTable(data) + renderGantt(data) +
      '<div class="foot">Số liệu từ sheet Mini Schedule · Plan_TH · Cai_Dat. Cut-off ' + fmtDate(data.meta.cutoff) + '.</div>';
    initCharts(data, history || []);
    initMilestones();
    initTable(data);
    initGantt(data);
  }

  root.EHouseRender = { render: render, destroy: destroy, fmtPct: fmtPct, fmtDev: fmtDev, fmtDate: fmtDate, fmtDateTime: fmtDateTime, esc: esc, badge: badge };
})(typeof window !== 'undefined' ? window : this);
