'use strict';
{
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k in props) if (/^(aria-|data-|role$)/.test(k)) e.setAttribute(k, props[k]); e.append(...kids.filter(k => k != null)); return e; };
/* drawings are built piece by piece, never from text */
const svg = (tag, at = {}, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); e.append(...kids); return e; }, icon = id => svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: id }));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const prefs = (() => { try { const v = JSON.parse(localStorage.trivista || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } })();
prefs.out = { kind: 'pdf', size: 'fit', quality: 'high', search: false, ...(prefs.v === 2 ? prefs.out : {}) }; prefs.v = 2;
const savePrefs = () => { try { localStorage.trivista = JSON.stringify(prefs); } catch {} };
const size = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const LOOKS = [['auto', 'Clear colour'], ['bw', 'Black and white'], ['grey', 'Grey'], ['board', 'Strong colour'], ['photo', 'Original']];
const LANGS = [['eng', 'English'], ['tam', 'தமிழ் Tamil'], ['hin', 'हिन्दी Hindi'], ['tel', 'తెలుగు Telugu'], ['kan', 'ಕನ್ನಡ Kannada'], ['mal', 'മലയാളം Malayalam'], ['mar', 'मराठी Marathi'], ['ben', 'বাংলা Bengali'], ['guj', 'ગુજરાતી Gujarati'], ['pan', 'ਪੰਜਾਬੀ Punjabi']];
if (!Array.isArray(prefs.langs) || !(prefs.langs = prefs.langs.filter(c => LANGS.some(l => l[0] === c))).length) delete prefs.langs;

/* ---------- workers ---------- */
function makeWorker() {
  let w = null, n = 0; const wait = new Map();
  const start = () => {
    w = new Worker('js/imaging.js');
    w.onmessage = ({ data }) => { const p = wait.get(data.id); wait.delete(data.id); if (p) data.error ? p[1](new Error(data.error)) : p[0](data.ok); };
    w.onerror = () => { for (const p of wait.values()) p[1](new Error('The image tool stopped')); wait.clear(); w.terminate(); w = null; };
  };
  return (job, args) => new Promise((ok, no) => { if (!w) start(); wait.set(++n, [ok, no]); w.postMessage({ id: n, job, args }); });
}
const work = makeWorker(), watch = makeWorker(); // one for finished pages, one for the live camera

/* one job at a time, so a hundred photos never sit in memory together */
let chain = Promise.resolve(), waiting = 0;
const queue = fn => { waiting++; const p = chain.then(fn); chain = p.catch(() => {}).then(() => { waiting--; }); return p; };
window.addEventListener('beforeunload', e => { if (waiting || ocrBusy) e.preventDefault(); });

/* ---------- small interface pieces ---------- */
let toastTimer;
function toast(text, action, fn, ms = 6000) {
  const t = $('#toast'); clearTimeout(toastTimer); t.replaceChildren(text);
  if (action) t.append(el('button', { textContent: action, onclick: () => { t.hidden = true; fn(); } }));
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function sheet(...kids) {
  const d = $('#sheet'); d.onclose = null; d.replaceChildren(el('div', { className: 'stack' }, ...kids));
  d.onclick = e => { if (e.target === d) d.close(); }; if (!d.open) d.showModal(); d.scrollTop = 0; return d;
}
const chips = (items, chosen, onpick, many) => {
  const box = el('div', { className: 'chips' });
  items.forEach(([v, label]) => box.append(el('button', { type: 'button', textContent: label, 'aria-pressed': chosen.includes(v), onclick(e) {
    if (many) { const on = this.getAttribute('aria-pressed') !== 'true'; if (!on && $$('[aria-pressed=true]', box).length < 2) return; this.setAttribute('aria-pressed', on); onpick(items.filter((_, i) => box.children[i].getAttribute('aria-pressed') === 'true').map(i => i[0])); }
    else { $$('button', box).forEach(b => b.setAttribute('aria-pressed', b === this)); onpick(v); }
  } })));
  return box;
};
const urls = new Map(); // one live address per thumbnail
function thumbURL(p) {
  const pic = p.face || p.thumb, u = urls.get(p.id); if (u && u.b === pic) return u.u;
  if (u) URL.revokeObjectURL(u.u); const n = { b: pic, u: URL.createObjectURL(pic) }; urls.set(p.id, n); return n.u;
}
function failed(err) {
  console.error(err);
  toast(/quota|space|full/i.test(err.name + err.message) ? 'This device is out of space for this site. Save and delete an old scan, then try again.' : 'That did not work: ' + (err.message || err), null, null, 9000);
}

/* ---------- state ---------- */
let docs = [], doc = null, pages = new Map(), cur = null, picked = new Set(), picking = false, moving = false;
const saveDoc = d => { d.updated = Date.now(); return Store.put('docs', d); };
const savePage = p => Store.put('pages', p);
// names that say nothing about the document: our own date names, and what phones and chat apps give to files
const plainName = n => /^(scan \d{1,2} \S+ \d{4}\b|(doc|img|image|scan|scanned|document|file|pdf|whatsapp image|whatsapp document|camscanner|adobe scan|new doc|untitled|photo|screenshot)?[\s_\-()\d.:,]*(wa\d+|am|pm)?[\s_\-()\d.]*$)/i.test(n.trim().replace(/ at (?=\d)/i, ' ').replace(/^(doc|img)-(\d+)-/i, '$1 $2 '));
const newDoc = async name => {
  const now = new Date(), d = { id: uid(), name: name || 'Scan ' + now.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(':', '.'), created: Date.now(), order: [] };
  if (name) d.named = !plainName(name); await saveDoc(d); docs.unshift(d); return d;
};
async function useDoc(id) {
  if (doc && doc.id === id) return true;
  const d = docs.find(d => d.id === id); if (!d) return false;
  doc = d; pages = new Map((await Store.pagesOf(id)).map(p => [p.id, p])); cur = null; picked.clear(); picking = moving = false;
  doc.order = doc.order.filter(i => pages.has(i));
  for (const i of doc.order) if (!pages.get(i).w) queue(() => render(pages.get(i), d)).catch(failed); // finish anything a closed tab left behind
  return true;
}

/* ---------- pages ---------- */
async function render(p, d = doc) {
  let r;
  if (p.src) r = await Pdf.render(p);
  else if (p.geo) { const blob = await Store.get('blobs', p.id + ':o'); if (!blob) return; r = await Site.stamp(blob, p); } // a GPS photo: never cropped or cleaned
  else {
    const blob = await Store.get('blobs', p.id + ':o'); if (!blob) return;
    const { quad, bend, turns, filter, bright, contrast, strokes, fingers, edges } = p;
    r = await work('render', { blob, quad, bend, turns, filter, bright, contrast, strokes, fingers, edges }); r.text = null;
  }
  await Store.put('blobs', r.page, p.id + ':p');
  Object.assign(p, { w: r.w, h: r.h, thumb: r.thumb, hidden: r.hidden, text: r.text, face: null }); if (p.src) Object.assign(p, { photo: r.photo, dull: r.dull, seen: 2 });
  if (p.items?.length) p.face = await faceOf(p);
  await savePage(p); if (d === doc) tile(p);
  if (cur === p) await showBig();
}
/* small picture of the page with the things placed on it */
async function faceOf(p) {
  if (!p.items?.length || !p.thumb) return null;
  await Items.load(p.items); const b = await createImageBitmap(p.thumb), c = el('canvas', { width: b.width, height: b.height }), x = c.getContext('2d'); x.drawImage(b, 0, 0); b.close();
  for (const i of p.items) Items.draw(x, i, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
}
const face = async p => { try { p.face = await faceOf(p); await savePage(p); if (doc && p.doc === doc.id) tile(p); } catch (e) { failed(e); } };
const gpsOf = ps => ps.filter(p => p?.geo), KEPT = 'GPS photos are kept as they were taken. They are not cropped or cleaned.';
const turnPage = p => setPage(p, { turns: p.turns + 1, items: Items.turn(p.items), manual: true });
/* finds the paper again on pages that are already here. Pages changed by hand, whole photos and book halves stay as they are */
const FIT = 4, canFit = p => !p.src && (p.fingers || p.was) && !p.manual && !p.half && !p.strokes?.length && !p.items?.length && !p.card;
// pages from an older version: from 2 on the crop was right and only the cleaning is done again
const stale = p => !p.src && p.fit !== FIT && ((!(p.fit >= 2) && canFit(p)) || ((p.fingers || p.edges) && p.filter !== 'photo' && p.filter !== 'board'));
/* draws a page again in the same place, so the words read from it still fit */
const redo = async (p, d) => { const t = p.text; await render(p, d); if (t) { p.text = t; await savePage(p); } };
async function fitAgain(ps, upgrade, quiet) {
  const pdf = upgrade ? [] : ps.filter(p => p.src?.id && p.photo); if (pdf.length) await relook(pdf, null, true);
  const d = doc, old = []; let left = 0, look = 0, n = 0, again = 0; const sizes = new Map();
  for (const p of ps) if (!p.src) sizes.set(p.id, (await Store.get('blobs', p.id + ':o'))?.size);
  const twin = p => { const i = ps.indexOf(p), s = sizes.get(p.id); return s && [ps[i - 1], ps[i + 1]].some(q => q && sizes.get(q.id) === s); }; // two halves of one book photo
  for (const p of ps) {
    if (upgrade && p.fit === FIT) continue;
    if (!canFit(p) || twin(p) || (upgrade && p.fit >= 2)) { if (upgrade && stale(p)) { again++; await queue(async () => { info(`Fixing page ${++n} of ${ps.length - left}`); p.fit = FIT; await redo(p, d); }).catch(failed); continue; } left++; if (!p.src && p.fit !== FIT) { p.fit = FIT; await savePage(p); } continue; }
    await queue(async () => {
      info(`Fixing page ${++n} of ${ps.length - left}`); const f = await work('find', { blob: await Store.get('blobs', p.id + ':o') });
      if (p.was && !f.found) { left++; n--; return; } // usually cropped already: no clear edge means leave it
      old.push([p, { quad: p.quad, bend: p.bend, turns: p.turns, found: p.found }]); Object.assign(p, { quad: f.quad, bend: f.bend, turns: f.turns, found: f.found, fit: FIT }); if (!f.found) look++;
      await render(p, d);
    }).catch(failed);
  }
  if (quiet) return { done: old.map(x => x[0]), look };
  if (doc === d) drawDoc();
  const say = (old.length + again ? `${count(old.length + again, 'page')} fixed` : 'Nothing to fix') + (left ? `, ${left} left as ${left === 1 ? 'it was' : 'they were'}` : '') + '.' + (look ? ` Please look at the ${look === 1 ? 'page' : look + ' pages'} marked check crop.` : '');
  toast(say, old.length ? 'Undo' : null, () => old.forEach(([p, o]) => queue(async () => { Object.assign(p, o); await render(p, d); }).catch(failed)), 12000);
}
/* PDF pages that are only a photo of paper: the photo is taken out at its full size, then cleaned like any scan. The PDF page is kept, to go back to */
const FULL = () => [[0, 0], [1, 0], [1, 1], [0, 1]];
async function toPicture(p, filter = 'photo') {
  const c = await Pdf.raster({ ...p, turns: 0 }, p.photo ? clamp(p.photo, 1600, 3600) : 2600), b = await Pdf.jpg(c, 0.94); c.width = 0; await Store.put('blobs', b, p.id + ':o');
  Object.assign(p, { was: p.src, src: null, filter, quad: FULL(), bend: null, strokes: [], fingers: false, edges: true, found: true, fit: FIT });
}
const KEEP = ['src', 'was', 'filter', 'bright', 'contrast', 'quad', 'bend', 'turns', 'strokes', 'fingers', 'edges', 'found', 'fit', 'manual', 'text'];
async function relook(ps, change, quiet) {
  if (gpsOf(ps).length) { ps = ps.filter(p => !p.geo); if (!ps.length) return quiet ? undefined : toast(KEPT); }
  const d = doc, go = ps.filter(p => !p.src || p.photo || change?.force), left = ps.length - go.length, old = []; let n = 0; const { force, ...ch } = change || { filter: prefs.look === 'bw' || prefs.look === 'grey' ? prefs.look : 'auto' }; void force;
  const jobs = go.map(p => queue(async () => {
    if (!d.order.includes(p.id)) return; info(`Cleaning page ${++n} of ${go.length}`); old.push([p, Object.fromEntries(KEEP.map(k => [k, p[k]]))]);
    if (p.src) { if (ch.filter === 'photo') return; await toPicture(p); } Object.assign(p, ch); await redo(p, d);
  }).catch(failed)); await Promise.all(jobs); if (doc === d) drawDoc(); if (quiet) return;
  if (!go.length) return toast(ps.length > 1 ? 'These pages are real PDF text, which is already clean and sharp.' : 'This page is real PDF text, which is already clean and sharp.', 'Change anyway', () => relook(ps, { ...ch, force: true }), 12000);
  toast(`${count(old.length, 'page')} changed` + (left ? `. ${left} ${left === 1 ? 'page is' : 'pages are'} real PDF text and stayed sharp as before` : '') + '.', 'Undo', () => { old.forEach(([p, o]) => queue(async () => { Object.assign(p, o); if (p.src) await Store.del('blobs', p.id + ':o'); await redo(p, d); if (o.text) { p.text = o.text; await savePage(p); } }).catch(failed)); queue(() => doc === d && drawDoc()); }, 15000);
}
/* does the whole job again on a file that is already here, from the photos kept with it. Work done by hand stays */
function redoSheet(d) {
  const n = d.order.length; if (!n) return toast('This file has no pages.'); let look = '', crop = true, name = !d.named || d.auto || plainName(d.name);
  const check = (t, on, f) => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: on, onchange: e => f(e.target.checked) }), t);
  sheet(el('h2', { textContent: 'Redo this file' }), el('p', { textContent: 'Does the work again from the photos already kept here. You do not need to scan again.' }),
    check('Crop to the paper and turn upright', crop, v => { crop = v; }), check('Name from the title on the first page', name, v => { name = v; }), el('h3', { textContent: 'Look' }), chips([['', 'Keep as it is'], ...LOOKS], [''], v => { look = v; }),
    el('p', { className: 'note', textContent: 'Grey photo pages in a PDF are cleaned too. Crops, erased marks, text and signatures that you made by hand stay.' }),
    el('div', { className: 'acts' }, el('button', { className: 'do', textContent: `Redo ${count(n, 'page')}`, onclick: async () => { $('#sheet').close(); try { await openDoc(d); await redoAll(d, { look, crop, name }); } catch (e) { failed(e); } } }), el('button', { textContent: 'Cancel', onclick: () => $('#sheet').close() })));
}
async function openDoc(d) { if (location.hash === '#doc-' + d.id) return; await useDoc(d.id); const there = new Promise(r => addEventListener('hashchange', () => setTimeout(r, 200), { once: true })); go('doc-' + d.id); await there; }
async function redoAll(d, { look, crop, name }) {
  await chain; const ps = d.order.map(i => pages.get(i)).filter(p => p?.w), old = ps.map(p => [p, Object.fromEntries(KEEP.map(k => [k, p[k]]))]), was = { name: d.name, named: d.named }; let check = 0, n = 0;
  const pdf = ps.filter(p => p.src && p.photo); if (pdf.length && look !== 'photo') await relook(pdf, look ? { filter: look } : null, true);
  const scans = ps.filter(p => !p.src); if (look) for (const p of scans) p.filter = look;
  let done = []; if (crop) { const r = await fitAgain(scans, false, true); done = r.done; check = r.look; }
  const rest = scans.filter(p => !done.includes(p) && !pdf.includes(p)); await Promise.all(rest.map(p => queue(async () => { if (!d.order.includes(p.id)) return; info(`Cleaning page ${++n} of ${rest.length}`); p.fit = FIT; await redo(p, d); }).catch(failed)));
  const left = ps.filter(p => p.src).length; let named = ''; if (name) { info('Reading the title'); await naming; named = await nameDoc(d, true, true).catch(e => { console.warn(e); return ''; }); }
  if (doc === d) drawDoc();
  toast(`${count(ps.length - left, 'page')} done again.` + (left ? ` ${count(left, 'page')} of real PDF text left as ${left === 1 ? 'it was' : 'they were'}.` : '') + (name && !named ? ' No clear title was found, so the name stays.' : '') + (check ? ` Please look at the ${check === 1 ? 'page' : check + ' pages'} marked check crop.` : ''), 'Undo', () => {
    Object.assign(d, was); saveDoc(d).catch(failed); old.forEach(([p, o]) => queue(async () => { if (!p.src && !o.src && !KEEP.some(k => k !== 'text' && p[k] !== o[k])) return; Object.assign(p, o); if (p.src) await Store.del('blobs', p.id + ':o'); await redo(p, d); if (o.text) { p.text = o.text; await savePage(p); } }).catch(failed)); queue(() => doc === d && drawDoc()); }, 20000);
}
const putBack = p => queue(async () => { Object.assign(p, { src: p.was, was: null, filter: 'photo', quad: FULL(), bend: null, strokes: [], bright: 0, contrast: 0, edges: false, fingers: false, manual: false }); await Store.del('blobs', p.id + ':o'); await render(p); }).catch(failed);
const grey = () => doc.order.map(i => pages.get(i)).filter(p => p?.src && p.photo && p.dull);
/* PDFs opened with an older version: find out which pages are photos */
function sortPDF(d) {
  const ps = doc.order.map(i => pages.get(i)).filter(p => p?.src && p.w && (p.photo === undefined || (p.photo === 0 && p.seen !== 2))); if (!ps.length) return;
  for (const p of ps) queue(async () => { if (doc !== d) return; Object.assign(p, await Pdf.look(p).catch(() => ({ photo: 0, dull: false })), { seen: 2 }); await savePage(p); }); queue(() => { if (doc === d && !$('#doc').hidden) drawDoc(); });
}

/* a small file can claim to be a giant picture and use up all memory: its size is read from the first bytes, before it is opened */
async function tooBig(f) {
  const d = new DataView(await f.slice(0, 262144).arrayBuffer()), n = d.byteLength, over = (w, h) => w * h > 2.5e8; if (n < 30) return false;
  if (d.getUint32(0) === 0x89504e47) return over(d.getUint32(16), d.getUint32(20)); if (d.getUint16(0) !== 0xffd8) return false;
  for (let i = 2; i + 9 < n;) { if (d.getUint8(i) !== 255) return false; const m = d.getUint8(i + 1); if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return over(d.getUint16(i + 7), d.getUint16(i + 5)); i += 2 + d.getUint16(i + 2); } return false;
}
/* adds photos one by one: store the photo, find the page, straighten, clean */
function addPhotos(blobs, { mode = 'page', whole = false, d = doc } = {}) {
  let bad = 0, done = 0; const n = blobs.length;
  const jobs = blobs.map(blob => queue(async () => {
    let r;
    try { if (await tooBig(blob)) throw new Error('too large'); r = await work('ingest', { blob, book: mode === 'book', whole }); }
    catch (e) { bad++; console.error(e); return; }
    for (const pg of r.pages) {
      const p = { id: uid(), doc: d.id, quad: pg.quad, bend: pg.bend, turns: pg.turns, found: r.found, fit: FIT, half: mode === 'book', filter: whole ? 'photo' : mode === 'board' ? 'board' : mode === 'card' ? 'photo' : prefs.look || 'auto', fingers: !whole, bright: 0, contrast: 0, strokes: [], w: 0, h: 0, card: mode === 'card' };
      await Store.put('blobs', r.original, p.id + ':o'); await savePage(p);
      d.order.push(p.id); await saveDoc(d);
      if (d === doc) { pages.set(p.id, p); tile(p); }
      await render(p, d);
    }
    done++; if (n > 1) info(`Cleaning photo ${done + bad} of ${n}`); camCount();
  }));
  return Promise.all(jobs.map(j => j.catch(failed))).then(() => {
    info(); if (bad) toast(`${count(bad, 'photo')} could not be opened. Use JPG, PNG or WebP photos.`, null, null, 9000);
  });
}
/* a GPS photo: the whole photo is kept, with the place and time of the moment it was taken */
function addSite(blob, geo, d = doc) {
  const { msg, small } = Site.set; return queue(async () => {
    const kept = small ? (await work('shrink', { blob, side: 1600, quality: 0.8 })).blob : (await work('ingest', { blob, whole: true })).original;
    const p = { id: uid(), doc: d.id, quad: FULL(), bend: null, turns: 0, found: true, fit: FIT, filter: 'photo', fingers: false, bright: 0, contrast: 0, strokes: [], w: 0, h: 0, geo, msg, small };
    await Store.put('blobs', kept, p.id + ':o'); await savePage(p); d.order.push(p.id); await saveDoc(d); if (d === doc) { pages.set(p.id, p); tile(p); } await render(p, d);
  }).catch(failed);
}
/* PDF files: every page is kept as it is and stays sharp */
async function addPDF(file, d = doc) {
  const r = await queue(() => { info('Opening ' + (file.name || 'the PDF')); return Pdf.bring(file, d); }); if (!r) return info();
  for (const p of r.pages) { d.order.push(p.id); if (d === doc) { pages.set(p.id, p); } } await saveDoc(d); if (d === doc) drawDoc();
  if (r.signed) toast('This PDF carries a digital signature. It stays valid in your original file, but a changed copy saved here will not have it.', null, null, 12000); else if (r.locked) toast('This PDF is locked, so its pages were opened as pictures.', null, null, 8000);
  const n = r.pages.length; r.pages.forEach((p, i) => queue(async () => { if (!d.order.includes(p.id)) return; if (n > 1) info(`Opening page ${i + 1} of ${n}`); await render(p, d); }).catch(failed)); await chain; if (d === doc) drawDoc();
}
/* an imported page as a picture, for cropping, cleaning and erasing */
function pictureFirst(p, then) {
  if (!p.src) return then(); if (p.photo) return busy(queue(async () => { await toPicture(p); await redo(p, doc); }).catch(failed)).then(() => p === cur && then());
  sheet(el('h2', { textContent: 'Turn this page into a picture?' }), el('p', { textContent: 'Crop, Look and Remove marks work on pictures. The page will look the same, but its letters will no longer be sharp at every zoom, and its text must be read again to be searched.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Turn into a picture', onclick: async () => {
    $('#sheet').close(); await busy(queue(async () => { await toPicture(p); p.manual = true; await redo(p, doc); }).catch(failed)); then();
  } }), el('button', { textContent: 'Leave it', onclick: () => $('#sheet').close() })));
}
const setPage = (p, change, draw = true) => { Object.assign(p, change); return draw ? queue(() => render(p)).catch(failed) : savePage(p); };
/* removal can be undone until the message goes away */
async function remove(ids) {
  const d = doc, before = d.order.slice(), gone = ids.map(i => pages.get(i));
  d.order = d.order.filter(i => !ids.includes(i)); await saveDoc(d); drawDoc();
  let undone = false;
  toast(`${count(ids.length, 'page')} deleted`, 'Undo', async () => { undone = true; d.order = before; await saveDoc(d); if (doc === d) drawDoc(); });
  setTimeout(async () => { if (undone) return; for (const p of gone) { await Store.dropPage(p.id); if (doc === d) pages.delete(p.id); } }, 6500);
}

/* ---------- home, files and favourites ---------- */
let place = 'home', folder = '';
const folders = () => [...new Set(docs.map(d => d.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
async function drawHome() {
  docs.sort((a, b) => b.updated - a.updated); const home = place === 'home';
  $('#home').dataset.place = place; $('#listname').textContent = home ? 'Your scans' : place === 'fav' ? 'Favourites' : 'Files';
  const q = $('#find').value.trim().toLowerCase(), list = $('#docs'), rows = [], fs = folders(); if (folder && !fs.includes(folder)) folder = '';
  const fb = $('#folders'); fb.hidden = place !== 'files' || !docs.length; fb.replaceChildren(...['', ...fs].map(f => el('button', { textContent: f || 'All files', 'aria-pressed': f === folder, onclick: () => { folder = f; drawHome(); } })));
  const all = docs.length ? await Store.all('pages') : [], by = new Map(all.map(p => [p.id, p]));
  let show = docs.filter(d => (place !== 'fav' || d.fav) && (place !== 'files' || !folder || d.folder === folder)); const more = home && !q && show.length > 4; if (more) show = show.slice(0, 4);
  for (const d of show) {
    let hit = '';
    if (q && !d.name.toLowerCase().includes(q)) {
      for (const [i, id] of d.order.entries()) { const g = by.get(id), t = g && (g.geo ? Site.text(g) + '\n' + plain(g) : (g.text || g.items?.length) && plain(g)), at = t ? t.toLowerCase().indexOf(q) : -1; if (at >= 0) { hit = [i + 1, t.slice(Math.max(0, at - 24), at), t.slice(at, at + q.length), t.slice(at + q.length, at + q.length + 30)]; break; } }
      if (!hit) continue;
    }
    const first = by.get(d.order.find(i => by.get(i)?.thumb));
    rows.push(el('li', {},
      el('button', { className: 'open', onclick: () => go('doc-' + d.id) },
        first ? el('img', { src: thumbURL(first), alt: '', loading: 'lazy' }) : el('i', { className: 'ph' }),
        el('div', {}, el('strong', { textContent: d.name }), hit ? el('span', {}, `Page ${hit[0]}: ${hit[1]}`, el('mark', { textContent: hit[2] }), hit[3]) : el('span', { textContent: [count(d.order.length, 'page'), new Date(d.updated).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), d.folder].filter(Boolean).join(', ') }))),
      el('button', { className: 'ic' + (d.fav ? ' on' : ''), 'aria-label': (d.fav ? 'Remove from favourites: ' : 'Add to favourites: ') + d.name, 'aria-pressed': !!d.fav, onclick: async () => { d.fav = !d.fav; await Store.put('docs', d); drawHome(); },  }, icon('#i-star')),
      el('button', { className: 'ic', 'aria-label': 'More for ' + d.name, onclick: () => docMenu(d) }, icon('#i-dots'))));
  }
  if (!rows.length && docs.length) rows.push(el('li', { className: 'note', textContent: q ? 'Nothing found. The text inside a scan can be searched after you use Read text on it.' : place === 'fav' ? 'Tap the star beside a file to keep it here.' : 'This folder is empty.' }));
  if (more) rows.push(el('li', {}, el('button', { className: 'txt', textContent: `See all ${docs.length} files`, onclick: () => go('files') })));
  list.replaceChildren(...rows); $('#homebar').hidden = !docs.length; $('#empty').hidden = !!docs.length;
  const e = navigator.storage?.estimate && await navigator.storage.estimate().catch(() => null);
  $('#space').textContent = docs.length && e?.quota ? `Using ${size(e.usage)} on this device. About ${size(e.quota - e.usage)} is free for more files.` : '';
}
function docMenu(d) {
  const b = (t, f, o) => el('button', { textContent: t, onclick: f, ...o }), shut = () => $('#sheet').close();
  sheet(el('h2', { textContent: d.name }), el('div', { className: 'acts menu' },
    b('Redo crop, cleaning and name', () => { shut(); redoSheet(d); }),
    b('Rename', async () => { const n = await ask('Rename', 'Name', 'text', d.name); if (n?.trim()) { d.name = n.trim(); d.named = true; d.auto = false; await Store.put('docs', d); } drawHome(); if (doc === d) drawDoc(); }),
    b(d.folder ? `Move out of or change folder (${d.folder})` : 'Put in a folder', () => folderSheet(d)),
    b(d.fav ? 'Remove from favourites' : 'Add to favourites', async () => { d.fav = !d.fav; await Store.put('docs', d); shut(); drawHome(); }),
b('Share', async () => { shut(); await openDoc(d); Tools.share(); }),
    b('Make a copy', async () => { shut(); toast('Copying'); await copyInto(await newDoc(d.name + ' copy'), d); toast('Copied'); drawHome(); }),
    b('Delete', () => askDelete(d), { className: 'warn' })));
}
function folderSheet(d) {
  const f = el('input', { className: 'field', placeholder: 'New folder name', 'aria-label': 'New folder name', maxLength: 40 }), set = async v => { d.folder = v; await Store.put('docs', d); $('#sheet').close(); drawHome(); toast(v ? `Moved to ${v}` : 'Taken out of the folder'); };
  sheet(el('h2', { textContent: 'Choose a folder' }), el('div', { className: 'chips' }, ...folders().map(v => el('button', { textContent: v, 'aria-pressed': v === d.folder, onclick: () => set(v) }))), f, el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Make folder and move', onclick: () => f.value.trim() ? set(f.value.trim()) : toast('Type a folder name.') }), d.folder ? el('button', { textContent: 'No folder', onclick: () => set('') }) : null));
}
/* asks for one thing; null when closed */
function ask(title, label, type = 'text', value = '') {
  return new Promise(done => { let out = null; const i = el('input', { className: 'field', type, value, 'aria-label': label, placeholder: label, autocomplete: type === 'password' ? 'off' : 'on', maxLength: 120 }), ok = () => { out = i.value; d.close(); }; i.onkeydown = e => { if (e.key === 'Enter') ok(); };
    const d = sheet(el('h2', { textContent: title }), i, el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'OK', onclick: ok }))); d.onclose = () => done(out); i.focus(); i.select?.(); });
}
/* copies pages, with everything on them, to another document */
async function copyInto(to, from, list) {
  for (const id of list || from.order) { const p = await Store.get('pages', id); if (!p) continue; const n = { ...p, id: uid(), doc: to.id }; for (const k of [':o', ':p']) { const b = await Store.get('blobs', id + k); if (b) await Store.put('blobs', b, n.id + k); } await Store.put('pages', n); to.order.push(n.id); }
  await saveDoc(to);
}
function askDelete(d) {
  sheet(el('h2', { textContent: `Delete “${d.name}”?` }), el('p', { textContent: `${count(d.order.length, 'page')} will be removed from this device for good.` }),
    el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Delete scan', onclick: async () => {
      $('#sheet').close(); docs = docs.filter(x => x !== d); if (doc === d) doc = null;
      await Store.del('docs', d.id); for (const p of await Store.pagesOf(d.id)) await Store.dropPage(p.id); drawHome();
    } }), el('button', { textContent: 'Keep it', onclick: () => $('#sheet').close() })));
}

/* ---------- document ---------- */
function info(text) {
  if (!doc) return;
  const n = doc.order.length; $('#pick').hidden = !n; $$('#docfoot [data-need]').forEach(b => { b.disabled = !n; });
  const word = doc.site ? 'photo' : 'page', read = doc.order.filter(i => pages.get(i)?.text).length;
  $('#docinfo').textContent = text || (moving ? 'Tap the page that should come after the moved pages.' : picking ? (picked.size ? `${count(picked.size, word)} selected` : `Tap the ${word}s you want to ${doc.site ? 'use' : 'change'}.`) :
    n ? count(n, word) + (read ? `, text read on ${read === n ? (n === 1 ? 'it' : 'all') : read}` : '') + `. Tap a ${word} to ${doc.site ? 'open' : 'change'} it.` : 'No pages yet. Scan with the camera, or add photos or a PDF.');
}
function makeTile(p) {
  const li = el('li', { id: 'p-' + p.id });
  li.append(el('button', { onclick: () => tapPage(p) }, el('span', { className: 'pic' }), el('small')));
  return li;
}
function fillTile(p, i) {
  const li = $('#p-' + p.id), pic = $('.pic', li), b = $('button', li);
  if (p.thumb) { const u = thumbURL(p), im = $('img', pic); if (!im) pic.replaceChildren(el('img', { src: u, alt: '', loading: 'lazy' })); else if (im.src !== u) im.src = u; } else pic.textContent = 'Cleaning…';
  $('small', li).replaceChildren(String(i + 1), ...(p.found === false && p.fingers ? [el('b', { textContent: 'check crop' })] : [])); b.setAttribute('aria-label', `Page ${i + 1}`);
  if (picking) b.setAttribute('aria-pressed', picked.has(p.id)); else b.removeAttribute('aria-pressed');
}
function tile(p) { // update one page without redrawing hundreds
  if (!doc || p.doc !== doc.id) return; const i = doc.order.indexOf(p.id); if (i < 0) return;
  if (!$('#p-' + p.id)) { if (i === doc.order.length - 1) $('#pages').append(makeTile(p)); else return drawDoc(); }
  fillTile(p, i); info();
}
function drawDoc() {
  if (!doc) return;
  $('#docname').value = doc.name; const box = $('#pages');
  const want = doc.order.map(i => pages.get(i)).filter(Boolean);
  const again = !picking && want.some(stale); if (again && $('#refit').hidden) scrollTo(0, 0); $('#refit').hidden = !again;
  const dull = picking || doc.asis ? [] : grey(); $('#photos').hidden = !dull.length; $('#photos [data-do=whiten]').textContent = `Clean ${count(dull.length, 'page')}`;
  const gps = gpsOf(want).length > 0; $('#sitebox').hidden = picking || !(gps || doc.site); $('#sitebox [data-do=report]').hidden = !want.length; $$('[data-gps]').forEach(b => { b.hidden = !gps; });
  box.replaceChildren(...want.map(p => $('#p-' + p.id) || makeTile(p))); want.forEach(fillTile);
  $('#docfoot').hidden = picking; $('#picknav').hidden = !picking; $('#pick').textContent = picking ? 'Done' : 'Select';
  info();
}
async function tapPage(p) {
  if (moving) {
    const ids = doc.order.filter(i => picked.has(i)); if (picked.has(p.id)) return;
    const rest = doc.order.filter(i => !picked.has(i)); rest.splice(rest.indexOf(p.id), 0, ...ids);
    doc.order = rest; moving = false; await saveDoc(doc); return drawDoc();
  }
  if (picking) { picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id); fillTile(p, doc.order.indexOf(p.id)); return info(); }
  go('page-' + p.id);
}
const chosen = () => doc.order.filter(i => picked.has(i)).map(i => pages.get(i));
function need(n, why) { if (picked.size >= n) return true; toast(why || 'Tap one or more pages first.'); return false; }
const ready = async ps => { if (ps.every(p => p.w)) return; await chain; };
async function splitPages(ps) {
  if (gpsOf(ps).length) return toast(KEPT);
  const pdf = ps.filter(p => p.src && p.photo); if (pdf.length) await relook(pdf, null, true);
  if (ps.some(p => p.src)) return toast('Split book works on photos. Open the page and turn it into a picture first.');
  for (const p of ps) await queue(async () => {
    const blob = await Store.get('blobs', p.id + ':o'), two = await work('split', { blob, quad: p.quad });
    const q = { ...p, id: uid(), ...two[1], half: true, strokes: [], items: [], w: 0, thumb: null, face: null, text: null };
    Object.assign(p, two[0], { half: true, strokes: [], items: [] });
    await Store.put('blobs', blob, q.id + ':o'); await savePage(q); pages.set(q.id, q);
    doc.order.splice(doc.order.indexOf(p.id) + 1, 0, q.id); await saveDoc(doc); drawDoc();
    await render(p); await render(q);
  }).catch(failed);
}
async function joinPages(ps) {
  await ready(ps);
  const blobs = []; for (const p of ps) blobs.push(await flat(p));
  const sheetBlob = await work('join', { blobs }), at = doc.order.indexOf(ps[0].id);
  await addPhotos([sheetBlob], { whole: true });
  const made = doc.order.pop(); doc.order.splice(at, 0, made); await saveDoc(doc);
  picked.clear(); picking = false; await remove(ps.map(p => p.id));
  toast('Joined on one A4 page', null, null, 3000);
}

/* the page picture with everything on it */
async function flat(p, side, only) {
  let c; if (p.src && side) c = await Pdf.raster(p, side); else { const b = await createImageBitmap(await Store.get('blobs', p.id + ':p')); c = el('canvas', { width: b.width, height: b.height }); c.getContext('2d').drawImage(b, 0, 0); b.close(); }
  const its = (p.items || []).filter(i => !only || i.type === only); if (!its.length && !p.src) return Store.get('blobs', p.id + ':p'); await Items.load(its); const x = c.getContext('2d'); its.forEach(i => Items.draw(x, i, c.width, c.height)); return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
}

/* ---------- camera ---------- */
let stream = null, mode = prefs.mode || 'page', auto = prefs.auto !== false, looping = false, still = 0, lastQuad = null, armed = true, shooting = false, taken = [];
const HINT = { page: 'Point at the whole page', book: 'Fit both pages of the open book', card: 'Front first, then back', board: 'Fit the whole board', site: '' };
let wantSite = false; const gps = () => { wantSite = true; go('camera'); };
async function openCam(again) {
  if (!again) { const s = doc?.site || null, on = wantSite || !!s; wantSite = false; mode = on ? 'site' : prefs.mode || 'page'; Object.assign(Site.set, { msg: s?.msg || '', small: s ? !!s.small : !!prefs.smallGps }); }
  taken = []; camCount(); setMode(mode); setAuto(auto); $('#hint').textContent = 'Starting camera…';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
  } catch (e) {
    if (location.hash !== '#camera') return;
    history.back(); // the phone's own camera app still works
    sheet(el('h2', { textContent: 'The camera did not open here' }),
      el('p', { textContent: e.name === 'NotAllowedError' ? 'Camera permission is off for this site. You can allow it from the lock icon beside the address, or use your phone’s camera app now.' : 'You can use your phone’s camera app instead. The photo comes straight back here.' }),
      el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Use camera app', onclick: () => { $('#sheet').close(); $('#snap').click(); } }), el('button', { textContent: 'Choose photos', onclick: () => { $('#sheet').close(); $('#files').click(); } })));
    return;
  }
  if (location.hash !== '#camera') return closeCam();
  const v = $('#video'); v.srcObject = stream; await v.play().catch(() => {});
  const caps = stream.getVideoTracks()[0].getCapabilities?.() || {}; $('#torch').hidden = !caps.torch;
  $('#hint').textContent = HINT[mode]; still = 0; armed = true; lastQuad = null; if (!looping) live();
}
function closeCam() { Site.stop(); stream?.getTracks().forEach(t => t.stop()); stream = null; $('#video').srcObject = null; $('#outline polygon').setAttribute('points', ''); }
/* looks for the page a few times a second and takes the photo once it holds still */
async function live() {
  looping = true; const v = $('#video'), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  while (stream) {
    const t = performance.now();
    if (mode !== 'site' && v.videoWidth && !shooting && !document.hidden) {
      const k = 320 / Math.max(v.videoWidth, v.videoHeight); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
      x.drawImage(v, 0, 0, c.width, c.height);
      const f = await watch('detect', { image: x.getImageData(0, 0, c.width, c.height) }).catch(() => null);
      if (!stream) break; if (mode === 'site') continue;
      const q = f && f.ends < 2 ? f.quad : null, box = $('.finder').getBoundingClientRect(), s = Math.min(box.width / v.videoWidth, box.height / v.videoHeight);
      const o = $('#outline'); o.style.width = v.videoWidth * s + 'px'; o.style.height = v.videoHeight * s + 'px';
      $('polygon', o).setAttribute('points', q ? q.map(p => p.map(n => (n * 100).toFixed(2)).join()).join(' ') : '');
      const move = q && lastQuad ? Math.max(...q.map((p, i) => Math.hypot(p[0] - lastQuad[i][0], p[1] - lastQuad[i][1]))) : 1;
      if (!q || move > 0.09) armed = true; // a new page has come into view
      still = q && move < 0.022 ? still + 1 : 0; lastQuad = q; o.classList.toggle('hold', still > 1);
      if (auto && armed) $('#hint').textContent = still > 1 ? 'Hold still' : HINT[mode];
      if (auto && armed && still >= 5) { armed = false; still = 0; await shoot(); }
    }
    await new Promise(r => setTimeout(r, Math.max(40, 190 - (performance.now() - t))));
  }
  looping = false;
}
async function shoot() {
  if (!stream || shooting) return; shooting = true;
  try {
    const v = $('#video'), track = stream.getVideoTracks()[0], site = mode === 'site'; let blob = null, geo = site && Site.now();
    if (self.ImageCapture && !prefs.noPhoto) { // full camera resolution where the phone offers it
      try { blob = await Promise.race([new ImageCapture(track).takePhoto(), new Promise((_, n) => setTimeout(() => n(new Error('slow')), 5000))]); } catch { blob = null; }
    }
    if (!blob || !blob.size) { if (site) geo = Site.now(); const c = el('canvas', { width: v.videoWidth, height: v.videoHeight }); c.getContext('2d').drawImage(v, 0, 0); blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.93)); }
    const f = $('#flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); navigator.vibrate?.(30);
    if (!doc) { const d = await newDoc(site ? Site.set.msg.split('\n')[0].slice(0, 80) || `GPS photos ${Site.day(geo)} ${Site.hour(geo, false).replace(':', '.')}` : undefined); if (site) { Object.assign(d, { named: true, site: { ...Site.set } }); await saveDoc(d); } doc = d; pages = new Map(); }
    taken.push(blob); camCount(blob); if (site) addSite(blob, geo); else addPhotos([blob], { mode });
    if (site && geo.lat === null && !taken.warned) { taken.warned = true; toast('This photo has no location. Wait until the numbers show before the next one.', null, null, 7000); }
    $('#hint').textContent = site ? `Photo ${taken.length} taken` : mode === 'card' && taken.length === 1 ? 'Now turn the card over' : mode === 'book' ? 'Got it. Turn the page' : 'Got it. Next page';
  } catch (e) { failed(e); } finally { shooting = false; }
}
function camCount(blob) {
  const im = $('#last img'); $('#last b').textContent = taken.length || '';
  if (blob) { if (im.src) URL.revokeObjectURL(im.src); im.src = URL.createObjectURL(blob); im.hidden = false; } else if (!taken.length) im.hidden = true;
}
const geoPanel = () => Site.panel($('#geo'));
Site.onset = () => { prefs.smallGps = Site.set.small; savePrefs(); if (doc?.site) { doc.site = { ...Site.set }; saveDoc(doc).catch(failed); } if (!$('#geo').hidden) geoPanel(); };
function setMode(m) {
  mode = m; if (m !== 'site') { prefs.mode = m; savePrefs(); } // the camera opens for papers next time, so location is used only when asked for
  const site = m === 'site'; $('#geo').hidden = !site; $('#auto').hidden = site; if (site) { $('#outline polygon').setAttribute('points', ''); Site.start(geoPanel); } else Site.stop(); setHint(m);
}
function setHint(m) { $$('[data-mode]').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === m)); $('#hint').textContent = HINT[m]; const on = $(`[data-mode=${m}]`), row = on.parentElement; row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2; }
function setAuto(a) { auto = prefs.auto = a; savePrefs(); const b = $('#auto'); b.setAttribute('aria-pressed', a); b.textContent = a ? 'Auto capture on' : 'Auto capture off'; }

/* ---------- page editor ---------- */
let tool = '', tab = '', big = null, draft = null, brush = 0.02;
async function showBig() {
  const p = cur; if (!p) return; const i = doc.order.indexOf(p.id);
  $('#pageno').textContent = `Page ${i + 1} of ${doc.order.length}`; $('[data-do=prev]').disabled = i < 1; $('[data-do=next]').disabled = i >= doc.order.length - 1;
  const b = await Store.get('blobs', p.id + ':p'); if (p !== cur) return;
  if (tool === 'edit' && b) { $('#busy').hidden = true; await Editor.open(p, { cv: $('#work'), strip: $('#tools'), sign: tab === 'sign', ask: tab === 'sign' && !p.items?.length }); return; }
  const pic = b && p.items?.length ? await flat(p) : b; if (p !== cur) return;
  $('#busy').hidden = !!b; const im = $('#big'); if (big) URL.revokeObjectURL(big);
  big = pic ? URL.createObjectURL(pic) : null; if (big) { im.src = big; await im.decode().catch(() => {}); } else im.removeAttribute('src');
  if (p === cur && tool === 'erase') startErase();
}
function setTab(t) { // Edit, Sign, Adjust, More
  tab = t; $$('#pagenav button').forEach(b => b.setAttribute('aria-pressed', b.dataset.do === 't-' + t)); prefs.tab = t; setTool(t === 'edit' || t === 'sign' ? 'edit' : '');
}
function setTool(t) {
  const was = tool; tool = t; draft = null; if (was === 'edit') Editor.close(); if (!$('#toast button')) $('#toast').hidden = true;
  $('#corners').hidden = $('#lens').hidden = true; const w = $('#work'); w.hidden = t !== 'edit'; w.style.cssText = ''; w.onpointerdown = w.onpointermove = w.onpointerup = null; $('#big').hidden = t === 'edit'; $('#pagefoot').hidden = false; $('#tools').replaceChildren();
  if (!cur) return;
  if (tool === 'edit' || was === 'edit') showBig(); if (tool === 'look') lookTools(); if (tool === 'crop') startCrop(); if (tool === 'erase') startErase();
  if (!tool) { const b = (n, f, o) => el('button', { textContent: n, onclick: f, ...o }), p = cur, row = (...k) => $('#tools').append(el('div', { className: 'row' }, ...k.filter(Boolean)));
    if (tab === 'adjust' && p.geo) return row(b('Message', () => Site.reword([p])), b('Rotate', () => busy(turnPage(p))));
    if (tab === 'adjust') row(b('Crop', () => pictureFirst(p, () => setTool('crop'))), b('Look', () => pictureFirst(p, () => setTool('look'))), b('Rotate', () => busy(turnPage(p))), b('Remove marks', () => pictureFirst(p, () => setTool('erase'))), p.was ? b('Original page', () => busy(putBack(p))) : null);
    if (tab === 'more') row(b('Read text', () => acts['t-text']()), b('Save this page', () => Tools.save([p])), b('Watermark', () => Tools.watermark()), b('Page numbers', () => Tools.numbers()), b('Delete page', () => acts['t-delete'](), { className: 'warn' })); }
}
const busy = async pr => { $('#busy').hidden = false; await pr; $('#busy').hidden = true; if (!tool) setTool(''); };
function lookTools() {
  const p = cur, t = $('#tools');
  const t2 = el('div', { className: 'chips' }); t.append(t2);
  LOOKS.forEach(([v, n]) => t2.append(el('button', { textContent: n, 'aria-pressed': p.filter === v, onclick: () => { busy(setPage(p, { filter: v })); $$('button', t2).forEach((b, i) => LOOKS[i] && b.setAttribute('aria-pressed', LOOKS[i][0] === v)); } })));
  t2.append(el('button', { textContent: 'Remove fingers', 'aria-pressed': p.fingers !== false, onclick() { const on = p.fingers === false; this.setAttribute('aria-pressed', on); busy(setPage(p, { fingers: on })); } }));
  for (const [k, n] of [['bright', 'Brightness'], ['contrast', 'Contrast']]) t.append(el('label', {}, n, el('input', { type: 'range', min: -50, max: 50, value: p[k], onchange() { busy(setPage(p, { [k]: +this.value })); } })));
  if (doc.order.length > 1) t.append(el('button', { textContent: 'Use this look on all pages', onclick: () => { prefs.look = p.filter; savePrefs(); toast('Changing all pages'); relook(doc.order.map(i => pages.get(i)).filter(q => q !== p), { filter: p.filter, bright: p.bright, contrast: p.contrast }); } }));
  t.append(el('button', { textContent: 'Done', 'aria-pressed': true, onclick: () => setTool('') }));
}
/* crop: drag the four corners over the original photo */
async function startCrop() {
  const p = cur, blob = await Store.get('blobs', p.id + ':o'); if (!blob || tool !== 'crop' || p !== cur) return;
  const bm = await createImageBitmap(blob); if (tool !== 'crop' || p !== cur) return bm.close();
  const st = $('#stage'), W = st.clientWidth - 56, H = st.clientHeight - 30, k = Math.min(W / bm.width, H / bm.height), c = $('#work'), w = bm.width * k, h = bm.height * k, dpr = Math.min(2, devicePixelRatio || 1);
  const ts = { quad: p.quad.map(q => q.slice()), bend: p.bend, turns: p.turns, moved: false }; draft = ts;
  c.width = w * dpr; c.height = h * dpr; c.style.cssText = `width:${w}px;height:${h}px`; c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
  const src = el('canvas', { width: Math.min(bm.width, 1600), height: Math.min(bm.width, 1600) / bm.width * bm.height }); src.getContext('2d').drawImage(bm, 0, 0, src.width, src.height); bm.close();
  $('#big').hidden = true; c.hidden = false; c.onpointerdown = null; const box = $('#corners'); box.hidden = false; box.style.cssText = `width:${w}px;height:${h}px`;
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); poly.setAttribute('viewBox', '0 0 1 1'); poly.setAttribute('preserveAspectRatio', 'none'); poly.append(svg('polygon'));
  const outline = () => { // shows the bowed edges too
    const q = draft.quad, b = draft.bend, pts = [], f = (k, u) => u * (1 - u) * (k[0] + k[1] * (u - 0.5)), mix = (a, c, t) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
    for (let i = 0; i <= 12; i++) { const u = i / 12; pts.push(mix(mix(q[0], q[1], u), mix(q[3], q[2], u), b ? f(b.top, u) : 0)); }
    for (let i = 12; i >= 0; i--) { const u = i / 12; pts.push(mix(mix(q[0], q[1], u), mix(q[3], q[2], u), 1 + (b ? f(b.bottom, u) : 0))); }
    poly.firstChild.setAttribute('points', pts.map(p => p.join()).join(' '));
  };
  const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
  const hs = names.map((n, i) => el('button', { 'aria-label': n + ' corner, use arrow keys to move' }));
  const place = () => { hs.forEach((b, i) => { b.style.left = draft.quad[i][0] * 100 + '%'; b.style.top = draft.quad[i][1] * 100 + '%'; }); outline(); };
  const lens = $('#lens'), lx = lens.getContext('2d');
  const look = (x, y) => { // magnifier, kept away from the finger
    lens.hidden = false; lens.style.left = x < 0.5 ? 'auto' : '12px'; lens.style.right = x < 0.5 ? '12px' : 'auto'; const r = src.width * 0.05; lx.fillStyle = '#000'; lx.fillRect(0, 0, 120, 120);
    lx.drawImage(src, x * src.width - r, y * src.height - r, 2 * r, 2 * r, 0, 0, 120, 120); lx.strokeStyle = '#d42a14'; lx.lineWidth = 2; lx.beginPath(); lx.moveTo(60, 44); lx.lineTo(60, 76); lx.moveTo(44, 60); lx.lineTo(76, 60); lx.stroke();
  };
  hs.forEach((b, i) => {
    let off = null; const set = (x, y) => { draft.quad[i] = [clamp(x, 0, 1), clamp(y, 0, 1)]; draft.moved = true; place(); };
    b.onpointerdown = e => { b.setPointerCapture(e.pointerId); const r = box.getBoundingClientRect(); off = [e.clientX - r.left - draft.quad[i][0] * w, e.clientY - r.top - draft.quad[i][1] * h]; look(...draft.quad[i]); e.preventDefault(); };
    b.onpointermove = e => { if (!off) return; const r = box.getBoundingClientRect(); set((e.clientX - r.left - off[0]) / w, (e.clientY - r.top - off[1]) / h); look(...draft.quad[i]); };
    b.onpointerup = b.onpointercancel = () => { off = null; lens.hidden = true; };
    b.onkeydown = e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); set(draft.quad[i][0] + d[0] * 0.004, draft.quad[i][1] + d[1] * 0.004); } };
  });
  box.replaceChildren(poly, ...hs); place(); $('#pagefoot').hidden = true;
  const flat = el('button', { textContent: 'Flatten curve', hidden: !p.bend, 'aria-pressed': !!p.bend, onclick() { const on = !draft.bend; draft.bend = on ? ts.found || p.bend : null; this.setAttribute('aria-pressed', on); outline(); } });
  $('#tools').replaceChildren(
    el('button', { textContent: 'Find page', onclick: async () => { const f = await work('find', { blob }); if (!draft) return; if (!f.found) toast('The paper edge is not clear here. Check the corners and drag them if needed.'); Object.assign(draft, { quad: f.quad, bend: f.bend, turns: f.turns, found: f.bend, moved: true }); flat.hidden = !f.bend; flat.setAttribute('aria-pressed', !!f.bend); place(); } }),
    el('button', { textContent: 'Whole photo', onclick: () => { const c = [[0, 0], [1, 0], [1, 1], [0, 1]], far = k => draft.quad.reduce((s, q, i) => s + Math.hypot(q[0] - c[(i + k) % 4][0], q[1] - c[(i + k) % 4][1]), 0), k = [0, 1, 2, 3].sort((a, b) => far(a) - far(b))[0]; Object.assign(draft, { quad: [0, 1, 2, 3].map(i => c[(i + k) % 4]), bend: null, moved: true }); flat.hidden = true; place(); } }), flat,
    el('button', { textContent: 'Cancel', onclick: () => setTool('') }),
    el('button', { textContent: 'Apply crop', 'aria-pressed': true, onclick: () => {
      const q = draft.quad, bad = q.some((a, i) => { const b = q[(i + 1) % 4], c = q[(i + 2) % 4]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0.002; });
      if (bad) return toast('The corners cross each other. Move them so they surround the page.');
      const ch = { quad: q, bend: draft.bend, turns: draft.turns, strokes: draft.moved ? [] : p.strokes, items: draft.moved ? [] : p.items, found: true, manual: true }; setTool(''); busy(setPage(p, ch));
    } }));
}
/* erase: paint over marks with the paper colour */
function startErase() {
  const im = $('#big'), c = $('#work'), p = cur; if (!im.naturalWidth) return; $('#pagefoot').hidden = true;
  const st = $('#stage'), k = Math.min((st.clientWidth - 28) / im.naturalWidth, (st.clientHeight - 8) / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
  c.width = w; c.height = h; c.style.cssText = `width:${w}px;height:${h}px`; c.hidden = false; const x = c.getContext('2d'); let line = null;
  const turn = ((p.turns % 4) + 4) % 4; // strokes are kept as if the page had not been rotated
  const un = ([a, b]) => turn === 1 ? [b, 1 - a] : turn === 2 ? [1 - a, 1 - b] : turn === 3 ? [1 - b, a] : [a, b];
  const at = e => { const r = c.getBoundingClientRect(); return [clamp((e.clientX - r.left) / w, 0, 1), clamp((e.clientY - r.top) / h, 0, 1)]; };
  const draw = (a, b) => { x.strokeStyle = '#d42a1488'; x.lineWidth = brush * w * 2; x.lineCap = 'round'; x.beginPath(); x.moveTo(a[0] * w, a[1] * h); x.lineTo(b[0] * w + 0.01, b[1] * h); x.stroke(); };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); line = [at(e)]; draw(line[0], line[0]); e.preventDefault(); };
  c.onpointermove = e => { if (!line) return; const n = at(e); draw(line.at(-1), n); line.push(n); };
  c.onpointerup = c.onpointercancel = () => { if (!line) return; const s = { r: turn % 2 ? brush * w / h : brush, p: line.map(un) }; line = null; busy(setPage(p, { strokes: [...(p.strokes || []), s] })); };
  $('#tools').replaceChildren(el('label', {}, 'Brush size', el('input', { type: 'range', min: 5, max: 60, value: brush * 1000, oninput() { brush = this.value / 1000; } })),
    el('button', { textContent: 'Undo last', disabled: !p.strokes?.length, onclick: () => busy(setPage(p, { strokes: p.strokes.slice(0, -1) })) }), el('button', { textContent: 'Done', onclick: () => setTool('') }));
}

/* ---------- reading text ---------- */
let reader = null, readerLangs = '', ocrBusy = false, ocrStop = false, ocrTick = null;
const parasOf = p => { // words under a cover are left out, typed text is added
  const its = p.items || [], typed = its.filter(i => i.type === 'text').map(i => i.text.split('\n'));
  const base = !p.text ? [] : its.some(i => i.type === 'cover') ? Items.visible(p.text.lines, its, p.w, p.h).map(l => [l.words.map(w => w.t).join(' ')]) : p.text.paras;
  return [...base, ...typed];
};
const plain = p => parasOf(p).map(a => a.join('\n')).join('\n\n');
async function getReader(langs, say) {
  if (reader && readerLangs === langs.join()) return reader;
  if (reader) { await reader.terminate(); reader = null; }
  if (!self.Tesseract) await new Promise((ok, no) => document.head.append(el('script', { src: 'vendor/tesseract.min.js', integrity: self.SEALS?.['vendor/tesseract.min.js'] || '', onload: ok, onerror: () => no(new Error('the text reader could not load. Check your internet connection.')) })));
  say(`Getting ${langs.map(c => LANGS.find(l => l[0] === c)[1]).join(', ')} (needs internet the first time)`);
  const base = new URL('vendor/', document.baseURI).href, langPath = new URL('lang', document.baseURI).href;
  reader = await Tesseract.createWorker(langs.join('+'), 1, { langPath, workerPath: base + 'worker.min.js', corePath: base, workerBlobURL: false, cacheMethod: 'none', logger: m => m.status === 'recognizing text' && ocrTick?.(m.progress) });
  readerLangs = langs.join(); return reader;
}
async function readPage(p, langs, say) {
  const w = await getReader(langs, say), blob = await Store.get('blobs', p.id + ':p');
  const { data } = await w.recognize(blob, {}, { text: false, blocks: true, hocr: false, tsv: false });
  const lines = [], paras = [];
  for (const b of data.blocks || []) for (const g of b.paragraphs) {
    const para = [];
    for (const l of g.lines) {
      const ws = l.words.filter(o => o.text.trim() && o.confidence > 25); if (!ws.length) continue;
      para.push(ws.map(o => o.text).join(' '));
      lines.push({ y0: l.bbox.y0 / p.h, y1: l.bbox.y1 / p.h, words: ws.map(o => ({ t: o.text, x0: o.bbox.x0 / p.w, x1: o.bbox.x1 / p.w })) });
    }
    if (para.length) paras.push(para);
  }
  p.text = { langs: langs.join('+'), lines, paras }; await savePage(p);
}
/* reads the given pages with a progress sheet; true when all are read */
async function readAll(ps, langs) {
  await ready(ps); await naming; ocrBusy = true; ocrStop = false; let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  const label = el('p', { role: 'status' }), bar = el('progress', { max: ps.length, value: 0 });
  sheet(el('h2', { textContent: 'Reading text' }), label, bar, el('p', { className: 'note', textContent: 'Keep this page open. The text is read on your device and is not sent anywhere.' }), el('div', { className: 'acts' }, el('button', { textContent: 'Stop', onclick: () => $('#sheet').close() }))).onclose = () => { ocrStop = true; };
  try {
    for (let i = 0; i < ps.length && !ocrStop; i++) {
      const say = t => { label.textContent = t; }; ocrTick = v => { bar.value = i + v; };
      await getReader(langs, say); say(`Page ${i + 1} of ${ps.length}`); await readPage(ps[i], langs, say); bar.value = i + 1;
    }
    return !ocrStop;
  } catch (e) { reader?.terminate(); reader = null; $('#sheet').close(); failed(e); return false; }
  finally { ocrBusy = false; ocrTick = null; lock?.release?.(); info(); }
}
/* ---------- a name from the document ---------- */
let naming = Promise.resolve();
const KIND = /\b(balance sheet|profit (and|&) loss|cash flow|income tax|(tax |proforma )?invoice|quotation|estimate|purchase order|delivery (note|challan)|receipt|voucher|agreement|(sale|lease|gift|partnership|settlement|release|mortgage) deed|deed of|memorandum|report|certificate|notice|statement|minutes of|resolution|affidavit|application|schedule|property,? plant|declaration|power of attorney|resume|curriculum vitae|syllabus|question paper|letter of|order|circular|prescription|bill|pay ?slip|licen[cs]e|registration|policy|plan|proposal|manual|guide|notes? (no|to)\b)|பத்திரம்|ஒப்பந்தம்|சான்றிதழ்|அறிவிப்பு|விண்ணப்பம்|ரசீது|அறிக்கை|உயில்|ஆவணம்/i;
const FIRM = /\b(private limited|pvt\.? ?ltd|limited|ltd|llp|bank|traders|enterprises|industries|corporation|trust|school|college|university|hospital|association|society|associates|agency|agencies|stores|commercials|solutions|services|technologies|& co|and co|and company|municipality|department|government of)\b/i;
const tidy = s => s.replace(/[|_~=<>«»{}[\]\\^*•—]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{M}\p{N})]+$/u, '').trim();
/* picks the heading out of the lines at the top of a page; '' when there is no clear one */
function titleOf(lines) {
  const ls = lines.map(l => { const hs = l.words.map(w => w.h || l.y1 - l.y0).sort((a, b) => a - b); return { t: tidy(l.words.map(w => w.t).join(' ')), h: hs[hs.length >> 1], y: l.y0, x0: l.words[0].x0, x1: l.words.at(-1).x1 }; }).filter(l => l.y < 0.6 && (l.t.match(/\p{L}/gu) || []).length >= 4).sort((a, b) => a.y - b.y); if (!ls.length) return '';
  const hs = ls.map(l => l.h).sort((a, b) => a - b), mid = hs[hs.length >> 1], words = t => t.split(' ').length, mostly = t => (t.match(/[\p{L}\p{M}\p{N} ]/gu) || []).length / t.length > 0.8;
  const head = l => l.t.length <= 90 && words(l.t) <= 12 && mostly(l.t), sign = /^(for|to|from|dear|date|place|page|phone|ph|tel|email|e-?mail|gst(in)?|pan|cin|address|www)\b/i;
  const top = ls.slice(0, 14), caps = t => { const a = t.match(/\p{L}/gu) || [], u = a.filter(c => c !== c.toLowerCase()).length; return u / a.length > 0.7; }, centred = l => Math.abs((l.x0 + l.x1) / 2 - 0.5) < 0.09 && l.x1 - l.x0 < 0.75, strong = l => caps(l.t) || l.h > mid * 1.2 || centred(l);
  const sub = top.map(l => l.t.match(/^(?:subject|sub|re)\s*[:;.\-]+\s*(.{6,})/i)?.[1]).find(Boolean), firm = top.slice(0, 5).find(l => head(l) && !sign.test(l.t) && FIRM.test(l.t) && strong(l)), kind = top.find(l => l !== firm && head(l) && !sign.test(l.t) && KIND.test(l.t) && words(l.t) <= (/[\u0b80-\u0bff]/.test(l.t) ? 6 : 12) && (strong(l) || words(l.t) <= 6) && !/[.;]\s+\p{L}/u.test(l.t));
  let main = kind?.t || sub || ''; if (!main && !firm) { const big = top.filter(l => head(l) && !sign.test(l.t) && l.t.length > 4).sort((a, b) => b.h - a.h)[0]; if (big && (big.h > mid * 1.25 || (caps(big.t) && centred(big)))) main = big.t; }
  let out = tidy(main); if (out.length > 80) out = out.slice(0, 80).replace(/\s+\S*$/, ''); if (firm) out = out ? (out.length + firm.t.length < 110 ? `${out} - ${firm.t}` : out) : firm.t;
  return out.length >= 4 ? cleanName(out) : '';
}
/* reads only the upper part of the first page */
async function readTop(p, use = langs()) {
  if (p.text?.lines?.length) return p.text.lines;
  const w = await getReader(use, () => {}), blob = await Store.get('blobs', p.id + ':p'); if (!blob) return [];
  const b0 = await createImageBitmap(blob), c = el('canvas', { width: p.w, height: Math.round(p.h * 0.5) }); c.getContext('2d').drawImage(b0, 0, 0); b0.close(); const top = await new Promise(r => c.toBlob(r, 'image/png'));
  const { data } = await w.recognize(top, {}, { text: false, blocks: true, hocr: false, tsv: false }), out = []; let sure = 0, all = 0;
  for (const b of data.blocks || []) for (const g of b.paragraphs) for (const l of g.lines) { for (const o of l.words) if (/[\p{L}\p{N}]/u.test(o.text)) { all += o.text.length; if (o.confidence > 65) sure += o.text.length; } const ws = l.words.filter(o => o.text.trim() && o.confidence > 50); if (!ws.length || ws.reduce((s, o) => s + o.confidence, 0) / ws.length < 62) continue; out.push({ y0: l.bbox.y0 / p.h, y1: l.bbox.y1 / p.h, words: ws.map(o => ({ t: o.text, h: (o.bbox.y1 - o.bbox.y0) / p.h, x0: o.bbox.x0 / p.w, x1: o.bbox.x1 / p.w })) }); }
  if (all < 12 || sure > all * 0.6) return out;
  // mostly unreadable: the page is probably in Tamil. If not, no name is better than a wrong one
  return use.includes('tam') ? [] : readTop(p, [...use, 'tam']);
}
async function nameDoc(d, quiet, force) {
  const id = d.order[0], p = id && await Store.get('pages', id), was = d.name; if (!p?.w) return ''; if (!quiet) toast('Reading the title on the first page', null, null, 60000);
  const n = titleOf(await readTop(p)); d.tried = id + (p.was ? '+' : ''); if (quiet && ((d.named && !force) || d.name !== was)) return ''; // a typed name always wins
  if (!n) { await Store.put('docs', d); if (!quiet) toast('No clear title was found on the first page. You can type a name at the top.'); return ''; }
  let name = n, k = 2; while (docs.some(x => x !== d && x.name === name)) name = `${n} ${k++}`;
  d.name = name; d.named = d.auto = true; await Store.put('docs', d); if (doc === d && document.activeElement !== $('#docname')) $('#docname').value = name; if (!$('#home').hidden) drawHome(); if (!quiet) toast('Named from the first page. You can still change it.'); return name;
}
/* in the background, once the pages are ready, and only while the name is still a plain one. Gives the new name, or '' */
function nameSoon(d) {
  const fits = () => prefs.autoname !== false && !d.named && plainName(d.name) && d.order.length && !(d.tried || '').startsWith(d.order[0]) && docs.includes(d) && !ocrBusy; if (!fits()) return Promise.resolve('');
  const job = naming.then(async () => { await chain; return fits() ? nameDoc(d, true) : ''; }).catch(e => { console.warn(e); return ''; }); naming = job; return job;
}
function langPicker() {
  let langs = prefs.langs?.length ? prefs.langs : ['eng'];
  return [el('h3', { textContent: 'Languages on the page' }), chips(LANGS, langs, v => { prefs.langs = v; savePrefs(); }, true)];
}
const langs = () => prefs.langs?.length ? prefs.langs : ['eng'];
function askOCR(ps, after) {
  const fresh = ps.filter(p => !p.text);
  sheet(el('h2', { textContent: 'Read text' }), ...langPicker(), el('p', { className: 'note', textContent: 'Choose only what is on the page: fewer languages is faster and more accurate. Handwriting is often misread.' }),
    el('div', { className: 'acts' }, fresh.length ? el('button', { className: 'do', textContent: fresh.length === ps.length ? `Read ${count(ps.length, 'page')}` : `Read ${count(fresh.length, 'new page')}`, onclick: async () => { if (await readAll(fresh, langs())) after(); } }) : null,
      fresh.length < ps.length ? el('button', { textContent: 'Read all again', onclick: async () => { if (await readAll(ps, langs())) after(); } }) : null,
      fresh.length < ps.length ? el('button', { textContent: 'Show text', onclick: after }) : null));
}
function showText(ps) {
  const all = ps.map(plain).filter(Boolean).join('\n\n'), ta = el('textarea', { value: all || 'No text was found.', 'aria-label': 'Text from the page', readOnly: true });
  sheet(el('h2', { textContent: ps.length > 1 ? `Text from ${count(ps.length, 'page')}` : 'Text on this page' }), ta, el('div', { className: 'acts' },
    el('button', { className: 'do', textContent: 'Copy text', disabled: !all, onclick: async () => { try { await navigator.clipboard.writeText(all); toast('Copied'); } catch { ta.select(); document.execCommand('copy'); toast('Copied'); } $('#sheet').close(); } }),
    el('button', { textContent: 'Read again in another language', onclick: () => { ps.forEach(p => { p.text = null; }); askOCR(ps, () => showText(ps)); } })));
}

/* ---------- saving ---------- */
const FONT = Uint8Array.from(atob('AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABlAAAAB5nbHlmFSJBJAAAAbwAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQDAAAA5AAAACRobXR4BAAAAAAAAYgAAAAMbG9jYQAMAAwAAAG0AAAACG1heHAABQAFAAABCAAAACBuYW1l8usW2gAAAdQAAABLcG9zdAABAAEAAAIgAAAAIAABAAAAAQAAsJJw3F8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAADAAEAAAADAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAAAAAACAAEAAAAAABQAAwAAAAAAFAAGAAoAAAAAAAAAAAAAAAAADAAMAAEAAAAABAAIAAADAAAxIREhBAD8AAgAAAAAAwAqAAAAAwAAAAUAFgAAAAEAAAAAAAUACwAWAAMAAQQJAAUAFgAAAFYAZQByAHMAaQBvAG4AIAAxAC4AMFZlcnNpb24gMS4wAAABAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAA'), c => c.charCodeAt(0));
const cleanName = s => (s.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Scan').slice(0, 120);
/* ---------- disclaimer ---------- */
const MAIL = 'tamil@sstechsalem.com', TERMS = [
  ['Provider', ['TRIVISTA Scan (“the app”) is a product of TRIUMPHGCSP. Credits: SSTECH SALEM COMMERCIALS PRIVATE LIMITED. Questions and requests: tamil@sstechsalem.com.']],
  ['Privacy: your files stay on your device', ['Your photos, PDFs, scanned pages, the text read from them, your saved signatures and the files you make are processed and stored in this browser, on the phone, laptop or desktop you are using. TRIVISTA Scan has no server for your files and no accounts. We do not receive, copy, see or keep them.', 'The app has no advertising, no analytics and no cookies. It remembers your settings, such as language and page size, only in this browser.', 'Your browser downloads the app, the PDF tools, the text reader and the language files from GitHub Pages, which hosts this site. Like any web host, GitHub may record visitor details such as your IP address. Your files are not part of that.', 'If you write to us by email, we receive your email address and whatever you choose to put in the message. Please do not attach private documents.']],
  ['GPS photos and location', ['Location is used only while the GPS photo camera is open, and only if you allow it. The app prints the latitude, longitude, date and time under your photo and keeps them with it on your device. It does not send them to us or to any map or address service. Your phone or browser works out the place with its own location service, which may contact its maker, such as Google or Apple, under their rules.', 'Anyone who receives the photo or report can see where and when it was taken. Share it only with people who should know.', 'The readings are only as good as your phone. Accuracy is the phone’s own estimate, and trees, buildings and indoor places make it worse. The time comes from the phone’s clock, and a phone can be set to a wrong time or a false place. GPS photos are not a land survey or a boundary measurement, and they are not certified proof. Ask the office that will receive them what it accepts, and use a licensed surveyor where the law needs one.']],
  ['Sharing, saving and backup', ['If you share a file, it goes to the app or person you choose, and their rules apply. A backup is made only when you ask. It is locked only if you give it a password, so keep it safe. If you save in a folder that your device copies to a cloud drive, that cloud will hold a copy.']],
  ['You are responsible for your copies', ['We hold no backup. Files are lost if you clear this site’s browser data, remove the browser, use a private window, or lose or reset the device. A browser may also clear them when the device is very full. Save important pages as PDF and keep your own copy. We cannot open a PDF if you forget its password.', 'Unless you turn on the app lock in Settings, anyone who can use this browser on this device can open your files. If you forget the app lock password or a backup password, nobody can open those files, and we cannot recover them; only your own recovery code can. If you use the fingerprint step, your phone keeps its secret in its own password manager, which may copy it to your phone account. A virus on the device can see what you see and type. No protection is perfect: keep your device, its software and its screen lock secure. On a shared computer, save your file and then delete it here, with any saved signature.']],
  ['Signatures and certificates', ['A signature that you draw, type or photograph is an electronic signature: a picture on the page. It is not legally certified, and some offices do not accept it. If you keep it for next time, it stays in this browser, and anyone who can open this browser can use it.', 'If you sign with a certificate file, the file and its password are used once on your device and are not stored or sent. Whether that signature is accepted depends on who issued the certificate and on the office that receives it.', 'The signature check shows whether the file was changed and what the certificate says. It does not prove who the person is or that the issuer is trusted.']],
  ['Proper use', ['Scan, change and sign only documents that you have the right to use. Use only your own signature and stamps, or those you are allowed to use. Replace text covers the old line and prints a new one on top. If you change a PDF that was digitally signed, the saved copy no longer carries that signature.']],
  ['Accuracy and no warranty', ['Automatic crop, finger removal, clean-up and text reading can make mistakes. Compare important pages with the original before you rely on them. The app is provided free of charge, “as is” and “as available”, without any warranty of accuracy, completeness, fitness for a purpose or uninterrupted operation, to the fullest extent permitted by the laws of India.']],
  ['Use at your own risk; limitation of liability', ['You are responsible for the files you make and the decisions you take with them. To the fullest extent permitted by law, the provider, its owners, employees and contributors are not liable for any direct, indirect, incidental or consequential loss or damage, including lost files, arising from use of, or inability to use, the app. Nothing here excludes liability that cannot be excluded under applicable law.']],
  ['Third-party parts and credits', ['The app uses open source parts, including Tesseract, PDF.js, pdf-lib, node-forge and open fonts. Each remains under its own licence. The full list, with licences and links, is in Settings under About.']],
  ['Intellectual property', ['Copyright © 2027 TRIUMPHGCSP. All rights reserved. The source code, design, text, name and logo of TRIVISTA Scan belong to TRIUMPHGCSP.', 'You may not copy, change, publish or reuse any part of them without written permission from tamil@sstechsalem.com. Any permitted reuse must visibly credit TRIUMPHGCSP.', 'Third-party parts belong to their owners and stay under their own licences. The documents you make with the app remain yours.']],
  ['Changes and availability', ['The provider may change, suspend or withdraw the app or these terms at any time without notice. Keep your own copies of important files.']],
  ['Governing law and courts', ['These terms are governed by the laws of India. Subject to applicable law, the courts at Salem, Tamil Nadu have exclusive jurisdiction over any dispute arising from the app.']],
  ['Contact', ['Questions, corrections and takedown requests: tamil@sstechsalem.com.']]
];
const mail = () => el('a', { href: 'mailto:' + MAIL + '?subject=TRIVISTA%20Scan', textContent: MAIL });
const para = t => { const [a, b] = t.split(MAIL); return b === undefined ? el('p', { textContent: t }) : el('p', {}, a, mail(), b); };
const showTerms = () => sheet(el('h2', { textContent: 'Disclaimer and terms of use' }), el('p', { className: 'note', textContent: 'Please read before using TRIVISTA Scan. By using the app you accept these terms.' }), el('div', { className: 'terms' }, ...TERMS.flatMap(([h, ps], i) => [el('h3', { textContent: `${i + 1}. ${h}` }), ...ps.map(para)])),
  el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Close', onclick: () => $('#sheet').close() })));

/* ---------- getting around ---------- */
let wantTab = '', opened = false, trip = false;
const go = h => { location.hash = h; };
async function route() {
  if (!opened) return; // locked
  const h = location.hash.slice(1), id = h.slice(h.indexOf('-') + 1); let v = 'home';
  if (!$('#toast button')) $('#toast').hidden = true;
  if ($('#sheet').open) $('#sheet').close();
  if (h === 'camera') v = 'cam'; if (h === 'settings') v = 'settings';
  else if (h.startsWith('doc-') && await useDoc(id)) v = 'doc';
  else if (h.startsWith('page-')) {
    if (!pages.has(id) || !doc) { const p = await Store.get('pages', id); if (p && docs.some(d => d.id === p.doc)) await useDoc(p.doc); }
    if (pages.has(id) && doc.order.includes(id)) v = 'page';
  }
  if (v !== 'cam') closeCam(); if (v !== 'page') { Editor.close(); tool = ''; }
  $$('.view').forEach(s => { s.hidden = s.id !== v; }); document.body.style.overflow = v === 'cam' || v === 'page' ? 'hidden' : '';
  if (v === 'settings') { doc = null; cur = null; Tools.settings(); scrollTo(0, 0); }
  if (v === 'home') { doc = null; cur = null; place = h === 'files' ? 'files' : h === 'favourites' ? 'fav' : 'home'; drawHome(); scrollTo(0, 0); }
  $('#mainnav').hidden = v !== 'home' && v !== 'settings'; $$('#mainnav [data-at]').forEach(b => b.setAttribute('aria-pressed', b.dataset.at === (v === 'settings' ? 'set' : place)));
  if (v === 'doc') { cur = null; drawDoc(); sortPDF(doc); nameSoon(doc); }
  if (v === 'cam') openCam();
  if (v === 'page') { Editor.close(); tool = ''; cur = pages.get(id); setTab(wantTab || tab || 'edit'); wantTab = ''; if (tool !== 'edit') showBig(); }
}
const leave = to => { if (history.length > 1 && history.state !== 'root') history.back(); else location.replace('#' + to); };
const step = n => { const i = doc.order.indexOf(cur.id) + n; if (doc.order[i]) location.replace('#page-' + doc.order[i]); };
async function takeFiles(list, m = 'page', name) {
  const isPDF = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''), fs = [...list].filter(f => isPDF(f) || !f.type || f.type.startsWith('image/')); if (!fs.length) { if (list.length) toast('Choose photos or PDF files.'); return; }
  const one = fs.length === 1 && isPDF(fs[0]) && fs[0].name.replace(/\.pdf$/i, '');
  if (!doc) { const d = await newDoc(name || one); await useDoc(d.id); }
  const d = doc; if (m === 'site' && !d.order.length && !d.site) { d.site = { ...Site.set }; d.named = true; await saveDoc(d); } if (location.hash !== '#doc-' + d.id) go('doc-' + d.id); navigator.storage?.persist?.();
  for (let i = 0; i < fs.length;) { if (isPDF(fs[i])) { await addPDF(fs[i++], d).catch(failed); continue; } const g = []; while (i < fs.length && !isPDF(fs[i])) g.push(fs[i++]); await addPhotos(g, { mode: m, d, whole: !!d.site }); if (d.site) toast('Photos from your files have no place and time printed, because this app did not take them.', null, null, 9000); }
  nameSoon(d);
  if (!d.order.length) { docs = docs.filter(x => x !== d); await Store.del('docs', d.id); if (doc === d) go(''); }
  return d;
}
/* telling others about the app, and putting its icon on the phone. WhatsApp makes the picture card by itself from the link */
const LINK = 'https://triumphgcsp.github.io/TRIVISTAscan/', TELL = 'TRIVISTA Scan: free document scanner and PDF editor. Tap to open: ' + LINK;
function tell() {
  const b = (t, f, o) => el('button', { textContent: t, onclick: f, ...o }), pass = d => navigator.share(d).catch(e => { if (e.name !== 'AbortError') toast('This device could not share it. Copy the link instead.'); });
  sheet(el('h2', { textContent: 'Share this app' }), el('p', { textContent: 'The link shows the app picture in the chat. People tap it and the app opens.' }), el('div', { className: 'acts' },
    b('Send on WhatsApp', () => { trip = true; window.open('https://wa.me/?text=' + encodeURIComponent(TELL), '_blank', 'noopener'); }, { className: 'do' }),
    navigator.share ? b('Other apps', () => { trip = true; pass({ title: 'TRIVISTA Scan', text: 'Free document scanner and PDF editor', url: LINK }); }) : null,
    b('Copy link', async () => { try { await navigator.clipboard.writeText(LINK); toast('Link copied'); } catch { toast(LINK, null, null, 15000); } }),
    b('Poster with QR code', async () => { const r = await fetch('poster.jpg'); if (!r.ok) throw new Error('the poster could not load. Check your internet connection.'); Tools.offer(await r.blob(), 'TRIVISTA Scan poster.jpg'); })));
}
let asked = null; const placed = matchMedia('(display-mode: standalone)').matches || navigator.standalone; if (placed) $('#install').hidden = true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); asked = e; }); addEventListener('appinstalled', () => { $('#install').hidden = true; asked = null; toast('The TRIVISTA Scan icon is on your phone.'); });
async function install() {
  if (asked) { const a = asked; asked = null; a.prompt(); await a.userChoice; return; }
  const apple = /iphone|ipad/i.test(navigator.userAgent), steps = apple ? ['Open this page in Safari.', 'Tap the Share button, the square with an arrow.', 'Tap Add to Home Screen, then Add.'] : ['Tap the three dots at the top right of Chrome.', 'Tap Add to Home screen, or Install app.', 'Tap Install or Add.'];
  sheet(el('h2', { textContent: 'Add the icon to your phone' }), el('ol', { className: 'tips' }, ...steps.map(t => el('li', { textContent: t }))), el('p', { className: 'note', textContent: 'The icon then opens the app like any other app.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Close', onclick: () => $('#sheet').close() })));
}
const acts = {
  tell, install,
  privacy: showTerms,
  home: () => go(''), files: () => go('files'), fav: () => go('favourites'), settings: () => go('settings'), add: () => sheet(el('h2', { textContent: 'Add pages' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Scan with camera', onclick: () => { $('#sheet').close(); go('camera'); } }), el('button', { textContent: 'Photos or PDF files', onclick: () => { $('#sheet').close(); $('#files').click(); } }))),
  'd-edit': () => openTab('edit'), 'd-sign': () => openTab('sign'), 'd-more': () => Tools.more(), 'p-save': () => need(1) && Tools.save(chosen()), scan: () => { navigator.storage?.persist?.(); go('camera'); }, import: () => $('#files').click(),
  sample: async () => takeFiles([new File([await (await fetch('sample.jpg')).blob()], 'sample.jpg', { type: 'image/jpeg' })]),
  sitemsg: () => { if (Site.state === 'off') return Site.denied(() => Site.start(geoPanel)); const last = docs.filter(d => d.site?.msg && d !== doc).sort((a, b) => b.updated - a.updated)[0]; Site.edit(last?.site.msg); },
  report: () => Site.report(doc.order.map(i => pages.get(i)).filter(Boolean), () => { $('#sheet').close(); picking = true; picked.clear(); drawDoc(); toast('Tap the photos you want, then tap Report.', null, null, 5000); }),
  'p-report': () => need(1) && Site.report(chosen()), 'p-msg': () => { if (!need(1)) return; const ps = gpsOf(chosen()); ps.length ? Site.reword(ps) : toast('Choose GPS photos.'); },
  pick: () => { picking = !picking; moving = false; picked.clear(); drawDoc(); },
  ocr: () => { const ps = doc.order.map(i => pages.get(i)); askOCR(ps, () => showText(ps)); }, export: () => Tools.save(cur && !$('#page').hidden ? doc.order.map(i => pages.get(i)) : null),
  'p-all': () => { const all = picked.size === doc.order.length; picked = new Set(all ? [] : doc.order); drawDoc(); },
  'p-move': () => { if (!need(1)) return; if (picked.size === doc.order.length) return toast('All pages are selected, so there is nowhere to move them.'); moving = true; info(); scrollTo({ top: 0 }); toast('Tap a page to put them before it', 'To the end', async () => { if (!moving) return; moving = false; doc.order = [...doc.order.filter(i => !picked.has(i)), ...doc.order.filter(i => picked.has(i))]; await saveDoc(doc); drawDoc(); }, 30000); },
  'p-turn': () => need(1) && chosen().forEach(turnPage),
  'p-look': () => need(1) && sheet(el('h2', { textContent: 'Look for ' + count(picked.size, 'page') }), chips(LOOKS, [], v => { $('#sheet').close(); return relook(chosen(), { filter: v }); })),
  whiten: () => { $('#photos').hidden = true; return relook(grey()); }, asis: () => { doc.asis = true; $('#photos').hidden = true; return Store.put('docs', doc); },
  refit: () => { $('#refit').hidden = true; return fitAgain(doc.order.map(i => pages.get(i)), true); }, 'p-fit': () => need(1) && fitAgain(chosen()),
  'p-split': () => need(1) && splitPages(chosen()),
  'p-join': () => { if (picked.size < 2 || picked.size > 4) return toast('Select 2 to 4 pages, such as the front and back of a card.'); joinPages(chosen()).catch(failed); },
  'p-delete': () => { if (!need(1)) return; const ids = [...picked]; picked.clear(); picking = false; remove(ids); },
  camclose: () => { if (doc && doc.order.length + taken.length) location.replace('#doc-' + doc.id); else leave(''); },
  auto: () => setAuto(!auto), shoot, torch: () => { const t = stream?.getVideoTracks()[0], b = $('#torch'), on = b.ariaPressed !== 'true'; t?.applyConstraints({ advanced: [{ torch: on }] }).then(() => { b.ariaPressed = on; }).catch(() => toast('The light is not available.')); },
  pageback: () => location.replace('#doc-' + doc.id), prev: () => step(-1), next: () => step(1),
  't-edit': () => setTab('edit'), 't-sign': () => setTab('sign'), 't-adjust': () => setTab('adjust'), 't-more': () => setTab('more'),
  't-text': () => { const p = cur; p.text ? showText([p]) : askOCR([p], () => showText([p])); },
  't-delete': () => { const p = cur; location.replace('#doc-' + doc.id); remove([p.id]); }
};
const openTab = t => { if (!doc.order.length) return; wantTab = t; go('page-' + (picking && picked.size ? doc.order.find(i => picked.has(i)) : doc.order[0])); };
document.addEventListener('click', e => { const b = e.target.closest('[data-do],[data-mode],[data-tool]'); if (!b) return; if (b.dataset.mode) return setMode(b.dataset.mode); if (b.dataset.tool) return Promise.resolve(Tools.start(b.dataset.tool)).catch(failed); Promise.resolve().then(acts[b.dataset.do]).catch(failed); });
$('#files').onchange = e => { const l = [...e.target.files]; e.target.value = ''; takeFiles(l).catch(failed); };
$('#snap').onchange = e => { const l = [...e.target.files]; e.target.value = ''; takeFiles(l, mode).catch(failed); };
$('#docname').onchange = e => { doc.name = e.target.value.trim() || doc.name; e.target.value = doc.name; doc.named = true; doc.auto = false; saveDoc(doc); };
$('#docname').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
let findTimer; $('#find').oninput = () => { clearTimeout(findTimer); findTimer = setTimeout(drawHome, 200); };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); takeFiles(e.dataTransfer.files).catch(failed); });
addEventListener('keydown', e => { if ($('#page').hidden || tool || $('#sheet').open) return; if (e.target.closest('input,textarea')) return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && location.hash === '#camera' && stream && stream.getVideoTracks()[0].readyState === 'ended') { closeCam(); openCam(true); } });
addEventListener('hashchange', () => route().catch(failed));

window.App = { gps, onTrip: () => { trip = true; }, svg, lockNow: () => location.reload(), redoSheet, nameDoc, nameSoon, fitAgain, $, $$, el, sheet, toast, chips, size, count, clamp, uid, prefs, savePrefs, Store, queue, work, failed, info, ask, savePage, saveDoc, face, flat, plain, parasOf, ready, readAll, langPicker, langs, askOCR, showText, cleanName, FONT, newDoc, useDoc, takeFiles, copyInto, drawHome, drawDoc, docMenu, showTerms, mail, go, render, chosen, showBig, folders,
  get doc() { return doc; }, get docs() { return docs; }, set docs(v) { docs = v; }, get pages() { return pages; }, get cur() { return cur; }, get picking() { return picking && picked.size > 0; }, openTab, LANGS, getReader, idle: () => chain, named: () => naming, readTop, titleOf,
  ranges(text, n) { const out = []; for (const t of text.split(/[,;]+/).map(x => x.trim()).filter(Boolean)) { const m = t.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/); if (!m) return null; const a = +m[1], b = +(m[2] || m[1]); if (a < 1 || b < a || b > n) return null; out.push([...Array(b - a + 1)].map((_, i) => a + i)); } return out.length ? out : null; } };

/* ---------- the app lock ---------- */
async function openLock() {
  const lock = await Store.lock(); if (!lock) return;
  let reset = false; const box = $('#lock'), pw = $('#lockpw'), say = $('#locksay'), rest = [...document.body.children].filter(e => e !== box && e.id !== 'toast' && e.tagName !== 'SCRIPT' && e.tagName !== 'DIALOG'); rest.forEach(e => { e.inert = true; }); box.hidden = false; pw.focus();
  await new Promise(done => {
    const b = $('#lockform button'), tries = () => { try { return JSON.parse(localStorage.trivistaTries) || {}; } catch { return {}; } }, note = v => { try { v ? localStorage.trivistaTries = JSON.stringify(v) : localStorage.removeItem('trivistaTries'); } catch {} };
    const hold = () => { const s = Math.ceil(((tries().until || 0) - Date.now()) / 1000); b.disabled = s > 0; if (s > 0) { say.textContent = `Too many wrong tries. Wait ${s > 90 ? Math.ceil(s / 60) + ' minutes' : s + ' seconds'}.`; setTimeout(hold, 1000); } else if (/^Too many/.test(say.textContent)) say.textContent = ''; return s > 0; };
    const attempt = async f => { if (hold()) return; b.disabled = true; say.textContent = 'Opening…'; const ok = await f(); pw.value = ''; b.disabled = false; if (ok === true) { note(); say.textContent = ''; done(); return true; } if (ok === 'finger') { say.textContent = 'The fingerprint step was not completed. Try again.'; return; } const n = (tries().n || 0) + 1; note({ n, until: n < 5 ? 0 : Date.now() + Math.min(900, 30 * 2 ** (n - 5)) * 1000 }); say.textContent = 'That is not right.'; hold(); pw.focus(); };
    hold(); $('#lockform').onsubmit = e => { e.preventDefault(); attempt(() => Safe.unlock(lock, pw.value)); };
    $('#lockforgot').onclick = () => sheet(el('h2', { textContent: 'Forgot the password?' }), el('p', { textContent: 'Nobody can open these files without the password, not even us. That is what keeps them safe. If you have a backup, erase this copy and bring the backup back from Settings.' }), el('div', { className: 'acts' }, lock.rec ? el('button', { className: 'do', textContent: 'Use my recovery code', onclick: async () => { const c = await ask('Recovery code', 'The 25 letters and numbers on your paper'); if (c) attempt(async () => reset = await Safe.useCode(lock, c)); } }) : null, el('button', { className: 'do', textContent: 'Try again', onclick: () => $('#sheet').close() }), el('button', { className: 'warn', textContent: 'Erase all files', onclick: () => sheet(el('h2', { textContent: 'Erase everything?' }), el('p', { textContent: 'All scans, PDFs and saved signatures in this app on this device will be deleted for good.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Keep my files', onclick: () => $('#sheet').close() }), el('button', { className: 'warn', textContent: 'Yes, erase all', onclick: async () => { await Store.erase(); location.reload(); } }))) })));
  });
  if (lock.todo) { say.textContent = 'Finishing…'; await Store.convert(lock.todo === 'on', (i, n) => { say.textContent = `Finishing ${i} of ${n}`; }); if (lock.todo === 'on') { delete lock.todo; await Store.setLock(lock); } else { await Store.setLock(null); Safe.forget(); } }
  box.hidden = true; rest.forEach(e => { e.inert = false; }); if (reset) setTimeout(() => Tools.lockSheet('reset'), 400);
}
/* leaving the app covers the screen, so the list of recent apps shows no document, and locks it after the chosen time */
trip = false; let away = 0; // a trip: choosing a file or sharing one, which also leaves the app for a moment
const pressed = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') trip = true; return pressed.call(this); }; document.addEventListener('click', e => { if (e.target.type === 'file') trip = true; });
const leaving = () => { if (Safe.on) { away ||= Date.now(); $('#cover').hidden = false; } }, back = () => { if (document.hidden) return; if (Safe.on && away && Date.now() - away > Math.max(trip ? 300000 : 3000, (prefs.lockAfter ?? 5) * 60000) && !waiting && !ocrBusy) return location.reload(); away = 0; trip = false; $('#cover').hidden = true; };
document.addEventListener('visibilitychange', () => document.hidden ? leaving() : back()); addEventListener('pagehide', leaving); addEventListener('pageshow', back);

(async () => {
  Tools.theme();
  try { await Store.open(); } catch { $('#empty').hidden = false; return toast('This browser is not letting the site keep scans. Turn off private browsing and open it again.', null, null, 60000); }
  await openLock(); opened = true; docs = await Store.all('docs');
  if (location.hash === '#camera') history.replaceState(null, '', '#');
  await route();
  // clear out anything left from deleted pages
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const sound = async s => (await Store.all(s)).length === (await Store.keys(s)).length; if (!await sound('docs') || !await sound('pages')) return toast('Some stored files could not be read. Nothing was deleted. Bring back a backup if something is missing.', null, null, 15000); // never clear out on a partial view
  const live = new Set(docs.flatMap(d => d.order)); for (const k of await Store.keys('pages')) if (!live.has(k)) await Store.dropPage(k);
  const used = new Set((await Store.all('pages')).map(p => (p.src || p.was)?.id).filter(Boolean)); for (const k of await Store.keys('blobs')) if (String(k).startsWith('pdf:') && !used.has(String(k).slice(4))) await Store.del('blobs', k);
})();
}
