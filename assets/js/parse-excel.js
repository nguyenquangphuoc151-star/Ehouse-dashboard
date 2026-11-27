/*
 * parse-excel.js – Đọc file Excel control E-House (đã mở bằng ExcelJS) → object dữ liệu cho dashboard.
 *
 * Dùng:  const { data, checks } = EHouseParse.parseWorkbook(workbook);
 *   data   → nội dung data/data.json (đăng lên web)
 *   checks → kết quả kiểm tra, chỉ hiện ở admin.html (không đăng lên)
 *
 * Nguyên tắc: tìm cột theo TÊN tiêu đề, tìm bảng theo nội dung chữ; ngày "YYYY-MM-DD"; % là số 0–1.
 */
(function (root) {
  'use strict';

  var SHEET_MS = 'Mini Schedule';
  var SHEET_PLAN = 'Plan_TH';
  var SHEET_SET = 'Cai_Dat';

  // Tiêu đề cột của Mini Schedule: key nội bộ → tên tiêu đề trong Excel
  var MS_COLS = {
    name: 'Activity', disc: 'Disc', duration: 'Duration', start: 'Start Date', end: 'End Date',
    id: 'ID', parent: 'Thuộc (ID cha)', method: 'Cách đo', unit: 'Đơn vị',
    qtyTotal: "Q'ty total", qtyDone: "Q'ty done", pctManual: '% nhập tay', pct: '% hoàn thành',
    weight: 'Tỉ trọng (con)', plan: '% KH tại cut-off', dev: 'Lệch', status: 'Trạng thái', check: 'Kiểm tra'
  };
  var MS_REQUIRED = ['name', 'disc', 'start', 'end', 'id', 'parent', 'method', 'qtyTotal', 'qtyDone',
    'pct', 'plan', 'status', 'check'];
  // Các cột công thức phải có giá trị (nếu thiếu = file chưa được Excel tính/lưu)
  var MS_FORMULA_KEYS = ['start', 'end', 'pct', 'weight', 'plan', 'dev', 'status', 'check'];

  var STATUSES = ['XONG', 'ĐÚNG KH', 'CHẬM NHẸ', 'CHẬM', 'CHƯA ĐẾN', 'CHƯA CÓ KH'];

  // ---------- Tiện ích ----------
  function norm(s) {
    if (s === null || s === undefined) return '';
    return String(s).normalize('NFC').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function colLetter(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

  /**
   * Đọc ô: trả { v, formula, missing, error } – v là giá trị đã tính (kể cả ô công thức).
   * Lưu ý ExcelJS 4.4: ô công thức có kết quả 0 hoặc chuỗi rỗng sẽ KHÔNG có `result` → missing = true.
   * Vì vậy "missing" ở đây nghĩa là "0 hoặc rỗng"; kiểm tra file chưa được Excel tính dùng findUncalculated().
   * Ô bị gộp (không phải ô gốc) coi như trống.
   */
  function cellInfo(cell) {
    var info = { v: null, formula: false, missing: false, error: null };
    if (!cell) return info;
    if (cell.isMerged && cell.master && cell.master.address !== cell.address) return info;
    var v = cell.value;
    if (v === null || v === undefined) return info;
    if (typeof v === 'object' && !(v instanceof Date)) {
      if ('formula' in v || 'sharedFormula' in v) {
        info.formula = true;
        if (!('result' in v) || v.result === undefined) { info.missing = true; return info; }
        v = v.result;
        if (v && typeof v === 'object' && !(v instanceof Date) && 'error' in v) { info.error = v.error; info.v = null; return info; }
      } else if (v.richText) {
        v = v.richText.map(function (t) { return t.text; }).join('');
      } else if ('text' in v) {
        v = v.text;
      } else if ('error' in v) {
        info.error = v.error; return info;
      }
    }
    info.v = v;
    return info;
  }
  function val(cell) { return cellInfo(cell).v; }
  /** Số từ ô công thức: kết quả trống (ExcelJS bỏ 0) → 0; nếu blankAsNull thì → null. */
  function numF(cell, blankAsNull) {
    var ci = cellInfo(cell);
    if (ci.error) return null;
    if (ci.formula && ci.missing) return blankAsNull ? null : 0;
    var n = num(ci.v);
    if (n === null && ci.formula && ci.v === '' && !blankAsNull) return 0;
    return n;
  }
  function text(cell) {
    var v = val(cell);
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return toISO(v) || '';
    return String(v).replace(/\s+/g, ' ').trim();
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v instanceof Date) return null;
    var n = Number(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
  }
  /** Date (UTC của ExcelJS) hoặc số serial Excel → "YYYY-MM-DD". Làm tròn theo ngày để tránh lệch 1 ngày. */
  function toISO(v) {
    var ms = null;
    if (v instanceof Date) ms = v.getTime();
    else if (typeof v === 'number' && v > 1000 && v < 200000) ms = (v - 25569) * 86400000;
    else if (typeof v === 'string') {
      var m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (m) ms = Date.UTC(+m[3], +m[2] - 1, +m[1]);
      else if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    }
    if (ms === null || isNaN(ms)) return null;
    var d = new Date(Math.round(ms / 86400000) * 86400000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function isNumberLike(s) { return /^\d+(\.\d+)*$/.test(String(s).trim()); }

  /** Màu nền vàng (mốc chính)? Nhận ARGB FFFFFF00 hoặc gần vàng; màu indexed 13 (vàng). Màu theme bỏ qua. */
  function isYellowFill(cell) {
    var f = cell && cell.fill;
    if (!f || f.type !== 'pattern' || !f.fgColor) return false;
    if (f.pattern && f.pattern !== 'solid') return false;
    var c = f.fgColor;
    if (c.indexed === 13) return true;
    if (!c.argb) return false;
    var hex = String(c.argb).slice(-6);
    var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
    return r >= 0xE0 && g >= 0xD8 && b <= 0x80;
  }

  function getSheet(wb, name) {
    var ws = wb.getWorksheet(name);
    if (ws) return ws;
    var target = norm(name), found = null;
    wb.eachSheet(function (s) { if (!found && norm(s.name) === target) found = s; });
    return found;
  }

  /** Tìm ô đầu tiên có chữ khớp (bằng hoặc bắt đầu bằng) trong sheet. */
  function findCell(ws, label, opts) {
    opts = opts || {};
    var target = norm(label), res = null;
    var maxRow = Math.min(ws.rowCount, opts.maxRow || ws.rowCount);
    for (var r = opts.fromRow || 1; r <= maxRow && !res; r++) {
      var row = ws.getRow(r);
      row.eachCell({ includeEmpty: false }, function (cell, c) {
        if (res) return;
        var t = norm(text(cell));
        if (!t) return;
        if (t === target || (opts.prefix && t.indexOf(target) === 0)) res = { row: r, col: c };
      });
    }
    return res;
  }
  /** Map tên tiêu đề (chuẩn hoá) → số cột, cho 1 dòng. */
  function headerMap(ws, r) {
    var map = {};
    ws.getRow(r).eachCell({ includeEmpty: false }, function (cell, c) {
      var t = norm(text(cell));
      if (t && !(t in map)) map[t] = c;
    });
    return map;
  }

  // ---------- Mini Schedule ----------
  function parseMiniSchedule(ws, checks) {
    var hm = headerMap(ws, 1);
    var col = {}, missingCols = [];
    Object.keys(MS_COLS).forEach(function (k) {
      var c = hm[norm(MS_COLS[k])];
      if (c) col[k] = c;
      else if (MS_REQUIRED.indexOf(k) >= 0) missingCols.push(MS_COLS[k]);
    });
    if (missingCols.length) {
      throw new Error('Sheet "' + SHEET_MS + '" thiếu cột tiêu đề (dòng 1): ' + missingCols.join(', ') +
        '. Kiểm tra lại tên cột, không được đổi tên các tiêu đề này.');
    }
    // Cột STT = cột trống tiêu đề ngay bên trái "Activity" (thường là cột A)
    col.stt = 1;
    if (col.name > 1 && !text(ws.getRow(1).getCell(col.name - 1))) col.stt = col.name - 1;

    var project = '', areas = [], activities = [], byId = {}, pendingChildren = [];
    var currentArea = null, lastRow = ws.rowCount;

    function get(row, k) { return col[k] ? row.getCell(col[k]) : null; }

    for (var r = 2; r <= lastRow; r++) {
      var row = ws.getRow(r);
      var stt = text(row.getCell(col.stt));
      var name = text(get(row, 'name'));
      var id = text(get(row, 'id'));
      var parent = text(get(row, 'parent'));

      if (!name) {
        if (stt && !isNumberLike(stt) && !parent && !id) {
          if (/schedule/i.test(stt) && !project) { project = stt; continue; }
          currentArea = { name: stt, short: shortArea(stt) };
          areas.push(currentArea);
        }
        continue; // dòng chờ (task con chưa có tên) hoặc dòng trống
      }

      var isChild = !!parent;
      if (!isChild && !id) {
        checks.dataErrors.push({ row: r, stt: stt, name: name, message: 'Có Activity nhưng thiếu ID → không tính vào tổng' });
        continue;
      }

      // Kiểm tra ô công thức bị lỗi (#REF!, #VALUE!…)
      MS_FORMULA_KEYS.forEach(function (k) {
        if (!col[k]) return;
        var ci = cellInfo(row.getCell(col[k]));
        if (ci.error) checks.formulaErrors.push({ sheet: SHEET_MS, cell: colLetter(col[k]) + r, label: MS_COLS[k] + ' – ' + name, error: ci.error });
      });

      var startCell = get(row, 'start'), endCell = get(row, 'end');
      var a = {
        row: r,
        stt: stt,
        id: id || null,
        parent: parent || null,
        level: isChild ? 2 : 1,
        area: currentArea ? currentArea.name : null,
        name: name,
        disc: text(get(row, 'disc')) || null,
        duration: num(val(get(row, 'duration'))),
        start: toISO(val(startCell)),
        end: toISO(val(endCell)),
        method: text(get(row, 'method')) || null,
        unit: text(get(row, 'unit')) || null,
        qtyTotal: num(val(get(row, 'qtyTotal'))),
        qtyDone: num(val(get(row, 'qtyDone'))),
        pctManual: num(val(get(row, 'pctManual'))),
        pct: numF(get(row, 'pct')),
        weight: isChild ? numF(get(row, 'weight')) : null,
        plan: numF(get(row, 'plan')),
        dev: col.dev ? numF(get(row, 'dev')) : null,
        status: text(get(row, 'status')) || null,
        check: text(get(row, 'check')) || null,
        msStart: isYellowFill(startCell),
        msEnd: isYellowFill(endCell)
      };
      if (a.dev === null && a.pct !== null && a.plan !== null) a.dev = a.pct - a.plan;
      if (a.status && STATUSES.indexOf(a.status) < 0) {
        checks.warnings.push('Dòng ' + r + ' (' + name + '): trạng thái lạ "' + a.status + '"');
      }
      if (a.check && norm(a.check) !== 'ok') {
        checks.dataErrors.push({ row: r, stt: stt, name: name, message: a.check });
      }

      if (isChild) {
        pendingChildren.push(a);
      } else {
        a.children = [];
        if (byId[id]) checks.dataErrors.push({ row: r, stt: stt, name: name, message: 'ID bị trùng: ' + id });
        byId[id] = a;
        activities.push(a);
      }
    }

    pendingChildren.forEach(function (c) {
      var p = byId[c.parent];
      if (p) p.children.push(c);
      else checks.dataErrors.push({ row: c.row, stt: c.stt, name: c.name, message: 'Không tìm thấy ID cha "' + c.parent + '"' });
    });

    // Mốc chính (task con cũng được tính nếu ô ngày tô vàng)
    var milestones = [];
    function addMs(a, parentAct) {
      [['start', 'msStart', 'Bắt đầu'], ['end', 'msEnd', 'Kết thúc']].forEach(function (t) {
        if (!a[t[1]]) return;
        milestones.push({
          key: (a.id || a.parent + '#' + a.stt) + ':' + t[0],
          type: t[0],
          title: t[2] + ' ' + a.name,
          date: a[t[0]],
          activityId: a.id || null,
          parentId: parentAct ? parentAct.id : null,
          activityRow: a.row,
          cell: colLetter(col[t[0]]) + a.row,
          area: a.area
        });
      });
    }
    activities.forEach(function (a) { addMs(a); a.children.forEach(function (c) { addMs(c, a); }); });
    milestones.sort(function (x, y) { return (x.date || '').localeCompare(y.date || ''); });

    return { project: project, areas: areas, activities: activities, milestones: milestones };
  }

  function shortArea(name) {
    var s = String(name).replace(/^level\s*\d+\s*[-–]\s*/i, '').trim();
    return s || name;
  }

  // ---------- Plan_TH ----------
  function parsePlan(ws, checks) {
    var out = { weekly: [], disc: [], total: null };

    // Bảng tuần
    var h = findCell(ws, 'Tuần (thứ Sáu)');
    if (!h) throw new Error('Sheet "' + SHEET_PLAN + '": không tìm thấy dòng tiêu đề có chữ "Tuần (thứ Sáu)".');
    var hm = headerMap(ws, h.row);
    var wc = {
      date: h.col,
      plan: hm[norm('% KH')],
      pct: hm[norm('% hoàn thành')],
      dev: hm[norm('Lệch')],
      locked: hm[norm('% HT đã chốt (dán giá trị)')],
      note: hm[norm('Ghi chú')]
    };
    var miss = [];
    if (!wc.plan) miss.push('% KH');
    if (!wc.pct) miss.push('% hoàn thành');
    if (!wc.locked) miss.push('% HT đã chốt (dán giá trị)');
    if (miss.length) throw new Error('Sheet "' + SHEET_PLAN + '" (bảng tuần) thiếu cột: ' + miss.join(', '));

    for (var r = h.row + 1; r <= ws.rowCount; r++) {
      var row = ws.getRow(r);
      var d = toISO(val(row.getCell(wc.date)));
      if (!d) break;
      [wc.plan, wc.pct].forEach(function (c) {
        var ci = cellInfo(row.getCell(c));
        if (ci.error) checks.formulaErrors.push({ sheet: SHEET_PLAN, cell: colLetter(c) + r, label: 'Bảng tuần ' + d, error: ci.error });
      });
      var note = wc.note ? text(row.getCell(wc.note)) : '';
      var isCut = /cut-off/i.test(note);
      out.weekly.push({
        date: d,
        plan: numF(row.getCell(wc.plan)),
        // % hoàn thành chỉ có ở tuần cut-off hoặc tuần đã chốt; tuần khác để null
        pct: numF(row.getCell(wc.pct), !isCut),
        locked: num(val(row.getCell(wc.locked))),
        isCutoff: isCut
      });
    }

    // Bảng bộ môn: dòng có "Disc" và "Số activity"
    var dh = null;
    for (var r2 = 1; r2 <= ws.rowCount && !dh; r2++) {
      var m = headerMap(ws, r2);
      if (m[norm('Disc')] && m[norm('Số activity')]) dh = { row: r2, map: m };
    }
    if (!dh) throw new Error('Sheet "' + SHEET_PLAN + '": không tìm thấy bảng bộ môn (dòng tiêu đề "Disc | Số activity | % KH | % hoàn thành | Lệch").');
    var dc = {
      disc: dh.map[norm('Disc')], count: dh.map[norm('Số activity')], plan: dh.map[norm('% KH')],
      pct: dh.map[norm('% hoàn thành')], dev: dh.map[norm('Lệch')]
    };
    if (!dc.plan || !dc.pct) throw new Error('Sheet "' + SHEET_PLAN + '" (bảng bộ môn) thiếu cột % KH hoặc % hoàn thành.');
    for (var r3 = dh.row + 1; r3 <= ws.rowCount; r3++) {
      var row3 = ws.getRow(r3);
      var name = text(row3.getCell(dc.disc));
      if (!name) continue;
      [dc.count, dc.plan, dc.pct].forEach(function (c) {
        var ci = cellInfo(row3.getCell(c));
        if (ci.error) checks.formulaErrors.push({ sheet: SHEET_PLAN, cell: colLetter(c) + r3, label: 'Bảng bộ môn ' + name, error: ci.error });
      });
      var item = {
        disc: name,
        count: numF(row3.getCell(dc.count)),
        plan: numF(row3.getCell(dc.plan)),
        pct: numF(row3.getCell(dc.pct)),
        dev: dc.dev ? numF(row3.getCell(dc.dev)) : null
      };
      if (item.dev === null && item.pct !== null && item.plan !== null) item.dev = item.pct - item.plan;
      if (norm(name) === norm('TỔNG')) { out.total = item; break; }
      out.disc.push(item);
    }
    if (!out.total) throw new Error('Sheet "' + SHEET_PLAN + '": bảng bộ môn không có dòng "TỔNG".');
    return out;
  }

  // ---------- Cai_Dat ----------
  function parseSettings(ws, checks) {
    var out = { cutoff: null, preparedBy: null, issues: [] };

    var c = findCell(ws, 'Ngày cut-off', { prefix: true });
    if (!c) throw new Error('Sheet "' + SHEET_SET + '": không tìm thấy dòng "Ngày cut-off".');
    out.cutoff = toISO(val(ws.getRow(c.row).getCell(c.col + 1)));
    if (!out.cutoff) {
      var u = findCell(ws, 'Cut-off đang dùng');
      if (u) {
        out.cutoff = toISO(val(ws.getRow(c.row).getCell(u.col)));
      }
    }
    if (!out.cutoff) throw new Error('Sheet "' + SHEET_SET + '": chưa có ngày cut-off.');

    var p = findCell(ws, 'Người lập báo cáo', { prefix: true });
    if (p) out.preparedBy = text(ws.getRow(p.row).getCell(p.col + 1)) || null;

    // Bảng vấn đề / hành động
    var ih = null;
    for (var r = 1; r <= ws.rowCount && !ih; r++) {
      var m = headerMap(ws, r);
      if (m[norm('Phụ trách')] && m[norm('Hạn')] && m[norm('Vấn đề / hành động')]) ih = { row: r, map: m };
    }
    if (ih) {
      var cOwner = ih.map[norm('Phụ trách')], cDue = ih.map[norm('Hạn')], cText = ih.map[norm('Vấn đề / hành động')];
      var blanks = 0;
      for (var r2 = ih.row + 1; r2 <= ws.rowCount; r2++) {
        var row = ws.getRow(r2);
        var first = text(row.getCell(Math.min(cOwner, cDue, cText)));
        if (/^ví dụ cách ghi/i.test(first)) break;
        var owner = text(row.getCell(cOwner)), dueV = val(row.getCell(cDue)), t = text(row.getCell(cText));
        if (!owner && !t && (dueV === null || dueV === '')) { blanks++; if (blanks >= 2) break; continue; }
        blanks = 0;
        out.issues.push({ owner: owner || null, due: toISO(dueV) || (dueV ? String(dueV) : null), text: t || null });
      }
    } else {
      checks.warnings.push('Cai_Dat: không thấy bảng "Phụ trách | Hạn | Vấn đề / hành động" → bỏ qua mục Vấn đề.');
    }
    return out;
  }

  // ---------- Tổng hợp ----------
  function countStatus(list) {
    var c = {}; STATUSES.forEach(function (s) { c[s] = 0; });
    list.forEach(function (a) { if (a.status) c[a.status] = (c[a.status] || 0) + 1; });
    return c;
  }
  function avg(list, key) {
    if (!list.length) return null;
    var s = 0; list.forEach(function (a) { s += a[key] || 0; });
    return s / list.length;
  }
  function minDate(list, k) { var m = null; list.forEach(function (a) { if (a[k] && (!m || a[k] < m)) m = a[k]; }); return m; }
  function maxDate(list, k) { var m = null; list.forEach(function (a) { if (a[k] && (!m || a[k] > m)) m = a[k]; }); return m; }

  function parseWorkbook(wb) {
    var checks = { dataErrors: [], uncalculated: [], formulaErrors: [], warnings: [], kpi: null };

    var wsMs = getSheet(wb, SHEET_MS), wsPlan = getSheet(wb, SHEET_PLAN), wsSet = getSheet(wb, SHEET_SET);
    var lack = [];
    if (!wsMs) lack.push(SHEET_MS);
    if (!wsPlan) lack.push(SHEET_PLAN);
    if (!wsSet) lack.push(SHEET_SET);
    if (lack.length) throw new Error('File Excel thiếu sheet: ' + lack.join(', '));

    var ms = parseMiniSchedule(wsMs, checks);
    var plan = parsePlan(wsPlan, checks);
    var set = parseSettings(wsSet, checks);

    var acts = ms.activities;
    var webPct = avg(acts, 'pct'), webPlan = avg(acts, 'plan');
    var t = plan.total;

    var areas = ms.areas.map(function (ar) {
      var list = acts.filter(function (a) { return a.area === ar.name; });
      var p = avg(list, 'pct'), k = avg(list, 'plan');
      return {
        name: ar.name, short: ar.short, count: list.length,
        pct: p, plan: k, dev: (p !== null && k !== null) ? p - k : null,
        start: minDate(list, 'start'), end: maxDate(list, 'end'),
        counts: countStatus(list)
      };
    }).filter(function (ar) { return ar.count > 0; });

    var kpiPct = t.pct !== null ? t.pct : webPct;
    var kpiPlan = t.plan !== null ? t.plan : webPlan;
    var data = {
      version: 1,
      meta: {
        project: (ms.project || 'E-House Schedule').replace(/\s+/g, ' ').trim(),
        cutoff: set.cutoff,
        preparedBy: set.preparedBy,
        generatedAt: new Date().toISOString()
      },
      kpi: {
        activityCount: acts.length,
        pct: kpiPct,
        plan: kpiPlan,
        dev: (kpiPct !== null && kpiPlan !== null) ? kpiPct - kpiPlan : null,
        counts: countStatus(acts)
      },
      areas: areas,
      milestones: ms.milestones,
      weekly: plan.weekly,
      disc: plan.disc,
      issues: set.issues,
      activities: acts.map(function (a) {
        var o = Object.assign({}, a);
        delete o.msStart; delete o.msEnd;
        o.children = a.children.map(function (c) { var x = Object.assign({}, c); delete x.msStart; delete x.msEnd; return x; });
        return o;
      })
    };

    checks.kpi = {
      excelCount: t.count, webCount: acts.length,
      excelPct: t.pct, webPct: webPct, diffPct: (t.pct !== null && webPct !== null) ? webPct - t.pct : null,
      excelPlan: t.plan, webPlan: webPlan, diffPlan: (t.plan !== null && webPlan !== null) ? webPlan - t.plan : null
    };
    var TOL = 0.001; // 0,1%
    if (t.count !== null && t.count !== acts.length) {
      checks.warnings.push('Số activity web đếm (' + acts.length + ') khác dòng TỔNG Plan_TH (' + t.count + ').');
    }
    if (checks.kpi.diffPct !== null && Math.abs(checks.kpi.diffPct) > TOL) {
      checks.warnings.push('% hoàn thành web tính lệch dòng TỔNG Plan_TH quá 0,1%.');
    }
    if (checks.kpi.diffPlan !== null && Math.abs(checks.kpi.diffPlan) > TOL) {
      checks.warnings.push('% KH web tính lệch dòng TỔNG Plan_TH quá 0,1%.');
    }
    checks.canPublish = checks.formulaErrors.length === 0;
    return { data: data, checks: checks };
  }

  /**
   * Tìm ô công thức KHÔNG có giá trị lưu kèm (file chưa được Excel tính/lưu) trong 3 sheet cần đọc.
   * Đọc thẳng XML bằng JSZip vì ExcelJS không phân biệt "kết quả = 0/rỗng" với "chưa tính".
   * Trả Promise<[{ sheet, cell }]>.
   */
  function findUncalculated(arrayBuffer, JSZipLib) {
    var names = [SHEET_MS, SHEET_PLAN, SHEET_SET];
    return JSZipLib.loadAsync(arrayBuffer).then(function (zip) {
      var wbF = zip.file('xl/workbook.xml'), relF = zip.file('xl/_rels/workbook.xml.rels');
      if (!wbF || !relF) return [];
      return Promise.all([wbF.async('string'), relF.async('string')]).then(function (res) {
        var rels = {};
        res[1].replace(/<Relationship\b[^>]*>/g, function (tag) {
          var id = (tag.match(/\bId="([^"]+)"/) || [])[1], tg = (tag.match(/\bTarget="([^"]+)"/) || [])[1];
          if (id && tg) rels[id] = tg;
          return tag;
        });
        var targets = [];
        res[0].replace(/<sheet\b[^>]*>/g, function (tag) {
          var nm = (tag.match(/\bname="([^"]+)"/) || [])[1] || '';
          nm = nm.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"');
          var rid = (tag.match(/\br:id="([^"]+)"/) || [])[1];
          if (names.some(function (n) { return norm(n) === norm(nm); }) && rels[rid]) {
            var p = rels[rid].replace(/^\//, '');
            if (p.indexOf('xl/') !== 0) p = 'xl/' + p;
            targets.push({ sheet: nm, path: p });
          }
          return tag;
        });
        return Promise.all(targets.map(function (t) {
          var f = zip.file(t.path);
          if (!f) return [];
          return f.async('string').then(function (xml) {
            var found = [], re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
            while ((m = re.exec(xml))) {
              var inner = m[2] || '';
              if (inner.indexOf('<f') >= 0 && !/<v[\s>\/]/.test(inner)) {
                found.push({ sheet: t.sheet, cell: (m[1].match(/\br="([^"]+)"/) || [])[1] || '?' });
              }
            }
            return found;
          });
        })).then(function (lists) { return [].concat.apply([], lists); });
      });
    });
  }

  root.EHouseParse = {
    parseWorkbook: parseWorkbook, findUncalculated: findUncalculated,
    toISO: toISO, isYellowFill: isYellowFill, STATUSES: STATUSES
  };
})(typeof window !== 'undefined' ? window : this);
