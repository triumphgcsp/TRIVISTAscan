/* The page editor: place, move, resize and change things on a page. Works with fingers, mouse and keyboard. */
'use strict';
const Editor = (() => {
  const A = () => window.App, INKS = ['#14203a', '#1546b8', '#c8101c', '#0b7a3b', '#ffffff'], GLOW = ['#ffe600', '#8ff0a4', '#ffb3d1', '#9fdcff'];
  let p, cv, c, bmp, W, H, items, sel, mode, undo, redo, view, dpr, ptr, drag, pinch, live, box, strip, dirty, faceTimer, opt = { color: INKS[1], glow: GLOW[0], width: 0.004, shape: 'tick' }, signing;
  const S = () => Math.max(W, H), snap = () => items.map(i => ({ ...i }));

  async function open(page, { cv: canvas, strip: s, sign, ask }) {
    close(); p = page; cv = canvas; strip = s; signing = sign; const b = await A().Store.get('blobs', p.id + ':p'); if (!b || p !== page) return;
    bmp = await createImageBitmap(b); W = bmp.width; H = bmp.height; items = (p.items || []).map(i => ({ ...i })); await Items.load(items); await document.fonts.load('20px Anek');
    c = cv.getContext('2d'); sel = null; mode = ''; undo = []; redo = []; ptr = new Map(); drag = pinch = live = null; view = null; resize();
    cv.onpointerdown = down; cv.onpointermove = move; cv.onpointerup = cv.onpointercancel = up; cv.onkeydown = key; cv.onwheel = e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); draw(); };
    bar(); watch.disconnect(); watch.observe(cv.parentElement); if (ask) Sign.pick(place);
  }
  const watch = new ResizeObserver(() => { if (p && bmp && view && (view.w !== cv.parentElement.clientWidth || view.h !== cv.parentElement.clientHeight)) resize(); });
  function close() { if (!p) return; watch.disconnect(); clearTimeout(faceTimer); if (dirty) A().face(p); dirty = false; bmp?.close(); bmp = null; p = null; if (cv) cv.onpointerdown = cv.onpointermove = cv.onpointerup = cv.onpointercancel = cv.onkeydown = cv.onwheel = null; }
  function resize() { // keep the whole page in view at first
    if (!p || !bmp) return; const r = cv.parentElement.getBoundingClientRect(); dpr = Math.min(3, devicePixelRatio || 1); cv.width = r.width * dpr; cv.height = r.height * dpr; cv.style.cssText = `left:0;top:0;width:${r.width}px;height:${r.height}px`;
    const k = Math.min((r.width - 20) / W, (r.height - 16) / H); if (view && view.k > view.min * 1.02) { const g = Math.max(view.k, k); view.x += (r.width - view.w) / 2; view.y += (r.height - view.h) / 2; Object.assign(view, { k: g, min: k, w: r.width, h: r.height }); fence(); } else view = { k, x: (r.width - W * k) / 2, y: (r.height - H * k) / 2, min: k, w: r.width, h: r.height }; draw();
  }
  const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, toPage = ([x, y]) => [(x - view.x) / view.k, (y - view.y) / view.k];
  function zoom(f, x, y) { const k = Math.min(view.min * 8, Math.max(view.min, view.k * f)), g = k / view.k; view.x = x - (x - view.x) * g; view.y = y - (y - view.y) * g; view.k = k; fence(); }
  function fence() { const w = cv.width / dpr, h = cv.height / dpr, f = (o, size, room) => size <= room ? (room - size) / 2 : Math.min(40, Math.max(room - size - 40, o)); view.x = f(view.x, W * view.k, w); view.y = f(view.y, H * view.k, h); }

  function draw() {
    if (!bmp) return; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y); c.imageSmoothingQuality = 'high'; c.drawImage(bmp, 0, 0);
    for (const i of items) Items.draw(c, i, W, H); if (live) Items.draw(c, live, W, H);
    if (mode === 'replace' && p.text) { c.lineWidth = 1.2 / view.k; c.strokeStyle = '#1546b8'; c.fillStyle = '#1546b81c'; for (const l of Items.visible(p.text.lines, items, W, H)) { const a = l.words[0].x0 * W - 3, b = l.words.at(-1).x1 * W + 3; c.fillRect(a, l.y0 * H - 2, b - a, (l.y1 - l.y0) * H + 4); c.strokeRect(a, l.y0 * H - 2, b - a, (l.y1 - l.y0) * H + 4); } }
    if (sel) { const q = corners(sel).map(([x, y]) => [x * view.k + view.x, y * view.k + view.y]); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.lineWidth = 2; c.strokeStyle = '#1f6feb'; c.beginPath(); q.forEach(a => c.lineTo(...a)); c.closePath(); c.stroke(); for (const [n, a] of Object.entries(handles(q))) { c.beginPath(); c.arc(...a, 10, 0, 7); c.fillStyle = n === 'turn' ? '#ffcc00' : '#fff'; c.fill(); c.stroke(); } }
  }
  const corners = i => { const a = (i.rot || 0) * Math.PI / 180, w = i.w * S() / 2, h = i.h * S() / 2; return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [i.x * W + x * Math.cos(a) - y * Math.sin(a), i.y * H + x * Math.sin(a) + y * Math.cos(a)]); };
  const handles = q => { const mx = (q[0][0] + q[1][0]) / 2, my = (q[0][1] + q[1][1]) / 2, dx = q[0][0] - q[3][0], dy = q[0][1] - q[3][1], n = Math.hypot(dx, dy) || 1; return { size: q[2], ...(sel.type === 'mark' || sel.type === 'cover' ? {} : { turn: [mx + dx / n * 30, my + dy / n * 30] }) }; };
  const free = i => ['cover', 'mark', 'shape'].includes(i.type);

  function commit(before, redraw = true) { undo.push(before); if (undo.length > 60) undo.shift(); redo = []; save(); if (redraw) { bar(); draw(); } }
  function save() { const q = p; q.items = snap(); dirty = true; A().savePage(q).catch(A().failed); clearTimeout(faceTimer); faceTimer = setTimeout(() => { dirty = false; A().face(q); }, 900); }
  async function back(from, to) { if (!from.length) return; to.push(snap()); items = from.pop(); sel = null; await Items.load(items); save(); bar(); draw(); }
  async function place(it) { // puts a new thing in the middle of what is being looked at
    if (!p) return; const b = snap(), [x, y] = toPage([cv.width / dpr / 2, cv.height / dpr / 2]); const n = Items.measure({ id: Items.id(), x: Math.min(0.85, Math.max(0.15, x / W)), y: Math.min(0.92, Math.max(0.08, y / H)), rot: 0, ...it });
    await Items.load([n]); items.push(n); sel = n; mode = ''; commit(b);
  }

  function down(e) {
    cv.focus({ preventScroll: true }); cv.setPointerCapture(e.pointerId); const a = pt(e); ptr.set(e.pointerId, a); e.preventDefault();
    if (ptr.size === 2) { if (drag?.before && drag.moved) items = drag.before; drag = live = null; const [u, v] = [...ptr.values()]; pinch = { d: Math.hypot(u[0] - v[0], u[1] - v[1]), m: [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2] }; return draw(); }
    if (ptr.size > 2) return; const [x, y] = toPage(a), tol = 14 / view.k;
    if (sel && !mode) for (const [n, h] of Object.entries(handles(corners(sel).map(([X, Y]) => [X * view.k + view.x, Y * view.k + view.y])))) if (Math.hypot(h[0] - a[0], h[1] - a[1]) < 26) { drag = { kind: n, before: snap(), start: { ...sel }, x, y }; return; }
    if (!mode) { const i = items.findLast(i => Items.hit(i, x, y, W, H, tol)); if (i !== sel) { sel = i || null; bar(); } drag = i ? { kind: 'move', before: snap(), start: { ...i }, x, y } : { kind: 'pan', a }; return draw(); }
    if (mode === 'text') { drag = null; const at = { x: x / W, y: y / H }; return typeText({}, t => add({ type: 'text', ...at, ...t }, true)); }
    if (mode === 'replace') return swap(x, y);
    const b = { id: Items.id(), x: x / W, y: y / H, rot: 0, w: 0, h: 0 };
    if (mode === 'draw') { drag = { kind: 'ink', pts: [[x, y]] }; live = inkOf(drag.pts); } else { drag = { kind: 'box', x, y }; live = { ...b, ...make() }; } draw();
  }
  const make = () => mode === 'cover' ? { type: 'cover', color: '#ffffff' } : mode === 'shape' ? { type: 'shape', kind: opt.shape, color: opt.color, width: opt.width } : { type: 'mark', kind: mode, color: mode === 'highlight' ? opt.glow : opt.color };
  const inkOf = pts => { const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(2, Math.max(...xs) - x0), h = Math.max(2, Math.max(...ys) - y0), X = x0 + w / 2, Y = y0 + h / 2; return { id: Items.id(), type: 'ink', color: opt.color, width: opt.width, x: X / W, y: Y / H, rot: 0, w: w / S(), h: h / S(), strokes: [pts.map(([a, b]) => [(a - X) / w, (b - Y) / h])] }; };
  function move(e) {
    if (!ptr.has(e.pointerId)) return; const a = pt(e); ptr.set(e.pointerId, a);
    if (pinch && ptr.size > 1) { const [u, v] = [...ptr.values()], d = Math.hypot(u[0] - v[0], u[1] - v[1]), m = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]; view.x += m[0] - pinch.m[0]; view.y += m[1] - pinch.m[1]; zoom(d / pinch.d, ...m); pinch = { d, m }; return draw(); }
    if (!drag) return; const [x, y] = toPage(a);
    if (drag.kind === 'pan') { view.x += a[0] - drag.a[0]; view.y += a[1] - drag.a[1]; drag.a = a; fence(); return draw(); }
    if (drag.kind === 'ink') { const l = drag.pts.at(-1); if (Math.hypot(x - l[0], y - l[1]) * view.k > 1.5) { drag.pts.push([x, y]); live = inkOf(drag.pts); draw(); } return; }
    if (drag.kind === 'box') { const line = live.type === 'shape' && (live.kind === 'line' || live.kind === 'arrow'), dx = x - drag.x, dy = y - drag.y; live.x = (x + drag.x) / 2 / W; live.y = (y + drag.y) / 2 / H; if (line) { live.w = Math.hypot(dx, dy) / S(); live.h = live.width * 7; live.rot = Math.atan2(dy, dx) * 180 / Math.PI; } else { live.w = Math.abs(dx) / S(); live.h = Math.abs(dy) / S(); } return draw(); }
    if (Math.hypot(x - drag.x, y - drag.y) * view.k < 3 && !drag.moved) return; drag.moved = true; const s = drag.start;
    if (drag.kind === 'move') { sel.x = Math.min(1, Math.max(0, s.x + (x - drag.x) / W)); sel.y = Math.min(1, Math.max(0, s.y + (y - drag.y) / H)); }
    if (drag.kind === 'turn') { let r = Math.atan2(y - s.y * H, x - s.x * W) * 180 / Math.PI + 90; for (const q of [-180, -90, 0, 90, 180, 270]) if (Math.abs(r - q) < 4) r = q; sel.rot = Math.round((r + 360) % 360); }
    if (drag.kind === 'size') { const [lx, ly] = Items.local(s, x, y, W, H); // the opposite corner stays where it is
      let w, h; if (free(s)) { w = Math.max(0.008, lx / S() + s.w / 2); h = s.kind === 'line' || s.kind === 'arrow' ? s.h : Math.max(0.005, ly / S() + s.h / 2); } else { const f = Math.max(0.1, ((lx / S() + s.w / 2) * s.w + (ly / S() + s.h / 2) * s.h) / (s.w * s.w + s.h * s.h)); w = s.w * f; h = s.h * f; if (s.size) sel.size = s.size * f; if (s.type === 'ink') sel.width = s.width * f; }
      const r = (s.rot || 0) * Math.PI / 180, ox = (w - s.w) * S() / 2, oy = (h - s.h) * S() / 2; sel.w = w; sel.h = h; sel.x = s.x + (ox * Math.cos(r) - oy * Math.sin(r)) / W; sel.y = s.y + (ox * Math.sin(r) + oy * Math.cos(r)) / H; }
    draw();
  }
  function up(e) {
    ptr.delete(e.pointerId); if (pinch) { if (!ptr.size) pinch = null; return; } if (!drag) return; const d = drag; drag = null;
    if (d.kind === 'ink' || d.kind === 'box') { const n = live; live = null; if (e.type === 'pointercancel') return draw(); return finish(n, d); }
    if (d.moved) commit(d.before);
  }
  function finish(n, d) {
    const b = snap();
    if (d.kind === 'box') {
      if (n.w * S() * view.k < 8 && n.h * S() * view.k < 8) { if (n.type !== 'shape') return draw(); n.w = n.h = 0.03; if (n.kind === 'line' || n.kind === 'arrow') { n.w = 0.12; n.h = n.width * 7; } }
      if (n.type === 'mark') { const L = snapTo(n); if (L) { L.forEach(m => items.push(m)); return commit(b); } if (n.h * S() * view.k < 8) { n.h = 0.016; } }
      if (n.type === 'cover') n.color = tone(n).paper;
    }
    items.push(n); if (n.type === 'cover' || n.type === 'shape') { sel = n; if (n.type === 'cover') mode = ''; } commit(b);
  }
  /* marks follow the lines of writing when the text on the page is known */
  function snapTo(n) {
    if (!p.text) return null; const x0 = n.x * W - n.w * S() / 2, x1 = x0 + n.w * S(), y0 = n.y * H - n.h * S() / 2, y1 = y0 + n.h * S(), out = [];
    const ls = p.text.lines.filter(l => { const m = (l.y0 + l.y1) / 2 * H, q = (l.y1 - l.y0) * H / 2; return m > y0 - q && m < y1 + q; });
    ls.forEach((l, i) => { const ws = l.words.filter(w => (ls.length > 1 && i > 0 && i < ls.length - 1) || (w.x1 * W > x0 && w.x0 * W < x1)); if (!ws.length) return; const a = ws[0].x0 * W - 2, z = ws.at(-1).x1 * W + 2, h = (l.y1 - l.y0) * H; out.push({ ...n, id: Items.id(), x: (a + z) / 2 / W, y: (l.y0 + l.y1) / 2, w: (z - a) / S(), h: h * 1.08 / S() }); });
    return out.length ? out : null;
  }
  /* paper and ink colour under a box */
  function tone(n) {
    const w = Math.max(4, n.w * S()), h = Math.max(4, n.h * S()), t = new OffscreenCanvas(60, 30), x = t.getContext('2d'); x.drawImage(bmp, n.x * W - w / 2 - 3, n.y * H - h / 2 - 3, w + 6, h + 6, 0, 0, 60, 30);
    const d = x.getImageData(0, 0, 60, 30).data, q = []; for (let i = 0; i < d.length; i += 4) q.push([d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, d[i], d[i + 1], d[i + 2]]); q.sort((a, b) => a[0] - b[0]);
    const f = a => '#' + a.slice(1).map(v => v.toString(16).padStart(2, '0')).join(''), k = q.length, paper = q[Math.floor(k * 0.8)]; x.clearRect(0, 0, 60, 30);
    const big = new OffscreenCanvas(Math.min(900, w), Math.min(900, w) / w * h), y = big.getContext('2d'); y.drawImage(bmp, n.x * W - w / 2, n.y * H - h / 2, w, h, 0, 0, big.width, big.height); const e = y.getImageData(0, 0, big.width, big.height).data, z = []; for (let i = 0; i < e.length; i += 4) z.push([e[i] * 0.3 + e[i + 1] * 0.59 + e[i + 2] * 0.11, e[i], e[i + 1], e[i + 2]]); z.sort((a, b) => a[0] - b[0]);
    return { paper: f(paper), ink: f(z[Math.floor(z.length * 0.02)]) };
  }
  async function add(it, keep) { const b = snap(), n = Items.measure({ id: Items.id(), rot: 0, ...it }); if (keep) { n.x = Math.min(1 - n.w * S() / W / 2, n.x + n.w * S() / W / 2); if (n.x < 0.5 && n.w * S() > W) n.x = 0.5; } await Items.load([n]); items.push(n); sel = n; mode = ''; commit(b); }
  function swap(x, y) {
    const l = Items.visible(p.text.lines, items, W, H).find(l => y > l.y0 * H - 6 && y < l.y1 * H + 6 && x > l.words[0].x0 * W - 8 && x < l.words.at(-1).x1 * W + 8); if (!l) return;
    const x0 = l.words[0].x0, x1 = l.words.at(-1).x1, old = l.words.map(w => w.t).join(' '), cov = { type: 'cover', x: (x0 + x1) / 2, y: (l.y0 + l.y1) / 2, w: ((x1 - x0) * W + 6) / S(), h: ((l.y1 - l.y0) * H * 1.12 + 2) / S(), rot: 0 }, t = tone(cov); cov.color = t.paper;
    const one = Items.measure({ type: 'text', text: old, size: 1, font: 'sans' }).w - 0, size = Math.min((l.y1 - l.y0) * H / S() * 1.15, Math.max((l.y1 - l.y0) * H / S() * 0.6, (x1 - x0) * W / S() / one));
    typeText({ text: old, size, color: t.ink, title: 'Replace this line' }, async r => { const b = snap(); items.push({ id: Items.id(), ...cov }); if (r.text.trim()) { const n = Items.measure({ id: Items.id(), type: 'text', rot: 0, y: cov.y, ...r }); n.x = x0 + n.w * S() / W / 2; items.push(n); sel = n; } mode = ''; commit(b); }, true);
  }
  function typeText(o, done, empty) {
    const { el, sheet, chips, toast } = A(), t = { text: '', size: 0.02, color: opt.color === '#ffffff' ? INKS[0] : opt.color, font: 'sans', bold: false, ...o }, title = t.title; delete t.title;
    const ta = el('textarea', { value: t.text, className: 'short', 'aria-label': 'Text', placeholder: 'Type here' }), look = () => { ta.style.fontFamily = Items.FONTS[t.font]; ta.style.fontWeight = t.bold ? 700 : 400; };
    sheet(el('h2', { textContent: title || (o.text ? 'Change text' : 'Add text') }), ta, chips([['sans', 'Plain'], ['serif', 'Book'], ['mono', 'Typewriter'], ['dance', 'Handwriting']], [t.font], v => { t.font = v; look(); }), chips([[false, 'Normal'], [true, 'Bold']], [t.bold], v => { t.bold = v; look(); }), swatches(INKS.slice(0, 4).concat(INKS.includes(t.color) ? [] : [t.color]), t.color, v => { t.color = v; }),
      el('label', { className: 'slide' }, 'Size', el('input', { type: 'range', min: 8, max: 90, value: t.size * 1000, oninput() { t.size = this.value / 1000; } })), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: o.text ? 'Save' : 'Add', onclick: () => { if (!ta.value.trim() && !empty) return toast('Type something first.'); $close(); done({ ...t, text: ta.value.replace(/\s+$/, '') }); } })));
    look(); ta.focus();
  }
  const $close = () => document.querySelector('#sheet').close();
  const swatches = (list, on, pick) => { const { el } = A(), b = el('div', { className: 'chips dots' }); list.forEach(v => b.append(el('button', { type: 'button', 'aria-label': 'Colour ' + v, 'aria-pressed': v === on, style: `--dot:${v}`, onclick() { b.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === this)); pick(v); } }))); return b; };
  function key(e) { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (e.ctrlKey || e.metaKey) { if (e.key === 'z') { e.preventDefault(); e.shiftKey ? back(redo, undo) : back(undo, redo); } return; } if (!sel) return; if (d) { e.preventDefault(); const b = snap(); sel.x += d[0] * 0.004; sel.y += d[1] * 0.003; commit(b, false); draw(); } if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); drop(); } }
  const drop = () => { const b = snap(); items = items.filter(i => i !== sel); sel = null; commit(b); };
  const change = o => { const b = snap(); Object.assign(sel, o); Items.measure(sel); commit(b); };

  /* the same thing on other pages, in the same place */
  function spread() {
    const { el, sheet, toast, doc, pages, count } = A(), f = el('input', { className: 'field', placeholder: 'Such as 1-3, 6', 'aria-label': 'Page numbers', inputMode: 'text' }), it = { ...sel }, here = p, n = doc.order.length;
    const go = async list => { $close(); let k = 0; for (const i of list) { const q = pages.get(doc.order[i - 1]); if (!q || q === here) continue; q.items = [...(q.items || []), { ...it, id: Items.id() }]; await A().savePage(q); A().face(q); k++; } toast(k ? `Added to ${count(k, 'more page')}` : 'No other page was chosen.'); };
    sheet(el('h2', { textContent: 'Put this on more pages' }), el('p', { textContent: 'It goes in the same place on each page.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: `All ${n} pages`, onclick: () => go([...Array(n)].map((_, i) => i + 1)) }), f, el('button', { textContent: 'Only these pages', onclick: () => { const r = A().ranges(f.value, n); r ? go(r.flat()) : toast(`Type page numbers from 1 to ${n}, such as 1-3, 6.`); } })));
  }
  const TOOLS = [['text', 'Add text'], ['replace', 'Replace text'], ['highlight', 'Highlight'], ['underline', 'Underline'], ['strike', 'Strike out'], ['draw', 'Draw'], ['shape', 'Shapes'], ['cover', 'Cover']];
  const HINT = { text: 'Tap where the text should go.', replace: 'Tap a line to change it. The old line is covered and the new one printed on top.', highlight: 'Drag across the words.', underline: 'Drag across the words.', strike: 'Drag across the words.', draw: 'Draw with your finger. Use two fingers to zoom.', shape: 'Drag to draw it, or tap to place it.', cover: 'Drag over what you want to hide. It is removed for good from the files you save.' };
  function bar() {
    const { el, chips, toast } = A(), b = (t, f, o = {}) => el('button', { textContent: t, onclick: f, ...o }), row = (...k) => el('div', { className: 'row' }, ...k), out = [];
    if (sel) {
      if (sel.color && sel.type !== 'cover') out.push(swatches(sel.type === 'mark' && sel.kind === 'highlight' ? GLOW : INKS, sel.color, v => change({ color: v })));
      const r = row(b('OK', () => { sel = null; bar(); draw(); }, { 'aria-pressed': true })); if (sel.type === 'text') { const s = sel; r.append(b('Change text', () => typeText({ text: s.text, size: s.size, color: s.color, font: s.font, bold: s.bold }, t => { sel = s; const l = s.x - s.w * S() / W / 2; change(t); s.x = l + s.w * S() / W / 2; save(); draw(); }))); }
      if (sel.type !== 'mark' && sel.type !== 'cover') r.append(b(sel.alpha < 1 ? 'Solid' : 'See-through', () => change({ alpha: sel.alpha < 1 ? 1 : 0.4 })));
      r.append(b('Copy', () => { const n = { ...sel, id: Items.id(), x: Math.min(0.95, sel.x + 0.04), y: Math.min(0.97, sel.y + 0.04) }, a = snap(); items.push(n); sel = n; commit(a); })); if (A().doc.order.length > 1) r.append(b('More pages', spread)); r.append(b('Remove', drop, { className: 'warn' })); out.push(r);
    } else {
      if (mode) { out.push(el('p', { className: 'tip', textContent: HINT[mode] })); if (mode === 'highlight') out.push(swatches(GLOW, opt.glow, v => { opt.glow = v; })); if (['underline', 'strike', 'draw', 'shape'].includes(mode)) out.push(swatches(INKS, opt.color, v => { opt.color = v; }));
        if (mode === 'shape') out.push(chips([['tick', 'Tick'], ['cross', 'Cross'], ['box', 'Box'], ['circle', 'Circle'], ['arrow', 'Arrow'], ['line', 'Line']], [opt.shape], v => { opt.shape = v; })); if (mode === 'draw' || mode === 'shape') out.push(el('label', { className: 'slide' }, 'Thickness', el('input', { type: 'range', min: 1, max: 20, value: opt.width * 1000, oninput() { opt.width = this.value / 1000; } }))); }
      const list = signing ? [b('Signature', () => Sign.pick(place)), b('Stamp', () => Sign.stamp(place)), b('Date and time', () => Sign.date(place))] : TOOLS.map(([v, n]) => b(n, () => { if (mode === v) mode = ''; else if (v === 'replace' && !p.text?.lines?.length) return A().askOCR([p], () => { $close(); mode = 'replace'; bar(); draw(); }); else mode = v; bar(); draw(); }, { 'aria-pressed': mode === v }));
      if (!signing) list.push(b('Picture or logo', () => Sign.picture(place)), b('Stamp', () => Sign.stamp(place)), b('Date and time', () => Sign.date(place)));
      out.push(row(b('Undo', () => back(undo, redo), { disabled: !undo.length }), b('Redo', () => back(redo, undo), { disabled: !redo.length }), ...list));
    }
    const old = strip.querySelector('.row'), at = old?.scrollLeft || 0, was = !!old && !old.querySelector('.warn'); strip.replaceChildren(...out); if (was && !sel) strip.querySelector('.row').scrollLeft = at;
  }
  return { open, close, resize, get items() { return items; } };
})();

/* ---------- signatures, stamps, dates and pictures ---------- */
const Sign = (() => {
  const A = () => window.App, close = () => document.querySelector('#sheet').close(), INK = ['#14203a', '#1546b8', '#c8101c'];
  const list = async () => (await A().Store.keys('blobs')).filter(k => String(k).startsWith('sig:')).sort();
  async function trim(c, name = 'image/png') { // cut away the empty edge
    const x = c.getContext('2d'), { width: w, height: h } = c, d = x.getImageData(0, 0, w, h).data; let a = w, b = h, e = -1, f = -1; for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) if (d[(y * w + X) * 4 + 3] > 12) { if (X < a) a = X; if (X > e) e = X; if (y < b) b = y; if (y > f) f = y; }
    if (e < a) return null; const m = 6, o = document.createElement('canvas'); o.width = e - a + 1 + 2 * m; o.height = f - b + 1 + 2 * m; o.getContext('2d').drawImage(c, m - a, m - b); return new Promise(r => o.toBlob(r, name));
  }
  /* takes the paper away from a photo of a signature or a company seal */
  async function lift(file) {
    const b = await createImageBitmap(file), k = Math.min(1, 1100 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; const x = c.getContext('2d'); x.drawImage(b, 0, 0, c.width, c.height);
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data, n = c.width * c.height; let clear = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 128) clear++; if (clear > n * 0.1) return trim(c);
    const w = c.width, h = c.height, g = 32, gw = Math.ceil(w / g), gh = Math.ceil(h / g), bg = new Float32Array(gw * gh); for (let Y = 0; Y < gh; Y++) for (let X = 0; X < gw; X++) { const v = []; for (let y = Y * g; y < Math.min(h, (Y + 2) * g); y += 3) for (let q = X * g; q < Math.min(w, (X + 2) * g); q += 3) { const i = (y * w + q) * 4; v.push(Math.min(d[i], d[i + 1], d[i + 2])); } v.sort((a, b) => a - b); bg[Y * gw + X] = v[Math.floor(v.length * 0.8)]; }
    for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) { const i = (y * w + q) * 4, t = bg[((y / g) | 0) * gw + ((q / g) | 0)], v = Math.min(d[i], d[i + 1], d[i + 2]), a = Math.min(1, Math.max(0, (t - v) / Math.max(30, t) - 0.16) / 0.3); d[i + 3] = a * 255; for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * 0.85; }
    x.putImageData(im, 0, 0); return trim(c);
  }
  const put = async (place, blob, w = 0.26) => { const b = await createImageBitmap(blob); await place({ type: 'image', blob, w, h: w * b.height / b.width, sig: true }); b.close(); };
  async function pick(place) {
    const { el, sheet, Store } = A(), keys = await list(); if (!keys.length) return make(place); const g = el('div', { className: 'sigs' });
    for (const k of keys) { const b = await Store.get('blobs', k), u = URL.createObjectURL(b); g.append(el('div', {}, el('button', { 'aria-label': 'Use this signature', onclick: () => { close(); put(place, b); } }, el('img', { src: u, alt: 'Saved signature' })), el('button', { className: 'txt warn', textContent: 'Delete', onclick: async e => { await Store.del('blobs', k); e.target.parentElement.remove(); } }))); }
    sheet(el('h2', { textContent: 'Your signatures' }), g, el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'New signature', onclick: () => make(place) })), note());
  }
  const note = () => A().el('p', { className: 'note', textContent: 'This is an electronic signature: a picture of your signature on the page. It is not a certificate-based digital signature. Use “Sign with certificate” when you save, if you need one.' });
  function make(place) {
    const { el, sheet, chips, toast, Store } = A(); let how = 'draw', color = INK[1], strokes = [], font = 'dance', photo = null;
    const pad = el('canvas', { className: 'pad', 'aria-label': 'Draw your signature here' }), name = el('input', { className: 'field', placeholder: 'Your name', 'aria-label': 'Your name', maxLength: 60 }), fonts = chips([['dance', 'Style 1'], ['vibes', 'Style 2'], ['caveat', 'Style 3']], ['dance'], v => { font = v; show(); }), sample = el('div', { className: 'pad typed' }), file = el('input', { type: 'file', accept: 'image/*', hidden: true }), pic = el('img', { className: 'pad', alt: 'Your signature', hidden: true }), up = el('button', { className: 'plain', textContent: 'Choose a photo of your signature', onclick: () => file.click() }), keep = el('input', { type: 'checkbox', checked: true });
    const a = el('div', { className: 'stack' }, pad, el('button', { className: 'txt', textContent: 'Clear', onclick: () => { strokes = []; paint(); } })), b = el('div', { className: 'stack' }, name, fonts, sample), c = el('div', { className: 'stack' }, up, file, pic, el('p', { className: 'note', textContent: 'Sign on white paper with a dark pen. The paper is removed from the picture.' }));
    const inkRow = el('div', { className: 'chips dots' }); INK.forEach(v => inkRow.append(el('button', { 'aria-label': 'Ink ' + v, style: `--dot:${v}`, 'aria-pressed': v === color, onclick() { color = v; inkRow.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === this)); paint(); show(); } })));
    const show = () => { a.hidden = how !== 'draw'; b.hidden = how !== 'type'; c.hidden = how !== 'photo'; inkRow.hidden = how === 'photo'; sample.textContent = name.value || 'Your name'; sample.style.cssText = `font-family:${Items.FONTS[font]};color:${color}`; };
    const stroke = (x, k, ox = 0, oy = 0) => { x.strokeStyle = x.fillStyle = color; x.lineCap = x.lineJoin = 'round'; for (const s of strokes) for (let i = 0; i < s.length; i++) { const q = s[Math.max(0, i - 1)], r = s[i]; x.lineWidth = r[2] * k; x.beginPath(); x.moveTo(q[0] * k + ox, q[1] * k + oy); x.lineTo(r[0] * k + ox + 0.01, r[1] * k + oy); x.stroke(); } };
    const paint = () => { const r = pad.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); pad.width = r.width * d; pad.height = r.height * d; stroke(pad.getContext('2d'), d); };
    let on = null; pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); const r = pad.getBoundingClientRect(); on = [[e.clientX - r.left, e.clientY - r.top, 2.6]]; strokes.push(on); paint(); e.preventDefault(); }; pad.onpointermove = e => { if (!on) return; const r = pad.getBoundingClientRect(); for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const l = on.at(-1), x = q.clientX - r.left, y = q.clientY - r.top, v = Math.hypot(x - l[0], y - l[1]); if (v < 1) continue; on.push([x, y, l[2] * 0.7 + Math.max(1.5, 3.8 - v * 0.13) * 0.3]); } paint(); }; pad.onpointerup = pad.onpointercancel = () => { on = null; };
    name.oninput = show; file.onchange = async () => { if (!file.files[0]) return; try { photo = await lift(file.files[0]); if (!photo) return toast('No signature was found in that photo.'); pic.src = URL.createObjectURL(photo); pic.hidden = false; } catch { toast('That photo could not be opened.'); } };
    sheet(el('h2', { textContent: 'New signature' }), chips([['draw', 'Draw'], ['type', 'Type'], ['photo', 'Photo']], ['draw'], v => { how = v; show(); }), a, b, c, inkRow, el('label', { className: 'check' }, keep, 'Keep it on this device for next time'), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Use signature', onclick: async () => {
      let blob = photo; if (how === 'draw') { if (!strokes.length) return toast('Draw your signature first.'); const o = el('canvas', { width: pad.clientWidth * 3, height: pad.clientHeight * 3 }); stroke(o.getContext('2d'), 3); blob = await trim(o); }
      if (how === 'type') { if (!name.value.trim()) return toast('Type your name first.'); const o = el('canvas', { width: 1800, height: 420 }), x = o.getContext('2d'); let px = 200; do { x.font = `${px}px ${Items.FONTS[font]}`; px -= 10; } while (x.measureText(name.value).width > 1680 && px > 40); x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(name.value, 60, 210); blob = await trim(o); }
      if (!blob) return toast('Choose a photo first.'); if (keep.checked) await Store.put('blobs', blob, 'sig:' + Date.now()); close(); put(place, blob); } })), note());
    document.fonts.load('20px Dancing'); document.fonts.load('20px Vibes'); document.fonts.load('20px Caveat'); show(); paint();
  }
  function stamp(place) {
    const { el, sheet, chips, toast, prefs, savePrefs, count } = A(), RED = '#c8101c', GREEN = '#0b7a3b', BLUE = '#1546b8', today = () => new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); let dated = true, color = BLUE;
    const use = (text, color) => { close(); place({ type: 'stamp', text, sub: dated ? today() : '', color, size: 0.028, rot: -8 }); }, g = el('div', { className: 'chips' });
    [['APPROVED', GREEN], ['REJECTED', RED], ['PAID', GREEN], ['RECEIVED', BLUE], ['VERIFIED', BLUE], ['URGENT', RED], ['DRAFT', RED], ['COPY', BLUE], ['CONFIDENTIAL', RED]].forEach(([t, c]) => g.append(el('button', { textContent: t, style: `color:${c};border-color:${c};font-weight:700`, onclick: () => use(t, c) })));
    const own = el('input', { className: 'field', value: prefs.stamp || '', placeholder: 'Company name or words', 'aria-label': 'Your own stamp', maxLength: 50 }), file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { try { const b = await lift(file.files[0]); if (!b) throw 0; close(); put(place, b, 0.18); } catch { toast('That photo could not be used.'); } } });
    sheet(el('h2', { textContent: 'Stamp' }), el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: true, onchange() { dated = this.checked; } }), 'Add today’s date'), g, el('h3', { textContent: 'Your own stamp' }), own, chips([[BLUE, 'Blue'], [RED, 'Red'], [GREEN, 'Green']], [BLUE], v => { color = v; }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Use my stamp', onclick: () => { const t = own.value.trim(); if (!t) return toast('Type the words for your stamp.'); prefs.stamp = t; savePrefs(); use(t, color); } }), el('button', { textContent: 'Use a photo of a company seal', onclick: () => file.click() }), file), el('p', { className: 'note', textContent: 'Use only stamps and seals that you are allowed to use.' }));
  }
  function date(place) {
    const { el, sheet } = A(), n = new Date(), d = o => n.toLocaleString('en-IN', o), f = [d({ day: '2-digit', month: '2-digit', year: 'numeric' }), d({ day: 'numeric', month: 'long', year: 'numeric' }), d({ day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }), d({ hour: 'numeric', minute: '2-digit' })];
    sheet(el('h2', { textContent: 'Date and time' }), el('div', { className: 'acts' }, ...f.map(t => el('button', { textContent: t, onclick: () => { close(); place({ type: 'text', text: t, size: 0.018, color: '#14203a', font: 'sans' }); } }))));
  }
  function picture(place) { const { el, toast } = A(), f = el('input', { type: 'file', accept: 'image/*', onchange: async () => { try { const file = f.files[0]; if (!file) return; const b = await createImageBitmap(file), k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = el('canvas', { width: b.width * k, height: b.height * k }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); const png = /png|webp|svg|gif/.test(file.type), blob = await new Promise(r => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.88)), w = 0.3 * Math.min(1, b.width / b.height); await place({ type: 'image', blob, w, h: w * b.height / b.width }); } catch { toast('That picture could not be opened.'); } } }); f.click(); }
  return { pick, stamp, date, picture, list, lift };
})();
