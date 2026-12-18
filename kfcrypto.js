// KF69 crypto helpers (WebCrypto only). Shared by app.js and admin.js.
// Key: PBKDF2-SHA256(password, salt, iterations) -> AES-GCM 256.
'use strict';
window.KFC = (function () {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  async function deriveKey(password, saltB64, iterations) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(saltB64), iterations, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptStr(key, text) {
    const iv = rand(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function decryptStr(key, box) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
    return dec.decode(pt);
  }
  // Password generator: no ambiguous chars (0 O 1 l I).
  function genPassword(len) {
    const A = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const out = []; const r = rand(len * 2);
    for (let i = 0; out.length < len && i < r.length; i++) if (r[i] < 256 - (256 % A.length)) out.push(A[r[i] % A.length]);
    while (out.length < len) out.push(A[rand(1)[0] % A.length]);
    return out.join('');
  }
  return { b64, unb64, rand, deriveKey, encryptStr, decryptStr, genPassword };
})();
