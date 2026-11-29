/*
 * admin.js – Trang cập nhật số liệu (admin.html).
 *   1. Lưu owner / repo / branch / token GitHub trong localStorage của máy này.
 *   2. Đọc file Excel (ExcelJS + EHouseParse) → kiểm tra → so sánh với số đang trên web → xem trước (EHouseRender).
 *   3. Đăng lên: PUT data/data.json và data/history.json qua GitHub REST API (contents).
 * Cần nạp trước: ExcelJS 4.4.0, JSZip 3.10.1, Chart.js 4, parse-excel.js, render.js.
 */
(function () {
  'use strict';

  var R = window.EHouseRender, P = window.EHouseParse;
  var esc = R.esc, fmtPct = R.fmtPct, fmtDev = R.fmtDev, fmtDate = R.fmtDate;
  var API = 'https://api.github.com';
  var LS = { owner: 'ehouse.gh.owner', repo: 'ehouse.gh.repo', branch: 'ehouse.gh.branch', token: 'ehouse.gh.token' };
  var PATH_DATA = 'data/data.json', PATH_HIST = 'data/history.json', PATH_IMG = 'data/images.json', IMG_DIR = 'images/chw/';
  var IMG_MAX = 1280, IMG_Q = 0.8, IMG_QMIN = 0.6, IMG_KB = 300;

  var st = { data: null, checks: null, fileName: '', remote: null, remoteHist: [], remoteFrom: '', busy: false };
  // Ảnh Clear hot work: remote = data/images.json trên web; items = ảnh hợp lệ trong thư mục đã chọn; errors = file lỗi tên…
  var img = { remote: null, items: [], errors: [], folders: [], rooms: [], removed: [], busy: false, ready: false };

  function $(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) {
    try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); return true; } catch (e) { return false; }
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function msg(id, html, kind) { var el = $(id); el.className = 'adm-msg' + (kind ? ' ' + kind : ''); el.innerHTML = html || ''; }

  // ---------- Cấu hình GitHub ----------
  function cfg() {
    return {
      owner: $('adm-owner').value.trim(), repo: $('adm-repo').value.trim(),
      branch: $('adm-branch').value.trim() || 'main', token: $('adm-token').value.trim()
    };
  }
  function cfgReady(c) { return !!(c.owner && c.repo && c.token); }
  function siteUrl(c) {
    if (c.repo.toLowerCase() === (c.owner + '.github.io').toLowerCase()) return 'https://' + c.owner + '.github.io/';
    return 'https://' + c.owner + '.github.io/' + c.repo + '/';
  }
  function loadCfg() {
    var owner = lsGet(LS.owner), repo = lsGet(LS.repo);
    // Đang mở trên GitHub Pages (owner.github.io/repo/admin.html) → tự điền owner/repo
    var h = location.hostname;
    if (!owner && /\.github\.io$/i.test(h)) owner = h.split('.')[0];
    if (!repo && /\.github\.io$/i.test(h)) repo = location.pathname.split('/').filter(Boolean)[0] || h;
    if (repo === 'admin.html') repo = h;
    $('adm-owner').value = owner;
    $('adm-repo').value = repo;
    $('adm-branch').value = lsGet(LS.branch);
    $('adm-token').value = lsGet(LS.token);
    connState();
  }
  function connState() {
    var c = cfg();
    $('adm-conn-state').textContent = cfgReady(c) ? 'Đã có token trên máy này' : 'Chưa có đủ owner / repo / token';
  }

  // ---------- GitHub API ----------
  function gh(method, path, body) {
    var c = cfg();
    var h = { 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (c.token) h.Authorization = 'Bearer ' + c.token;
    if (body) h['Content-Type'] = 'application/json';
    return window.fetch(API + path, { method: method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { /* không phải JSON */ }
          return { status: r.status, ok: r.ok, json: j };
        });
      }, function () { throw new Error('Không kết nối được GitHub. Kiểm tra mạng internet rồi thử lại.'); });
  }
  function ghError(res, what) {
    var c = cfg(), m = res.json && res.json.message ? ' <small>(GitHub: ' + esc(res.json.message) + ')</small>' : '';
    if (res.status === 401) return 'Token sai hoặc đã hết hạn. Tạo token mới (xem "Cách tạo token") rồi dán lại.' + m;
    if (res.status === 403) return 'Token không có quyền ghi vào repo này (cần <b>Contents: Read and write</b>), hoặc GitHub tạm chặn vì gọi quá nhiều lần – đợi vài phút.' + m;
    if (res.status === 404) return 'Không tìm thấy repo <b>' + esc(c.owner + '/' + c.repo) + '</b>. Kiểm tra lại tên owner / repo, hoặc token chưa được chọn repo này.' + m;
    if (res.status === 409) return 'Số liệu trên GitHub vừa bị thay đổi cùng lúc. Bấm <b>Đăng lên</b> lại.' + m;
    if (res.status === 422) return 'GitHub từ chối khi ' + what + ' – kiểm tra tên branch (đang dùng "' + esc(c.branch) + '").' + m;
    return 'Lỗi GitHub (mã ' + res.status + ') khi ' + what + '.' + m;
  }
  function repoPath() { var c = cfg(); return '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo); }
  function checkRepo() {
    return gh('GET', repoPath()).then(function (res) {
      if (!res.ok) throw new Error(ghError(res, 'kiểm tra repo'));
      return res.json;
    });
  }
  /** Đọc file trong repo → { sha, text } hoặc null nếu chưa có file. */
  function getFile(path) {
    return gh('GET', repoPath() + '/contents/' + path + '?ref=' + encodeURIComponent(cfg().branch)).then(function (res) {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(ghError(res, 'đọc ' + path));
      var text = res.json.content ? b64decode(res.json.content) : '';
      return { sha: res.json.sha, text: text };
    });
  }
  function putFile(path, text, sha, message, isB64) {
    var body = { message: message, content: isB64 ? text : b64encode(text), branch: cfg().branch };
    if (sha) body.sha = sha;
    return gh('PUT', repoPath() + '/contents/' + path, body);
  }
  /** sha của file trong repo (null nếu chưa có). */
  function getSha(path) {
    return gh('GET', repoPath() + '/contents/' + path + '?ref=' + encodeURIComponent(cfg().branch)).then(function (res) {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(ghError(res, 'đọc ' + path));
      return res.json.sha;
    });
  }
  /** Ghi file nhị phân (ảnh, nội dung base64): đọc sha hiện có rồi PUT; sha lệch thì đọc lại và thử thêm 1 lần. */
  function writeBinary(path, b64, message) {
    return getSha(path).then(function (sha) {
      return putFile(path, b64, sha, message, true).then(function (res) {
        if (res.ok) return res;
        if (res.status === 409 || res.status === 422) {
          return getSha(path).then(function (s2) {
            return putFile(path, b64, s2, message, true).then(function (r2) { if (!r2.ok) throw new Error(ghError(r2, 'ghi ' + path)); return r2; });
          });
        }
        throw new Error(ghError(res, 'ghi ' + path));
      });
    });
  }
  function deleteFile(path, message) {
    return getSha(path).then(function (sha) {
      if (!sha) return null;   // đã không còn trên GitHub
      return gh('DELETE', repoPath() + '/contents/' + path, { message: message, sha: sha, branch: cfg().branch }).then(function (res) {
        if (!res.ok && res.status !== 404) throw new Error(ghError(res, 'gỡ ' + path));
        return res;
      });
    });
  }
  /** Ghi file; nếu sha cũ không còn đúng (409/422) thì đọc sha mới và thử lại 1 lần. */
  function writeFile(path, text, sha, message) {
    return putFile(path, text, sha, message).then(function (res) {
      if (res.ok) return res;
      if (res.status === 409 || (res.status === 422 && /sha/i.test((res.json && res.json.message) || ''))) {
        return getFile(path).then(function (f) {
          return putFile(path, text, f ? f.sha : null, message).then(function (r2) {
            if (!r2.ok) throw new Error(ghError(r2, 'ghi ' + path));
            return r2;
          });
        });
      }
      throw new Error(ghError(res, 'ghi ' + path));
    });
  }
  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64).replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  function parseJson(text, fallback) { try { return JSON.parse(text); } catch (e) { return fallback; } }

  // ---------- Số liệu đang trên web (để so sánh) ----------
  function loadRemote() {
    var c = cfg();
    var p;
    if (cfgReady(c)) {
      p = Promise.all([getFile(PATH_DATA), getFile(PATH_HIST)]).then(function (r) {
        return { data: r[0] ? parseJson(r[0].text, null) : null, hist: r[1] ? parseJson(r[1].text, []) : [], from: 'GitHub (' + c.owner + '/' + c.repo + ')' };
      });
    } else {
      // Chưa có token: đọc bản đang phục vụ cùng trang (có thể chậm 1–2 phút so với GitHub)
      var t = Date.now();
      p = Promise.all([
        window.fetch(PATH_DATA + '?t=' + t, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }),
        window.fetch(PATH_HIST + '?t=' + t, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
      ]).then(function (r) { return { data: r[0], hist: r[1], from: 'trang web hiện tại' }; });
    }
    return p.then(function (r) {
      st.remote = r.data; st.remoteHist = Array.isArray(r.hist) ? r.hist : []; st.remoteFrom = r.from;
    }).catch(function () { st.remote = null; st.remoteHist = []; st.remoteFrom = ''; });
  }

  // ---------- Đọc file Excel ----------
  function loadFile(file) {
    if (!file) return;
    if (!/\.xls[xm]$/i.test(file.name)) { msg('adm-file-msg', 'File <b>' + esc(file.name) + '</b> không phải file Excel (.xlsx). Chọn lại.', 'err'); return; }
    if (typeof ExcelJS === 'undefined' || typeof JSZip === 'undefined') {
      msg('adm-file-msg', 'Chưa tải được thư viện đọc Excel (cần internet). Tải lại trang rồi thử lại.', 'err'); return;
    }
    msg('adm-file-msg', '<span class="adm-spin" aria-hidden="true"></span>Đang đọc file <b>' + esc(file.name) + '</b>… (file lớn có thể mất 10–30 giây)', 'info');
    var reader = new FileReader();
    reader.onload = function () { loadBuffer(reader.result, file.name); };
    reader.onerror = function () { msg('adm-file-msg', 'Không mở được file. Đóng file trong Excel rồi chọn lại.', 'err'); };
    reader.readAsArrayBuffer(file);
  }
  function loadBuffer(buf, name) {
    var wb = new ExcelJS.Workbook();
    return wb.xlsx.load(buf).then(function () {
      var res = P.parseWorkbook(wb);
      return P.findUncalculated(buf, JSZip).then(function (list) {
        res.checks.uncalculated = list;
        if (list.length) res.checks.canPublish = false;
        return res;
      });
    }).then(function (res) {
      st.data = res.data; st.checks = res.checks; st.fileName = name;
      msg('adm-file-msg', 'Đã đọc <b>' + esc(name) + '</b>: ' + res.data.kpi.activityCount + ' activity, ' + res.data.milestones.length +
        ' mốc chính, cut-off ' + fmtDate(res.data.meta.cutoff) + '. Xem kết quả kiểm tra bên dưới.', 'ok');
      return loadRemote().then(showAll);
    }).catch(function (e) {
      st.data = null; st.checks = null;
      ['adm-sec-check', 'adm-sec-pub', 'adm-sec-prev'].forEach(function (id) { $(id).hidden = true; });
      msg('adm-file-msg', '<b>Không đọc được file.</b> ' + esc(e && e.message || e) +
        '<br><small>Kiểm tra: đúng file control (có sheet Mini Schedule, Plan_TH, Cai_Dat), không đổi tên cột, file không bị khoá mật khẩu.</small>', 'err');
    });
  }

  // ---------- Kiểm tra ----------
  function blockers() {
    var c = st.checks, out = [];
    if (c.uncalculated.length) {
      out.push('<b>' + c.uncalculated.length + ' ô công thức chưa có giá trị</b> – file chưa được Excel tính/lưu. ' +
        '<b>Mở file bằng Excel, bấm Save (Ctrl+S) rồi nạp lại.</b><div class="adm-cells">' +
        c.uncalculated.slice(0, 20).map(function (x) { return esc(x.sheet + '!' + x.cell); }).join(', ') +
        (c.uncalculated.length > 20 ? ' … và ' + (c.uncalculated.length - 20) + ' ô khác' : '') + '</div>');
    }
    if (c.formulaErrors.length) {
      out.push('<b>' + c.formulaErrors.length + ' ô công thức bị lỗi</b> (#REF!, #VALUE!…). Sửa trong Excel rồi nạp lại:<ul>' +
        c.formulaErrors.slice(0, 20).map(function (x) { return '<li>' + esc(x.sheet + '!' + x.cell + ' – ' + x.label + ': ' + x.error) + '</li>'; }).join('') + '</ul>');
    }
    if (!st.data.meta.cutoff) out.push('Chưa có ngày cut-off trong sheet Cai_Dat.');
    return out;
  }
  function cutoffBack() {
    return st.remote && st.remote.meta && st.remote.meta.cutoff && st.data.meta.cutoff < st.remote.meta.cutoff;
  }

  function flatMap(d) {
    var m = {};
    ((d && d.activities) || []).forEach(function (a) {
      m[a.id] = { a: a, label: a.name };
      (a.children || []).forEach(function (c) { m[a.id + '›' + c.stt] = { a: c, label: c.name + ' (task con ' + c.stt + ' của ' + a.id + ')' }; });
    });
    return m;
  }
  function compareHtml() {
    var o = st.remote, n = st.data;
    if (!o || !o.meta) {
      return '<div class="card"><h3 class="adm-h3">So với số đang trên web</h3><p class="muted">Chưa đọc được số liệu đang trên web' +
        (cfgReady(cfg()) ? '' : ' (chưa nhập token)') + ' → không so sánh được. Vẫn đăng bình thường được.</p></div>';
    }
    function row(label, a, b, fmt, isDev) {
      var ch = (a !== b) && !(a == null && b == null);
      var delta = (typeof a === 'number' && typeof b === 'number' && isDev) ? ' <span class="adm-delta">' + fmtDev(b - a) + '</span>' : '';
      return '<tr' + (ch ? ' class="adm-chg"' : '') + '><td>' + label + '</td><td>' + fmt(a) + '</td><td>' + fmt(b) + delta + '</td></tr>';
    }
    var id = function (x) { return x == null ? '—' : esc(x); };
    var tbl = '<table class="mini-tbl adm-tbl"><thead><tr><th></th><th>Đang trên web</th><th>Bản mới</th></tr></thead><tbody>' +
      row('Cut-off', o.meta.cutoff, n.meta.cutoff, fmtDate) +
      row('% hoàn thành tổng', o.kpi && o.kpi.pct, n.kpi.pct, fmtPct, true) +
      row('% KH tổng', o.kpi && o.kpi.plan, n.kpi.plan, fmtPct, true) +
      row('Số activity', o.kpi && o.kpi.activityCount, n.kpi.activityCount, id) +
      row('Số mốc chính', (o.milestones || []).length, n.milestones.length, id);
    (n.areas || []).forEach(function (ar) {
      var oa = (o.areas || []).filter(function (x) { return x.name === ar.name; })[0];
      tbl += row('% HT ' + esc(ar.short), oa ? oa.pct : null, ar.pct, fmtPct, true);
    });
    tbl += '</tbody></table>';

    var om = flatMap(o), nm = flatMap(n), changed = [], added = [], removed = [];
    Object.keys(nm).forEach(function (k) {
      var b = nm[k].a, a = om[k] && om[k].a;
      if (!a) { added.push(nm[k].label); return; }
      var dp = Math.abs((b.pct || 0) - (a.pct || 0)) > 0.00005;
      if (dp || a.status !== b.status || a.qtyDone !== b.qtyDone) changed.push({ label: nm[k].label, a: a, b: b });
    });
    Object.keys(om).forEach(function (k) { if (!nm[k]) removed.push(om[k].label); });

    var list = changed.length ? '<div class="tbl-scroll"><table class="mini-tbl adm-tbl"><thead><tr><th>Activity</th><th>% HT</th><th>Trạng thái</th></tr></thead><tbody>' +
      changed.map(function (x) {
        return '<tr><td>' + esc(x.label) + '</td><td class="num">' + fmtPct(x.a.pct) + ' → <b>' + fmtPct(x.b.pct) + '</b></td><td>' +
          (x.a.status !== x.b.status ? R.badge(x.a.status) + ' → ' + R.badge(x.b.status) : R.badge(x.b.status)) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="muted">Không có activity nào thay đổi % hoàn thành, Q\'ty done hoặc trạng thái.</p>';
    var more = (added.length ? '<p><b>Activity mới (' + added.length + '):</b> ' + added.map(esc).join('; ') + '</p>' : '') +
      (removed.length ? '<p class="adm-warn-txt"><b>Activity không còn trong file (' + removed.length + '):</b> ' + removed.map(esc).join('; ') + '</p>' : '');
    return '<div class="card"><h3 class="adm-h3">So với số đang trên web <small class="muted">(' + esc(st.remoteFrom) + ', cập nhật ' +
      R.fmtDateTime(o.meta.generatedAt) + ')</small></h3>' + tbl +
      '<h3 class="adm-h3" style="margin-top:14px">Activity thay đổi (' + changed.length + ')</h3>' + list + more + '</div>';
  }

  function checksHtml() {
    var c = st.checks, d = st.data, h = '';
    var bl = blockers();
    if (bl.length) {
      h += '<div class="card adm-box err"><h3 class="adm-h3">⛔ Chưa đăng được</h3>' + bl.map(function (x) { return '<div class="adm-item">' + x + '</div>'; }).join('') + '</div>';
    } else {
      h += '<div class="card adm-box ok"><h3 class="adm-h3">✓ File đọc tốt, đăng được</h3><div class="adm-item">' +
        d.kpi.activityCount + ' activity cấp 1 · ' + d.milestones.length + ' mốc chính · cut-off <b>' + fmtDate(d.meta.cutoff) + '</b>' +
        (d.meta.preparedBy ? ' · người lập ' + esc(d.meta.preparedBy) : '') + '</div></div>';
    }
    var warns = c.warnings.slice().map(esc).concat(chwDupWarnings(d), imgWarnings());
    if (cutoffBack()) warns.unshift('Ngày cut-off mới (' + fmtDate(d.meta.cutoff) + ') <b>sớm hơn</b> cut-off đang trên web (' + fmtDate(st.remote.meta.cutoff) + '). Có thể quên đổi ngày cut-off trong Cai_Dat.');
    if (warns.length) {
      h += '<div class="card adm-box warn"><h3 class="adm-h3">⚠ Cảnh báo (' + warns.length + ') – nên xem lại, vẫn đăng được</h3><ul>' +
        warns.map(function (w) { return '<li>' + w + '</li>'; }).join('') + '</ul></div>';
    }
    // KPI web tính so với dòng TỔNG Plan_TH
    var k = c.kpi;
    function kr(label, ex, web, diff, fmt) {
      var bad = diff !== null && Math.abs(diff) > 0.001;
      return '<tr' + (bad ? ' class="adm-bad"' : '') + '><td>' + label + '</td><td>' + fmt(ex) + '</td><td>' + fmt(web) + '</td><td>' +
        (diff === null ? '—' : (bad ? '⚠ ' : '✓ ') + fmtDev(diff)) + '</td></tr>';
    }
    h += '<div class="card"><h3 class="adm-h3">KPI tổng: web tự tính so với dòng TỔNG (Plan_TH)</h3><table class="mini-tbl adm-tbl"><thead><tr><th></th><th>Excel TỔNG</th><th>Web tính</th><th>Lệch</th></tr></thead><tbody>' +
      kr('% hoàn thành', k.excelPct, k.webPct, k.diffPct, fmtPct) +
      kr('% KH', k.excelPlan, k.webPlan, k.diffPlan, fmtPct) +
      '<tr' + (k.excelCount !== null && k.excelCount !== k.webCount ? ' class="adm-bad"' : '') + '><td>Số activity</td><td>' + (k.excelCount === null ? '—' : k.excelCount) + '</td><td>' + k.webCount + '</td><td>' +
      (k.excelCount === null || k.excelCount === k.webCount ? '✓' : '⚠ khác') + '</td></tr></tbody></table>' +
      '<p class="muted adm-note">Dashboard hiển thị số của dòng TỔNG. Lệch quá 0,1% → nên kiểm tra lại file.</p></div>';
    // Dòng có Kiểm tra ≠ OK
    h += '<div class="card"><h3 class="adm-h3">Dòng có cột "Kiểm tra" khác OK (' + c.dataErrors.length + ')</h3>' +
      (c.dataErrors.length ? '<div class="tbl-scroll"><table class="mini-tbl adm-tbl"><thead><tr><th>Dòng</th><th>STT</th><th>Activity</th><th>Nội dung</th></tr></thead><tbody>' +
        c.dataErrors.map(function (x) { return '<tr><td>' + x.row + '</td><td>' + esc(x.stt) + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.message) + '</td></tr>'; }).join('') +
        '</tbody></table></div><p class="muted adm-note">Không chặn đăng. Sửa trong Excel nếu cần.</p>' : '<p class="muted">Tất cả các dòng đều OK.</p>') + '</div>';
    h += compareHtml();
    return h;
  }

  function newHistEntry(d) {
    return {
      cutoff: d.meta.cutoff, publishedAt: d.meta.generatedAt, pct: d.kpi.pct, plan: d.kpi.plan,
      areas: (d.areas || []).map(function (a) { return { name: a.name, short: a.short, pct: a.pct, plan: a.plan }; })
    };
  }
  /** Mỗi ngày cut-off 1 bản ghi; cùng ngày thì ghi đè. */
  function upsertHist(list, entry) {
    var out = (Array.isArray(list) ? list : []).filter(function (h) { return h && h.cutoff !== entry.cutoff; });
    out.push(entry);
    out.sort(function (a, b) { return String(a.cutoff).localeCompare(String(b.cutoff)); });
    return out;
  }

  function showAll() {
    $('adm-file-name').textContent = st.fileName;
    $('adm-checks').innerHTML = checksHtml();
    var bl = blockers(), c = cfg();
    var o = st.remote && st.remote.kpi;
    $('adm-pub-sum').innerHTML = 'Sẽ đăng: cut-off <b>' + fmtDate(st.data.meta.cutoff) + '</b> · % hoàn thành <b>' + fmtPct(st.data.kpi.pct) + '</b>' +
      (o ? ' (đang trên web ' + fmtPct(o.pct) + ')' : '') + ' · KH ' + fmtPct(st.data.kpi.plan) +
      (cfgReady(c) ? ' → repo <b>' + esc(c.owner + '/' + c.repo) + '</b> (' + esc(c.branch) + ')' : '');
    var btn = $('adm-publish');
    btn.disabled = !!bl.length || !cfgReady(c) || st.busy;
    var np = imgPending();
    msg('adm-pub-msg', bl.length ? 'Sửa các lỗi ở mục 4 rồi nạp lại file.' : (!cfgReady(c) ? 'Nhập owner, repo, token ở mục 1 rồi bấm <b>Lưu &amp; kiểm tra kết nối</b>.' :
      (np ? 'Bấm <b>Đăng lên</b> sẽ đăng số liệu và luôn ' + np + ' ảnh Clear hot work ở mục 3.' : '')), bl.length ? 'err' : (!cfgReady(c) ? 'warn' : (np ? 'info' : '')));
    ['adm-sec-check', 'adm-sec-pub', 'adm-sec-prev'].forEach(function (id) { $(id).hidden = false; });
    R.render($('adm-preview'), st.data, upsertHist(st.remoteHist, newHistEntry(st.data)), nextImages(true));
  }
  /** Xem trước: có Excel → bản mới; chỉ có ảnh → số đang trên web + ảnh mới. */
  function refreshPreview() {
    if (st.data) {
      // Không gọi showAll: giữ nguyên thông báo "Đã đăng thành công" ở mục 5
      var pm = $('adm-pub-msg');
      if (!/\b(ok|err)\b/.test(pm.className) && !st.busy && cfgReady(cfg()) && !blockers().length) {
        var np = imgPending();
        msg('adm-pub-msg', np ? 'Bấm <b>Đăng lên</b> sẽ đăng số liệu và luôn ' + np + ' ảnh Clear hot work ở mục 3.' : '', np ? 'info' : '');
      }
      R.render($('adm-preview'), st.data, upsertHist(st.remoteHist, newHistEntry(st.data)), nextImages(true));
      return;
    }
    if (!st.remote || !st.remote.meta) return;
    $('adm-sec-prev').hidden = false;
    R.render($('adm-preview'), st.remote, st.remoteHist, nextImages(true));
  }

  // ---------- Đăng lên ----------
  function publish() {
    if (!st.data || st.busy || blockers().length) return;
    var c = cfg();
    if (!cfgReady(c)) { msg('adm-pub-msg', 'Nhập owner, repo, token ở mục 1 trước.', 'err'); return; }
    var warn = cutoffBack() ? '\n\n⚠ Ngày cut-off mới SỚM HƠN số đang trên web!' : '';
    var np = imgPending();
    if (!window.confirm('Đăng số liệu cut-off ' + fmtDate(st.data.meta.cutoff) + (np ? ' và ' + np + ' ảnh Clear hot work' : '') +
      ' lên ' + c.owner + '/' + c.repo + '?' + warn)) return;

    st.busy = true; $('adm-publish').disabled = true;
    var now = new Date();
    st.data.meta.generatedAt = now.toISOString();
    var message = 'Cập nhật số liệu cut-off ' + fmtDate(st.data.meta.cutoff) + ' – ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    var dataText = JSON.stringify(st.data, null, 2) + '\n';
    var step = function (t) { msg('adm-pub-msg', '<span class="adm-spin" aria-hidden="true"></span>' + t, 'info'); };

    step('Đang kiểm tra repo…');
    checkRepo().then(function () {
      step('Đang đăng data.json…');
      return getFile(PATH_DATA);
    }).then(function (f) {
      return writeFile(PATH_DATA, dataText, f ? f.sha : null, message);
    }).then(function () {
      step('Đang cập nhật history.json…');
      return getFile(PATH_HIST);
    }).then(function (f) {
      var list = upsertHist(f ? parseJson(f.text, []) : [], newHistEntry(st.data));
      st.remoteHist = list;
      return writeFile(PATH_HIST, JSON.stringify(list, null, 2) + '\n', f ? f.sha : null, message);
    }).then(function () {
      st.remote = JSON.parse(dataText); st.remoteFrom = 'GitHub (' + c.owner + '/' + c.repo + ')';
      var url = siteUrl(c);
      st.busy = false;
      showAll();
      $('adm-publish').disabled = true;
      msg('adm-pub-msg', '<b>✓ Đã đăng thành công</b> lúc ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + '. ' +
        'Khoảng 1–2 phút sau mở <a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a> (bấm Ctrl+F5) để xem số mới.' +
        (np ? '<br>Tiếp theo: đăng ảnh Clear hot work – xem tiến trình ở mục 3.' : ''), 'ok');
      if (np) return publishImages(true);
    }).catch(function (e) {
      st.busy = false; $('adm-publish').disabled = false;
      msg('adm-pub-msg', '<b>Chưa đăng được.</b> ' + (e && e.message || esc(e)), 'err');
    });
  }

  // ---------- Ảnh Clear hot work + ảnh bìa ----------
  // Thư mục trên máy: <Hinh anh>/<STT>[_n].jpg|jpeg|png (STT duy nhất toàn E-House: A1, B2…) và cover.jpg (ảnh bìa).
  // CHỈ đọc file ở thư mục gốc – file trong thư mục con bị bỏ qua (có cảnh báo).
  // GitHub: images/chw/<STT>[_n].jpg, images/cover.jpg
  // data/images.json = { "cover": { path, w, h, bytes, src }, "chw": { "<STT>": [ { path, w, h, bytes, src } ] } }
  var CHW = R.chw;
  var IGNORE_RE = /^(thumbs\.db|desktop\.ini|\.ds_store)$|^~\$|^\./i;
  var NAME_RE = /^([A-Za-z0-9]+(?:\.\d+)*)(?:_(\d+))?\.(jpe?g|png)$/i;
  var COVER_RE = /^cover\.(jpe?g|png)$/i, COVER_PATH = 'images/cover.jpg';
  var COVER_MAX = 1600, COVER_KB = 400;

  function imgSchedule() { return st.data || (st.remote && st.remote.meta ? st.remote : null); }
  function kb(n) { return (n / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 0 }) + ' KB'; }
  function pathN(p) { var m = /_(\d+)\.jpg$/.exec(p || ''); return m ? +m[1] : 1; }
  /** images.json (mọi dạng) → { cover, chw: { STT: [..] }, legacy: [ { key, path } ] } – legacy = ảnh theo cấu trúc cũ (thư mục phòng). */
  function normImages(o) {
    var out = { cover: null, chw: {}, legacy: [] };
    if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
    if (o.cover && o.cover.path) out.cover = o.cover;
    if (o.chw && typeof o.chw === 'object') Object.keys(o.chw).forEach(function (k) { if (Array.isArray(o.chw[k])) out.chw[k] = o.chw[k].filter(function (e) { return e && e.path; }); });
    // "legacy" = đường dẫn ảnh cũ chưa gỡ khỏi GitHub (giữ lại để lần sau vẫn hiện ô "Gỡ khỏi web")
    if (Array.isArray(o.legacy)) o.legacy.forEach(function (p) { if (typeof p === 'string') out.legacy.push({ key: '', path: p, legacy: true }); });
    Object.keys(o).forEach(function (code) {
      if (code === 'cover' || code === 'chw' || code === 'legacy' || !o[code] || typeof o[code] !== 'object') return;
      Object.keys(o[code]).forEach(function (s) {
        (Array.isArray(o[code][s]) ? o[code][s] : []).forEach(function (e) { if (e && e.path) out.legacy.push({ key: s, path: e.path, legacy: true }); });
      });
    });
    return out;
  }
  function loadRemoteImages() {
    var c = cfg(), p;
    if (cfgReady(c)) p = getFile(PATH_IMG).then(function (f) { return f ? parseJson(f.text, {}) : {}; });
    else p = window.fetch(PATH_IMG + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : {}; });
    return p.then(normImages, function () { img.remoteErr = true; return normImages({}); });
  }
  function findRemote(it, base) {
    var b = base || img.remote || normImages({});
    if (it.kind === 'cover') return b.cover && b.cover.path === it.path ? b.cover : null;
    return (b.chw[it.key] || []).filter(function (e) { return e && e.path === it.path; })[0] || null;
  }
  /** Task con Clear hot work theo STT (không phân biệt hoa/thường) → { STT_HOA: [ { room, task } ] } */
  function chwTaskMap(data) {
    var m = {};
    CHW.rooms(data).forEach(function (r) {
      r.tasks.forEach(function (t) { var k = String(t.stt).toUpperCase(); (m[k] = m[k] || []).push({ room: r, task: t }); });
    });
    return m;
  }
  /** Cảnh báo cho mục Kiểm tra: 2 task Clear hot work trùng STT. */
  function chwDupWarnings(data) {
    var m = chwTaskMap(data), out = [];
    Object.keys(m).forEach(function (k) {
      if (m[k].length > 1) out.push('Clear hot work: <b>' + esc(m[k][0].task.stt) + '</b> bị trùng STT ở ' + m[k].length + ' task (' +
        m[k].map(function (x) { return esc(x.room.short + ' – ' + x.task.name); }).join('; ') + '). Ảnh ' + esc(m[k][0].task.stt) + '.jpg sẽ không đăng cho tới khi sửa STT.');
    });
    return out;
  }
  /**
   * Thu nhỏ trong trình duyệt: cạnh dài ≤ max px (không phóng to), JPEG 0,8; > kbMax KB thì giảm dần chất lượng (tối thiểu 0,6).
   * strict (ảnh bìa): ở 0,6 vẫn > kbMax thì thu nhỏ thêm 15 %/lần cho tới khi vừa.
   */
  function shrink(file, max, kbMax, strict) {
    max = max || IMG_MAX; kbMax = kbMax || IMG_KB;
    return new Promise(function (resolve, reject) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var w0 = im.naturalWidth, h0 = im.naturalHeight;
        URL.revokeObjectURL(u);
        (function size(lim) {
          var k = Math.min(1, lim / Math.max(w0, h0));
          var w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
          var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          var g = cv.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);   // PNG trong suốt → nền trắng
          g.imageSmoothingQuality = 'high';
          g.drawImage(im, 0, 0, w, h);
          (function enc(q) {
            cv.toBlob(function (b) {
              if (!b) { reject(new Error('Trình duyệt không nén được ảnh')); return; }
              if (b.size > kbMax * 1024 && q - 0.05 >= IMG_QMIN - 1e-9) enc(Math.round((q - 0.05) * 100) / 100);
              else if (strict && b.size > kbMax * 1024 && Math.max(w, h) > 480) size(Math.round(Math.max(w, h) * 0.85));
              else resolve({ blob: b, w: w, h: h, q: q });
            }, 'image/jpeg', q);
          })(IMG_Q);
        })(max);
      };
      im.onerror = function () { URL.revokeObjectURL(u); reject(new Error('Không mở được ảnh (file hỏng hoặc không phải ảnh)')); };
      im.src = u;
    });
  }
  function blobB64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new Error('Không đọc được ảnh đã nén')); };
      r.readAsDataURL(blob);
    });
  }
  function classify() {
    img.items.forEach(function (it) {
      var e = findRemote(it);
      it.state = !e ? 'new' : (e.src === it.src ? 'same' : 'changed');
    });
    var local = {}, rm = img.remote || normImages({});
    img.items.forEach(function (it) { local[it.path] = true; });
    img.removed = [];
    // Chỉ còn 1 thư mục chung → mọi ảnh trên web không còn trong thư mục đều là ứng viên gỡ (mặc định không gỡ)
    if (rm.cover && !local[rm.cover.path]) img.removed.push({ kind: 'cover', key: 'cover', path: rm.cover.path });
    Object.keys(rm.chw).forEach(function (s) {
      rm.chw[s].forEach(function (e) { if (!local[e.path]) img.removed.push({ kind: 'chw', key: s, path: e.path }); });
    });
    rm.legacy.forEach(function (e) { if (!local[e.path]) img.removed.push({ kind: 'legacy', key: e.key, path: e.path }); });
  }
  function rmChecked() { return !!(img.removed.length && $('adm-img-rm').checked); }
  function imgPending() {
    if (!img.ready) return 0;
    return img.items.filter(function (it) { return it.state !== 'same' && it.blob; }).length + (rmChecked() ? img.removed.length : 0);
  }
  function entryOf(it, withUrl) {
    var e = { path: it.path, w: it.w, h: it.h, bytes: it.bytes, src: it.src };
    if (withUrl && it.url) e.url = it.url;
    return e;
  }
  /** Áp ảnh đã đăng / đã gỡ vào images.json (base đã chuẩn hoá) → luôn ghi dạng mới { cover, chw } (bỏ cấu trúc cũ). */
  function applyImages(base, items, removed, withUrl) {
    var b = base || normImages({}), cover = b.cover ? JSON.parse(JSON.stringify(b.cover)) : null, chw = JSON.parse(JSON.stringify(b.chw || {}));
    items.forEach(function (it) {
      var e = it.state === 'same' ? (findRemote(it, b) || entryOf(it)) : entryOf(it, withUrl);
      if (it.kind === 'cover') { cover = e; return; }
      var arr = chw[it.key] = chw[it.key] || [];
      var i = arr.map(function (x) { return x && x.path; }).indexOf(it.path);
      if (i >= 0) arr[i] = e; else arr.push(e);
    });
    removed.forEach(function (r) {
      if (r.kind === 'cover') { if (cover && cover.path === r.path) cover = null; return; }
      if (chw[r.key]) chw[r.key] = chw[r.key].filter(function (x) { return x && x.path !== r.path; });
    });
    var out = {};
    if (cover) out.cover = cover;
    out.chw = {};
    Object.keys(chw).sort(CHW.sttCmp).forEach(function (s) {
      var arr = chw[s];
      if (!Array.isArray(arr) || !arr.length) return;
      arr.sort(function (a, b2) { return pathN(a.path) - pathN(b2.path); });
      out.chw[s] = arr;
    });
    var gone = {};
    removed.forEach(function (r) { gone[r.path] = true; });
    var legacy = (b.legacy || []).map(function (e) { return e.path; }).filter(function (p) { return !gone[p]; });
    if (legacy.length) out.legacy = legacy;
    return out;
  }
  /** images.json sau khi đăng (withUrl: kèm ảnh trên máy để xem trước). */
  function nextImages(withUrl) {
    if (!img.ready) {
      var r = img.remote || normImages({});
      return applyImages(r, [], [], false);
    }
    return applyImages(img.remote, img.items.filter(function (it) { return it.state === 'same' || it.blob; }), rmChecked() ? img.removed : [], withUrl);
  }

  /** list = [{ file, rel }] (rel = đường dẫn tương đối trong thư mục đã chọn, vd "Hinh anh/A2.jpg"). */
  function loadImageFiles(list) {
    if (img.busy) return Promise.resolve();
    img.busy = true;
    img.items.forEach(function (it) { if (it.url) URL.revokeObjectURL(it.url); });
    img.ready = false; img.items = []; img.errors = []; img.folders = []; img.removed = []; img.ignored = 0; img.remoteErr = false;
    $('adm-img-res').hidden = true; $('adm-img-rm').checked = false;
    msg('adm-img-pub-msg', '');
    msg('adm-img-msg', '<span class="adm-spin" aria-hidden="true"></span>Đang đọc thư mục ảnh và danh sách task…', 'info');
    var need = imgSchedule() ? Promise.resolve() : loadRemote();
    return need.then(function () {
      var data = imgSchedule();
      if (!data) throw new Error('Chưa có danh sách task Clear hot work: chọn file Excel ở mục 2, hoặc nhập token ở mục 1 để đọc số đang trên web.');
      return loadRemoteImages().then(function (remote) { img.remote = remote; return data; });
    }).then(function (data) {
      var tasks = chwTaskMap(data), seen = {}, folders = {};
      (list || []).forEach(function (x) {
        var f = x.file, parts = String(x.rel || f.name).split('/').filter(Boolean), name = parts[parts.length - 1] || f.name;
        if (IGNORE_RE.test(name)) { img.ignored++; return; }
        // parts = [thư mục đã chọn, …, tên file]: > 2 phần = nằm trong thư mục con → bỏ qua
        if (parts.length > 2) { var sub = parts.slice(1, -1).join('/'); (folders[sub] = folders[sub] || []).push(name); return; }
        var err = function (why) { img.errors.push({ room: '—', file: name, why: why }); };
        if (!/\.(jpe?g|png)$/i.test(name)) { err('Không phải ảnh .jpg / .jpeg / .png'); return; }
        var it = { file: f, name: name, src: name + '|' + f.size + '|' + (f.lastModified || 0) };
        if (COVER_RE.test(name)) {
          it.kind = 'cover'; it.key = 'cover'; it.n = 1; it.stt = 'cover'; it.path = COVER_PATH; it.short = 'Ảnh bìa'; it.task = 'Ảnh bìa trang Tổng quan';
        } else {
          var m = NAME_RE.exec(name);
          if (!m) { err('Tên sai quy tắc – đặt tên theo STT task con, vd A2.jpg hoặc A2_2.jpg; ảnh bìa đặt tên cover.jpg'); return; }
          if (/^cover$/i.test(m[1])) { err('Ảnh bìa chỉ có 1 file, tên đúng là cover.jpg (không thêm _' + m[2] + ')'); return; }
          var n = m[2] ? +m[2] : 1;
          if (m[2] && n < 2) { err('Ảnh chính đặt tên ' + m[1] + '.jpg (không dùng _' + m[2] + '); ảnh thêm bắt đầu từ _2'); return; }
          var hit = tasks[m[1].toUpperCase()];
          if (!hit) { err('STT ' + m[1] + ' không thuộc task con Clear hot work nào trong Mini Schedule – không đăng'); return; }
          if (hit.length > 1) { err('STT ' + m[1] + ' bị trùng ở ' + hit.length + ' task Clear hot work – sửa STT trong Mini Schedule'); return; }
          var stt = hit[0].task.stt;   // dùng đúng STT trong Excel (hoa/thường)
          it.kind = 'chw'; it.key = stt; it.stt = stt; it.n = n; it.short = hit[0].room.short; it.task = hit[0].task.name;
          it.path = IMG_DIR + stt + (n > 1 ? '_' + n : '') + '.jpg';
        }
        if (seen[it.path]) { err('Trùng với ' + seen[it.path] + (it.kind === 'cover' ? ' (chỉ dùng 1 ảnh bìa)' : ' (cùng STT và số thứ tự ảnh)')); return; }
        seen[it.path] = name;
        img.items.push(it);
      });
      img.folders = Object.keys(folders).map(function (k) { return { name: k, files: folders[k] }; });
      img.items.sort(function (a, b) { return ((a.kind === 'cover') - (b.kind === 'cover')) * -1 || CHW.sttCmp(a.stt, b.stt) || a.n - b.n; });
      classify();
      // Thu nhỏ ảnh mới / đã đổi
      var todo = img.items.filter(function (it) { return it.state !== 'same'; }), k = 0;
      return todo.reduce(function (p, it) {
        return p.then(function () {
          k++;
          msg('adm-img-msg', '<span class="adm-spin" aria-hidden="true"></span>Đang thu nhỏ ảnh ' + k + '/' + todo.length + ': ' + esc(it.name), 'info');
          var sh = it.kind === 'cover' ? shrink(it.file, COVER_MAX, COVER_KB, true) : shrink(it.file);
          return sh.then(function (r) {
            it.blob = r.blob; it.w = r.w; it.h = r.h; it.bytes = r.blob.size; it.url = URL.createObjectURL(r.blob);
          }, function (e) {
            img.errors.push({ room: it.short, file: it.name, why: e.message || String(e) });
            it.bad = true;
          });
        });
      }, Promise.resolve());
    }).then(function () {
      img.items = img.items.filter(function (it) { return !it.bad; });
      img.ready = true; img.busy = false;
      var nOk = img.items.length;
      msg('adm-img-msg', 'Đã đọc thư mục: <b>' + nOk + '</b> ảnh hợp lệ' + (img.errors.length ? ', <b>' + img.errors.length + '</b> file lỗi' : '') +
        (img.folders.length ? ', bỏ qua <b>' + img.folders.length + '</b> thư mục con' : '') + '. Xem bảng bên dưới.' +
        (img.remoteErr ? '<br><small>Không đọc được danh sách ảnh đang trên web → coi tất cả là ảnh mới.</small>' : ''), nOk ? 'ok' : 'warn');
      showImages();
      if (st.data) $('adm-checks').innerHTML = checksHtml();
      refreshPreview();
    }).catch(function (e) {
      img.busy = false; img.ready = false;
      msg('adm-img-msg', '<b>Chưa đọc được ảnh.</b> ' + (e && e.message ? e.message : esc(e)), 'err');
    });
  }

  var STATE_TXT = { 'new': 'Mới', changed: 'Đổi', same: 'Không đổi' };
  function rmLabel(r) { return r.path.replace(/^images\//, '') + (r.kind === 'legacy' ? ' (cấu trúc cũ)' : ''); }
  function showImages() {
    var rows = [], map = {};
    img.items.forEach(function (it) {
      var k = it.kind + '|' + it.key;
      if (!map[k]) { map[k] = { short: it.short, stt: it.kind === 'cover' ? 'cover' : it.stt, task: it.task, list: [] }; rows.push(map[k]); }
      map[k].list.push(it);
    });
    var cnt = { 'new': 0, changed: 0, same: 0 }, bytes = 0;
    img.items.forEach(function (it) { cnt[it.state]++; if (it.state !== 'same') bytes += it.bytes || 0; });
    var h = '';
    if (img.folders.length) {
      h += '<div class="adm-box warn adm-img-box"><b>⚠ Bỏ qua thư mục con</b> (chỉ đọc ảnh nằm ngay trong thư mục đã chọn):<ul>' +
        img.folders.map(function (f) { return '<li><b>' + esc(f.name) + '</b> (' + f.files.length + ' file). Chuyển ảnh ra thư mục <code>Hinh anh</code> nếu cần đăng.</li>'; }).join('') + '</ul></div>';
    }
    h += '<div class="tbl-scroll"><table class="mini-tbl adm-tbl adm-img-tbl"><thead><tr><th>Phòng</th><th>STT</th><th>Tên task</th><th>Số ảnh</th><th>Trạng thái</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var c = { 'new': 0, changed: 0, same: 0 };
        r.list.forEach(function (it) { c[it.state]++; });
        var stTxt = ['new', 'changed', 'same'].filter(function (s) { return c[s]; }).map(function (s) {
          return '<span class="adm-ist ' + s + '">' + STATE_TXT[s] + (r.list.length > 1 ? ' ' + c[s] : '') + '</span>';
        }).join(' ');
        return '<tr><td>' + esc(r.short) + '</td><td class="num"><b>' + esc(r.stt) + '</b></td><td>' + esc(r.task) + '</td><td class="num">' + r.list.length +
          '</td><td>' + stTxt + '</td></tr>';
      }).join('') +
      img.errors.map(function (e) {
        return '<tr class="adm-bad"><td>' + esc(e.room) + '</td><td>' + esc(e.file) + '</td><td>' + esc(e.why) + '</td><td class="num">—</td><td><span class="adm-ist err">Lỗi</span></td></tr>';
      }).join('') +
      (rows.length || img.errors.length ? '' : '<tr><td colspan="5" class="muted">Không có ảnh nào trong thư mục đã chọn.</td></tr>') +
      '</tbody></table></div>' +
      '<p class="adm-img-sum">Ảnh hợp lệ: <b>' + img.items.length + '</b> (Mới ' + cnt['new'] + ' · Đổi ' + cnt.changed + ' · Không đổi ' + cnt.same + ')' +
      ' · Lỗi: <b>' + img.errors.length + '</b> · Dung lượng sẽ đăng: <b>' + kb(bytes) + '</b>' +
      (img.items.some(function (it) { return it.kind === 'cover'; }) ? '' : ' · <span class="muted">Chưa có ảnh bìa cover.jpg → trang Tổng quan dùng ảnh Clear hot work đầu tiên</span>') +
      (img.ignored ? ' <small class="muted">(bỏ qua ' + img.ignored + ' file hệ thống như Thumbs.db)</small>' : '') + '</p>';
    $('adm-img-table').innerHTML = h;
    var rmw = $('adm-img-rm-wrap');
    rmw.hidden = !img.removed.length;
    $('adm-img-rm-txt').innerHTML = 'Gỡ khỏi web <b>' + img.removed.length + '</b> ảnh không còn trong thư mục trên máy: ' +
      img.removed.map(function (r) { return esc(rmLabel(r)); }).join(', ') + ' <small class="muted">(mặc định: không gỡ)</small>';
    $('adm-img-res').hidden = false;
    imgButton();
  }
  /** Cảnh báo ảnh cho mục Kiểm tra (khi đã chọn thư mục ảnh). */
  function imgWarnings() {
    if (!img.ready) return [];
    var out = [], bad = img.errors.filter(function (e) { return /không thuộc/.test(e.why); }), name = img.errors.filter(function (e) { return /sai quy tắc|Ảnh bìa chỉ|Ảnh chính|Không phải ảnh/.test(e.why); });
    if (bad.length) out.push('Ảnh có STT không thuộc task Clear hot work nào (không đăng): <b>' + bad.map(function (e) { return esc(e.file); }).join(', ') + '</b>');
    if (name.length) out.push('Tên ảnh sai quy tắc (không đăng): <b>' + name.map(function (e) { return esc(e.file); }).join(', ') + '</b> – đặt tên theo STT (A2.jpg, A2_2.jpg) hoặc cover.jpg');
    return out;
  }
  function imgButton() {
    var c = cfg(), n = imgPending();
    $('adm-img-publish').disabled = img.busy || st.busy || !n || !cfgReady(c);
    $('adm-img-publish').textContent = n ? 'Đăng ' + n + ' ảnh' : 'Đăng ảnh';
    if (img.busy) return;
    if (!cfgReady(c)) msg('adm-img-pub-msg', 'Nhập owner, repo, token ở mục 1 rồi bấm <b>Lưu &amp; kiểm tra kết nối</b> để đăng ảnh.', 'warn');
    else if (!n && img.ready && !/ok|err/.test($('adm-img-pub-msg').className)) msg('adm-img-pub-msg', 'Không có ảnh mới hoặc thay đổi – không cần đăng.', '');
    else if (/warn/.test($('adm-img-pub-msg').className)) msg('adm-img-pub-msg', '');
  }

  /** Đăng từng ảnh (lỗi ảnh nào báo ảnh đó, đăng tiếp ảnh khác) → gỡ ảnh (nếu chọn) → ghi data/images.json. */
  function publishImages(skipConfirm) {
    if (img.busy || !img.ready) return Promise.resolve();
    var c = cfg();
    if (!cfgReady(c)) { msg('adm-img-pub-msg', 'Nhập owner, repo, token ở mục 1 trước.', 'err'); return Promise.resolve(); }
    var todo = img.items.filter(function (it) { return it.state !== 'same' && it.blob; });
    var rm = rmChecked() ? img.removed.slice() : [];
    var same = img.items.filter(function (it) { return it.state === 'same'; }).length;
    if (!todo.length && !rm.length) { msg('adm-img-pub-msg', 'Không có ảnh mới hoặc thay đổi – không cần đăng.', ''); return Promise.resolve(); }
    if (!skipConfirm && !window.confirm('Đăng ' + todo.length + ' ảnh' + (rm.length ? ' và gỡ ' + rm.length + ' ảnh' : '') + ' lên ' + c.owner + '/' + c.repo + '?')) return Promise.resolve();

    img.busy = true; imgButton();
    var prog = $('adm-img-prog'), total = todo.length + rm.length + 1, k = 0;
    prog.hidden = false; prog.max = total; prog.value = 0;
    var ok = [], fails = [], rmOk = [];
    var step = function (t) { msg('adm-img-pub-msg', '<span class="adm-spin" aria-hidden="true"></span>' + t, 'info'); };
    var tm = new Date(), stamp = pad(tm.getHours()) + ':' + pad(tm.getMinutes());
    step('Đang kiểm tra repo…');
    return checkRepo().then(function () {
      return todo.reduce(function (p, it) {
        return p.then(function () {
          step('Đang đăng ảnh ' + (k + 1) + '/' + todo.length + ': ' + esc(it.name) + ' (' + kb(it.bytes) + ')');
          return blobB64(it.blob).then(function (b64) {
            return writeBinary(it.path, b64, (it.kind === 'cover' ? 'Ảnh bìa' : 'Ảnh Clear hot work ' + it.stt + (it.n > 1 ? '_' + it.n : '')) + ' – ' + stamp);
          }).then(function () { ok.push(it); }, function (e) { fails.push({ it: it, why: e && e.message || String(e) }); })
            .then(function () { prog.value = ++k; });
        });
      }, Promise.resolve());
    }).then(function () {
      return rm.reduce(function (p, r) {
        return p.then(function () {
          step('Đang gỡ ảnh ' + esc(rmLabel(r)) + '…');
          return deleteFile(r.path, 'Gỡ ảnh ' + r.path.replace(/^images\//, '') + ' – ' + stamp)
            .then(function () { rmOk.push(r); }, function (e) { fails.push({ it: { name: rmLabel(r) }, why: e && e.message || String(e) }); })
            .then(function () { prog.value = ++k; });
        });
      }, Promise.resolve());
    }).then(function () {
      if (!ok.length && !rmOk.length) return null;
      step('Đang ghi danh sách ảnh images.json…');
      return getFile(PATH_IMG).then(function (f) {
        var base = normImages(f ? parseJson(f.text, {}) : {});
        var next = applyImages(base, ok, rmOk, false);
        return writeFile(PATH_IMG, JSON.stringify(next, null, 2) + '\n', f ? f.sha : null, 'Cập nhật danh sách ảnh – ' + stamp)
          .then(function () { return next; });
      });
    }).then(function (next) {
      prog.value = total;
      if (next) img.remote = normImages(next);
      if (rmOk.length) $('adm-img-rm').checked = false;
      var nNew = ok.filter(function (it) { return it.state === 'new'; }).length, nChg = ok.length - nNew;
      classify();
      img.busy = false;
      showImages();
      refreshPreview();
      var w = fails.length + img.errors.length;
      var url = siteUrl(c);
      msg('adm-img-pub-msg', (fails.length ? '<b>⚠ Đăng xong, có lỗi.</b> ' : '<b>✓ Đăng ảnh xong.</b> ') +
        'Đã đăng ' + nNew + ' ảnh mới, ' + nChg + ' ảnh thay đổi, ' + same + ' ảnh không đổi, ' + w + ' lỗi' +
        (rmOk.length ? ', gỡ ' + rmOk.length + ' ảnh' : '') + '.' +
        (img.errors.length ? '<br>' + img.errors.length + ' file lỗi tên / STT (xem bảng) chưa được đăng.' : '') +
        (fails.length ? '<ul>' + fails.map(function (f) { return '<li>' + esc(f.it.name) + ': ' + f.why + '</li>'; }).join('') + '</ul>Bấm <b>Đăng ảnh</b> lại để thử lại các ảnh lỗi.' : '') +
        '<br>Khoảng 1–2 phút sau mở <a href="' + esc(url) + '#clear-hot-work" target="_blank" rel="noopener">' + esc(url) + '#clear-hot-work</a> để xem.', fails.length ? 'warn' : 'ok');
    }).catch(function (e) {
      img.busy = false; prog.hidden = true;
      classify(); showImages();
      msg('adm-img-pub-msg', '<b>Chưa đăng xong ảnh.</b> ' + (e && e.message || esc(e)) +
        (ok.length ? '<br>' + ok.length + ' ảnh đã lên GitHub nhưng chưa ghi được danh sách images.json – bấm <b>Đăng ảnh</b> lại.' : ''), 'err');
    });
  }

  // ---------- Gắn sự kiện ----------
  function init() {
    loadCfg();
    $('adm-save').addEventListener('click', function () {
      var c = cfg();
      var ok = lsSet(LS.owner, c.owner) & lsSet(LS.repo, c.repo) & lsSet(LS.branch, $('adm-branch').value.trim()) & lsSet(LS.token, c.token);
      connState();
      if (!cfgReady(c)) { msg('adm-conn-msg', 'Cần nhập đủ <b>owner</b>, <b>repo</b> và <b>token</b>.', 'err'); return; }
      msg('adm-conn-msg', '<span class="adm-spin" aria-hidden="true"></span>Đang kiểm tra kết nối…', 'info');
      checkRepo().then(function (repo) {
        return getFile(PATH_DATA).then(function (f) {
          msg('adm-conn-msg', '✓ Kết nối được repo <b>' + esc(repo.full_name) + '</b>' + (repo.private ? ' (private)' : ' (public)') +
            (f ? '' : ' – repo chưa có data/data.json, lần đăng đầu sẽ tạo mới') + '.' +
            (ok ? '' : ' <br>Lưu ý: trình duyệt không cho lưu – lần sau phải nhập lại token.'), 'ok');
        });
      }).catch(function (e) { msg('adm-conn-msg', e && e.message || esc(e), 'err'); })
        .then(function () { if (st.data) return loadRemote().then(showAll); })
        .then(function () {
          // Đã chọn ảnh trước khi nhập token → đọc lại images.json trên GitHub để so ảnh mới / đổi
          if (!img.ready || img.busy) return;
          return loadRemoteImages().then(function (r) { img.remote = r; classify(); showImages(); refreshPreview(); });
        });
    });
    $('adm-clear').addEventListener('click', function () {
      lsSet(LS.token, ''); $('adm-token').value = ''; connState();
      msg('adm-conn-msg', 'Đã xoá token khỏi máy này.', 'ok');
      if (st.data) showAll();
    });
    $('adm-token').addEventListener('input', connState);
    // Ô mật khẩu không cho copy → nút Hiện/Ẩn và nút Copy
    $('adm-show').addEventListener('click', function () {
      var inp = $('adm-token'), show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      this.textContent = show ? 'Ẩn token' : 'Hiện token';
      this.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
    $('adm-copy').addEventListener('click', function () {
      var tok = $('adm-token').value.trim();
      if (!tok) { msg('adm-conn-msg', 'Ô Token đang trống – chưa có gì để copy.', 'warn'); return; }
      var ok = function () { msg('adm-conn-msg', '✓ Đã copy token. Dán vào nơi lưu an toàn (không gửi qua Zalo/email).', 'ok'); };
      var fallback = function () {
        var inp = $('adm-token'), old = inp.type;
        inp.type = 'text'; inp.select();
        var done = false; try { done = document.execCommand('copy'); } catch (e) { /* bỏ qua */ }
        inp.type = old; inp.setSelectionRange(0, 0);
        if (done) ok(); else msg('adm-conn-msg', 'Trình duyệt không cho copy tự động. Bấm <b>Hiện token</b> rồi bôi đen và Ctrl+C.', 'warn');
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(tok).then(ok, fallback);
      else fallback();
    });
    $('adm-file').addEventListener('change', function (e) { loadFile(e.target.files[0]); e.target.value = ''; });
    $('adm-publish').addEventListener('click', publish);
    var drop = $('adm-drop');
    ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { loadFile(e.dataTransfer.files[0]); });

    // Ảnh Clear hot work
    $('adm-img-dir').addEventListener('change', function (e) {
      var files = [].slice.call(e.target.files || []).map(function (f) { return { file: f, rel: f.webkitRelativePath || f.name }; });
      e.target.value = '';
      if (files.length) loadImageFiles(files);
    });
    $('adm-img-publish').addEventListener('click', function () { publishImages(false); });
    $('adm-img-rm').addEventListener('change', function () { imgButton(); refreshPreview(); });
    var idrop = $('adm-img-drop');
    ['dragover', 'drop'].forEach(function (t) {
      idrop.addEventListener(t, function (e) {
        e.preventDefault();
        if (t === 'drop') msg('adm-img-msg', 'Kéo thả thư mục chưa hỗ trợ – bấm vào khung <b>Chọn thư mục ảnh</b> rồi chọn thư mục <b>Hinh anh</b>.', 'warn');
      });
    });
  }
  init();

  // Dùng cho trang thử trên máy (tools/thu-admin.html, tools/thu-anh.html)
  window.EHouseAdmin = { loadBuffer: loadBuffer, publish: publish, state: st, img: img, loadImageFiles: loadImageFiles, publishImages: publishImages,
    chwDupWarnings: chwDupWarnings, imgWarnings: imgWarnings };
})();
