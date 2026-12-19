// KF69 typing app — blind double data entry of handwritten answers.
// Data: oc2 account (kf69typing) over WebDAV with CORS. Answers encrypted per typist (AES-GCM, key from typist password).
// No inline handlers (CSP). All page text built with textContent / DOM nodes.
'use strict';
(function () {
  // Version history: v1.0 18 Dec (first live) · v1.1 18 Dec (mobile layout) · v1.2 19 Dec (save fix: weak ETag, local copy) · v1.3 19 Dec (multi-circle, 5.3 skip, symbol bar)
  const APP_VERSION = 'v1.3 · 19 ธ.ค. 69';
  const CFG0 = window.KF69_CONFIG || {};
  const BOOKS = window.KF69_BOOKS || {};
  const MOCK = /[?&]mock=1\b/.test(location.search) || CFG0.mock === true;
  const UNITS = ['1', '2', '3.1', '3.2', '3.3', '3.4', '4.1', '4.2', '5.1', '5.2', '5.3', '6', '7.1', '7.2', '8.1', '8.2', '8.3', '9'];
  // Units with picture choice — from exam 12_ข้อสอบ_KF69_ฉบับจริง_20260930.md (checked 18 Dec 2026). [kind, number of pictures in that part]
  // Built in on purpose: config.js 'choice' (old 2-item list) is ignored.
  const CHOICE = { '3.2': 'multi', '3.3': 'single', '4.1': 'multi', '4.2': 'single', '5.2': 'single', '5.3': 'single', '6': 'single', '7.2': 'single', '8.1': 'single' };
  const NPIC = { '3': 9, '4': 6, '5': 4, '6': 6, '7': 6, '8': 6 };
  const CHOICE_KEYS = ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ', 'ช', 'ซ', 'ฌ'];
  const IDLE_MS = 15 * 60 * 1000, ACTIVE_WINDOW_MS = 60 * 1000;
  const $ = id => document.getElementById(id);

  let CFG = CFG0;
  let S = null; // session: {user, key, auth, data, etag, cells[], cur, page, zoom, filter, dirty, saving, lastAct, imgUrl}

  // ---------- storage adapters ----------
  // oc2 (nginx gzip) sends weak ETag W/"..." on GET; If-Match needs the strong form. Prefer OC-ETag when exposed.
  function etagOf(r) { const e = r.headers.get('OC-ETag') || r.headers.get('ETag'); return e ? e.replace(/^W\//, '') : null; }
  function ocUrl(path) { return CFG.oc + '/remote.php/dav/files/' + encodeURIComponent(CFG.ocUser) + '/' + path.split('/').map(encodeURIComponent).join('/'); }
  const OC = {
    async get(path, asBlob) {
      const r = await fetch(ocUrl(path), { headers: { Authorization: S.auth }, cache: 'no-store' });
      if (r.status === 404) return { status: 404 };
      if (!r.ok) throw httpErr(r.status);
      return { status: r.status, etag: etagOf(r), body: asBlob ? await r.blob() : await r.text() };
    },
    async put(path, text, etag, force) {
      const h = { Authorization: S.auth, 'Content-Type': 'application/json' };
      if (!force) { if (etag) h['If-Match'] = etag; else h['If-None-Match'] = '*'; }
      const r = await fetch(ocUrl(path), { method: 'PUT', headers: h, body: text });
      if (r.status === 412) return { status: 412 };
      if (!r.ok) throw httpErr(r.status);
      return { status: r.status, etag: etagOf(r) };
    }
  };
  const MOCKS = { // localStorage, same semantics incl. ETag
    k: p => 'kf69mock:' + p,
    async get(path, asBlob) {
      if (asBlob) return { status: 200, body: fakePage(path) };
      const v = localStorage.getItem(this.k(path)); if (v === null) return { status: 404 };
      const o = JSON.parse(v); return { status: 200, etag: 'W/' + o.etag, body: o.body };
    },
    async put(path, text, etag, force) {
      const v = localStorage.getItem(this.k(path)); const curE = v ? JSON.parse(v).etag : null;
      if (!force && (etag ? curE !== etag : curE !== null)) return { status: 412 };
      const ne = '"' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '"';
      localStorage.setItem(this.k(path), JSON.stringify({ etag: ne, body: text })); return { status: 201, etag: ne };
    }
  };
  const store = () => (MOCK ? MOCKS : OC);
  const norm = e => (e ? String(e).replace(/^W\//, '') : null);
  function httpErr(st) { const e = new Error('HTTP ' + st); e.status = st; return e; }

  function fakePage(path) { // SVG placeholder handwriting
    const m = /p(\d+)\./.exec(path); const pg = m ? +m[1] : 1;
    let g = '<svg xmlns="http://www.w3.org/2000/svg" width="1242" height="1755"><rect width="1242" height="1755" fill="#fff"/>' +
      '<rect x="350" y="0" width="620" height="44" fill="#000"/><text x="60" y="100" font-size="30" fill="#333">ภาพสมมติ (mock) หน้า ' + pg + '</text>';
    for (let y = .1; y < .97; y += .035) {
      const w = .55 + .35 * Math.abs(Math.sin(y * 37 + pg)); let d = 'M' + (1242 * .06) + ' ' + (1755 * y);
      for (let x = .06; x < .06 + w; x += .012) d += ' L' + (1242 * x).toFixed(1) + ' ' + (1755 * y + Math.sin(x * 90 + y * 50 + pg) * 6).toFixed(1);
      g += '<path d="' + d + '" stroke="#1a3a8a" stroke-width="2.6" fill="none" opacity=".75"/>';
    }
    return new Blob([g + '</svg>'], { type: 'image/svg+xml' });
  }

  async function mockConfig() { // build a demo config at runtime: T00 / demo1234
    let salt = localStorage.getItem('kf69mock:salt');
    if (!salt) { salt = KFC.b64(KFC.rand(16)); localStorage.setItem('kf69mock:salt', salt); }
    const it = 1000;
    const key = await KFC.deriveKey('demo1234', salt, it);
    const box = await KFC.encryptStr(key, 'mock-app-password');
    const all = Object.keys(BOOKS);
    const books = all.filter(p => !(CFG0.practice || []).includes(p)).slice(0, 3);
    return Object.assign({}, CFG0, { pbkdf2: it, oc: 'mock', ocUser: 'mock', root: 'KF69',
      practice: (CFG0.practice || []).length ? CFG0.practice : all.slice(0, 2),
      users: { T00: { salt, iv: box.iv, ct: box.ct, books } } });
  }

  // ---------- login / lock ----------
  async function login() {
    const u = $('u').value.trim().toUpperCase(), p = $('p').value.trim();
    const err = $('loginErr'); err.textContent = '';
    if (!u || !p) { err.textContent = 'กรอก username และ password'; return; }
    $('go').disabled = true; $('go').textContent = 'กำลังเข้า…';
    try {
      if (MOCK && !CFG.users.T00) CFG = await mockConfig();
      const rec = CFG.users && CFG.users[u];
      if (!rec) throw Object.assign(new Error('bad'), { kind: 'cred' });
      const key = await KFC.deriveKey(p, rec.salt, CFG.pbkdf2 || 600000);
      let appPw;
      try { appPw = await KFC.decryptStr(key, rec); } catch (e) { throw Object.assign(new Error('bad'), { kind: 'cred' }); }
      S = { user: u, key, auth: 'Basic ' + btoa(unescape(encodeURIComponent(CFG.ocUser + ':' + appPw))), cur: 0, page: 1, zoom: 1, filter: 'all',
        dirty: false, saving: false, lastAct: Date.now(), imgUrl: null, etag: null };
      appPw = null;
      await loadAnswers();
      const restored = await mergeLocal();
      buildCells(rec.books || []);
      $('p').value = '';
      $('login').classList.add('hidden'); $('who').textContent = u;
      const firstTodo = S.cells.findIndex(c => !isDone(c));
      S.cur = firstTodo >= 0 ? firstTodo : 0;
      show(); $('tx').focus();
      if (restored) { toast('กู้คำที่ยังไม่ได้ส่งขึ้นระบบจากเครื่องนี้ ' + restored + ' ช่อง — กำลังบันทึก'); S.dirty = true; markDirty(); }
    } catch (e) {
      S = null;
      if (e.kind === 'cred') err.textContent = 'username หรือ password ไม่ถูกต้อง';
      else if (e.status === 401) err.textContent = 'oc2 ปฏิเสธการเข้า (401)\nแจ้งผู้ดูแลระบบ: App password อาจถูกลบหรือหมดอายุ';
      else err.textContent = 'ต่อ oc2 ไม่ได้ ลองตรวจ:\n1) อินเทอร์เน็ต/VPN\n2) แจ้งผู้ดูแลระบบ: CORS ของบัญชีงานอาจยังไม่ได้ตั้ง\n(' + (e.message || e) + ')';
    } finally { $('go').disabled = false; $('go').textContent = 'เข้าสู่ระบบ'; }
  }
  function lock(msg) {
    if (!S) return;
    if (S.dirty) saveNow(); // best effort before wiping
    if (S.imgUrl) URL.revokeObjectURL(S.imgUrl);
    S = null; $('img').removeAttribute('src'); $('tx').value = ''; $('list').textContent = '';
    $('login').classList.remove('hidden'); $('loginErr').textContent = msg || '';
  }

  // ---------- local encrypted copy (survives failed saves / closed tabs on this device) ----------
  const lkey = u => 'kf69local:' + u;
  async function saveLocal(sess) {
    try { localStorage.setItem(lkey(sess.user), JSON.stringify(await KFC.encryptStr(sess.key, JSON.stringify(sess.data)))); } catch (e) { /* storage full/blocked */ }
  }
  async function mergeLocal() {
    try {
      const v = localStorage.getItem(lkey(S.user)); if (!v) return 0;
      const loc = JSON.parse(await KFC.decryptStr(S.key, JSON.parse(v)));
      let n = 0;
      for (const [k, c] of Object.entries(loc.cells || {})) { const m = S.data.cells[k]; if (!m || (c.upd || 0) > (m.upd || 0)) { S.data.cells[k] = c; n++; } }
      return n;
    } catch (e) { return 0; }
  }
  // ---------- answers file ----------
  const ansPath = () => CFG.root + '/answers/' + S.user + '.json';
  async function loadAnswers() {
    const r = await store().get(ansPath());
    if (r.status === 404) { S.data = { v: 1, user: S.user, cells: {}, backupDay: '' }; S.etag = null; return; }
    S.data = JSON.parse(await KFC.decryptStr(S.key, JSON.parse(r.body)));
    S.etag = norm(r.etag);
  }
  function merge(remote) { // keep newer cell by upd
    for (const [k, v] of Object.entries(remote.cells || {})) {
      const mine = S.data.cells[k];
      if (!mine || (v.upd || 0) > (mine.upd || 0)) S.data.cells[k] = v;
    }
  }
  let saveTimer = null;
  let localTimer = null;
  function markDirty(quiet) {
    S.dirty = true;
    if (!quiet) { const sess = S; clearTimeout(localTimer); localTimer = setTimeout(() => saveLocal(sess), 300); }
    if (!quiet) setSaved('กำลังบันทึก…', false);
    clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, quiet ? 30000 : 1200);
  }
  async function saveNow() {
    saveTimer = null;
    if (!S || !S.dirty || S.saving) return;
    const sess = S; sess.saving = true; sess.dirty = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        sess.data.upd = Date.now();
        const body = JSON.stringify(await KFC.encryptStr(sess.key, JSON.stringify(sess.data)));
        const r = await store().put(CFG.root + '/answers/' + sess.user + '.json', body, sess.etag);
        if (r.status !== 412) { sess.etag = norm(r.etag); break; }
        const g = await store().get(CFG.root + '/answers/' + sess.user + '.json'); // conflict: another tab/device
        if (g.status === 200) { merge(JSON.parse(await KFC.decryptStr(sess.key, JSON.parse(g.body)))); sess.etag = norm(g.etag); }
        else sess.etag = null;
        if (attempt === 2) { // own file + merged already: write unconditionally rather than lose work
          sess.data.upd = Date.now();
          const fb = JSON.stringify(await KFC.encryptStr(sess.key, JSON.stringify(sess.data)));
          const f = await store().put(CFG.root + '/answers/' + sess.user + '.json', fb, null, true);
          sess.etag = norm(f.etag); break;
        }
      }
      await saveLocal(sess);
      await dailyBackup(sess);
      if (S === sess) setSaved('✓ บันทึกแล้ว ' + new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }), false);
    } catch (e) {
      sess.dirty = true;
      if (S === sess) { setSaved('⚠ ยังไม่ได้บันทึก — กำลังลองใหม่', true); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 10000); }
    } finally { sess.saving = false; if (S === sess && sess.dirty) { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 3000); } }
  }
  async function dailyBackup(sess) {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (sess.data.backupDay === day) return;
    try {
      const body = JSON.stringify(await KFC.encryptStr(sess.key, JSON.stringify(sess.data)));
      const r = await store().put(CFG.root + '/answers_backup/' + sess.user + '_' + day + '.json', body, null);
      if (r.status === 201 || r.status === 204 || r.status === 412) { sess.data.backupDay = day; sess.dirty = true; }
    } catch (e) { /* retry on next save */ }
  }
  function setSaved(t, bad) { const e = $('sv'); e.textContent = t; e.classList.toggle('bad', !!bad); }

  // ---------- cells ----------
  function buildCells(books) {
    const order = [...(CFG.practice || []), ...books.filter(b => !(CFG.practice || []).includes(b))];
    S.books = order; S.cells = [];
    order.forEach((pid, bi) => UNITS.forEach(u => {
      const k = pid + '|' + u;
      if (!S.data.cells[k]) S.data.cells[k] = { t: '', c: null, ch: [], fl: {}, other: '', ms: 0, upd: 0 };
      S.cells.push({ pid, bi, u, k });
    }));
  }
  const rec = c => S.data.cells[c.k];
  function isDone(c) { const r = rec(c); return r.c !== null && !!(r.t.trim() || r.fl.blank || r.fl.unread || (r.ch && r.ch.length)); }
  function isFlag(c) { const r = rec(c); return !!(r.fl.edge || r.fl.unread || r.fl.other); }
  function icon(c) { return isFlag(c) ? '🚩' : isDone(c) ? '✓' : '⬜'; }
  function bookLabel(bi) {
    const np = (CFG.practice || []).length;
    return bi < np ? 'ซ้อม ' + (bi + 1) + '/' + np : 'เล่ม ' + (bi - np + 1) + '/' + (S.books.length - np);
  }

  function renderList() {
    const L = $('list'); L.textContent = '';
    S.books.forEach((pid, bi) => {
      const cs = S.cells.map((c, i) => [c, i]).filter(([c]) => c.bi === bi);
      const shown = cs.filter(([c]) => S.filter === 'all' || (S.filter === 'todo' && !isDone(c)) || (S.filter === 'flag' && isFlag(c)));
      if (!shown.length) return;
      const h = document.createElement('div'); h.className = 'bk';
      const a = document.createElement('span'); a.textContent = bookLabel(bi);
      const b = document.createElement('span'); b.textContent = cs.filter(([c]) => isDone(c)).length + '/' + UNITS.length;
      h.append(a, b); L.append(h);
      shown.forEach(([c, i]) => {
        const d = document.createElement('div'); d.className = 'cell' + (i === S.cur ? ' cur' : ''); d.dataset.i = i;
        const x = document.createElement('span'); x.textContent = 'ข้อ ' + c.u;
        const y = document.createElement('span'); const r = rec(c); y.textContent = icon(c) + (r.c !== null ? ' ' + r.c + '%' : '');
        d.append(x, y); L.append(d);
      });
    });
    const n = S.cells.filter(isDone).length;
    $('pt').textContent = 'ทำแล้ว ' + n + '/' + S.cells.length + ' ช่อง';
    $('pb').style.width = (100 * n / S.cells.length) + '%';
    const curEl = L.querySelector('.cell.cur'); if (curEl) curEl.scrollIntoView({ block: 'nearest' });
  }

  function show() {
    const c = S.cells[S.cur], r = rec(c), loc = (BOOKS[c.pid] && BOOKS[c.pid].loc || {})[c.u];
    S.page = loc ? loc[0] : 1;
    const q = $('q'); q.textContent = bookLabel(c.bi) + ' · ';
    const b = document.createElement('b'); b.textContent = 'ข้อ ' + c.u; q.append(b, document.createTextNode(' · ช่อง ' + (S.cur + 1) + '/' + S.cells.length));
    $('tx').value = r.t;
    const kind = CHOICE[c.u]; $('chWrap').classList.toggle('hidden', !kind);
    if (kind) {
      $('chLbl').textContent = c.u === '4.1' ? 'ภาพที่นักศึกษาวง · โจทย์: วงได้หลายภาพ หรือไม่วงก็ได้'
        : kind === 'multi' ? 'ภาพที่นักศึกษาวง · โจทย์: วงได้หลายภาพ'
        : 'ภาพที่นักศึกษาวง · โจทย์: วง 1 ภาพ (ถ้าวงหลายภาพ ให้กดทุกภาพที่วง)';
      const ch = $('ch'); ch.textContent = '';
      [...CHOICE_KEYS.slice(0, NPIC[c.u.split('.')[0]] || 9), ...(c.u === '5.3' ? ['skip'] : []), 'none'].forEach(k => {
        const bt = document.createElement('button'); bt.dataset.k = k; bt.textContent = k === 'none' ? 'ไม่ได้วง' : k === 'skip' ? 'ไม่ต้องทำต่อ' : k;
        if (r.ch.includes(k)) bt.className = 'on'; ch.append(bt);
      });
    }
    const cf = $('conf'); cf.textContent = '';
    for (let v = 0; v <= 100; v += 10) { const bt = document.createElement('button'); bt.dataset.v = v; bt.textContent = v; if (r.c === v) bt.className = 'on'; cf.append(bt); }
    $('need').classList.toggle('hidden', r.c !== null);
    document.querySelectorAll('.flags input[type=checkbox]').forEach(x => { x.checked = !!r.fl[x.dataset.k]; });
    $('otherTx').value = r.other || '';
    renderList(); loadImage();
  }

  let imgReq = 0;
  async function loadImage() {
    const c = S.cells[S.cur], b = BOOKS[c.pid] || { pages: 10 };
    const my = ++imgReq; const sess = S;
    $('pg').textContent = 'หน้า ' + S.page + '/' + b.pages; $('imgmsg').textContent = 'กำลังโหลดภาพ…';
    const path = CFG.root + '/img/' + c.pid + '/p' + String(S.page).padStart(2, '0') + '.' + (CFG.imgExt || 'jpg');
    try {
      const r = await store().get(path, true);
      if (my !== imgReq || S !== sess) return;
      if (r.status === 404) { $('imgmsg').textContent = 'ไม่พบภาพหน้านี้'; return; }
      if (S.imgUrl) URL.revokeObjectURL(S.imgUrl);
      S.imgUrl = URL.createObjectURL(r.body); $('img').src = S.imgUrl; $('imgmsg').textContent = '';
    } catch (e) { if (my === imgReq) $('imgmsg').textContent = 'โหลดภาพไม่ได้ (' + e.message + ')'; }
    drawBox();
  }
  function drawBox() {
    if (!S) return;
    const c = S.cells[S.cur], loc = (BOOKS[c.pid] && BOOKS[c.pid].loc || {})[c.u];
    const phone = window.matchMedia('(max-width:1000px)').matches;
    const baseW = phone ? Math.max(280, $('viewer').clientWidth - 12) : 620;
    $('page').style.width = (baseW * S.zoom) + 'px';
    const hl = $('hl');
    if (loc && loc[0] === S.page) {
      hl.classList.remove('hidden'); hl.style.top = (loc[1] * 100) + '%'; hl.style.height = ((loc[2] - loc[1]) * 100) + '%';
      if (phone) requestAnimationFrame(() => { $('viewer').scrollTop = Math.max(0, hl.offsetTop - 30); });
    } else hl.classList.add('hidden');
  }

  function edit(fn, quiet) { const r = rec(S.cells[S.cur]); fn(r); r.upd = Date.now(); markDirty(quiet); }
  function go(i) {
    if (i < 0 || i >= S.cells.length) return;
    const c = S.cells[S.cur], r = rec(c);
    if (!isDone(c) && (r.t || r.fl.blank || r.fl.unread) && r.c === null) toast('ช่องที่แล้วยังไม่ได้เลือกความมั่นใจ — ขึ้น ⬜ ไว้ในรายการ');
    S.cur = i; show();
    if (!window.matchMedia('(max-width:1000px)').matches) $('tx').focus();
  }
  function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 1800); }

  // ---------- events ----------
  function act() { if (S) S.lastAct = Date.now(); }
  ['keydown', 'mousedown', 'mousemove', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, act, { passive: true }));
  setInterval(() => { // per-cell active time (hidden from typist) + idle lock
    if (!S) return;
    const now = Date.now();
    if (now - S.lastAct > IDLE_MS) { lock('ล็อกแล้วเพราะไม่ได้ใช้ 15 นาที — เข้าใหม่ได้เลย งานไม่หาย'); return; }
    if (document.visibilityState === 'visible' && now - S.lastAct < ACTIVE_WINDOW_MS) { rec(S.cells[S.cur]).ms += 1000; S.dirty = true; if (!saveTimer) markDirty(true); }
  }, 1000);

  $('go').addEventListener('click', login);
  $('p').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
  $('u').addEventListener('keydown', e => { if (e.key === 'Enter') $('p').focus(); });
  $('logout').addEventListener('click', async () => { if (S && S.dirty) await saveNow(); lock('ออกจากระบบแล้ว'); });
  $('guideBtn').addEventListener('click', () => $('guide').classList.remove('hidden'));
  $('guideClose').addEventListener('click', () => $('guide').classList.add('hidden'));
  $('tx').addEventListener('input', e => { edit(r => { r.t = e.target.value; }); renderList(); });
  // symbol bar: insert at cursor, keep focus in the textarea
  $('sym').addEventListener('mousedown', e => { if (e.target.dataset && e.target.dataset.s) e.preventDefault(); });
  $('sym').addEventListener('click', e => {
    const s = e.target.dataset && e.target.dataset.s; if (!s || !S) return;
    const tx = $('tx'), a = tx.selectionStart ?? tx.value.length, b = tx.selectionEnd ?? a;
    tx.value = tx.value.slice(0, a) + s + tx.value.slice(b);
    tx.selectionStart = tx.selectionEnd = a + s.length;
    edit(r => { r.t = tx.value; }); renderList(); tx.focus();
  });
  $('otherTx').addEventListener('input', e => edit(r => { r.other = e.target.value; }));
  $('conf').addEventListener('click', e => { const v = e.target.dataset && e.target.dataset.v; if (v === undefined) return; edit(r => { r.c = +v; }); show(); });
  $('ch').addEventListener('click', e => {
    const k = e.target.dataset && e.target.dataset.k; if (!k) return;
    // Record exactly what the student circled: every item allows several marks (paper answers sometimes circle more than asked).
    // 'none' (nothing circled) excludes all others.
    edit(r => {
      if (k === 'none' || r.ch.includes('none')) r.ch = r.ch.includes(k) ? [] : [k];
      else r.ch = r.ch.includes(k) ? r.ch.filter(x => x !== k) : [...r.ch, k];
    }); show();
  });
  document.querySelectorAll('.flags input[type=checkbox]').forEach(x => x.addEventListener('change', () => { edit(r => { r.fl[x.dataset.k] = x.checked; }); renderList(); }));
  $('list').addEventListener('click', e => { const d = e.target.closest('.cell'); if (d) { document.body.classList.remove('listopen'); go(+d.dataset.i); } });
  $('listBtn').addEventListener('click', () => document.body.classList.toggle('listopen'));
  $('backdrop').addEventListener('click', () => document.body.classList.remove('listopen'));
  document.querySelectorAll('.filters button').forEach(b => b.addEventListener('click', () => {
    S.filter = b.dataset.f; document.querySelectorAll('.filters button').forEach(x => x.classList.toggle('on', x === b)); renderList();
  }));
  $('prev').addEventListener('click', () => go(S.cur - 1));
  $('next').addEventListener('click', () => go(S.cur + 1));
  $('zi').addEventListener('click', () => { S.zoom = Math.min(2.5, S.zoom + .25); drawBox(); });
  $('zo').addEventListener('click', () => { S.zoom = Math.max(.5, S.zoom - .25); drawBox(); });
  $('pp').addEventListener('click', () => { if (S.page > 1) { S.page--; loadImage(); } });
  $('np').addEventListener('click', () => { const b = BOOKS[S.cells[S.cur].pid] || { pages: 10 }; if (S.page < b.pages) { S.page++; loadImage(); } });
  document.addEventListener('keydown', e => {
    if (!S) return;
    if (e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); go(S.cur + 1); }
    if (e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); go(S.cur - 1); }
    if (e.altKey && /^Digit[0-9]$/.test(e.code)) { e.preventDefault(); const d = +e.code.slice(5); edit(r => { r.c = d === 0 ? 100 : d * 10; }); show(); }
  });
  window.addEventListener('beforeunload', e => { if (S && S.dirty) { saveNow(); e.preventDefault(); e.returnValue = ''; } });

  document.querySelectorAll('.ver').forEach(e => { e.textContent = APP_VERSION; });
  if (MOCK) { $('mockStripe').classList.remove('hidden'); $('u').value = 'T00'; $('p').value = 'demo1234'; }
  window.__kf69 = { get S() { return S; } }; // for tests
})();
