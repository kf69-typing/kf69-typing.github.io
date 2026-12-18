// KF69 admin: test oc2 connection, create folders, generate config.js (wrapped App password per typist) + password list.
'use strict';
(function () {
  const OC = 'https://oc2.dida.psu.ac.th';
  const $ = id => document.getElementById(id);
  const auth = () => 'Basic ' + btoa(unescape(encodeURIComponent($('ocUser').value.trim() + ':' + $('appPw').value)));
  const url = p => OC + '/remote.php/dav/files/' + encodeURIComponent($('ocUser').value.trim()) + '/' + p;
  function out(id, t) { $(id).textContent = t; }

  $('test').addEventListener('click', async () => {
    out('testOut', 'กำลังทดสอบ…');
    try {
      const r = await fetch(url(''), { method: 'PROPFIND', headers: { Authorization: auth(), Depth: '0' } });
      out('testOut', r.status === 207 ? '✅ ผ่าน: รหัสถูก + CORS ถูก (status 207) · origin นี้ = ' + location.origin
        : '⚠ oc2 ตอบ ' + r.status + (r.status === 401 ? ' = App password ผิด' : ''));
    } catch (e) {
      out('testOut', '❌ ต่อไม่ได้ (เบราว์เซอร์ไม่เห็นคำตอบ) — ตรวจ:\n1) CORS ของบัญชี ' + $('ocUser').value + ' มี ' + location.origin + ' (ตรงเป๊ะ ไม่มี / ท้าย)\n2) App password ถูก\n3) อินเทอร์เน็ต/VPN');
    }
  });

  $('mk').addEventListener('click', async () => {
    const lines = [];
    for (const p of ['KF69', 'KF69/answers', 'KF69/answers_backup', 'KF69/img']) {
      try { const r = await fetch(url(p), { method: 'MKCOL', headers: { Authorization: auth() } }); lines.push(p + ' → ' + (r.status === 201 ? 'สร้างแล้ว' : r.status === 405 ? 'มีอยู่แล้ว' : r.status)); }
      catch (e) { lines.push(p + ' → ต่อไม่ได้ (' + e.message + ')'); }
    }
    out('testOut', lines.join('\n'));
  });

  function parseCsv(text) {
    const rows = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(l => l.split(','));
    const h = rows.shift().map(s => s.trim());
    const it = h.indexOf('typist'), is = h.indexOf('seq'), ip = h.indexOf('pid');
    if (it < 0 || is < 0 || ip < 0) throw new Error('CSV ต้องมีคอลัมน์ typist, seq, pid');
    const m = {};
    rows.forEach(r => { const t = r[it].trim(); (m[t] = m[t] || []).push([+r[is], r[ip].trim()]); });
    for (const t in m) m[t] = m[t].sort((a, b) => a[0] - b[0]).map(x => x[1]);
    return m;
  }
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  $('gen').addEventListener('click', async () => {
    try {
      const appPw = $('appPw').value; if (!appPw) throw new Error('ใส่ App password ก่อน');
      const iter = +$('iter').value || 600000;
      const books = parseCsv($('csv').value);
      const users = {}, pwLines = ['username,password,books'];
      out('genOut', 'กำลังสร้าง… (PBKDF2 ใช้เวลาคนละ ~1 วินาที)');
      for (const t of Object.keys(books).sort()) {
        const pw = KFC.genPassword(14), salt = KFC.b64(KFC.rand(16));
        const key = await KFC.deriveKey(pw, salt, iter);
        const box = await KFC.encryptStr(key, appPw);
        users[t] = { salt, iv: box.iv, ct: box.ct, books: books[t] };
        pwLines.push(t + ',' + pw + ',' + books[t].length);
      }
      const cfg = { oc: OC, ocUser: $('ocUser').value.trim(), root: 'KF69', imgExt: 'jpg', pbkdf2: iter,
        practice: $('practice').value.split(',').map(s => s.trim()).filter(Boolean), choice: { '3.3': 'single', '4.1': 'multi' }, users };
      download('config.js', '// generated ' + new Date().toISOString() + ' by admin.html — contains only wrapped (encrypted) App password\nwindow.KF69_CONFIG = ' + JSON.stringify(cfg, null, 1) + ';\n', 'text/javascript');
      download('KF69_passwords_PII.csv', '\uFEFF' + pwLines.join('\n') + '\n', 'text/csv');
      out('genOut', '✅ ได้ ' + Object.keys(users).length + ' คน · ดาวน์โหลด config.js (ขึ้น GitHub ได้) + KF69_passwords_PII.csv (🔴 ห้ามขึ้น GitHub · เก็บใน work/ ของโปรเจกต์)');
    } catch (e) { out('genOut', '❌ ' + e.message); }
  });
})();
