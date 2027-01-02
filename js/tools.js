/* Saving, PDF tools, watermark, page numbers, settings and backup. */
'use strict';
const Tools = (() => {
  const A = () => window.App, shut = () => A().$('#sheet').close(), VERSION = '4.4';
  const btn = (t, f, o) => A().el('button', { textContent: t, onclick: f, ...o }), h3 = t => A().el('h3', { textContent: t }), p = (t, c = '') => A().el('p', { textContent: t, className: c }), acts = (...k) => A().el('div', { className: 'acts' }, ...k), h2 = t => A().el('h2', { textContent: t });
  const field = (ph, o) => A().el('input', { className: 'field', placeholder: ph, 'aria-label': ph, ...o }), check = (t, on, f) => A().el('label', { className: 'check' }, A().el('input', { type: 'checkbox', checked: on, onchange() { f(this.checked); } }), t);
  const slide = (t, min, max, v, f) => A().el('label', { className: 'slide' }, t, A().el('input', { type: 'range', min, max, value: v, oninput() { f(+this.value); } }));
  const SIZES = [['fit', 'Same as page'], ['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal']];
  const LEVELS = [['small', 'Small'], ['balanced', 'Balanced'], ['high', 'High quality'], ['original', 'Original'], ['custom', 'Choose']];
  const ABOUT = { small: 'About 110 dots per inch on A4. Good for sending, fine print may be soft.', balanced: 'About 150 dots per inch on A4. Good for reading and forms.', high: 'About 200 dots per inch on A4. Good for printing.', original: 'Every page as it was scanned or opened. The largest file.' };
  const limitOf = o => ({ small: [1300, 0.5], balanced: [1750, 0.62], high: [2340, 0.76], original: null, custom: [Math.round((o.dpi || 150) * 11.69), (o.q || 65) / 100] })[o.quality];
  const docPages = () => A().doc.order.map(i => A().pages.get(i)).filter(Boolean);

  /* ---------- watermark and page numbers: off until someone turns them on ---------- */
  const SPOTS = [['diag', 'Across the page'], ['mid', 'Middle'], ['tl', 'Top left'], ['t', 'Top'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['b', 'Bottom'], ['br', 'Bottom right']];
  const within = (range, i, n) => { if (!range) return true; const r = A().ranges(range, 1e6); return !r || r.flat().includes(i + 1); };
  function put(it, pos, w, h) {
    const S = Math.max(w, h), m = 0.03 * S; let bw = it.w * S, bh = it.h * S; const room = pos === 'diag' ? Math.hypot(w, h) * 0.86 : w - 2 * m, k = Math.min(1, room / bw); if (k < 1) { it.w *= k; it.h *= k; if (it.size) it.size *= k; bw *= k; bh *= k; }
    it.x = /l$/.test(pos) ? (m + bw / 2) / w : pos === 'tr' || pos === 'br' ? 1 - (m + bw / 2) / w : 0.5; it.y = /^t/.test(pos) ? (m + bh / 2) / h : /^b/.test(pos) ? 1 - (m + bh / 2) / h : 0.5; it.rot = pos === 'diag' ? -Math.atan2(h, w) * 180 / Math.PI : 0; return it;
  }
  function marksFor(d, i, n, w, h) {
    const out = [], m = d.marks || {}, a = m.water, b = m.num;
    if (a && within(a.range, i, n)) out.push(put(a.blob ? { type: 'image', blob: a.blob, w: a.size * 4, h: a.size * 4 * a.ratio, alpha: a.alpha, water: true } : Items.measure({ type: 'text', text: a.text, size: a.size, font: a.font, bold: a.font === 'sans' || a.font === 'serif', color: a.color, alpha: a.alpha, water: true }), a.pos, w, h));
    if (b && within(b.range, i, n)) { const v = i + b.start, text = { n: `${v}`, page: `Page ${v}`, of: `Page ${v} of ${n + b.start - 1}`, dash: `- ${v} -` }[b.style]; out.push(put(Items.measure({ type: 'text', text, size: 0.0135, font: 'sans', color: '#14203a', water: true }), b.pos, w, h)); }
    return out;
  }
  const withMarks = (d, pg) => [...(pg.items || []), ...marksFor(d, d.order.indexOf(pg.id), d.order.length, pg.w, pg.h)];
  async function preview(cv, d, marks) {
    const pg = A().cur || docPages()[0]; if (!pg?.thumb) return; const b = await createImageBitmap(pg.face || pg.thumb), its = marksFor({ marks }, d.order.indexOf(pg.id), d.order.length, pg.w, pg.h); await Items.load(its); const k = Math.min(2, 520 / Math.max(b.width, b.height)); cv.width = b.width * k; cv.height = b.height * k; const x = cv.getContext('2d'); x.drawImage(b, 0, 0, cv.width, cv.height); its.forEach(i => Items.draw(x, i, cv.width, cv.height)); b.close();
  }
  const pagesPart = o => { const f = field('Such as 1-3, 6', { value: o.range || '', oninput() { o.range = f.value.trim(); } }); f.hidden = !o.range; return [h3('Pages'), A().chips([['all', 'All pages'], ['some', 'Only some']], [o.range ? 'some' : 'all'], v => { f.hidden = v === 'all'; if (v === 'all') { o.range = f.value = ''; } else f.focus(); }), f]; };
  const okRange = o => { const n = A().doc.order.length; if (!o.range || A().ranges(o.range, n)) return true; A().toast(`Type page numbers from 1 to ${n}, such as 1-3, 6.`); return false; };
  const keepMarks = async (k, v) => { const d = A().doc; d.marks = { ...d.marks, [k]: v }; await A().saveDoc(d); shut(); A().info(); A().toast(v ? 'It will be printed on the files you save.' : 'Removed'); };
  function watermark() {
    const { el, doc, chips, toast } = A(), old = doc.marks?.water, o = { text: '', size: 0.06, alpha: 0.18, color: '#c8101c', font: 'sans', pos: 'diag', range: '', ...old }, cv = el('canvas', { className: 'preview' }), show = () => preview(cv, doc, { water: o.blob || o.text ? o : null }).catch(A().failed);
    const t = field('Watermark words', { value: o.text, maxLength: 60, oninput() { o.text = t.value; o.blob = null; show(); } }), file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { try { const b = await createImageBitmap(file.files[0]), k = Math.min(1, 1200 / Math.max(b.width, b.height)), c = el('canvas', { width: b.width * k, height: b.height * k }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); o.ratio = b.height / b.width; o.blob = await new Promise(r => c.toBlob(r, 'image/png')); show(); } catch { toast('That picture could not be opened.'); } } });
    const ink = el('div', { className: 'chips dots' }); ['#c8101c', '#14203a', '#1546b8', '#6b6b6b'].forEach(v => ink.append(el('button', { 'aria-label': 'Colour ' + v, style: `--dot:${v}`, 'aria-pressed': v === o.color, onclick() { o.color = v; ink.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === this)); show(); } })));
    A().sheet(h2('Watermark'), p('Off unless you add one here. Nothing is ever added by the app on its own.', 'note'), cv, t, btn('Use a logo instead', () => file.click(), { className: 'plain' }), file, h3('Place'), chips(SPOTS, [o.pos], v => { o.pos = v; show(); }), slide('Size', 15, 130, o.size * 1000, v => { o.size = v / 1000; show(); }), slide('Strength', 5, 100, o.alpha * 100, v => { o.alpha = v / 100; show(); }), h3('Letters'), chips([['sans', 'Plain'], ['serif', 'Book'], ['mono', 'Typewriter'], ['dance', 'Handwriting']], [o.font], v => { o.font = v; show(); }), ink, ...pagesPart(o),
      acts(btn('Use this watermark', () => { if (!o.blob && !o.text.trim()) return toast('Type the words or choose a logo.'); if (okRange(o)) keepMarks('water', { ...o }); }, { className: 'do' }), old ? btn('Remove watermark', () => keepMarks('water', null)) : null)); show();
  }
  function numbers() {
    const { el, doc, chips } = A(), old = doc.marks?.num, o = { style: 'n', pos: 'b', start: 1, range: '', ...old }, cv = el('canvas', { className: 'preview' }), show = () => preview(cv, doc, { num: o }).catch(A().failed), s = field('Start from', { type: 'number', min: 0, value: o.start, oninput() { o.start = Math.max(0, parseInt(s.value, 10) || 0); show(); } });
    A().sheet(h2('Page numbers'), cv, chips([['n', '1'], ['page', 'Page 1'], ['of', `Page 1 of ${doc.order.length}`], ['dash', '- 1 -']], [o.style], v => { o.style = v; show(); }), h3('Place'), chips(SPOTS.slice(2), [o.pos], v => { o.pos = v; show(); }), h3('First number'), s, ...pagesPart(o), acts(btn('Use page numbers', () => okRange(o) && keepMarks('num', { ...o }), { className: 'do' }), old ? btn('Remove page numbers', () => keepMarks('num', null)) : null)); show();
  }

  /* ---------- making files ---------- */
  const covered = its => its.some(i => i.type === 'cover');
  const overs = async its => Promise.all(its.map(async it => ({ key: await Items.keyOf(it), picture: (W, H) => Items.picture(it, Math.max(W, H)), place: (pic, ...a) => Items.place(it, pic, ...a), multiply: it.type === 'mark' && it.kind === 'highlight' })));
  /* the page as one picture, with everything printed into it */
  async function flatten(pg, its, limit) {
    let c; const { el, Store } = A(); if (pg.src) c = await Pdf.raster(pg, limit ? limit[0] : 2600); else { const b = await createImageBitmap(await Store.get('blobs', pg.id + ':p')), k = limit ? Math.min(1, limit[0] / Math.max(b.width, b.height)) : 1; c = el('canvas', { width: Math.round(b.width * k), height: Math.round(b.height * k) }); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, c.width, c.height); b.close(); }
    await Items.load(its); const x = c.getContext('2d'); its.forEach(i => Items.draw(x, i, c.width, c.height)); const r = { blob: await Pdf.jpg(c, limit ? limit[1] : 0.9), iw: c.width, ih: c.height }; c.width = 0; return r;
  }
  async function plainImage(pg, limit) { const blob = await A().Store.get('blobs', pg.id + ':p'); if (!limit || (limit[0] >= Math.max(pg.w, pg.h) && limit[1] > 0.8)) return { blob, iw: pg.w, ih: pg.h }; const r = await A().work('shrink', { blob, side: limit[0], quality: limit[1] }); return r.blob.size < blob.size ? { blob: r.blob, iw: r.w, ih: r.h } : { blob, iw: pg.w, ih: pg.h }; }
  async function makePDF(ps, o, tick = () => {}) {
    const d = A().doc, limit = limitOf(o), plan = ps.map(pg => { const its = withMarks(d, pg); return { pg, its, flat: covered(its), vector: pg.src && !covered(its) }; });
    const lines = q => { const t = q.pg.text, seen = t && (q.vector ? !t.own && o.search : t.own || o.search) ? Items.visible(t.lines, q.its, q.pg.w, q.pg.h) : []; return [...seen, ...Items.textLines(q.its, q.pg.w, q.pg.h)]; };
    const scanPage = async q => { const base = { w: q.pg.w, h: q.pg.h, lines: lines(q) }; if (q.flat) return { ...base, ...await flatten(q.pg, q.its, limit) }; const over = await overs(q.its); if (q.pg.filter === 'bw' && limit && self.CompressionStream) { const r = await A().work('bits', { blob: await A().Store.get('blobs', q.pg.id + ':p'), side: Math.max(1750, limit[0]) }); return { ...base, over, bits: r.bits, iw: r.w, ih: r.h }; } return { ...base, over, ...await plainImage(q.pg, limit) }; };
    const scans = plan.filter(q => !q.vector), FONT = A().FONT; let done = 0;
    if (!plan.some(q => q.vector) && !o.cert) return Files.pdf({ count: ps.length, title: o.name, size: o.size, password: o.password, font: FONT, onPage: tick, getPage: i => scanPage(plan[i]) });
    const sub = scans.length ? await Files.pdf({ count: scans.length, title: o.name, size: o.size, font: FONT, onPage: () => tick(++done), getPage: i => scanPage(scans[i]) }) : null; let k = 0;
    const parts = []; for (const q of plan) parts.push(q.vector ? { src: q.pg.src, turns: q.pg.turns % 4, over: await overs(q.its), lines: lines(q) } : { scan: k++ });
    return Pdf.assemble({ parts, scans: sub, title: o.name, size: o.size, limit: o.quality === 'original' ? null : limit, password: o.password, cert: o.cert, onPage: i => tick(Math.max(done, i)) });
  }
  const picture = async (pg, o) => { const its = withMarks(A().doc, pg), limit = limitOf(o); return its.length || pg.src ? (await flatten(pg, its, limit || (pg.src ? [3000, 0.92] : null))).blob : (await plainImage(pg, limit)).blob; };
  /* a progress sheet around one piece of work; closing it stops the work */
  async function during(title, n, fn) {
    const label = A().el('p', { role: 'status', textContent: 'Starting' }), bar = A().el('progress', { max: n, value: 0 }); let stop = false; A().sheet(h2(title), label, bar).onclose = () => { stop = true; };
    try { const r = await fn((i, all) => { if (stop) throw new Error('stopped'); if (all) bar.max = all; bar.value = i; label.textContent = `${all ? 'Part' : 'Page'} ${i} of ${all || n}`; }); return stop ? null : r; } catch (e) { if (!stop) { shut(); A().failed(e); } return null; }
  }
  const TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', txt: 'text/plain', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', trivista: 'application/octet-stream' };
  /* Android, iPhone and Windows open their own list of apps with the file attached: a web page cannot pick the app itself.
     Where the browser cannot hand over this kind of file, it is saved first and the chosen place is opened */
  function offer(blob, filename, ...extra) { send(blob, filename, null, ...extra); }
  function send(blob, filename, parts, ...extra) {
    const { el, size, toast } = A(), f = new File([blob], filename, { type: TYPES[filename.split('.').pop()] }), files = parts || [f]; let can = false; try { can = !!navigator.canShare?.({ files }); } catch { /* sharing is not offered */ }
    const keep = () => { const u = URL.createObjectURL(f), a = el('a', { href: u, download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 120000); };
    const pass = async () => { A().onTrip(); try { await navigator.share({ files, title: filename }); } catch (e) { if (e.name !== 'AbortError') { keep(); toast('This device could not share the file, so it was saved. Share it from Downloads.', null, null, 9000); } } };
    const to = { WhatsApp: 'https://wa.me/', Email: 'mailto:?subject=' + encodeURIComponent(filename), 'Google Drive': 'https://drive.google.com/drive/my-drive' }, pic = { WhatsApp: 'M4 20l1.3-4A8 8 0 1 1 8.3 18.9zM9 9c0 3.5 2.5 6 6 6', Email: 'M3 6h18v12H3zM3 7l9 7 9-7', 'Google Drive': 'M9 4h6l6 10.5-3 5H6l-3-5zM9 4l6 10.5M15 4L9 14.5M3 14.5h18', 'More apps': 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8' };
    const apps = el('div', { className: 'share' }, ...Object.keys(pic).filter(n => can || to[n]).map(n => el('button', { onclick: () => { if (can) return pass(); keep(); window.open(to[n], '_blank', 'noopener'); toast('The file was saved in your Downloads. Attach it there.', null, null, 9000); } }, A().svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, A().svg('path', { d: pic[n] })), n)));
    A().sheet(h2('Your file is ready'), p(`${filename}, ${size(blob.size)}`), ...extra, acts(btn('Save to this device', () => { keep(); toast('Saved. Look in your Downloads.', null, null, 3500); }, { className: 'do' })),
      h3('Share'), apps, p(can ? 'Your device shows its list of apps with the file attached. Choose the app there.' : 'This browser cannot attach this kind of file by itself. It is saved first, then you attach it.', 'note'), acts(btn('Close', shut)));
  }
  /* makes the PDF with the usual settings and goes straight to sharing */
  const share = () => { const { prefs, doc, cleanName } = A(), ps = docPages(); if (ps.length) return A().nameSoon(doc).then(() => build(ps, { ...prefs.out, kind: 'pdf', name: cleanName(doc.name) })); };
  function qualityPart(o, set) {
    const note = p('', 'note'), own = A().el('div', { className: 'stack' }), num = p('', 'note'), say = () => { num.textContent = `${o.dpi || 150} dots per inch, picture quality ${o.q || 65} of 100`; };
    own.append(num, slide('Detail', 72, 300, o.dpi || 150, v => { o.dpi = v; say(); }), slide('Quality', 30, 95, o.q || 65, v => { o.q = v; say(); })); say(); const show = () => { note.textContent = ABOUT[o.quality] || ''; note.hidden = own.hidden ? false : true; own.hidden = o.quality !== 'custom'; note.hidden = !own.hidden; }; show();
    return [h3('Quality and file size'), A().chips(LEVELS, [o.quality], v => { o.quality = v; show(); set?.(); }), note, own];
  }
  /* kept only while the file is made: the certificate and its password are never stored */
  function certPart(o) {
    const { el } = A(), box = el('div', { className: 'stack' }), file = el('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12', 'aria-label': 'Certificate file' }), pw = field('Certificate password', { type: 'password', autocomplete: 'off' }), why = field('Reason, if you like', { maxLength: 80 }), where = field('Place, if you like', { maxLength: 60 }); let show = true;
    box.hidden = true; box.append(p('Choose your own .p12 or .pfx file. It is used once on this device and is not kept. A certificate on a USB token cannot be used in a browser.', 'note'), file, pw, why, where, check('Show a signature box at the bottom left of the last page', true, v => { show = v; }));
    return { nodes: [check('Sign with a certificate (digital signature)', false, v => { box.hidden = !v; }), box], on: () => !box.hidden, read: async () => { if (!file.files[0]) throw new Error('choose your certificate file first'); return { ...await Pdf.readCert(file.files[0], pw.value), reason: why.value.trim(), place: where.value.trim(), show }; } };
  }
  function save(ps, more) {
    const { el, doc, prefs, count, chips, toast } = A(); ps = ps || (A().picking ? A().chosen() : docPages()); if (!ps.length) return;
    const o = { ...prefs.out, ...more }, set = (k, v) => { o[k] = v; const { password, name, ...rest } = o; prefs.out = { ...rest }; A().savePrefs(); show(); }, name = field('File name', { value: doc.name, maxLength: 120 }), pw = field('Leave empty for none', { type: 'password', autocomplete: 'new-password', 'aria-label': 'PDF password' }), cert = certPart(o), stack = (...k) => el('div', { className: 'stack' }, ...k);
    const qual = stack(...qualityPart(o, () => set('quality', o.quality))), search = check('Make the text searchable and selectable', o.search, v => set('search', v)), lang = stack(...A().langPicker()), m = doc.marks || {}, marks = [m.water && 'a watermark', m.num && 'page numbers'].filter(Boolean).join(' and ');
    const extra = el('details', {}, el('summary', { textContent: 'Paper size, password, certificate' }), stack(h3('Paper size'), chips(SIZES, [o.size], v => set('size', v)), h3('Password to open the file'), pw, ...cert.nodes));
    const show = () => { extra.hidden = search.hidden = o.kind !== 'pdf'; qual.hidden = o.kind === 'docx' || o.kind === 'txt'; lang.hidden = !(o.kind === 'docx' || o.kind === 'txt' || (o.kind === 'pdf' && o.search)) || ps.every(x => x.text); };
    if (more?.open) extra.open = true;
    A().sheet(h2(`Save ${count(ps.length, 'page')}`), name, chips([['pdf', 'PDF'], ['jpg', 'Photos'], ['docx', 'Word'], ['txt', 'Text']], [o.kind], v => set('kind', v)), search, lang, qual, extra, marks ? p(`This file will have ${marks}, as you set.`, 'note') : null,
      acts(btn('Make file', async () => { const nm = name.value.trim(); let c = null; try { if (o.kind === 'pdf' && cert.on()) { c = await cert.read(); if (c.expired) return toast(`This certificate was valid from ${day(c.from)} to ${day(c.to)}, so it cannot sign today.`, null, null, 9000); } } catch (e) { return toast(e.message[0].toUpperCase() + e.message.slice(1)); } if (nm && nm !== doc.name && ps.length === doc.order.length) { doc.name = nm; doc.named = true; doc.auto = false; A().saveDoc(doc); A().$('#docname').value = nm; } A().savePrefs(); build(ps, { ...o, password: pw.value, cert: c, name: A().cleanName(nm || doc.name) }); }, { className: 'do' })));
    show(); if (more?.open === 'password') pw.focus();
    const first = doc.name; A().nameSoon(doc).then(n => { if (n && name.isConnected && name.value === first) name.value = n; });
  }
  const day = d => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  async function build(ps, o) {
    await A().ready(ps);
    if (o.kind === 'docx' || o.kind === 'txt' || (o.kind === 'pdf' && o.search)) { const fresh = ps.filter(x => !x.text); if (fresh.length && !await A().readAll(fresh, A().langs())) return; }
    let ext = o.kind; const parts = []; const file = await during('Making your file', ps.length, async tick => {
      if (o.kind === 'pdf') return makePDF(ps, o, tick); if (o.kind === 'txt') return new Blob(['\ufeff' + ps.map(A().plain).join('\n\n')], { type: 'text/plain' }); if (o.kind === 'docx') return Files.word(ps.map(x => A().parasOf(x).map(a => a.join(' '))));
      if (ps.length === 1) return picture(ps[0], o); ext = 'zip'; const pad = String(ps.length).length; return Files.zip(ps.length, async i => { tick(i + 1); const name = `${o.name} ${String(i + 1).padStart(pad, '0')}.jpg`, data = await picture(ps[i], o); parts.push(new File([data], name, { type: 'image/jpeg' })); return { name, data }; }); });
    if (file) send(file, `${o.name}.${ext}`, parts.length ? parts : null, ...(o.cert ? [p(`Signed with the certificate of ${o.cert.name}. ${o.cert.self ? 'This certificate was made by its owner, so other PDF apps will show it as not trusted.' : 'Other PDF apps decide for themselves whether they trust its issuer.'}`, 'note')] : []));
  }

  /* ---------- split and compress ---------- */
  function split() {
    const { el, chips, toast, doc } = A(), n = doc.order.length; let how = 'each'; if (n < 2) return toast('This file has only one page.');
    const every = field('Pages in each file', { type: 'number', min: 1, max: n, value: 2, hidden: true }), some = field('Such as 1-3, 4-8', { hidden: true }), note = p('', 'note'), say = () => { every.hidden = how !== 'every'; some.hidden = how !== 'some'; note.textContent = { each: `Makes ${n} files, one for each page.`, every: 'Type how many pages go in each file.', some: 'Each group between commas becomes its own file.' }[how]; };
    A().sheet(h2('Split into files'), chips([['each', 'Every page'], ['every', 'Every few pages'], ['some', 'Choose pages']], [how], v => { how = v; say(); }), every, some, note, acts(btn('Split', async () => {
      let sets; if (how === 'some') { sets = A().ranges(some.value, n); if (!sets) return toast(`Type page numbers from 1 to ${n}, such as 1-3, 4-8.`); } else { const k = how === 'each' ? 1 : Math.max(1, parseInt(every.value, 10) || 1); sets = []; for (let i = 1; i <= n; i += k) sets.push([...Array(Math.min(k, n - i + 1))].map((_, j) => i + j)); }
      const all = docPages(), name = A().cleanName(doc.name), o = { size: 'fit', quality: 'original', search: true, name }, label = s => s.length > 1 ? `pages ${s[0]}-${s.at(-1)}` : `page ${s[0]}`; await A().ready(all); let at = 0; const total = sets.reduce((a, s) => a + s.length, 0);
      const one = async s => { const b = await makePDF(s.map(i => all[i - 1]), { ...o, name: `${name} ${label(s)}` }, i => tickAt(at + i)); at += s.length; return b; }; let tickAt = () => {};
      const file = await during('Splitting', total, async tick => { tickAt = tick; return sets.length === 1 ? one(sets[0]) : Files.zip(sets.length, async i => ({ name: `${name} ${label(sets[i])}.pdf`, data: await one(sets[i]) })); });
      if (file) offer(file, sets.length === 1 ? `${name} ${label(sets[0])}.pdf` : `${name} split.zip`, sets.length > 1 ? p(`${sets.length} PDF files in one ZIP folder.`, 'note') : '');
    }, { className: 'do' }))); say(); void el;
  }
  async function sizeNow(ps) { const S = A().Store; let n = 0; const seen = new Set(); for (const x of ps) { const k = x.src ? 'pdf:' + x.src.id : x.id + ':p'; if (seen.has(k)) continue; seen.add(k); n += (await S.get('blobs', k))?.size || 0; } return n; }
  async function compress() {
    const { doc, size } = A(), ps = docPages(), now = await sizeNow(ps), o = { ...A().prefs.out, size: 'fit', quality: 'balanced', search: ps.every(x => x.text) };
    A().sheet(h2('Make the file smaller'), p(`Now about ${size(now)}. You will see the new size before you save.`), ...qualityPart(o), p('Pictures and scans get smaller. A PDF that is only text is already small and may not change.', 'note'), acts(btn('Make smaller', async () => {
      await A().ready(ps); const name = A().cleanName(doc.name), b = await during('Making it smaller', ps.length, t => makePDF(ps, { ...o, name }, t)); if (!b) return; const less = Math.round((1 - b.size / now) * 100);
      offer(b, `${name} small.pdf`, p(less > 0 ? `${size(now)} before, ${size(b.size)} now: ${less}% smaller.` : 'This file could not be made smaller. Your first file is already the better one to keep.'));
    }, { className: 'do' })));
  }

  /* ---------- from the home screen ---------- */
  const pickFile = (accept, multiple, then) => { const f = A().el('input', { type: 'file', accept, multiple, onchange: () => { if (f.files.length) Promise.resolve(then([...f.files])).catch(A().failed); } }); f.click(); };
  const settle = async id => { for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 25)); if (A().doc?.id === id && !A().$('#doc').hidden) return; } };
  async function openDoc(d) { A().go('doc-' + d.id); await settle(d.id); }
  const ALL = 'image/*,application/pdf,.pdf';
  /* first a file, then the work on it */
  function on(title, text, then, accept = ALL) {
    const { el, docs, count } = A(), recent = [...docs].filter(d => d.order.length).sort((a, b) => b.updated - a.updated).slice(0, 6), run = async d => { await A().idle(); if (A().doc?.id === d.id) then(); };
    A().sheet(h2(title), p(text), acts(btn(accept === 'image/*' ? 'Choose photos' : 'Choose a PDF or photos', () => pickFile(accept, true, async fs => { shut(); const d = await A().takeFiles(fs); if (d?.order.length) { await settle(d.id); await run(d); } }), { className: 'do' })),
      recent.length ? h3('Or use one from your files') : null, el('div', { className: 'acts menu' }, ...recent.map(d => btn(`${d.name} (${count(d.order.length, 'page')})`, async () => { shut(); await openDoc(d); await run(d); }))));
  }
  function merge() {
    const { el, docs, toast, count, doc } = A(), here = doc, list = docs.filter(d => d.order.length && d !== here).sort((a, b) => b.updated - a.updated).slice(0, 40); let take = [];
    const box = el('div', { className: 'acts menu' }, ...list.map(d => { const b = btn('', () => { take = take.includes(d) ? take.filter(x => x !== d) : [...take, d]; draw(); }); b.draw = () => { const i = take.indexOf(d); b.setAttribute('aria-pressed', i >= 0); b.textContent = `${i >= 0 ? i + 1 + '. ' : ''}${d.name} (${count(d.order.length, 'page')})`; }; return b; })), draw = () => [...box.children].forEach(b => b.draw()); draw();
    A().sheet(h2(here ? 'Add another file to this one' : 'Merge files'), p(here ? 'The pages are added at the end. The other file stays as it is.' : 'Choose PDFs and photos together, or tap your files in the order you want.'), acts(btn('Choose PDFs or photos', () => pickFile(ALL, true, async fs => { shut(); await A().takeFiles(fs, 'page', here ? undefined : fs.length > 1 ? 'Merged file' : undefined); }), { className: 'do' })), list.length ? h3('Your files') : null, box,
      list.length ? acts(btn(here ? 'Add chosen files' : 'Merge chosen files', async () => { if (take.length < (here ? 1 : 2)) return toast(here ? 'Tap a file first.' : 'Tap two or more files.'); shut(); toast('Joining the pages'); await A().idle(); const d = here || await A().newDoc('Merged file'); for (const x of take) await A().copyInto(d, x); if (here) for (const g of await A().Store.pagesOf(d.id)) if (!A().pages.has(g.id)) A().pages.set(g.id, g); if (here) A().drawDoc(); else await openDoc(d); toast(`${count(d.order.length, 'page')} in this file now`); })) : null);
  }
  const reasons = { good: ['Not changed since it was signed', 'good'], changed: ['Changed after it was signed', 'bad'], bad: ['Signature not valid', 'bad'], unknown: ['Could not be checked here', 'dull'] };
  function checkSign() {
    A().sheet(h2('Check a digital signature'), p('Choose a signed PDF. It is checked on this device and is not sent anywhere.'), acts(btn('Choose a PDF', () => pickFile('application/pdf,.pdf', false, async ([f]) => {
      const rs = await during('Checking', 1, () => Pdf.check(f)); if (!rs) return; if (!rs.length) return A().sheet(h2('No digital signature found'), p('This PDF has no certificate-based signature. A picture of a signature on the page cannot be checked by any app.'), acts(btn('Close', shut, { className: 'do' })));
      A().sheet(h2(A().count(rs.length, 'signature')), ...rs.map(r => { const [t, c] = reasons[r.state], out = A().el('div', { className: 'result ' + c }, A().el('strong', { textContent: t })); const add = s => out.append(p(s)); if (r.why) add(r.why); if (r.name) add(`The certificate says: ${r.name}`); if (r.issuer) add(r.self ? 'The certificate was made by its owner, with no outside authority behind it.' : `Issued by: ${r.issuer}`); if (r.when) add(`Time on the signer’s device: ${r.when.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`); if (r.from) add(`Certificate dates: ${day(r.from)} to ${day(r.to)}`); if (r.late) add('It was signed outside those dates.'); if (!r.whole && r.state === 'good') add('More was added to the file after this signature. The signed part itself is unchanged.'); if (r.weak) add('It uses an old method (SHA-1) that is no longer considered safe.'); return out; }),
        p('What this does not tell you: whether the issuer is trusted, whether the certificate was cancelled, or whether the person really is who the certificate says. For legal or official use, also check in a full PDF reader.', 'note'), acts(btn('Close', shut, { className: 'do' })));
    }), { className: 'do' })));
  }
  const START = {
    gps: () => A().gps(),
    edit: () => on('Edit a PDF or photo', 'Add and replace text, highlight, draw, cover, and place pictures and logos.', () => A().openTab('edit')),
    sign: () => on('Sign a document', 'Draw, type or photograph your signature, then place it on the page.', () => A().openTab('sign')),
    merge, split: () => on('Split a PDF', 'Turn one file into several.', split), compress: () => on('Make a file smaller', 'Choose the file to shrink.', compress),
    topdf: () => on('Photos to PDF', 'Each photo becomes a clean page.', () => save(null, { kind: 'pdf' }), 'image/*'), tophotos: () => on('PDF to photos', 'Each page becomes a JPG photo.', () => save(null, { kind: 'jpg' })),
    ocr: () => on('Read text', 'Get the words out of a photo or scanned PDF, to copy or save.', () => { const ps = docPages(); A().askOCR(ps, () => A().showText(ps)); }),
    water: () => on('Watermark', 'Put your own words or logo on the pages.', watermark), numbers: () => on('Page numbers', 'Print a number on each page.', numbers), lock: () => on('Protect with a password', 'The saved PDF will open only with your password.', () => save(null, { kind: 'pdf', open: 'password' })), check: checkSign
  };
  const start = k => START[k]();
  function more() {
    const { doc } = A(), ps = docPages(), b = (t, f) => btn(t, f, { disabled: !ps.length });
    A().sheet(h2('More for this file'), A().el('div', { className: 'acts menu' }, ...[ps.some(x => x.geo) ? b('GPS photo report', () => Site.report(ps)) : null, b('Share as PDF', share), b('Redo crop, cleaning and name', () => { shut(); A().redoSheet(doc); }), b('Fix crop and direction', () => { shut(); A().fitAgain(ps); }), b('Name from the document', () => { shut(); A().nameDoc(doc).catch(A().failed); }), b('Read text', () => A().askOCR(ps, () => A().showText(ps))), btn('Add another file', merge), b('Split into files', split), b('Make the file smaller', compress), b(doc.marks?.water ? 'Watermark (on)' : 'Watermark', watermark), b(doc.marks?.num ? 'Page numbers (on)' : 'Page numbers', numbers), b('Protect with a password', () => save(null, { kind: 'pdf', open: 'password' })), b('Save as photos', () => save(null, { kind: 'jpg' })), b('Save as Word or text', () => save(null, { kind: 'docx' })), btn('Name, folder, copy or delete', () => A().docMenu(doc))].filter(Boolean)));
  }

  /* ---------- backup ---------- */
  const isBlob = v => v instanceof Blob;
  async function backup(withSigs, pw) {
    const { Store, doc, size } = A(); void doc; const docs = await Store.all('docs'), pages = await Store.all('pages'), keys = (await Store.keys('blobs')).filter(k => withSigs || !String(k).startsWith('sig:')), blobs = [], at = new Map();
    const pack = v => { if (isBlob(v)) { if (!at.has(v)) { at.set(v, blobs.length); blobs.push(v); } return { $blob: at.get(v), type: v.type }; } if (Array.isArray(v)) return v.map(pack); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)])); return v; };
    const meta = { docs: docs.map(pack), pages: pages.map(pack), keys: [], sums: [] }; let sum = blobs.reduce((n, b) => n + b.size, 0); for (const k of keys) { const b = await Store.get('blobs', k); if (!isBlob(b)) continue; sum += b.size; meta.keys.push([k, blobs.length, b.type]); blobs.push(b); }
    if (sum > 3.8e9 || blobs.length > 65000) throw new Error(`your files are ${size(sum)}, too much for one backup. Save some as PDF and delete them here first`);
    const d = new Date(), name = `TRIVISTA backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.trivista`;
    const file = await during('Making the backup', blobs.length * 2 + 1, async t => {
      for (const [i, b] of blobs.entries()) { t(i + 1); meta.sums.push(await Safe.hash(b)); }
      const z = await Files.zip(blobs.length + 1, async i => { t(blobs.length + i + 1); return i ? { name: 'b/' + (i - 1), data: blobs[i - 1] } : { name: 'trivista.json', data: JSON.stringify(meta) }; }); return pw ? Safe.lockFile(z, pw) : z; });
    if (file) offer(file, name, p('Keep this file somewhere safe, such as your computer or your own cloud drive. ' + (pw ? 'It is locked: nobody can open it without your password, and nobody can recover the password.' : 'It is not locked: anyone who has it can open your scans.'), 'note'));
  }
  /* a backup can come from anywhere: only records of the right shape are let in, and they never replace what is here */
  const num = (v, a, b) => Number.isFinite(v) && v >= a && v <= b, name = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v), pair = q => Array.isArray(q) && q.length === 2 && q.every(v => num(v, -1, 2)), from = s => s == null || (name(s.id) && Number.isInteger(s.n) && s.n >= 0);
  const soundDoc = d => d && typeof d === 'object' && name(d.id) && typeof d.name === 'string' && d.name.length < 400 && Array.isArray(d.order) && d.order.every(name) && num(d.updated ?? 0, 0, 1e14) && (d.folder == null || typeof d.folder === 'string') && (d.site == null || typeof d.site.msg === 'string') && (d.report == null || (['title', 'about', 'by'].every(k => typeof d.report[k] === 'string') && [1, 2, 4].includes(d.report.per) && ['small', 'medium', 'clear'].includes(d.report.size)));
  const soundPage = x => x && typeof x === 'object' && name(x.id) && name(x.doc) && Array.isArray(x.quad) && x.quad.length === 4 && x.quad.every(pair) && num(x.w ?? 0, 0, 20000) && num(x.h ?? 0, 0, 20000) && Number.isInteger(x.turns) && Site.sound(x.geo) && (x.msg == null || typeof x.msg === 'string') && from(x.src) && from(x.was) && (x.strokes == null || (Array.isArray(x.strokes) && x.strokes.every(s => num(s?.r, 0, 2) && Array.isArray(s.p) && s.p.every(pair)))) && (x.items == null || (Array.isArray(x.items) && x.items.every(i => i && typeof i === 'object' && typeof i.type === 'string'))) && (x.text == null || (Array.isArray(x.text.lines) && Array.isArray(x.text.paras)));
  async function restore(f) {
    const { Store, count, toast } = A();
    if (await Safe.isLockedFile(f)) { let again = false; for (;;) { const pw = await A().ask(again ? 'That password is not right. Try again.' : 'This backup has a password', 'Password', 'password'); if (pw === null) return; const r = await during('Opening the backup', 1, async () => ({ file: await Safe.openFile(f, pw) })); if (!r) return; if (r.file) { f = r.file; break; } again = true; } }
    const z = await Files.unzip(f), j = z.get('trivista.json'); if (!j) throw new Error('this is not a TRIVISTA Scan backup file'); let meta; try { meta = JSON.parse(await j.text()); } catch { meta = null; } if (![meta?.docs, meta?.pages, meta?.keys].every(Array.isArray)) throw new Error('the backup file is damaged');
    const blob = (n, type) => { const b = z.get('b/' + n); if (!b) throw new Error('the backup file is damaged'); if (!/^(image\/[\w.+-]+|application\/pdf|)$/.test(type || '')) throw new Error('this backup holds something that does not belong there'); return b.slice(0, b.size, type); }, open = v => Array.isArray(v) ? v.map(open) : v && typeof v === 'object' ? '$blob' in v ? blob(v.$blob, v.type) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, open(x)])) : v;
    const have = new Set((await Store.all('docs')).map(d => d.id)), taken = new Set((await Store.keys('pages')).map(String)), docs = meta.docs.filter(d => soundDoc(d) && !have.has(d.id)), ids = new Set(docs.map(d => d.id)), pages = meta.pages.filter(x => soundPage(x) && ids.has(x.doc) && !taken.has(x.id)), pid = new Set(pages.map(x => x.id)), src = new Set(pages.map(x => (x.src || x.was)?.id)), old = new Set(await Store.keys('blobs'));
    const ok = await during('Restoring', meta.keys.length + 1, async t => { if (meta.sums) for (const [n, h] of meta.sums.entries()) if (await Safe.hash(blob(n, '')) !== h) throw new Error('this backup was changed or damaged, so nothing was brought back'); let i = 0; for (const [k, n, type] of meta.keys) { t(++i); const s = String(k); if (old.has(k) || !(s.startsWith('sig:') || (s.startsWith('pdf:') && src.has(s.slice(4))) || pid.has(s.replace(/:[op]$/, '')))) continue; await Store.put('blobs', blob(n, type), k); } for (const x of pages) await Store.put('pages', open(x)); for (const d of docs) await Store.put('docs', open(d)); return true; });
    if (!ok) return; shut(); A().docs = await Store.all('docs'); settings(); toast(docs.length ? `${count(docs.length, 'file')} brought back${meta.docs.length > docs.length ? `, ${meta.docs.length - docs.length} already here` : ''}` : 'Everything in this backup is already here.');
  }

  /* ---------- app lock ---------- */
  function lockSheet(what) {
    const { Store, toast, queue } = A(), a = field('New password, 8 or more letters or numbers', { type: 'password', autocomplete: 'new-password' }), b = field('The same password again', { type: 'password', autocomplete: 'new-password' }), old = field('Present password', { type: 'password', autocomplete: 'current-password' });
    const good = async () => { if (what !== 'on' && what !== 'reset') { const r = await Safe.unlock(await Store.lock(), old.value); if (r !== true) { toast(r === 'finger' ? 'The fingerprint step was not completed.' : 'The present password is not right.'); return false; } } if (what === 'off') return true; if (a.value.length < 8) { toast('Use at least 8 letters or numbers.'); return false; } if (Safe.easy(a.value)) { toast('That password is easy to guess. Avoid dates, phone numbers, names and rows of keys. Three or four unrelated words work well.', null, null, 9000); return false; } if (a.value !== b.value) { toast('The two passwords are not the same.'); return false; } return true; };
    A().sheet(h2({ on: 'Turn on app lock', off: 'Turn off app lock', change: 'Change the password', reset: 'Choose a new password' }[what]), what === 'off' ? p('Your files will no longer be locked on this device.') : p('Write the password down and keep it safe. If you forget it, nobody can open your files, not even us. Make a backup first.'), ...(what === 'on' || what === 'reset' ? [] : [old]), ...(what === 'off' ? [] : [a, b]), acts(btn(what === 'off' ? 'Turn off' : 'Save', async e => {
      const go = e.target; go.disabled = true; const ok = await good().catch(() => false); go.disabled = false; if (!ok) return;
      if (what === 'change' || what === 'reset') { const l = await Store.lock(); if (what === 'reset') delete l.second; await Store.setLock(await Safe.rewrap(a.value, l)); shut(); settings(); return toast('The password was changed.'); }
      const done = await during(what === 'on' ? 'Locking your files' : 'Opening your files', 1, t => queue(async () => { const l = what === 'on' ? await Safe.make(a.value) : await Store.lock(); l.todo = what; try { await Store.setLock(l); } catch (x) { if (what === 'on') Safe.forget(); throw x; } tabs?.postMessage('lock'); await Store.convert(what === 'on', t); if (what === 'on') { delete l.todo; await Store.setLock(l); } else { await Store.setLock(null); Safe.forget(); } return true; }));
      if (!done) return; shut(); settings(); toast(what === 'on' ? 'App lock is on.' : 'App lock is off.'); if (what === 'on') codeSheet();
    }, { className: 'do' })));
  }
  /* shown once, for paper. Saved only after the person has typed its end */
  function codeSheet(then) {
    const { Store, toast, el } = A(), code = Safe.newCode(), end = field('Last 5 letters of the code', { autocomplete: 'off', maxLength: 5 });
    A().sheet(h2('Your recovery code'), p('Write this on paper and keep it at home. It opens your files if you forget the password or lose the fingerprint. It is shown only now. Do not photograph it or send it to anyone: whoever has it can open your files.'), el('p', { className: 'code', textContent: code }), end, acts(btn('I wrote it down', async () => {
      if (end.value.trim().toUpperCase() !== code.slice(-5)) return toast('That is not the end of the code. Look at your paper.'); const l = await Store.lock(); l.rec = await Safe.recovery(code); await Store.setLock(l); shut(); settings(); toast('Recovery code is ready.'); then?.();
    }, { className: 'do' }), btn('Not now', shut)));
  }
  function fingerSheet(off) {
    const { Store, toast } = A(), pw = field('Present password', { type: 'password', autocomplete: 'current-password' });
    A().sheet(h2(off ? 'Turn off the fingerprint step' : 'Add a fingerprint step'), p(off ? 'The password alone will open your files.' : 'Your files will then need both: the password, and your fingerprint, face or screen lock on this phone. A stolen password alone will not open them. Your phone may ask two or three times now.'), pw, acts(btn(off ? 'Turn off' : 'Add', async e => {
      const b = e.target; b.disabled = true; try { const l = await Store.lock(), r = await Safe.unlock(l, pw.value); if (r !== true) return toast(r === 'finger' ? 'The fingerprint step was not completed.' : 'The present password is not right.'); await Store.setLock(off ? await Safe.dropSecond(pw.value, l) : await Safe.addSecond(pw.value, l)); shut(); settings(); toast(off ? 'The fingerprint step is off.' : 'The fingerprint step is on.'); } catch (x) { if (x.name === 'NotAllowedError') toast('The fingerprint step was not completed. Nothing changed.'); else A().failed(x); } finally { b.disabled = false; }
    }, { className: 'do' })));
  }
  const tabs = self.BroadcastChannel && new BroadcastChannel('trivista'); if (tabs) tabs.onmessage = () => location.reload(); // another open tab must not go on writing without the lock

  /* ---------- settings ---------- */
  const theme = () => { const t = A().prefs.theme; document.documentElement.style.colorScheme = t === 'dark' || t === 'light' ? t : ''; };
  async function offline(b) {
    const V = ['tesseract.min.js', 'worker.min.js', 'pdf-lib.min.js', 'forge.min.js', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'dancing.woff2', 'vibes.woff2', 'caveat.woff2'].map(f => 'vendor/' + f), list = await (await fetch('vendor/list.json')).json(), all = [...new Set([...V, ...list.map(f => 'vendor/' + f), ...A().langs().map(l => `lang/${l}.traineddata.gz`)])]; b.disabled = true;
    try { for (const [i, u] of all.entries()) { b.textContent = `Getting ${i + 1} of ${all.length}`; const r = await fetch(u); if (!r.ok) throw new Error('a part could not be downloaded'); await r.arrayBuffer(); } b.textContent = 'Ready to use without internet'; } catch (e) { b.disabled = false; b.textContent = 'Try again'; A().failed(e); }
  }
  const link = (t, href) => A().el('a', { href, target: '_blank', rel: 'noopener', textContent: t });
  const partRow = x => A().el('li', {}, A().el('strong', { textContent: `${x.name} ${x.version}`.trim() }), p(x.use), p('Licence: ' + x.licence, 'note'), A().el('div', { className: 'links' }, link('Project page', x.link), btn('Licence text', () => licence(x), { 'aria-label': 'Licence text of ' + x.name })));
  async function licence(x) { try { const r = await fetch(`vendor/licenses/${x.text}.txt`); if (!r.ok) throw new Error('the licence text could not load'); A().sheet(h2(x.name), A().el('pre', { textContent: await r.text() }), acts(btn('Close', shut, { className: 'do' }))); } catch (e) { A().failed(e); } }
  async function settings() {
    const { $, el, chips, prefs, savePrefs, Store } = A(), box = $('#setlist'), part = (t, ...k) => el('section', {}, h2(t), ...k), set = (k, v) => { prefs[k] = v; savePrefs(); }, sigs = el('div', { className: 'sigs' }), bpw = field('Password for the backup, if you like', { type: 'password', autocomplete: 'new-password' }); let withSigs = false; const lk = Safe.on ? await Store.lock() : null, touchable = lk && await Safe.fingers(), mins = prefs.lockAfter ?? 5;
    for (const k of await Sign.list()) { const b = await Store.get('blobs', k); sigs.append(el('div', {}, el('img', { src: URL.createObjectURL(b), alt: 'Saved signature' }), btn('Delete', async e => { await Store.del('blobs', k); e.target.parentElement.remove(); }, { className: 'txt warn' }))); }
    box.replaceChildren(
      part('Look of the app', chips([['auto', 'Same as device'], ['light', 'Light'], ['dark', 'Dark']], [prefs.theme || 'auto'], v => { set('theme', v); theme(); })),
      part('New scans', chips([['auto', 'Clear colour'], ['bw', 'Black and white'], ['grey', 'Grey'], ['photo', 'Original']], [prefs.look || 'auto'], v => set('look', v)), check('Name files from the title on the first page', prefs.autoname !== false, v => set('autoname', v)), p('The title is read on your device. The text reader is downloaded once, about 7 MB.', 'note')),
      part('Saved files', h3('Quality'), chips(LEVELS.slice(0, 4), [prefs.out.quality], v => { prefs.out.quality = v; savePrefs(); }), h3('Paper size'), chips(SIZES, [prefs.out.size], v => { prefs.out.size = v; savePrefs(); }), p('No watermark is ever added unless you add your own, from More in a file.', 'note')),
      part('Languages for reading text', chips(A().LANGS, A().langs(), v => set('langs', v), true)),
      part('Saved signatures', sigs.children.length ? sigs : p('None yet. A signature you keep is stored only on this device. Anyone who can open this browser can use it, so delete it on a shared computer.', 'note'), sigs.children.length ? p('Stored only on this device. Anyone who can open this browser can use them.', 'note') : null),
      part('App lock', p(Safe.on ? 'On. Your files are locked on this device and the app asks for the password when it opens.' : 'Off. Turn it on to lock your scans, PDFs and signatures with a password, so a person who picks up or copies this device’s files cannot read them.'), Safe.on ? acts(btn('Lock now', A().lockNow, { className: 'do' }), btn('Change password', () => lockSheet('change')), btn(lk?.rec ? 'Make a new recovery code' : 'Make a recovery code', () => codeSheet()), lk?.second ? btn('Turn off the fingerprint step', () => fingerSheet(true)) : touchable ? btn('Add a fingerprint step', () => lk.rec ? fingerSheet() : codeSheet(() => fingerSheet())) : null, btn('Turn off', () => lockSheet('off'))) : acts(btn('Turn on app lock', () => lockSheet('on'), { className: 'do' })), Safe.on ? h3('Lock after leaving the app for') : null, Safe.on ? chips([[0, 'At once'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes']], [mins], v => set('lockAfter', v)) : null, Safe.on && !touchable && !lk?.second ? p('This browser does not offer a fingerprint step.', 'note') : null),
      part('Phone safety', p('No app can protect files while a virus is active on the same phone: it can see the screen and what you type. Keep the phone clean:'), el('ul', { className: 'tips' }, ...['Install apps only from the Play Store or App Store. Never install an APK sent on WhatsApp or by SMS.', 'On Android open Play Store, tap your picture, then Play Protect, and tap Scan.', 'Install phone and Chrome updates when they are offered.', 'Look in Settings, Accessibility: turn off any app there that you do not know. Viruses use it to read the screen.', 'If the phone acts strangely, do not open private files on it. Save a backup with a password and clean the phone first.'].map(t => el('li', { textContent: t })))),
      part('Backup', p('Put all your files in one backup file and keep it where you choose. Nothing is sent by the app.', 'note'), bpw, check('Include my saved signatures', false, v => { withSigs = v; }), acts(btn('Make a backup', () => bpw.value && bpw.value.length < 8 ? A().toast('Use at least 8 letters or numbers.') : backup(withSigs, bpw.value).catch(A().failed), { className: 'do' }), btn('Bring back a backup', () => pickFile('.trivista,application/octet-stream,application/zip', false, ([f]) => restore(f))))),
      part('Use without internet', p('The app opens without internet by itself. This also gets the text reader for your chosen languages and the PDF tools, about 20 MB.', 'note'), acts(btn('Get everything now', e => offline(e.target)))),
      part('Privacy', p('Your files stay on this device. We do not upload, copy or keep them.'), acts(btn('Read the full disclaimer', A().showTerms))),
      part('About', el('img', { className: 'mark', src: 'mark.svg', alt: '', width: 56, height: 56 }), p(`TRIVISTA Scan ${VERSION}`), p('A product of TRIUMPHGCSP'), p('Credits: SSTECH SALEM COMMERCIALS PRIVATE LIMITED', 'note'), el('p', {}, 'Contact: ', A().mail()), h3('Source code'), p('Copyright © 2027 TRIUMPHGCSP. All rights reserved.'), el('p', {}, 'The code of this app can be read by anyone on GitHub. To reuse it, you need written permission from ', A().mail(), ' and must visibly credit TRIUMPHGCSP.'), link('github.com/triumphgcsp/TRIVISTAscan', 'https://github.com/triumphgcsp/TRIVISTAscan'), h3('Open source parts used'), p('TRIVISTA Scan is built with the free software below. Thank you to everyone who made it. Each part stays under its own licence.'), ...PARTS.flatMap(([g, list]) => [el('h3', { className: 'group', textContent: g }), el('ul', { className: 'parts' }, ...list.map(partRow))]), p('This software is based in part on the work of the Independent JPEG Group.', 'note')));
  }
  return { offer, during, lockSheet, save, share, watermark, numbers, settings, theme, start, more, makePDF, flatten };
})();
