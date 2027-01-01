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
  const put = (s, v, k) => new Promise((ok, no) => { // settles when safely on disk, so a full phone is reported
    const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v, k);
    t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error || new Error('not saved'));
  });
  const get = (s, k) => wrap(db.transaction(s).objectStore(s).get(k));
  const all = s => wrap(db.transaction(s).objectStore(s).getAll());
  const keys = s => wrap(db.transaction(s).objectStore(s).getAllKeys());
  const pagesOf = id => wrap(db.transaction('pages').objectStore('pages').index('doc').getAll(id));
  const del = (s, k) => wrap(db.transaction(s, 'readwrite').objectStore(s).delete(k));
  const dropPage = async id => { await del('pages', id); await del('blobs', id + ':o'); await del('blobs', id + ':p'); };
  return { open, put, get, all, keys, pagesOf, del, dropPage };
})();
