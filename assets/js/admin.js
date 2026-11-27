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
  var PATH_DATA = 'data/data.json', PATH_HIST = 'data/history.json';

  var st = { data: null, checks: null, fileName: '', remote: null, remoteHist: [], remoteFrom: '', busy: false };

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
  function putFile(path, text, sha, message) {
    var body = { message: message, content: b64encode(text), branch: cfg().branch };
    if (sha) body.sha = sha;
    return gh('PUT', repoPath() + '/contents/' + path, body);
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
    var warns = c.warnings.slice();
    if (cutoffBack()) warns.unshift('Ngày cut-off mới (' + fmtDate(d.meta.cutoff) + ') <b>sớm hơn</b> cut-off đang trên web (' + fmtDate(st.remote.meta.cutoff) + '). Có thể quên đổi ngày cut-off trong Cai_Dat.');
    if (warns.length) {
      h += '<div class="card adm-box warn"><h3 class="adm-h3">⚠ Cảnh báo (' + warns.length + ') – nên xem lại, vẫn đăng được</h3><ul>' +
        warns.map(function (w) { return '<li>' + (w.indexOf('<b>') >= 0 ? w : esc(w)) + '</li>'; }).join('') + '</ul></div>';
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
    msg('adm-pub-msg', bl.length ? 'Sửa các lỗi ở mục 3 rồi nạp lại file.' : (!cfgReady(c) ? 'Nhập owner, repo, token ở mục 1 rồi bấm <b>Lưu &amp; kiểm tra kết nối</b>.' : ''), bl.length ? 'err' : (!cfgReady(c) ? 'warn' : ''));
    ['adm-sec-check', 'adm-sec-pub', 'adm-sec-prev'].forEach(function (id) { $(id).hidden = false; });
    R.render($('adm-preview'), st.data, upsertHist(st.remoteHist, newHistEntry(st.data)));
  }

  // ---------- Đăng lên ----------
  function publish() {
    if (!st.data || st.busy || blockers().length) return;
    var c = cfg();
    if (!cfgReady(c)) { msg('adm-pub-msg', 'Nhập owner, repo, token ở mục 1 trước.', 'err'); return; }
    var warn = cutoffBack() ? '\n\n⚠ Ngày cut-off mới SỚM HƠN số đang trên web!' : '';
    if (!window.confirm('Đăng số liệu cut-off ' + fmtDate(st.data.meta.cutoff) + ' lên ' + c.owner + '/' + c.repo + '?' + warn)) return;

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
        'Khoảng 1–2 phút sau mở <a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a> (bấm Ctrl+F5) để xem số mới.', 'ok');
    }).catch(function (e) {
      st.busy = false; $('adm-publish').disabled = false;
      msg('adm-pub-msg', '<b>Chưa đăng được.</b> ' + (e && e.message || esc(e)), 'err');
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
        .then(function () { if (st.data) return loadRemote().then(showAll); });
    });
    $('adm-clear').addEventListener('click', function () {
      lsSet(LS.token, ''); $('adm-token').value = ''; connState();
      msg('adm-conn-msg', 'Đã xoá token khỏi máy này.', 'ok');
      if (st.data) showAll();
    });
    $('adm-token').addEventListener('input', connState);
    $('adm-file').addEventListener('change', function (e) { loadFile(e.target.files[0]); e.target.value = ''; });
    $('adm-publish').addEventListener('click', publish);
    var drop = $('adm-drop');
    ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { loadFile(e.dataTransfer.files[0]); });
  }
  init();

  // Dùng cho trang thử trên máy (tools/thu-admin.html)
  window.EHouseAdmin = { loadBuffer: loadBuffer, publish: publish, state: st };
})();
