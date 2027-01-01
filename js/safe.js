/* Protection that loads before everything else: no hiding inside other sites, no outside scripts, the app lock, and locked backup files.
   All secrets are made and used on this device. A password is never stored, so nobody, the makers of the app included, can open a lock without it. */
'use strict';
if (self.trustedTypes?.createPolicy) try { // scripts can come only from this app's own address, and no text can be turned into page code
  trustedTypes.createPolicy('default', { createScriptURL: u => { const x = new URL(u, document.baseURI); if (x.origin === location.origin) return x.href; throw new TypeError('blocked script address'); } });
} catch { /* already set */ }
if (self !== top) { // another site is showing the app inside itself, which could trick people into tapping
  document.documentElement.replaceChildren(Object.assign(document.createElement('body'), { textContent: 'For your safety TRIVISTA Scan does not open inside another site. Open it directly at ' + location.origin + location.pathname }));
  throw new Error('framed');
}
const Safe = (() => {
  const C = crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder(), rnd = n => crypto.getRandomValues(new Uint8Array(n)), ROUNDS = 600000, SEALED = 'application/x-trivista-sealed';
  const fromPassword = async (pw, salt, rounds, use) => C.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await C.importKey('raw', enc.encode(pw.normalize('NFC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, use);
  let key = null;

  /* ---------- the app lock ---------- */
  /* a random key locks the files; the password locks that key */
  async function make(pw) { const fresh = await C.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']), lock = await wrap(pw, fresh); key = await C.importKey('raw', await C.exportKey('raw', fresh), 'AES-GCM', true, ['encrypt', 'decrypt']); return lock; }
  async function wrap(pw, k) { const salt = rnd(16), iv = rnd(12); return { v: 1, rounds: ROUNDS, salt, iv, key: new Uint8Array(await C.wrapKey('raw', k, await fromPassword(pw, salt, ROUNDS, ['wrapKey']), { name: 'AES-GCM', iv })) }; }
  async function unlock(lock, pw) { try { key = await C.unwrapKey('raw', lock.key, await fromPassword(pw, lock.salt, lock.rounds, ['unwrapKey']), { name: 'AES-GCM', iv: lock.iv }, 'AES-GCM', true, ['encrypt', 'decrypt']); return true; } catch { return false; } }
  const rewrap = pw => wrap(pw, key);
  /* locks any stored value, pictures inside it too. `where` ties it to its place, so stored pieces cannot be swapped */
  async function seal(v, where) {
    const blobs = [], pack = x => x instanceof Blob ? { $b: blobs.push(x) - 1, t: x.type, n: x.size } : ArrayBuffer.isView(x) || x instanceof ArrayBuffer ? { $b: blobs.push(new Blob([x])) - 1, n: x.byteLength, raw: 1 } : Array.isArray(x) ? x.map(pack) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, pack(y)])) : x;
    const head = enc.encode(JSON.stringify(pack({ v }))), iv = rnd(12), plain = await new Blob([new Uint32Array([head.length]), head, ...blobs]).arrayBuffer();
    return new Blob([iv, await C.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(where) }, key, plain)], { type: SEALED });
  }
  async function open(b, where) {
    if (!key) throw new Error('the app is locked'); const all = new Uint8Array(await b.arrayBuffer()); let plain; try { plain = await C.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(where) }, key, all.subarray(12)); } catch { throw new Error('a stored file was changed or damaged, so it was not opened'); }
    const n = new DataView(plain).getUint32(0, true), head = JSON.parse(dec.decode(new Uint8Array(plain, 4, n))), at = []; let off = 4 + n; const look = x => { if (x && typeof x === 'object') { if ('$b' in x) at[x.$b] = x.n; else Object.values(x).forEach(look); } }; look(head); const from = at.map(s => { const o = off; off += s; return o; });
    const un = x => Array.isArray(x) ? x.map(un) : x && typeof x === 'object' ? '$b' in x ? x.raw ? new Uint8Array(plain.slice(from[x.$b], from[x.$b] + x.n)) : new Blob([new Uint8Array(plain, from[x.$b], x.n)], { type: x.t }) : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, un(y)])) : x;
    return un(head).v;
  }
  const isSealed = b => b instanceof Blob && b.type === SEALED;

  /* ---------- locked backup files ---------- */
  /* pieces of 4 MB, each locked and numbered, the last one marked: a changed, missing, moved or cut-off piece is refused */
  const MAGIC = enc.encode('TRIVLOCK1'), PIECE = 4 << 20, H = MAGIC.length + 16 + 8 + 4;
  const ivOf = (pre, i) => { const iv = new Uint8Array(12); iv.set(pre); new DataView(iv.buffer).setUint32(8, i); return iv; }, aad = (head, last) => { const a = new Uint8Array(head.length + 1); a.set(head); a[head.length] = last ? 1 : 0; return a; };
  async function lockFile(blob, pw) {
    const head = new Uint8Array(H); head.set(MAGIC); head.set(rnd(24), MAGIC.length); new DataView(head.buffer).setUint32(H - 4, ROUNDS); const salt = head.slice(MAGIC.length, MAGIC.length + 16), pre = head.slice(MAGIC.length + 16, H - 4), k = await fromPassword(pw, salt, ROUNDS, ['encrypt']), out = [head], n = Math.max(1, Math.ceil(blob.size / PIECE));
    for (let i = 0; i < n; i++) out.push(new Blob([await C.encrypt({ name: 'AES-GCM', iv: ivOf(pre, i), additionalData: aad(head, i === n - 1) }, k, await blob.slice(i * PIECE, (i + 1) * PIECE).arrayBuffer())])); return new Blob(out, { type: 'application/octet-stream' });
  }
  const isLockedFile = async b => { const a = new Uint8Array(await b.slice(0, MAGIC.length).arrayBuffer()); return a.length === MAGIC.length && MAGIC.every((v, i) => a[i] === v); };
  async function openFile(blob, pw) {
    const head = new Uint8Array(await blob.slice(0, H).arrayBuffer()), rounds = head.length === H ? new DataView(head.buffer).getUint32(H - 4) : 0; if (rounds < 100000 || rounds > 5000000) throw new Error('the backup file is damaged');
    const k = await fromPassword(pw, head.slice(MAGIC.length, MAGIC.length + 16), rounds, ['decrypt']), pre = head.slice(MAGIC.length + 16, H - 4), step = PIECE + 16, n = Math.ceil((blob.size - H) / step), out = []; if (n < 1) throw new Error('the backup file is damaged');
    for (let i = 0; i < n; i++) try { out.push(new Blob([await C.decrypt({ name: 'AES-GCM', iv: ivOf(pre, i), additionalData: aad(head, i === n - 1) }, k, await blob.slice(H + i * step, H + (i + 1) * step).arrayBuffer())])); } catch { if (i) throw new Error('this backup was changed or cut off, so it was not opened'); return null; } // the first piece fails with a wrong password
    return new Blob(out);
  }
  const hash = async b => [...new Uint8Array(await C.digest('SHA-256', await b.arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('');
  return { make, unlock, rewrap, seal, open, isSealed, lockFile, openFile, isLockedFile, hash, forget: () => { key = null; }, get on() { return !!key; } };
})();
