/* Everything is kept in this browser's own database (IndexedDB) on the phone. */
'use strict';
const Store = (() => {
  let db;
  const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const open = () => new Promise((ok, no) => {
    const r = indexedDB.open('trivista-scan', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('docs', { keyPath: 'id' });
      d.createObjectStore('pages', { keyPath: 'id' }).createIndex('doc', 'doc');
      d.createObjectStore('blobs');
    };
    r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); ok(); };
    r.onerror = () => no(r.error);
  });
  const write = (s, v, k) => new Promise((ok, no) => { // settles when safely on disk, so a full phone is reported
    const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v, k);
    t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error || new Error('not saved'));
  });
  /* with the app lock on, everything is locked before it is written and opened after it is read */
  const LOCK = 'lock', place = (s, k) => s + ':' + k;
  const shut = async (s, v, k) => s === 'blobs' ? Safe.seal(v, place(s, k)) : { id: v.id, ...(v.doc ? { doc: v.doc } : {}), sealed: await Safe.seal(v, place(s, v.id)) };
  const put = async (s, v, k) => write(s, Safe.on && k !== LOCK ? await shut(s, v, k) : v, k);
  const un = async (s, v, k) => s === 'blobs' ? (Safe.isSealed(v) ? Safe.open(v, place(s, k)) : v) : v?.sealed ? Safe.open(v.sealed, place(s, v.id)) : v;
  const each = async (s, vs) => (await Promise.all(vs.map(v => un(s, v).catch(e => { console.error(e); return null; })))).filter(Boolean); // one damaged record does not hide the others
  const raw = (s, k) => wrap(db.transaction(s).objectStore(s).get(k));
  const get = async (s, k) => un(s, await raw(s, k), k);
  const all = async s => each(s, await wrap(db.transaction(s).objectStore(s).getAll()));
  const keys = async s => (await wrap(db.transaction(s).objectStore(s).getAllKeys())).filter(k => k !== LOCK);
  const pagesOf = async id => each('pages', await wrap(db.transaction('pages').objectStore('pages').index('doc').getAll(id)));
  const del = (s, k) => wrap(db.transaction(s, 'readwrite').objectStore(s).delete(k));
  const dropPage = async id => { await del('pages', id); await del('blobs', id + ':o'); await del('blobs', id + ':p'); };
  const lock = () => raw('blobs', LOCK), setLock = v => v ? write('blobs', v, LOCK) : del('blobs', LOCK);
  /* locks (or opens) what is already stored, one by one. If it is interrupted, mixed files still work and it goes on next time */
  async function convert(on, tick) {
    const jobs = []; for (const s of ['docs', 'pages', 'blobs']) for (const k of await keys(s)) jobs.push([s, k]);
    for (const [i, [s, k]] of jobs.entries()) { tick?.(i + 1, jobs.length); const v = await raw(s, k); if (v === undefined || !!(s === 'blobs' ? Safe.isSealed(v) : v.sealed) === on) continue; const key = s === 'blobs' ? k : undefined; await write(s, on ? await shut(s, v, k) : await un(s, v, k), key); }
  }
  const erase = () => new Promise((ok, no) => { db.close(); const r = indexedDB.deleteDatabase('trivista-scan'); r.onsuccess = () => ok(); r.onerror = () => no(r.error); });
  return { lock, setLock, convert, erase, open, put, get, all, keys, pagesOf, del, dropPage };
})();
