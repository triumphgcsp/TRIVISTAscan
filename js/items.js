/* Things placed on a page: text, signatures, highlights, drawings, stamps, pictures.
   x and y are the centre, as a share of the page's width and height. Sizes are a share of the
   page's longest side, so they stay true when the page is turned. */
'use strict';
const Items = (() => {
  const FONTS = {
    sans: 'Anek, "Noto Sans Tamil", "Noto Sans Devanagari", system-ui, sans-serif', serif: 'Georgia, "Noto Serif", "Noto Serif Tamil", serif', mono: '"Courier New", "Noto Sans Mono", monospace',
    dance: 'Dancing, "Noto Sans Tamil", cursive', vibes: 'Vibes, "Noto Sans Tamil", cursive', caveat: 'Caveat, "Noto Sans Tamil", cursive'
  };
  const pad = document.createElement('canvas').getContext('2d'), LINE = 1.25;
  const fontOf = (it, px) => `${it.italic ? 'italic ' : ''}${it.bold ? 700 : 400} ${px}px ${FONTS[it.font] || FONTS.sans}`;
  const id = () => Math.random().toString(36).slice(2, 10);

  /* works out the box of text and stamps from what they say */
  function measure(it) {
    if (it.type === 'text') {
      pad.font = fontOf(it, 100); const ls = it.text.split('\n');
      it.w = Math.max(0.3, ...ls.map(l => pad.measureText(l).width / 100)) * it.size; it.h = ls.length * LINE * it.size;
    } else if (it.type === 'stamp') {
      pad.font = `700 100px ${FONTS.sans}`; const a = pad.measureText(it.text).width / 100;
      pad.font = `500 45px ${FONTS.sans}`; const b = it.sub ? pad.measureText(it.sub).width / 100 : 0;
      it.w = (Math.max(a, b) + 0.9) * it.size; it.h = (it.sub ? 2.15 : 1.65) * it.size;
    }
    return it;
  }
  const pics = new WeakMap();
  const HAND = { dance: 'Dancing', vibes: 'Vibes', caveat: 'Caveat' };
  const load = async items => { if (items.some(i => i.type === 'text' || i.type === 'stamp')) await Promise.all([document.fonts.load('20px Anek'), ...items.filter(i => HAND[i.font]).map(i => document.fonts.load('20px ' + HAND[i.font]))]); for (const it of items) if (it.blob && !pics.has(it.blob)) pics.set(it.blob, await createImageBitmap(it.blob)); };

  /* draws at the item's own centre, in pixels; S is the page's longest side */
  function body(c, it, S) {
    const w = it.w * S, h = it.h * S; c.globalAlpha *= it.alpha ?? 1; c.lineCap = c.lineJoin = 'round';
    if (it.type === 'text') {
      const px = it.size * S; c.font = fontOf(it, px); c.fillStyle = it.color; c.textBaseline = 'alphabetic';
      it.text.split('\n').forEach((l, i) => c.fillText(l, -w / 2, -h / 2 + px * (i * LINE + 0.95)));
    } else if (it.type === 'cover') { c.fillStyle = it.color; c.fillRect(-w / 2, -h / 2, w, h); }
    else if (it.type === 'mark') {
      c.fillStyle = it.color; const t = Math.max(1, Math.min(h * 0.09, S * 0.003));
      if (it.kind === 'highlight') c.fillRect(-w / 2, -h / 2, w, h); else c.fillRect(-w / 2, it.kind === 'underline' ? h / 2 - t : h * 0.06 - t / 2, w, t);
    } else if (it.type === 'ink') {
      c.strokeStyle = c.fillStyle = it.color; c.lineWidth = it.width * S;
      for (const s of it.strokes) {
        c.beginPath(); const p = s.map(([x, y]) => [x * w, y * h]);
        if (p.length < 2) { c.arc(p[0][0], p[0][1], it.width * S / 2, 0, 7); c.fill(); continue; }
        c.moveTo(...p[0]); for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
        c.lineTo(...p.at(-1)); c.stroke();
      }
    } else if (it.type === 'shape') {
      c.strokeStyle = it.color; const t = c.lineWidth = it.width * S, a = w / 2 - t / 2, b = h / 2 - t / 2; c.beginPath();
      if (it.kind === 'box') c.rect(-a, -b, 2 * a, 2 * b);
      if (it.kind === 'circle') c.ellipse(0, 0, Math.abs(a), Math.abs(b), 0, 0, 7);
      if (it.kind === 'tick') { c.moveTo(-a, b * 0.1); c.lineTo(-a * 0.25, b); c.lineTo(a, -b); }
      if (it.kind === 'cross') { c.moveTo(-a, -b); c.lineTo(a, b); c.moveTo(a, -b); c.lineTo(-a, b); }
      if (it.kind === 'line' || it.kind === 'arrow') { c.moveTo(-a, 0); c.lineTo(a, 0); if (it.kind === 'arrow') { const k = Math.min(b, a * 0.6); c.moveTo(a - k, -k); c.lineTo(a, 0); c.lineTo(a - k, k); } }
      c.stroke();
    } else if (it.type === 'stamp') {
      const px = it.size * S, t = px * 0.09; c.strokeStyle = c.fillStyle = it.color; c.lineWidth = t; c.beginPath(); c.roundRect(-w / 2 + t, -h / 2 + t, w - 2 * t, h - 2 * t, px * 0.28); c.stroke();
      c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.font = `700 ${px}px ${FONTS.sans}`; c.fillText(it.text, 0, it.sub ? px * 0.08 : px * 0.34);
      if (it.sub) { c.font = `500 ${px * 0.45}px ${FONTS.sans}`; c.fillText(it.sub, 0, px * 0.68); } c.textAlign = 'start';
    } else if (it.type === 'image') { const b = pics.get(it.blob); if (b) { c.imageSmoothingQuality = 'high'; c.drawImage(b, -w / 2, -h / 2, w, h); } }
  }
  function draw(c, it, W, H) {
    c.save(); c.translate(it.x * W, it.y * H); c.rotate((it.rot || 0) * Math.PI / 180);
    if (it.type === 'mark' && it.kind === 'highlight') c.globalCompositeOperation = 'multiply';
    body(c, it, Math.max(W, H)); c.restore();
  }
  /* the page turned a quarter to the right: everything on it turns with it */
  const turn = its => (its || []).map(it => ({ ...it, x: 1 - it.y, y: it.x, rot: ((it.rot || 0) + 90) % 360 }));
  /* pointer position in the item's own frame, in pixels from its centre */
  function local(it, px, py, W, H) { const a = -(it.rot || 0) * Math.PI / 180, x = px - it.x * W, y = py - it.y * H; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; }
  const hit = (it, px, py, W, H, pad = 0) => { const S = Math.max(W, H), [x, y] = local(it, px, py, W, H); return Math.abs(x) <= it.w * S / 2 + pad && Math.abs(y) <= it.h * S / 2 + pad; };

  /* one picture of an item for the PDF; the same signature on fifty pages is stored once */
  const keyOf = async it => JSON.stringify({ ...it, x: 0, y: 0, rot: 0, id: 0, blob: it.blob ? await sum(it.blob) : 0 });
  const sums = new WeakMap();
  async function sum(b) { if (!sums.has(b)) sums.set(b, Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))).join()); return sums.get(b); }
  async function picture(it, longPt) { // longPt: longest side of the page in points
    await load([it]);
    if (it.type === 'image' && it.blob.type === 'image/jpeg' && (it.alpha ?? 1) === 1) { const b = pics.get(it.blob); return { jpeg: it.blob, w: b.width, h: b.height, pad: 0 }; }
    const S = longPt * (300 / 72), edge = it.type === 'ink' ? it.width * S : 2, k = Math.min(1, 2600 / (Math.max(it.w, it.h) * S + 2 * edge)), T = S * k, e = Math.ceil(edge * k);
    const w = Math.max(1, Math.ceil(it.w * T + 2 * e)), h = Math.max(1, Math.ceil(it.h * T + 2 * e)), c = new OffscreenCanvas(w, h), x = c.getContext('2d');
    x.translate(w / 2, h / 2); body(x, it, T);
    return { rgba: x.getImageData(0, 0, w, h).data, w, h, fw: w / T, fh: h / T };
  }
  /* placing matrix for the PDF, given the page picture's box in points */
  function place(it, pic, iw, ih, ox, oy) {
    const S = Math.max(iw, ih), w = (pic.fw ?? it.w) * S, h = (pic.fh ?? it.h) * S, a = -(it.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), X = ox + it.x * iw, Y = oy + (1 - it.y) * ih;
    return [c * w, s * w, -s * h, c * h, X - (c * w - s * h) / 2, Y - (s * w + c * h) / 2];
  }
  /* typed text, so that it can be searched in the PDF */
  const textLines = (its, w, h) => {
    const S = Math.max(w, h), out = [];
    for (const it of its) if (it.type === 'text' && !(it.rot % 360) && !it.water) it.text.split('\n').forEach((l, i) => {
      if (!l.trim()) return; pad.font = fontOf(it, 100); let x = it.x - it.w * S / w / 2; const sp = pad.measureText(' ').width, words = []; let at = 0;
      for (const t of l.split(' ')) { const n = pad.measureText(t).width; if (t) words.push({ t, x0: x + at / 100 * it.size * S / w, x1: x + (at + n) / 100 * it.size * S / w }); at += n + sp; }
      const y = it.y - it.h * S / h / 2 + it.size * S / h * (i * LINE + 0.1); out.push({ y0: y, y1: y + it.size * S / h, words });
    });
    return out;
  };
  /* leaves out words that a cover hides */
  const visible = (lines, its, w, h) => {
    const cov = (its || []).filter(i => i.type === 'cover'); if (!cov.length) return lines || [];
    return (lines || []).map(l => ({ ...l, words: l.words.filter(o => !cov.some(c => hit(c, (o.x0 + o.x1) / 2 * w, (l.y0 + l.y1) / 2 * h, w, h, 0))) })).filter(l => l.words.length);
  };
  return { FONTS, id, measure, load, body, draw, turn, local, hit, keyOf, picture, place, textLines, visible, fontOf };
})();
