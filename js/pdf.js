/* Opens PDF files, joins their pages with scans, adds passwords and certificate signatures, and checks signatures.
   The big helpers (pdf.js, pdf-lib, forge) load from this site only when they are first needed. */
'use strict';
const Pdf = (() => {
  const A = () => window.App, url = f => new URL(f, document.baseURI).href;
  const script = (src, name) => window[name] ? Promise.resolve(window[name]) : new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src, integrity: self.SEALS?.[src] || '', onload: () => ok(window[name]), onerror: () => no(new Error('a part of the app could not load. Check your internet connection.')) })));
  const lib = () => script('vendor/pdf-lib.min.js', 'PDFLib'), forgeLib = () => script('vendor/forge.min.js', 'forge');
  let viewer; async function view() { if (!viewer) { viewer = await import(url('vendor/pdf.min.mjs')); viewer.GlobalWorkerOptions.workerSrc = url('vendor/pdf.worker.min.mjs'); } return viewer; }
  const openData = async (blob, password) => { const V = await view(); return V.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), password, cMapUrl: url('vendor/cmaps/'), cMapPacked: true, standardFontDataUrl: url('vendor/standard_fonts/'), isEvalSupported: false, enableXfa: false }).promise; };

  /* keeps the PDF that is being worked on open */
  let held = null;
  async function source(id) { if (held?.id === id) return held.doc; if (held) { held.doc.destroy(); held = null; } const b = await A().Store.get('blobs', 'pdf:' + id); if (!b) throw new Error('the PDF behind this page is missing'); const doc = await openData(b); held = { id, doc }; return doc; }
  async function paint(page, turns, side) {
    const rot = (page.rotate + turns * 90) % 360, one = page.getViewport({ scale: 1, rotation: rot }), v = page.getViewport({ scale: side / Math.max(one.width, one.height), rotation: rot });
    const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height); const x = c.getContext('2d', { alpha: false }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: v, annotationMode: 1 }).promise; return { c, v, pt: [one.width, one.height] };
  }
  const jpg = (c, q = 0.9) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
  /* the words already in the PDF, line by line */
  async function words(page, v) {
    const V = await view(), { items } = await page.getTextContent(), lines = [], W = v.width, H = v.height;
    for (const i of items) {
      if (!i.str?.trim()) continue; const m = V.Util.transform(v.transform, i.transform), h = Math.hypot(m[2], m[3]), ang = Math.atan2(m[1], m[0]); if (Math.abs(ang) > 0.1) continue;
      const wide = i.width * v.scale, x = m[4], y = m[5], y0 = (y - h * 0.82) / H, y1 = (y + h * 0.22) / H, per = wide / i.str.length, ws = []; let at = 0; for (const t of i.str.split(/(\s+)/)) { if (t.trim()) ws.push({ t, x0: (x + at * per) / W, x1: (x + (at + t.length) * per) / W }); at += t.length; }
      const l = lines.at(-1); if (l && Math.abs((l.y0 + l.y1) / 2 - (y0 + y1) / 2) < (y1 - y0) * 0.4 && ws[0].x0 >= l.words.at(-1).x1 - 0.01 && ws[0].x0 - l.words.at(-1).x1 < 0.06) { const last = l.words.at(-1); if (ws[0].x0 - last.x1 < (y1 - y0) * H / W * 0.12 && !/^\s/.test(i.str)) { last.t += ws[0].t; last.x1 = ws[0].x1; ws.shift(); } l.words.push(...ws); l.y0 = Math.min(l.y0, y0); l.y1 = Math.max(l.y1, y1); } else lines.push({ y0, y1, words: ws });
    }
    const paras = []; let last = null; for (const l of lines) { const t = l.words.map(w => w.t).join(' '); if (last && l.y0 - last.y1 < (l.y1 - l.y0) * 0.75 && l.y0 > last.y0) paras.at(-1).push(t); else paras.push([t]); last = l; }
    return { lines, paras };
  }
  /* is this page only a picture, such as a phone photo or a scan? Gives the picture's size along its long side, or 0 for a page with real text.
     Text that a scanner app hid behind the picture does not count */
  async function pictureSide(page) {
    const V = await view(), O = V.OPS, { fnArray: F, argsArray: a } = await page.getOperatorList(), one = page.getViewport({ scale: 1 }), all = one.width * one.height, stack = []; let m = one.transform, mode = 0, area = 0, side = 0, words = 0, many = false; // words: visible letters
    for (let i = 0; i < F.length; i++) {
      const f = F[i], g = a[i];
      if (f === O.save) stack.push([m, mode]); else if (f === O.restore) { if (stack.length) [m, mode] = stack.pop(); } else if (f === O.transform) m = V.Util.transform(m, g);
      else if (f === O.paintFormXObjectBegin) { stack.push([m, mode]); if (g?.[0]) m = V.Util.transform(m, g[0]); } else if (f === O.paintFormXObjectEnd) { if (stack.length) [m, mode] = stack.pop(); }
      else if (f === O.setTextRenderingMode) mode = g[0];
      else if (f === O.showText || f === O.showSpacedText || f === O.nextLineShowText) { if (mode !== 3 && mode !== 7) words += Array.isArray(g.at(-1)) ? g.at(-1).filter(x => x && typeof x === 'object' && x.unicode?.trim()).length : 1; }
      else if (f === O.paintImageXObjectRepeat || f === O.paintInlineImageXObjectGroup || f === O.paintImageMaskXObject || f === O.paintImageMaskXObjectGroup || f === O.paintImageMaskXObjectRepeat) many = true; // pictures sent in pieces
      else if (f === O.paintImageXObject || f === O.paintInlineImageXObject) { const w = g[1] || g[0]?.width, h = g[2] || g[0]?.height, W = Math.hypot(m[0], m[1]), H = Math.hypot(m[2], m[3]); area += Math.min(all, W * H); if (w && W > one.width * 0.3) side = Math.max(side, Math.max(w / W, h / H) * Math.max(one.width, one.height)); }
    }
    return (area > all * 0.7 && words < 80) || ((area > all * 0.25 || many) && words < 12) ? Math.round(side > 300 ? side : 2600) : 0; // a line such as Scanned with is not a document's text
  }
  /* paper that is not white yet: grey, beige or in shadow. Colour pictures of other things do not count */
  function isDull(c) {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, L = [], S = []; for (let i = 0; i < d.length; i += 28) { L.push(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11); S.push(Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])); }
    L.sort((a, b) => a - b); S.sort((a, b) => a - b); const n = L.length; return L[n >> 1] > 80 && S[n >> 1] < 75 && (L[n * 0.3 | 0] < 236 || S[n >> 1] > 14);
  }
  /* the same for a page that was opened before the app could tell */
  async function look(p) { const page = await (await source(p.src.id)).getPage(p.src.n + 1), photo = await pictureSide(page).catch(() => 0); page.cleanup(); let dull = false; if (photo && p.thumb) { const b = await createImageBitmap(p.thumb), c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); b.close(); dull = isDull(c); } return { photo, dull }; }
  /* picture of an imported page for the screen, with its text */
  async function render(p) {
    const doc = await source(p.src.id), page = await doc.getPage(p.src.n + 1), { c, v } = await paint(page, p.turns, 2200), page64 = await jpg(c), k = 360 / 2200, t = document.createElement('canvas'); t.width = c.width * k; t.height = c.height * k; const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, t.width, t.height);
    const text = await words(page, v).catch(() => null), n = text ? text.lines.reduce((s, l) => s + l.words.length, 0) : 0; const out = { page: page64, thumb: await jpg(t, 0.8), w: c.width, h: c.height, text: n > 2 ? { ...text, langs: 'pdf', own: true } : null, photo: await pictureSide(page).catch(() => 0) }; out.dull = !!out.photo && isDull(t); page.cleanup(); c.width = 0; return out;
  }
  async function raster(p, side) { const page = await (await source(p.src.id)).getPage(p.src.n + 1), { c } = await paint(page, p.turns, side); page.cleanup(); return c; }

  /* brings a PDF in: its pages stay as they are, so text stays sharp */
  async function bring(file, d) {
    const S = A().Store; let pw, doc, locked = false;
    for (;;) { try { doc = await openData(file, pw); break; } catch (e) { if (e.name !== 'PasswordException') throw new Error(`${file.name || 'this file'} could not be opened as a PDF`); pw = await A().ask(e.code === 2 ? 'That password is not right. Try again.' : 'This PDF has a password', 'Password', 'password'); if (pw === null) return null; } }
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer()), raw = pw !== undefined || await isLocked(file); locked = raw && head.length > 0; const signed = await hasText(file, '/ByteRange'), id = A().uid(), made = [], n = doc.numPages;
    if (!locked) await S.put('blobs', new Blob([await file.arrayBuffer()], { type: 'application/pdf' }), 'pdf:' + id);
    try {
      for (let i = 0; i < n; i++) {
        const p = { id: A().uid(), doc: d.id, turns: 0, filter: 'photo', fingers: false, quad: [[0, 0], [1, 0], [1, 1], [0, 1]], bend: null, strokes: [], bright: 0, contrast: 0, w: 0, h: 0, items: [] };
        if (locked) { const page = await doc.getPage(i + 1), { c } = await paint(page, 0, 2600); await S.put('blobs', await jpg(c, 0.92), p.id + ':o'); page.cleanup(); c.width = 0; A().info(`Opening page ${i + 1} of ${n}`); } else p.src = { id, n: i };
        made.push(p); await S.put('pages', p);
      }
    } finally { doc.destroy(); }
    return { pages: made, signed, locked };
  }
  async function hasText(blob, word) { const step = 4e6, dec = new TextDecoder('latin1'); for (let i = 0; i < blob.size; i += step) if (dec.decode(await blob.slice(i, i + step + word.length).arrayBuffer()).includes(word)) return true; return false; }
  /* locked against changes, even if it opens without a password */
  async function isLocked(blob) { const L = await lib(); try { await L.PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false }); return false; } catch { return true; } }

  /* ---------- joining PDF pages and scans ---------- */
  async function raw(ctx, dict, data, pack = true) { const L = window.PDFLib; let z = pack && await Files.deflate(data); const d = ctx.obj({ ...dict, ...(z ? { Filter: 'FlateDecode' } : {}) }); return ctx.register(L.PDFRawStream.of(d, z || data)); }
  async function fontRef(ctx) {
    const map = await raw(ctx, {}, Files.gidMap()), uni = await raw(ctx, {}, Files.bytes(Files.CMAP)), file = await raw(ctx, { Length1: A().FONT.length }, A().FONT), S = t => window.PDFLib.PDFString.of(t);
    const desc = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Ascent: 1000, Descent: -1, CapHeight: 1000, Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, StemV: 80, FontFile2: file }));
    const cid = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', CIDToGIDMap: map, DW: 500, FontDescriptor: desc, CIDSystemInfo: { Ordering: S('Identity'), Registry: S('Adobe'), Supplement: 0 } }));
    return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: uni }));
  }
  /* JPEG pictures inside an imported PDF, made smaller only where that helps */
  async function slim(doc, side, quality) {
    const L = window.PDFLib, N = n => L.PDFName.of(n), ctx = doc.context; let saved = 0;
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (!(o instanceof L.PDFRawStream) || o.dict.get(N('Subtype')) !== N('Image')) continue; let f = ctx.lookup(o.dict.get(N('Filter'))); if (f instanceof L.PDFArray) f = f.size() === 1 ? f.lookup(0) : null; if (f !== N('DCTDecode') || o.dict.get(N('Decode')) || o.contents.length < 20000) continue;
      let cs = ctx.lookup(o.dict.get(N('ColorSpace'))), ok = cs === N('DeviceRGB') || cs === N('DeviceGray'); if (cs instanceof L.PDFArray && cs.lookup(0) === N('ICCBased')) { const c = cs.lookup(1)?.dict?.lookup(N('N'))?.asNumber?.(); ok = c === 3 || c === 1; } if (!ok) continue;
      try { const r = await A().work('shrink', { blob: new Blob([o.contents], { type: 'image/jpeg' }), side, quality }); if (r.blob.size > o.contents.length * 0.9) continue; const d = o.dict.clone(ctx); d.set(N('Width'), ctx.obj(r.w)); d.set(N('Height'), ctx.obj(r.h)); d.set(N('ColorSpace'), N('DeviceRGB')); d.set(N('BitsPerComponent'), ctx.obj(8)); d.delete(N('DecodeParms')); saved += o.contents.length - r.blob.size; ctx.assign(ref, L.PDFRawStream.of(d, new Uint8Array(await r.blob.arrayBuffer()))); } catch { /* an odd picture stays as it was */ }
    }
    return saved;
  }
  const load = (b, L) => b.arrayBuffer().then(a => L.PDFDocument.load(a, { updateMetadata: false }));
  /* parts: [{src, over, lines, turns}] for PDF pages, [{scan: index}] for scanned ones; scans: a finished PDF holding the scanned pages */
  async function assemble({ parts, scans, title, size, limit, password, cert, onPage }) {
    const L = await lib(), N = n => L.PDFName.of(n), Store = A().Store, srcs = new Map(); for (const q of parts) if (q.src && !srcs.has(q.src.id)) { const d = await load(await Store.get('blobs', 'pdf:' + q.src.id), L); if (limit) await slim(d, ...limit); srcs.set(q.src.id, d); }
    const only = srcs.size === 1 && !scans && [...srcs.values()][0], whole = only && size === 'fit' && parts.length === only.getPageCount() && parts.every((q, i) => q.src.n === i);
    let out; // an untouched order keeps the PDF's own links, outline and form
    if (whole) out = only; else {
      out = await L.PDFDocument.create({ updateMetadata: false }); const sc = scans && await load(scans, L), todo = new Map();
      parts.forEach((q, i) => { const d = q.src ? srcs.get(q.src.id) : sc; if (!todo.has(d)) todo.set(d, []); todo.get(d).push([i, q.src ? q.src.n : q.scan]); }); const got = [];
      for (const [d, l] of todo) { if (d !== sc && d.catalog.lookup(N('AcroForm'))) try { d.getForm().flatten(); } catch { /* keep as it is */ } const ps = await out.copyPages(d, l.map(x => x[1])); l.forEach(([i], k) => { got[i] = ps[k]; }); }
      // the same page used twice must not share its content
      got.forEach(p => out.addPage(p));
    }
    const ctx = out.context, pages = out.getPages(), seen = new Map(); let font = null, gs = null;
    for (const [i, q] of parts.entries()) {
      onPage?.(i + 1); if (!q.src) continue; const pg = pages[i]; if (q.turns) pg.setRotation(L.degrees((pg.getRotation().angle + q.turns * 90) % 360)); if (!q.over.length && !q.lines?.length && size === 'fit') continue;
      const box = pg.getCropBox(), rot = ((pg.getRotation().angle % 360) + 360) % 360, { x, y, width: w, height: h } = box, [W, H] = rot % 180 ? [h, w] : [w, h];
      const m = { 0: [1, 0, 0, 1, x, y], 90: [0, 1, -1, 0, x + w, y], 180: [-1, 0, 0, -1, x + w, y + h], 270: [0, -1, 1, 0, x, y + h] }[rot]; let ops = `q ${m.join(' ')} cm\n`; pg.node.normalize();
      for (const o of q.over) { const pic = await o.picture(W, H); let ref = seen.get(o.key);
        if (!ref) { const base = { Type: 'XObject', Subtype: 'Image', Width: pic.w, Height: pic.h, BitsPerComponent: 8 }; if (pic.jpeg) ref = ctx.register(L.PDFRawStream.of(ctx.obj({ ...base, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }), new Uint8Array(await pic.jpeg.arrayBuffer()))); else { const [rgb, a] = Files.layers(pic), sm = await raw(ctx, { ...base, ColorSpace: 'DeviceGray' }, a); ref = await raw(ctx, { ...base, ColorSpace: 'DeviceRGB', SMask: sm }, rgb); } seen.set(o.key, ref); }
        const name = pg.node.newXObject('TvO', ref); let g = ''; if (o.multiply) { gs ||= ctx.register(ctx.obj({ Type: 'ExtGState', BM: 'Multiply' })); g = pg.node.newExtGState('TvM', gs).toString() + ' gs '; } ops += `q ${g}${o.place(pic, W, H, 0, 0).map(v => +v.toFixed(5)).join(' ')} cm ${name} Do Q\n`; }
      if (q.lines?.length) { font ||= await fontRef(ctx); pg.node.setFontDictionary(N('TvT'), font); ops += Files.textOps(q.lines, W, H, 0, 0); }
      pg.node.addContentStream(await raw(ctx, {}, Files.bytes(ops + 'Q\n')));
      if (size !== 'fit') { const S = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] }[size], [pw, ph] = (W > H) !== (S[0] > S[1]) ? [S[1], S[0]] : S, k = Math.min(pw / W, ph / H), [bw, bh] = rot % 180 ? [ph / k, pw / k] : [pw / k, ph / k]; pg.scaleContent(k, k); pg.scaleAnnotations?.(k, k); pg.setMediaBox(x * k - (bw - w) * k / 2, y * k - (bh - h) * k / 2, bw * k, bh * k); pg.node.delete(N('CropBox')); pg.node.delete(N('TrimBox')); pg.node.delete(N('BleedBox')); pg.node.delete(N('ArtBox')); }
    }
    out.setTitle(title); out.setCreator('TRIVISTA Scan'); out.setModificationDate(new Date()); if (cert) await field(out, cert, L);
    if (password) await encrypt(out, password, L);
    let data = await out.save({ useObjectStreams: !password && !cert, addDefaultPage: false, updateFieldAppearances: false }); if (cert) data = await sign(data, cert); return new Blob([data], { type: 'application/pdf' });
  }
  /* seals every text and stream with the password */
  async function encrypt(out, password, L) {
    await out.flush(); const lock = await Files.lock(password), ctx = out.context, N = n => L.PDFName.of(n), H = b => L.PDFHexString.of(Files.hex(b));
    const walk = async (o, sig) => { if (o instanceof L.PDFString || o instanceof L.PDFHexString) return H(await lock.seal(o.asBytes())); if (o instanceof L.PDFDict) { const is = o.get(N('Type')) === N('Sig'); for (const [k, v] of o.entries()) if (!(is && k === N('Contents'))) { const n = await walk(v); if (n !== v) o.set(k, n); } return o; } if (o instanceof L.PDFArray) { for (let i = 0; i < o.size(); i++) { const v = o.get(i), n = await walk(v); if (n !== v) o.set(i, n); } } return o; };
    for (const [ref, o] of ctx.enumerateIndirectObjects()) { if (o instanceof L.PDFStream) { await walk(o.dict); ctx.assign(ref, L.PDFRawStream.of(o.dict, await lock.seal(o.getContents()))); } else { const n = await walk(o); if (n !== o) ctx.assign(ref, n); } }
    const id = H(crypto.getRandomValues(new Uint8Array(16))); ctx.trailerInfo.ID = ctx.obj([id, id]); ctx.trailerInfo.Encrypt = ctx.register(ctx.obj(parseDict(lock.dict, L, ctx)));
  }
  function parseDict(text, L, ctx) { const v = k => L.PDFHexString.of(text.match(new RegExp(`/${k}<([0-9a-f]+)>`))[1]); return { Filter: 'Standard', V: 5, R: 6, Length: 256, CF: { StdCF: { CFM: 'AESV3', AuthEvent: 'DocOpen', Length: 32 } }, StmF: 'StdCF', StrF: 'StdCF', P: -4, EncryptMetadata: true, U: v('U'), UE: v('UE'), O: v('O'), OE: v('OE'), Perms: v('Perms') }; }

  /* ---------- signing with a certificate file (.p12 or .pfx) ---------- */
  async function readCert(file, password) {
    const F = await forgeLib(); let box; const b = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    try { box = F.pkcs12.pkcs12FromAsn1(F.asn1.fromDer(s, false), false, password); } catch (e) { throw new Error(/password|MAC/i.test(e.message) ? 'The password does not match this certificate.' : 'This file is not a certificate that can be used here. Choose a .p12 or .pfx file.'); }
    const o = F.pki.oids, key = [...(box.getBags({ bagType: o.pkcs8ShroudedKeyBag })[o.pkcs8ShroudedKeyBag] || []), ...(box.getBags({ bagType: o.keyBag })[o.keyBag] || [])].map(x => x.key).find(Boolean), certs = (box.getBags({ bagType: o.certBag })[o.certBag] || []).map(x => x.cert).filter(Boolean);
    if (!key) throw new Error('This certificate has no RSA key inside, so it cannot sign here.'); const mine = certs.find(c => c.publicKey?.n && c.publicKey.n.equals(key.n)); if (!mine) throw new Error('The key and the certificate in this file do not belong together.');
    const now = new Date(); return { key, cert: mine, chain: [mine, ...certs.filter(c => c !== mine)], name: nameOf(mine.subject), issuer: nameOf(mine.issuer), from: mine.validity.notBefore, to: mine.validity.notAfter, expired: now > mine.validity.notAfter || now < mine.validity.notBefore, self: mine.isIssuer(mine) };
  }
  const utf = s => { try { return decodeURIComponent(escape(s)); } catch { return s; } }, nameOf = n => utf((n.getField('CN') || n.getField('O') || n.attributes[0] || {}).value || 'No name');
  const ROOM = 16384;
  async function field(out, cert, L) {
    const ctx = out.context, N = n => L.PDFName.of(n), S = t => L.PDFHexString.fromText(t), star = N('**********'), sig = ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, star, star, star], Contents: L.PDFHexString.of('0'.repeat(ROOM * 2)), M: L.PDFString.fromDate(new Date()), Name: S(cert.name), ...(cert.reason ? { Reason: S(cert.reason) } : {}), ...(cert.place ? { Location: S(cert.place) } : {}), Prop_Build: { App: { Name: N('TRIVISTA#20Scan'.replace('#20', '_')) } } }));
    const pg = out.getPages().at(-1); let rect = [0, 0, 0, 0], ap = {};
    if (cert.show) { const c = document.createElement('canvas'), W = 200, H = 54, k = 4; c.width = W * k; c.height = H * k; const x = c.getContext('2d'); x.scale(k, k); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.strokeStyle = '#14203a'; x.lineWidth = 1.2; x.strokeRect(0.6, 0.6, W - 1.2, H - 1.2); x.fillStyle = '#14203a'; x.font = `700 11px ${Items.FONTS.sans}`; x.fillText('Digitally signed by', 9, 16); x.font = `700 13px ${Items.FONTS.sans}`; x.fillText(cert.name, 9, 32, W - 18); x.font = `400 10px ${Items.FONTS.sans}`; x.fillText(new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }), 9, 46, W - 18);
      const im = await out.embedJpg(await (await jpg(c, 0.95)).arrayBuffer()), { x: bx, y: by, width } = pg.getCropBox(), rot = ((pg.getRotation().angle % 360) + 360) % 360; await im.embed(); const s = Math.min(1, width / 260), R = rot === 0 ? [bx + 24, by + 24] : null; if (R) { rect = [R[0], R[1], R[0] + W * s, R[1] + H * s]; const form = await raw(ctx, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Resources: { XObject: { Im: im.ref } } }, Files.bytes(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`)); ap = { AP: { N: form } }; } }
    const wid = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: rect, V: sig, T: L.PDFString.of('Signature' + Date.now().toString(36)), F: 132, P: pg.ref, ...ap })); pg.node.addAnnot(wid);
    let af = out.catalog.lookup(N('AcroForm')); if (!af) { af = ctx.obj({ Fields: [] }); out.catalog.set(N('AcroForm'), ctx.register(af)); } if (!af.lookup(N('Fields'))) af.set(N('Fields'), ctx.obj([])); af.lookup(N('Fields')).push(wid); af.set(N('SigFlags'), ctx.obj(3)); af.delete(N('XFA'));
  }
  const find = (d, s, from = 0) => { const b = Files.bytes(s); outer: for (let i = from; i <= d.length - b.length; i++) { for (let k = 0; k < b.length; k++) if (d[i + k] !== b[k]) continue outer; return i; } return -1; };
  const bin = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return s; };
  async function sign(d, cert) {
    const F = await forgeLib(), zero = find(d, '<' + '0'.repeat(ROOM * 2) + '>'), br = find(d, '/**********'); if (zero < 0 || br < 0) throw new Error('the signature could not be placed'); const end = zero + ROOM * 2 + 2, start = d.lastIndexOf(91, br), stop = d.indexOf(93, br), text = `[0 ${zero} ${end} ${d.length - end}]`; d.set(Files.bytes(text.padEnd(stop - start + 1)), start);
    const p7 = F.pkcs7.createSignedData(), all = new Uint8Array(d.length - (end - zero)); all.set(d.subarray(0, zero)); all.set(d.subarray(end), zero); p7.content = F.util.createBuffer(bin(all)); cert.chain.forEach(c => p7.addCertificate(c)); const o = F.pki.oids;
    p7.addSigner({ key: cert.key, certificate: cert.cert, digestAlgorithm: o.sha256, authenticatedAttributes: [{ type: o.contentType, value: o.data }, { type: o.messageDigest }, { type: o.signingTime, value: new Date() }] }); p7.sign({ detached: true });
    const der = F.util.bytesToHex(F.asn1.toDer(p7.toAsn1()).getBytes()); if (der.length > ROOM * 2) throw new Error('this certificate is too large to fit'); d.set(Files.bytes(der), zero + 1); return d;
  }

  /* ---------- checking signatures ---------- */
  async function check(file) {
    const F = await forgeLib(), d = new Uint8Array(await file.arrayBuffer()), text = new TextDecoder('latin1').decode(d), out = [];
    for (const m of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) {
      const [a, b, c, e] = m.slice(1).map(Number), r = { state: 'unknown' }; out.push(r);
      try {
        if (a !== 0 || c < b || c + e > d.length) { r.state = 'bad'; r.why = 'The signature record is damaged.'; continue; } const gap = text.slice(b, c); if (!/^<[0-9a-fA-F\s]*>$/.test(gap)) { r.state = 'bad'; r.why = 'The signature does not cover the right part of the file.'; continue; } r.whole = c + e >= d.length - 2;
        const all = new Uint8Array(b + e); all.set(d.subarray(0, b)); all.set(d.subarray(c, c + e), b); const der = F.util.hexToBytes(gap.replace(/[<>\s]/g, '')), asn = F.asn1.fromDer(der, { strict: false, parseAllBytes: false }), sd = asn.value[1].value[0], X = F.asn1;
        const certs = [], signers = sd.value.at(-1).value; for (const v of sd.value) if (v.tagClass === X.Class.CONTEXT_SPECIFIC && v.type === 0) for (const x of v.value) try { certs.push(F.pki.certificateFromAsn1(x)); } catch { r.other = true; }
        const si = signers[0].value, serial = F.util.bytesToHex(si[1].value[1]?.value || '').replace(/^0+/, ''), crt = certs.find(k => k.serialNumber.replace(/^0+/, '') === serial); const alg = X.derToOid(si[2].value[0].value), H = { [F.pki.oids.sha256]: ['SHA-256', 'sha256'], [F.pki.oids.sha384]: ['SHA-384', 'sha384'], [F.pki.oids.sha512]: ['SHA-512', 'sha512'], [F.pki.oids.sha1]: ['SHA-1', 'sha1'] }[alg];
        if (crt) Object.assign(r, { name: nameOf(crt.subject), issuer: nameOf(crt.issuer), self: crt.isIssuer(crt), from: crt.validity.notBefore, to: crt.validity.notAfter }); if (!crt || !H) { r.why = 'This kind of signature cannot be checked here.'; continue; } r.weak = alg === F.pki.oids.sha1;
        const digest = bin(new Uint8Array(await crypto.subtle.digest(H[0], all))), attrs = si[3].tagClass === X.Class.CONTEXT_SPECIFIC ? si[3] : null, sv = si[attrs ? 5 : 4].value; let signedBytes;
        if (attrs) { let md = ''; for (const t of attrs.value) { const o = X.derToOid(t.value[0].value), v = t.value[1].value[0]; if (o === F.pki.oids.messageDigest) md = v.value; if (o === F.pki.oids.signingTime) r.when = v.type === X.Type.UTCTIME ? X.utcTimeToDate(v.value) : X.generalizedTimeToDate(v.value); } if (md !== digest) { r.state = 'changed'; continue; } signedBytes = X.toDer(X.create(X.Class.UNIVERSAL, X.Type.SET, true, attrs.value)).getBytes(); }
        const md = F.md[H[1]].create(); if (attrs) md.update(signedBytes); else md.update(bin(all)); let good = false; try { good = crt.publicKey.verify(md.digest().getBytes(), sv); } catch { good = false; } r.state = good ? 'good' : 'bad'; if (!good) r.why = 'The signature does not match the certificate in the file.';
        if (good && r.when && (r.when < r.from || r.when > r.to)) r.late = true;
      } catch (x) { console.error(x); r.why = 'This kind of signature cannot be checked here.'; }
    }
    return out;
  }
  return { look, bring, render, raster, assemble, readCert, check, view, lib, forgeLib, openData, paint, jpg };
})();
