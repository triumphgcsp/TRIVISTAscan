/* Writes PDF, ZIP and Word files piece by piece, so a long document never has to fit in memory at once. */
'use strict';
const Files = (() => {
  const enc = new TextEncoder();
  const bytes = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
  const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  const hex = b => Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
  const utf16 = s => { let o = ''; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o; };
  async function deflate(b) {
    if (!self.CompressionStream) return null;
    return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  }

  /* ---------- password protection: AES-256, PDF 2.0 (revision 6) ---------- */
  const S = self.crypto && crypto.subtle;
  async function aes(key, iv, data, pad) {
    const k = await S.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
    const o = new Uint8Array(await S.encrypt({ name: 'AES-CBC', iv }, k, data));
    return pad ? o : o.subarray(0, data.length);
  }
  const sha = async (n, d) => new Uint8Array(await S.digest('SHA-' + n, d));
  async function hash(pw, salt, u) {
    let K = await sha(256, join(pw, salt, u)), E = new Uint8Array([0]);
    for (let i = 0; i < 64 || E[E.length - 1] > i - 32; i++) {
      const one = join(pw, K, u), K1 = new Uint8Array(one.length * 64);
      for (let k = 0; k < 64; k++) K1.set(one, k * one.length);
      E = await aes(K.slice(0, 16), K.slice(16, 32), K1);
      let m = 0; for (let k = 0; k < 16; k++) m += E[k];
      K = await sha([256, 384, 512][m % 3], E);
    }
    return K.slice(0, 32);
  }
  async function lock(password) {
    const pw = enc.encode(password.normalize('NFKC')).slice(0, 127), none = new Uint8Array(0), zero = new Uint8Array(16);
    const rnd = n => crypto.getRandomValues(new Uint8Array(n)), key = rnd(32), us = rnd(16), os = rnd(16);
    const U = join(await hash(pw, us.slice(0, 8), none), us), UE = await aes(await hash(pw, us.slice(8), none), zero, key);
    const owner = rnd(24); // nobody needs a second password, so the owner one is random
    const O = join(await hash(owner, os.slice(0, 8), U), os), OE = await aes(await hash(owner, os.slice(8), U), zero, key);
    const perms = await aes(key, zero, join(new Uint8Array([252, 255, 255, 255, 255, 255, 255, 255]), bytes('Tadb'), rnd(4)));
    return {
      dict: `<</Filter/Standard/V 5/R 6/Length 256/CF<</StdCF<</CFM/AESV3/AuthEvent/DocOpen/Length 32>>>>/StmF/StdCF/StrF/StdCF/P -4/EncryptMetadata true/U<${hex(U)}>/UE<${hex(UE)}>/O<${hex(O)}>/OE<${hex(OE)}>/Perms<${hex(perms)}>>>`,
      async seal(b) { const iv = rnd(16); return join(iv, await aes(key, iv, b, true)); }
    };
  }

  /* ---------- PDF ---------- */
  /* splits a see-through picture into colour and transparency */
  function layers({ rgba, w, h }) {
    const rgb = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
    for (let i = 0, j = 0, k = 0; k < a.length; i += 4, j += 3, k++) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; a[k] = rgba[i + 3]; }
    return [rgb, a];
  }
  const num = v => +v.toFixed(5);
  /* unseen words over the picture, so that the page can be searched and copied */
  function textOps(lines, iw, ih, ox, oy, f = v => v.toFixed(2)) {
    if (!lines || !lines.length) return '';
    let text = 'BT\n3 Tr\n';
    for (const l of lines) {
      const size = Math.max(2, (l.y1 - l.y0) * ih * 0.8), y = oy + (1 - l.y1 + (l.y1 - l.y0) * 0.2) * ih;
      l.words.forEach((w, j) => {
        const next = l.words[j + 1], s = next ? w.t + ' ' : w.t, end = next && next.x0 > w.x0 ? next.x0 : w.x1, width = Math.max(1, (end - w.x0) * iw);
        text += `/TvT ${f(size)} Tf ${f(100 * width / (s.length * 0.5 * size))} Tz 1 0 0 1 ${f(ox + w.x0 * iw)} ${f(y)} Tm <${utf16(s)}> Tj\n`;
      });
    }
    return text + 'ET\n';
  }
  const CMAP = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo\n<< /Registry (Adobe)\n/Ordering (UCS)\n/Supplement 0\n>> def\n/CMapName /Adobe-Identify-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  const gidMap = () => { const map = new Uint8Array(131072); for (let i = 1; i < map.length; i += 2) map[i] = 1; return map; };
  const SHEETS = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] };
  /* pages: count; getPage(i) -> {blob (JPEG), w, h, lines}; words sit, unseen, over the picture */
  async function pdf({ count, getPage, title, size, password, font, onPage }) {
    const parts = [], at = []; let pos = 0;
    const put = x => { if (typeof x === 'string') x = bytes(x); parts.push(x); pos += x.size ?? x.length; };
    const L = password ? await lock(password) : null;
    const obj = (n, body) => { at[n] = pos; put(`${n} 0 obj\n${body}\nendobj\n`); };
    const str = async h => L ? `<${hex(await L.seal(Uint8Array.from(h.match(/../g) || [], v => parseInt(v, 16))))}>` : `<${h}>`;
    async function stream(n, dict, data, pack) {
      if (pack) { const z = await deflate(data); if (z) { data = z; dict += '/Filter/FlateDecode'; } }
      if (L) data = await L.seal(data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data);
      at[n] = pos;
      put(`${n} 0 obj\n<<${dict}/Length ${data.size ?? data.length}>>\nstream\n`);
      put(L ? new Blob([data]) : data); put('\nendstream\nendobj\n');
    }
    put('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
    obj(1, '<</Type/Catalog/Pages 2 0 R>>');
    obj(3, '<</Type/Font/Subtype/Type0/BaseFont/GlyphLessFont/Encoding/Identity-H/DescendantFonts[4 0 R]/ToUnicode 6 0 R>>');
    obj(4, '<</Type/Font/Subtype/CIDFontType2/BaseFont/GlyphLessFont/CIDToGIDMap 5 0 R/DW 500/FontDescriptor 7 0 R/CIDSystemInfo<</Ordering ' + await str(hex(bytes('Identity'))) + '/Registry ' + await str(hex(bytes('Adobe'))) + '/Supplement 0>>>>');
    await stream(5, '', gidMap(), true);
    await stream(6, '', bytes(CMAP), true);
    obj(7, '<</Type/FontDescriptor/FontName/GlyphLessFont/Ascent 1000/Descent -1/CapHeight 1000/Flags 5/FontBBox[0 0 500 1000]/ItalicAngle 0/StemV 80/FontFile2 8 0 R>>');
    await stream(8, `/Length1 ${font.length}`, font, true);
    const now = new Date(), two = v => String(v).padStart(2, '0');
    const when = `D:${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
    obj(9, `<</Title ${await str('feff' + utf16(title))}/Creator ${await str(hex(bytes('TRIVISTA Scan')))}/CreationDate ${await str(hex(bytes(when)))}>>`);
    let n = 10; const kids = [], seen = new Map();
    for (let i = 0; i < count; i++) {
      const p = await getPage(i); if (!p) continue;
      const A = SHEETS[size]; let PW, PH, k, ox = 0, oy = 0;
      if (A) { [PW, PH] = p.w > p.h ? [A[1], A[0]] : A; k = Math.min(PW / p.w, PH / p.h); ox = (PW - p.w * k) / 2; oy = (PH - p.h * k) / 2; }
      else { k = 841.89 / Math.max(p.w, p.h); PW = p.w * k; PH = p.h * k; }
      const iw = p.w * k, ih = p.h * k, f = v => v.toFixed(2);
      let text = `q ${f(iw)} 0 0 ${f(ih)} ${f(ox)} ${f(oy)} cm /Im0 Do Q\n`;
      // things placed on the page; one that repeats, such as a watermark, is written once
      let xo = '';
      for (const [q, o] of (p.over || []).entries()) {
        const pic = await o.picture(PW, PH); let ref = seen.get(o.key);
        if (!ref) {
          ref = n++; seen.set(o.key, ref); const base = `/Type/XObject/Subtype/Image/Width ${pic.w}/Height ${pic.h}/BitsPerComponent 8`;
          if (pic.jpeg) await stream(ref, base + '/ColorSpace/DeviceRGB/Filter/DCTDecode', pic.jpeg);
          else { const [rgb, a] = layers(pic), sm = n++; await stream(sm, base + '/ColorSpace/DeviceGray', a, true); await stream(ref, base + `/ColorSpace/DeviceRGB/SMask ${sm} 0 R`, rgb, true); }
        }
        xo += `/O${q} ${ref} 0 R`; text += `q ${o.multiply ? '/TvM gs ' : ''}${o.place(pic, iw, ih, ox, oy).map(num).join(' ')} cm /O${q} Do Q\n`;
      }
      text += textOps(p.lines, iw, ih, ox, oy);
      const [pg, ct, im] = [n++, n++, n++]; kids.push(pg);
      obj(pg, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${f(PW)} ${f(PH)}]/Contents ${ct} 0 R/Resources<</XObject<</Im0 ${im} 0 R${xo}>>/ExtGState<</TvM<</BM/Multiply>>>>/Font<</TvT 3 0 R>>>>>>`);
      await stream(ct, '', bytes(text), true);
      if (p.bits) await stream(im, `/Type/XObject/Subtype/Image/Width ${p.iw}/Height ${p.ih}/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 1/BitsPerComponent 1/Columns ${p.iw}>>`, p.bits);
      else await stream(im, `/Type/XObject/Subtype/Image/Width ${p.iw || p.w}/Height ${p.ih || p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.blob);
      onPage && onPage(i + 1);
    }
    obj(2, `<</Type/Pages/Count ${kids.length}/Kids[${kids.map(k => k + ' 0 R').join(' ')}]>>`);
    let extra = '';
    if (L) { obj(n, L.dict); extra = `/Encrypt ${n} 0 R`; n++; }
    const xref = pos, id = hex(crypto.getRandomValues(new Uint8Array(16)));
    let x = `xref\n0 ${n}\n0000000000 65535 f \n`;
    for (let i = 1; i < n; i++) x += String(at[i]).padStart(10, '0') + ' 00000 n \n';
    put(x + `trailer\n<</Size ${n}/Root 1 0 R/Info 9 0 R/ID[<${id}><${id}>]${extra}>>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* ---------- ZIP (stored) ---------- */
  const T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[i] = c; }
  const crc = b => { let c = -1; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  async function zip(count, getFile, type) {
    const parts = [], dir = []; let pos = 0;
    for (let i = 0; i < count; i++) {
      const { name, data } = await getFile(i), b = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : enc.encode(data), nm = enc.encode(name);
      const v = new DataView(new ArrayBuffer(26)), u2 = (o, x) => v.setUint16(o, x, true), u4 = (o, x) => v.setUint32(o, x, true);
      u2(0, 20); u2(2, 0x800); u2(4, 0); u2(6, 0); u2(8, 0x21); u4(10, crc(b)); u4(14, b.length); u4(18, b.length); u2(22, nm.length); u2(24, 0);
      const head = new Uint8Array(v.buffer), off = new Uint8Array(new Uint32Array([0, pos]).buffer);
      parts.push(bytes('PK\x03\x04'), head, nm, data instanceof Blob ? data : b);
      dir.push(bytes('PK\x01\x02\x14\x00'), head, new Uint8Array(6), off, nm);
      pos += 30 + nm.length + b.length;
    }
    const size = dir.reduce((n, x) => n + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, count, true); e.setUint16(10, count, true); e.setUint32(12, size, true); e.setUint32(16, pos, true);
    return new Blob([...parts, ...dir, e.buffer], { type: type || 'application/zip' });
  }

  /* ---------- Word ---------- */
  const xml = s => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function word(pages) { // pages: arrays of paragraphs
    const body = pages.map((ps, i) => (i ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '') +
      ps.map(p => `<w:p><w:r><w:t xml:space="preserve">${xml(p)}</w:t></w:r></w:p>`).join('')).join('');
    const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const f = [
      ['[Content_Types].xml', H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
      ['_rels/.rels', H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
      ['word/document.xml', H + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`]];
    return zip(3, i => ({ name: f[i][0], data: f[i][1] }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }
  /* reads back a ZIP written by this app */
  async function unzip(blob) {
    const tail = new DataView(await blob.slice(Math.max(0, blob.size - 22)).arrayBuffer()); if (tail.byteLength < 22 || tail.getUint32(0, true) !== 0x06054b50) throw new Error('this is not a TRIVISTA Scan backup file');
    const size = tail.getUint32(12, true), at = tail.getUint32(16, true); if (at + size > blob.size || size > 64e6) throw new Error('the backup file is damaged'); const d = new DataView(await blob.slice(at, at + size).arrayBuffer()), out = new Map(), dec = new TextDecoder();
    for (let i = 0; i < size;) { if (d.getUint32(i, true) !== 0x02014b50) throw new Error('the backup file is damaged'); const len = d.getUint32(i + 20, true), nl = d.getUint16(i + 28, true), x = d.getUint16(i + 30, true), c = d.getUint16(i + 32, true), off = d.getUint32(i + 42, true); if (d.getUint16(i + 10, true)) throw new Error('this is not a TRIVISTA Scan backup file'); const name = dec.decode(new Uint8Array(d.buffer, i + 46, nl)); if (off + 30 + nl + len > blob.size || out.has(name)) throw new Error('the backup file is damaged'); out.set(name, blob.slice(off + 30 + nl, off + 30 + nl + len)); i += 46 + nl + x + c; }
    return out;
  }
  return { pdf, zip, unzip, word, lock, deflate, layers, textOps, hex, utf16, bytes, CMAP, gidMap };
})();
