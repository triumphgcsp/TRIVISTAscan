/* Imaging worker: finds page edges, straightens pages, splits books, cleans up pages.
   Everything runs on the phone; no image leaves it. */
'use strict';
importScripts('upright.js');

const MAX_ORIGINAL = 3600; // longest side kept for the original photo
const MAX_PAGE = 2600;     // longest side of a finished page

/* ---------- small helpers ---------- */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];

function canvasOf(w, h) { return new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); }
function pixels(src, w, h) {
  const c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(src, 0, 0, c.width, c.height);
  return x.getImageData(0, 0, c.width, c.height);
}
async function jpeg(imageData, q) {
  const c = canvasOf(imageData.width, imageData.height);
  c.getContext('2d').putImageData(imageData, 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: q });
}

/* ---------- edge detection ---------- */
function blur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[y * w + clamp(k, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      t[y * w + x] = s / n;
      s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += t[clamp(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s / n;
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
  return o;
}
/* lightest (or darkest) value within r of every point, in the same time for any r */
function spread(a, w, h, r, dark) {
  const o = new Float32Array(a), n = 2 * r + 1, sign = dark ? -1 : 1, M = Math.max(w, h) + 2 * r, v = new Float32Array(M), f = new Float32Array(M), g = new Float32Array(M);
  const go = (len, at, step) => {
    const m = len + 2 * r; for (let i = 0; i < m; i++) v[i] = sign * o[at + clamp(i - r, 0, len - 1) * step];
    for (let i = 0; i < m; i++) f[i] = i % n && f[i - 1] > v[i] ? f[i - 1] : v[i];
    for (let i = m - 1; i >= 0; i--) g[i] = i < m - 1 && (i + 1) % n && g[i + 1] > v[i] ? g[i + 1] : v[i];
    for (let i = 0; i < len; i++) { const x = g[i], y = f[i + 2 * r]; o[at + i * step] = sign * (x > y ? x : y); }
  };
  for (let y = 0; y < h; y++) go(w, y * w, 1); for (let x = 0; x < w; x++) go(h, x, w);
  return o;
}
/* the picture at working size, as it is and with the writing and printed lines lifted off the paper */
function surfaces(img) {
  const W = img.width, H = img.height, N = W * H, side = Math.max(W, H), r = Math.max(1, Math.round(side / 160)), raw = [], bare = [], sheet = new ImageData(W, H);
  const k = Math.min(1, 320 / side), w = Math.round(W * k), h = Math.round(H * k);
  const small = a => {
    if (k === 1) return a; const o = new Float32Array(w * h), n = new Float32Array(w * h);
    for (let y = 0; y < H; y++) { const Y = Math.min(h - 1, y * h / H | 0) * w; for (let x = 0; x < W; x++) { const j = Y + Math.min(w - 1, x * w / W | 0); o[j] += a[y * W + x]; n[j]++; } }
    for (let i = 0; i < o.length; i++) o[i] /= n[i]; return o;
  };
  for (let c = 0; c < 3; c++) {
    let p = new Float32Array(N); for (let i = 0; i < N; i++) p[i] = img.data[i * 4 + c];
    raw.push(small(p)); p = spread(spread(blur(p, W, H, 1), W, H, r, false), W, H, r, true); bare.push(small(p)); for (let i = 0; i < N; i++) sheet.data[i * 4 + c] = p[i];
  }
  return { w, h, raw, bare, sheet };
}
/* thin edges: strength, direction, and the points that are kept */
function edges(ch, w, h, least, share) {
  const N = w * h, gx = new Float32Array(N), gy = new Float32Array(N), mag = new Float32Array(N), edge = new Uint8Array(N), hist = new Uint32Array(1024), pts = [];
  for (let p of ch) {
    const far = blur(p, w, h, 14); p = blur(blur(p, w, h, 2), w, h, 1);
    for (let i = 0; i < N; i++) p[i] -= far[i]; // uneven light would tilt the direction of faint edges
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const ax = p[i - w + 1] + 2 * p[i + 1] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - 1] - p[i + w - 1];
      const ay = p[i + w - 1] + 2 * p[i + w] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - w] - p[i - w + 1];
      const m = Math.hypot(ax, ay) / 4;
      if (m > mag[i]) { mag[i] = m; gx[i] = ax / 4 / m; gy[i] = ay / 4 / m; }
    }
  }
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i]; if (m < least) continue;
    const o = Math.round(gy[i]) * w + Math.round(gx[i]);
    if (m >= mag[i + o] && m > mag[i - o]) { edge[i] = 1; hist[Math.min(1023, m * 4 | 0)]++; }
  }
  let keep = N * share, t = 1023; while (t > 0 && keep > 0) keep -= hist[t--];
  const thr = Math.max(least, t / 4);
  for (let i = 0; i < N; i++) { if (edge[i] && mag[i] >= thr) pts.push(i); else edge[i] = 0; }
  return { gx, gy, mag, edge, pts };
}
/* straight lines through the edge points */
function straights({ gx, gy, mag, pts }, w, h, most, full) {
  const TB = 90, RS = 1.5, diag = Math.hypot(w, h), RB = Math.ceil(2 * diag / RS) + 2;
  const acc = new Float32Array(TB * RB), cs = [], sn = [], lines = [];
  for (let t = 0; t < TB; t++) { cs.push(Math.cos(t * Math.PI / TB)); sn.push(Math.sin(t * Math.PI / TB)); }
  for (const i of pts) { // each point votes only near its own direction
    const x = i % w, y = (i / w) | 0, t0 = Math.round(Math.atan2(gy[i], gx[i]) / Math.PI * TB), v = 0.35 + Math.min(mag[i], full) / full;
    for (let k = -2; k <= 2; k++) { const t = ((t0 + k) % TB + TB) % TB; acc[t * RB + Math.round((x * cs[t] + y * sn[t] + diag) / RS)] += v; }
  }
  const minVotes = 0.1 * Math.min(w, h);
  for (let n = 0; n < most; n++) {
    let best = 0, bi = -1;
    for (let i = 0; i < acc.length; i++) if (acc[i] > best) { best = acc[i]; bi = i; }
    if (bi < 0 || best < minVotes) break;
    const t = (bi / RB) | 0, r = bi % RB;
    for (let dt = -4; dt <= 4; dt++) {
      let tt = t + dt; if (tt < 0) tt += TB; else if (tt >= TB) tt -= TB;
      const rc = r * RS - diag, along = -(w / 2) * sn[t] + (h / 2) * cs[t]; // suppression follows the line near the middle of the picture
      const px = rc * cs[t] - along * sn[t], py = rc * sn[t] + along * cs[t], rr = Math.round((px * cs[tt] + py * sn[tt] + diag) / RS);
      for (let k = -2; k <= 2; k++) if (rr + k >= 0 && rr + k < RB) acc[tt * RB + rr + k] = 0;
    }
    let c = cs[t], s = sn[t], rho = r * RS - diag;
    for (let pass = 0; pass < 2; pass++) { // refine with the edge points that lie on it
      let sw = 0, sx = 0, sy = 0, xx = 0, xy = 0, yy = 0; const tol = pass ? 2 : 3.5;
      for (const i of pts) {
        const x = i % w, y = (i / w) | 0;
        if (Math.abs(x * c + y * s - rho) > tol || Math.abs(gx[i] * c + gy[i] * s) < 0.94) continue;
        const v = Math.min(mag[i], full);
        sw += v; sx += v * x; sy += v * y; xx += v * x * x; xy += v * x * y; yy += v * y * y;
      }
      if (sw <= 0) break;
      const mx = sx / sw, my = sy / sw, a = 0.5 * Math.atan2(2 * (xy / sw - mx * my), (xx / sw - mx * mx) - (yy / sw - my * my)) + Math.PI / 2;
      let nc = Math.cos(a), ns = Math.sin(a);
      if (nc * c + ns * s < 0) { nc = -nc; ns = -ns; }
      if (nc * c + ns * s < 0.98) break;
      c = nc; s = ns; rho = mx * c + my * s;
    }
    lines.push({ c, s, r: rho, border: false });
  }
  return lines;
}

/* Returns {quad: four corners (top-left, clockwise; 0 to 1 is the photo, a corner may lie a little outside), sure, sheet: the picture without its writing} or null.
   A sheet's edge parts two surfaces. A table's frame or a row of writing has the same paper on both sides,
   so it never counts as the end of the page. Where no edge can be seen, the page runs to the end of the photo. */
function detect(img, trace) {
  // a picture that is pure white all round is already a flat scan or a screenshot
  let frame = 0, pure = 0; const D = img.data, W0 = img.width, H0 = img.height;
  for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x += y < 3 || y >= H0 - 3 || x < 2 || x >= W0 - 3 ? 1 : W0 - 3 - x) {
    const i = (y * W0 + x) * 4; frame++; if (D[i] > 238 && D[i + 1] > 238 && D[i + 2] > 238) pure++;
  }
  if (pure > frame * 0.85) return null;
  const { w, h, raw, bare, sheet } = surfaces(img), N = w * h, diag = Math.hypot(w, h), S = Math.min(w, h);
  const eR = edges(raw, w, h, 2.5, 0.045), eB = edges(bare, w, h, 0.9, 0.07), soft = bare.map(p => blur(p, w, h, 1));
  const print = new Uint8Array(N); for (let i = 0; i < N; i++) print[i] = bare[1][i] - raw[1][i] > 0.15 * bare[1][i] + 5 ? 1 : 0;
  const lines = straights(eB, w, h, 26, 12);
  for (const l of straights(eR, w, h, 14, 30)) if (!lines.some(m => Math.abs(m.c * l.c + m.s * l.s) > 0.9995 && Math.abs(Math.abs(m.r) - Math.abs(l.r)) < 2)) lines.push(l);
  lines.push({ c: 1, s: 0, r: 0, border: true }, { c: 1, s: 0, r: w - 1, border: true }, { c: 0, s: 1, r: 0, border: true }, { c: 0, s: 1, r: h - 1, border: true });

  // For each line: running totals along it, so that any stretch is scored at once
  const L = Math.ceil(diag) + 2;
  for (const l of lines) {
    l.v = new Float32Array(2 * L + 1); l.n = new Float32Array(2 * L + 1); l.up = new Float32Array(2 * L + 1); l.down = new Float32Array(2 * L + 1);
    for (let t = -L; t < L; t++) {
      const x = l.r * l.c - t * l.s, y = l.r * l.s + t * l.c, q = t + L; let v = 0, n = 0, up = 0, down = 0;
      if (x >= 0 && y >= 0 && x < w && y < h) {
        n = 1;
        if (l.border) { // is the strip along the end of the photo still the same paper as further in?
          const inw = (l.c ? l.r > w / 2 : l.r > h / 2) ? -1 : 1, at = o => clamp(Math.round(y + inw * o * l.s), 0, h - 1) * w + clamp(Math.round(x + inw * o * l.c), 0, w - 1);
          const a = at(3), b = at(Math.round(S * 0.13)), e = at(Math.round(S * 0.3)); let d = 0, f = 0; for (let c = 0; c < 3; c++) { d = Math.max(d, Math.abs(soft[c][a] - soft[c][b])); f = Math.max(f, Math.abs(soft[c][a] - soft[c][e])); }
          v = Math.min(clamp((40 - d) / 24, 0, 1), clamp((75 - f) / 30, 0, 1));
        } else {
          let e = 0, ink = 0, st = 0;
          for (let k = -2; k <= 2; k++) {
            const X = Math.round(x + k * l.c), Y = Math.round(y + k * l.s); if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const i = Y * w + X;
            if (!e && eB.edge[i]) { const d = eB.gx[i] * l.c + eB.gy[i] * l.s; if (Math.abs(d) > 0.9) e = Math.sign(d) * (0.55 + 0.45 * Math.min(1, eB.mag[i] / 6)); }
            if (!ink && eR.edge[i] && Math.abs(eR.gx[i] * l.c + eR.gy[i] * l.s) > 0.9) ink = 1;
          }
          for (let k = 4; k < 10; k++) { const X = k * l.c, Y = k * l.s, a = Math.round(y + Y) * w + Math.round(x + X), b = Math.round(y - Y) * w + Math.round(x - X); if (x + X >= 0 && x + X < w - 1 && print[a]) up = 1; if (x - X >= 0 && x - X < w - 1 && print[b]) down = 1; }
          let far = 0; const a = [0, 0, 0], b = [0, 0, 0];
          for (const o of [3, 5, 7]) {
            const X = Math.round(x + o * l.c), Y = Math.round(y + o * l.s), U = Math.round(x - o * l.c), V = Math.round(y - o * l.s);
            if (X < 0 || Y < 0 || U < 0 || V < 0 || X >= w || U >= w || Y >= h || V >= h) break; far++;
            for (let c = 0; c < 3; c++) { a[c] += soft[c][Y * w + X]; b[c] += soft[c][V * w + U]; }
          }
          if (far) { let d = 0; for (let c = 0; c < 3; c++) { const k = (a[c] - b[c]) / far; if (Math.abs(k) > Math.abs(d)) d = k; } st = Math.sign(d) * clamp((Math.abs(d) - 1.6) / 5, 0, 1); } else st = e;
          v = 0.5 * e + 0.4 * st; v += 0.1 * ink * Math.sign(v);
        }
      }
      l.v[q + 1] = l.v[q] + v; l.n[q + 1] = l.n[q] + n; l.up[q + 1] = l.up[q] + up; l.down[q + 1] = l.down[q] + down;
    }
  }
  const span = (l, p, q) => { let a = Math.round(-p[0] * l.s + p[1] * l.c), b = Math.round(-q[0] * l.s + q[1] * l.c); if (a > b) [a, b] = [b, a]; return [clamp(a + L, 0, 2 * L), clamp(b + L, 0, 2 * L)]; };
  /* -1 to 1: how well the stretch from p to q parts a lighter sheet inside from what is outside */
  const side = (l, p, q, cx, cy) => {
    const [a, b] = span(l, p, q), n = l.n[b] - l.n[a]; if (b - a < 8 || n < 8) return 0;
    const v = (l.v[b] - l.v[a]) / n; if (l.border) return v;
    return (cx * l.c + cy * l.s - l.r > 0 ? 1 : -1) * v;
  };
  /* does the line carry on past the corner? Then it is the corner that is wrong */
  const beyond = (l, p, from) => {
    if (l.border) return 0;
    const a = -p[0] * l.s + p[1] * l.c, dir = a > -from[0] * l.s + from[1] * l.c ? 1 : -1, n = 0.11 * S;
    const i = clamp(Math.round(a + dir * 4) + L, 0, 2 * L), j = clamp(Math.round(a + dir * (n + 4)) + L, 0, 2 * L);
    return Math.abs(l.v[j] - l.v[i]) / n;
  };
  const meet = (a, b) => { const D = a.c * b.s - b.c * a.s; return [(a.r * b.s - b.r * a.s) / D, (a.c * b.r - b.c * a.r) / D]; };
  const pairs = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i], b = lines[j]; if (Math.abs(a.c * b.c + a.s * b.s) < 0.8) continue;
    const da = w / 2 * a.c + h / 2 * a.s - a.r, sg = a.c * b.c + a.s * b.s > 0 ? 1 : -1, db = (w / 2 * b.c + h / 2 * b.s - b.r) * sg;
    if (Math.abs(da - db) < 0.25 * S) continue;
    pairs.push([a, b]);
  }
  const good = [], mx = w * 0.06, my = h * 0.06;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a, b] = pairs[i], [c, e] = pairs[j];
    if (Math.abs(a.c * c.c + a.s * c.s) > 0.5 || Math.abs(b.c * e.c + b.s * e.s) > 0.5 || Math.abs(a.c * e.c + a.s * e.s) > 0.5 || Math.abs(b.c * c.c + b.s * c.s) > 0.5) continue;
    const q = [meet(a, c), meet(a, e), meet(b, e), meet(b, c)]; let ok = true, area = 0, sign = 0;
    for (let k = 0; k < 4 && ok; k++) {
      const p = q[k], n = q[(k + 1) % 4], m = q[(k + 2) % 4];
      if (!(p[0] > -mx && p[1] > -my && p[0] < w + mx && p[1] < h + my)) ok = false;
      area += p[0] * n[1] - n[0] * p[1];
      const z = Math.sign((n[0] - p[0]) * (m[1] - n[1]) - (n[1] - p[1]) * (m[0] - n[0]));
      if (sign && z !== sign) ok = false; sign = z;
    }
    area = Math.min(1, Math.abs(area) / 2 / N); if (!ok || area < 0.1) continue;
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4, of = [a, e, b, c];
    const s = of.map((l, k) => side(l, q[k], q[(k + 1) % 4], cx, cy)); let sum = 0; of.forEach((l, k) => { if (!l.border) sum += s[k]; });
    const dark = sum < 0; let score = 0, low = 1;
    of.forEach((l, k) => { if (l.border) score += 0.42 * s[k]; else { const v = Math.max(0, dark ? -s[k] : s[k]); low = Math.min(low, v); score += v; } });
    score = score / 4 + 0.42 * Math.sqrt(area) - (dark ? 0.14 : 0) - (low < 0.45 ? 0.45 - low : 0);
    good.push({ q, of, s, score, low, cx, cy, dark, area });
  }
  if (!good.length) return null;
  good.sort((a, b) => b.score - a.score); good.length = Math.min(good.length, 160);
  const tone = (x, y) => { const i = clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1); return [soft[0][i], soft[1][i], soft[2][i]]; };
  for (const g of good) {
    const { q, of } = g; let past = 0, strip = 0, cut = 0;
    for (let k = 0; k < 4; k++) {
      const l = of[k], p = q[k], r = q[(k + 1) % 4]; past += beyond(l, p, r) + beyond(l, r, p);
      // another sheet's edge just inside this side: what lies between is a strip of the neighbour
      const inw = g.cx * l.c + g.cy * l.s - l.r > 0 ? 1 : -1; let worst = 0;
      if (!l.border && Math.abs(g.s[k]) < 0.8) { const [a, b] = span(l, p, r), o = inw > 0 ? l.down : l.up; cut += Math.max(0, (o[b] - o[a]) / Math.max(8, b - a) - 0.12); } // writing just outside a faint edge
      for (const m of lines) {
        if (m === l || m.border || Math.abs(m.c * l.c + m.s * l.s) < 0.99) continue;
        const a = meet(m, of[(k + 3) % 4]), b = meet(m, of[(k + 1) % 4]), da = (a[0] * l.c + a[1] * l.s - l.r) * inw, db = (b[0] * l.c + b[1] * l.s - l.r) * inw;
        if (Math.min(da, db) < -1 || (da + db) / 2 < 0.012 * S || (da + db) / 2 > 0.17 * S) continue;
        const v = side(m, a, b, g.cx, g.cy); if (v < 0.4 || v <= worst) continue;
        let same = 0; for (let n = 1; n < 10; n++) { // a printed band of colour is part of the page
          const X = a[0] + (b[0] - a[0]) * n / 10, Y = a[1] + (b[1] - a[1]) * n / 10, o = Math.min(6, (da + db) / 4), A = tone(X + inw * 7 * l.c, Y + inw * 7 * l.s), B = tone(X - inw * o * l.c, Y - inw * o * l.s);
          const sa = A[0] + A[1] + A[2] + 1, sb = B[0] + B[1] + B[2] + 1; if (Math.abs(A[0] / sa - B[0] / sb) < 0.02 && Math.abs(A[2] / sa - B[2] / sb) < 0.02 || sb < sa * 0.75) same++;
        }
        if (same >= 6) worst = v;
      }
      strip += worst;
    }
    g.score -= 0.07 * past + 0.17 * strip + 0.4 * cut; g.cut = cut; g.strip = strip; g.past = past;
  }
  good.sort((a, b) => b.score - a.score); const g = good[0];
  if (trace) trace.push(...good.slice(0, 6).map(g => ({ q: g.q.map(p => [p[0] / w, p[1] / h].map(v => +v.toFixed(2))).join(' '), s: g.s.map((v, k) => (g.of[k].border ? 'B' : '') + v.toFixed(2)).join(), score: g.score.toFixed(3), past: g.past.toFixed(2), strip: g.strip.toFixed(2), cut: g.cut.toFixed(2) })));
  const ends = g.of.filter(l => l.border).length; if (ends === 4) return null;
  const quad = order(g.q.map(([x, y]) => [(x + 0.5) / w, (y + 0.5) / h]));
  return { quad, sheet, sure: g.low > 0.5 && g.cut < 0.15 && ends < 3 && !g.of.some((l, k) => l.border && g.s[k] < 0.7), ends };
}

/* top-left first, then clockwise */
function order(q) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const r = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (r[i][0] + r[i][1] < r[k][0] + r[k][1]) k = i;
  return [0, 1, 2, 3].map(i => r[(k + i) % 4]);
}

function detectIn(bitmap) {
  const k = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  return detect(pixels(bitmap, bitmap.width * k, bitmap.height * k));
}

/* ---------- perspective ---------- */
/* maps the unit square to the quad */
function homography(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const D = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / D, h = (dx1 * dy3 - dx3 * dy1) / D;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
const project = (H, u, v) => { const z = H[6] * u + H[7] * v + 1; return [(H[0] * u + H[1] * v + H[2]) / z, (H[3] * u + H[4] * v + H[5]) / z]; };

/* true width and height of the sheet, allowing for the camera's angle */
function sheetSize(q, w, h) {
  const p = q.map(([x, y]) => [x * w, y * h]), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.max(dist(p[0], p[1]), dist(p[3], p[2])), H = Math.max(dist(p[0], p[3]), dist(p[1], p[2]));
  const simple = W / H;
  const m = p.map(([x, y]) => [x - w / 2, y - h / 2, 1]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [m1, m2, m4, m3] = m; // top-left, top-right, bottom-right, bottom-left
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3), k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1], n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1];
  let ratio = simple;
  if (Math.abs(n2[2]) > 0.03 && Math.abs(n3[2]) > 0.03) {
    const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]), f = Math.sqrt(f2) / Math.max(w, h);
    if (f > 0.5 && f < 3) {
      const r = Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2));
      if (r / simple > 0.6 && r / simple < 1.7) ratio = r;
    }
  }
  const long = Math.max(ratio, 1 / ratio); // a measured shape this close to A4 is A4
  if (Math.abs(long - 1.4142) < 0.045) ratio = ratio > 1 ? 1.4142 : 1 / 1.4142;
  if (ratio > simple) W = H * ratio; else H = W / ratio;
  const k = Math.min(1, MAX_PAGE / Math.max(W, H));
  return [Math.max(16, Math.round(W * k)), Math.max(16, Math.round(H * k))];
}

/* bend: how far the top and bottom edges bow away from a straight line, as
   {top:[a,b], bottom:[a,b]} in page heights, with offset(u) = u(1-u)(a + b(u-0.5)) */
const bow = (k, u) => u * (1 - u) * (k[0] + k[1] * (u - 0.5));
function warp(src, q, W, H, bend) {
  const sw = src.width, sh = src.height, s = src.data, out = new ImageData(W, H), o = out.data;
  const top = new Float32Array(W), bottom = new Float32Array(W);
  if (bend) for (let x = 0; x < W; x++) { const u = (x + 0.5) / W; top[x] = bow(bend.top, u); bottom[x] = bow(bend.bottom, u); }
  const M = homography(q.map(([x, y]) => [x * (sw - 1), y * (sh - 1)]));
  for (let y = 0, j = 0; y < H; y++) {
    const v0 = (y + 0.5) / H;
    for (let x = 0; x < W; x++, j += 4) {
      const u = (x + 0.5) / W, v = v0 + (1 - v0) * top[x] + v0 * bottom[x], z = 1 / (M[6] * u + M[7] * v + 1);
      const X0 = (M[0] * u + M[1] * v + M[2]) * z, Y0 = (M[3] * u + M[4] * v + M[5]) * z;
      if (X0 < -2 || Y0 < -2 || X0 > sw + 1 || Y0 > sh + 1) { o[j] = o[j + 1] = o[j + 2] = o[j + 3] = 255; continue; }
      const X = clamp(X0, 0, sw - 1.001), Y = clamp(Y0, 0, sh - 1.001);
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, i = (yi * sw + xi) * 4, b = i + sw * 4;
      const a0 = (1 - fx) * (1 - fy), a1 = fx * (1 - fy), a2 = (1 - fx) * fy, a3 = fx * fy;
      o[j] = s[i] * a0 + s[i + 4] * a1 + s[b] * a2 + s[b + 4] * a3;
      o[j + 1] = s[i + 1] * a0 + s[i + 5] * a1 + s[b + 1] * a2 + s[b + 5] * a3;
      o[j + 2] = s[i + 2] * a0 + s[i + 6] * a1 + s[b + 2] * a2 + s[b + 6] * a3;
      o[j + 3] = 255;
    }
  }
  return out;
}

/* ---------- straightening ---------- */
/* Follows the real top and bottom edges of the sheet, which bow on a curled sheet or an open book.
   Returns the corners moved onto those edges, and how far each edge bows between them. */
function follow(src, quad, reach) {
  const M = homography(quad), W = 200, H = 360, lo = -reach - 0.05, hi = 1 + reach + 0.05, sw = src.width, sh = src.height, s = src.data;
  const im = [0, 1, 2].map(() => new Float32Array(W * (H + 1))), ok = new Int32Array(W * (H + 1)); // running totals down each column
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const [X, Y] = project(M, (x + 0.5) / W, lo + (hi - lo) * (y + 0.5) / H), xi = Math.round(X * (sw - 1)), yi = Math.round(Y * (sh - 1));
    const inside = xi >= 0 && yi >= 0 && xi < sw && yi < sh, a = y * W + x, b = a + W, i = (yi * sw + xi) * 4;
    ok[b] = ok[a] + (inside ? 1 : 0); for (let c = 0; c < 3; c++) im[c][b] = im[c][a] + (inside ? s[i + c] : 0);
  }
  const B = 9, rowOf = v => (v - lo) / (hi - lo) * H;
  const side = (v0, dir) => {
    const pts = [], r0 = rowOf(v0), R = reach / (hi - lo) * H;
    for (let x = 4; x < W - 4; x += 2) {
      let best = 0, by = 0;
      for (let y = Math.max(B, Math.ceil(r0 - R)); y <= Math.min(H - B, r0 + R); y++) {
        const m = y * W + x; if (ok[m + B * W] - ok[m - B * W] < 2 * B) continue;
        let d = 0; for (let c = 0; c < 3; c++) d = Math.max(d, (im[c][m + B * W] + im[c][m - B * W] - 2 * im[c][m]) * dir / B);
        if (d > best) { best = d; by = y; }
      }
      if (best > 18) pts.push([(x + 0.5) / W, lo + (hi - lo) * by / H - v0]);
    }
    if (pts.length < 55) return null;
    // the curve most points agree on; fingers and marks are left out
    const fit = list => { // least squares for c0 + c1 u + u(1-u)(a + b(u-0.5))
      const A = [0, 1, 2, 3].map(() => new Float64Array(5));
      for (const [u, v] of list) { const f = [1, u, u * (1 - u), u * (1 - u) * (u - 0.5)]; for (let r = 0; r < 4; r++) { for (let c = 0; c < 4; c++) A[r][c] += f[r] * f[c]; A[r][4] += f[r] * v; } }
      for (let c = 0; c < 4; c++) {
        let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        if (Math.abs(A[p][c]) < 1e-10) return null; [A[c], A[p]] = [A[p], A[c]];
        for (let r = 0; r < 4; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let n = c; n < 5; n++) A[r][n] -= k * A[c][n]; }
      }
      return [0, 1, 2, 3].map(r => A[r][4] / A[r][r]);
    };
    const at = (k, u) => k[0] + k[1] * u + bow([k[2], k[3]], u), near = (k, t) => pts.filter(([u, v]) => Math.abs(v - at(k, u)) < t);
    let top = [], seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, n = pts.length;
    for (let t = 0; t < 160; t++) {
      const k = fit([0, 1, 2, 3].map(q => pts[Math.floor((q + rnd()) * n / 4)])); if (!k || Math.abs(k[2]) > 0.9 || Math.abs(k[3]) > 1.6) continue;
      const g = near(k, 0.008); if (g.length > top.length) top = g;
    }
    if (top.length < W / 2 * 0.58) return null;
    const k = fit(top); return k && (near(k, 0.008).length >= W / 2 * 0.58) ? k : null;
  };
  // the curve must touch the edge that was found, or it has caught hold of something else
  const touch = k => k && [0, 0.25, 0.5, 0.75, 1].some(u => Math.abs(k[0] + k[1] * u + bow([k[2], k[3]], u)) < 0.025) ? k : null;
  const t = touch(side(0, 1)), b = touch(side(1, -1));
  if (!t && !b) return null;
  const T = t || [0, 0, 0, 0], U = b || [0, 0, 0, 0], tall = 1 + U[0] + U[1] / 2 - T[0] - T[1] / 2;
  return {
    quad: [project(M, 0, T[0]), project(M, 1, T[0] + T[1]), project(M, 1, 1 + U[0] + U[1]), project(M, 0, 1 + U[0])],
    bend: { top: [T[2] / tall, T[3] / tall], bottom: [U[2] / tall, U[3] / tall] }
  };
}
/* full result for one page: corners, bow, and the turns that undo a sideways reading */
function straighten(src, quad) {
  const run = q => {
    let a = follow(src, q, 0.2); if (!a) return null;
    const b = follow(src, a.quad, 0.13); if (b) a = b;
    if (Math.max(Math.abs(a.bend.top[1]), Math.abs(a.bend.bottom[1])) > 0.2) return null; // too wavy to be a page edge
    const size = k => { let m = 0; for (let u = 0.1; u < 1; u += 0.1) m = Math.max(m, Math.abs(bow(k, u))); return m; };
    a.size = Math.max(size(a.bend.top), size(a.bend.bottom));
    if (a.size < 0.004) a.bend = null;
    return a;
  };
  const up = run(quad), across = run([quad[3], quad[0], quad[1], quad[2]]);
  if (across && across.bend && across.size > 0.012 && across.size > 2 * (up ? up.size : 0)) return { quad: across.quad, bend: across.bend, turns: 3 };
  return up ? { quad: up.quad, bend: up.bend, turns: 0 } : { quad, bend: null, turns: 0 };
}

/* For a photo with no visible paper edge: the tilt of the lines of writing, in degrees */
function findTilt(bitmap) {
  const k = 500 / Math.max(bitmap.width, bitmap.height), im = pixels(bitmap, bitmap.width * k, bitmap.height * k), w = im.width, h = im.height;
  const g = new Float32Array(w * h); for (let i = 0; i < g.length; i++) g[i] = im.data[i * 4] * 0.3 + im.data[i * 4 + 1] * 0.59 + im.data[i * 4 + 2] * 0.11;
  const bg = blur(g, w, h, 10), ink = [];
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) if (g[y * w + x] < bg[y * w + x] - 14) ink.push([x - w / 2, y - h / 2]);
  if (ink.length < 300) return 0;
  const sharp = a => { const r = new Float32Array(2 * (w + h)), t = Math.tan(a * Math.PI / 180); let s = 0; for (const [x, y] of ink) r[Math.round(y - x * t) + w + h]++; for (let i = 1; i < r.length; i++) s += (r[i] - r[i - 1]) ** 2; return s; };
  const flat = sharp(0); let best = 0, bs = flat;
  for (let a = -10; a <= 10; a += 0.5) { const s = sharp(a); if (s > bs) { bs = s; best = a; } }
  for (let a = best - 0.4; a <= best + 0.41; a += 0.1) { const s = sharp(a); if (s > bs) { bs = s; best = a; } }
  return bs > flat * 1.15 && Math.abs(best) < 9.9 ? best : 0;
}
function tilted(deg, w, h) {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  return FULL.map(([x, y]) => { const X = (x - 0.5) * w, Y = (y - 0.5) * h; return [(X * c - Y * s) / w + 0.5, (X * s + Y * c) / h + 0.5]; });
}

/* ---------- fingers and left-over edges ---------- */
/* Finds skin-coloured shapes that reach in from the edge of the page, and covers them with
   the paper colour beside them. Anything written under a finger is not in the photo and is not made up. */
function removeFingers(im) {
  const k = 300 / Math.max(im.width, im.height), c = canvasOf(im.width, im.height);
  c.getContext('2d').putImageData(im, 0, 0);
  const s = pixels(c, im.width * k, im.height * k), w = s.width, h = s.height, d = s.data, N = w * h;
  const ch = [0, 1, 2].map(n => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = d[i * 4 + n]; return blur(a, w, h, 1); });
  const P = paper(s), base = (n, x, y) => P.g[n][Math.min(P.gh - 1, (y / P.cell) | 0) * P.gw + Math.min(P.gw - 1, (x / P.cell) | 0)];
  // the paper's own tint, from the middle of the page
  const tint = []; for (let y = h * 0.2 | 0; y < h * 0.8; y += 4) for (let x = w * 0.2 | 0; x < w * 0.8; x += 4) { const r = base(0, x, y), b = base(2, x, y); tint.push((r - b) / Math.max(30, r)); }
  tint.sort((a, b) => a - b); const t0 = tint[tint.length >> 1];
  const skin = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const r = ch[0][i], g = ch[1][i], b = ch[2][i];
    if (r > 38 && r > g * 1.06 && g >= b * 0.92 && (r - b) / r > Math.max(0.17, t0 + 0.13) && (r - g) / (r - b) > 0.3 && (r - b) / r < 0.8) skin[i] = 1;
  }
  const seen = new Uint8Array(N), mask = new Uint8Array(N); let any = 0;
  const edgeOf = (x, y) => x < 3 ? 1 : x >= w - 3 ? 2 : y < 3 ? 3 : y >= h - 3 ? 4 : 0;
  for (let i = 0; i < N; i++) {
    if (!skin[i] || seen[i] || !edgeOf(i % w, (i / w) | 0)) continue;
    const q = [i]; seen[i] = 1; const on = [0, 0, 0, 0, 0]; let deep = 0;
    for (let n = 0; n < q.length; n++) {
      const j = q[n], x = j % w, y = (j / w) | 0;
      on[edgeOf(x, y)]++; deep = Math.max(deep, Math.min(x, y, w - 1 - x, h - 1 - y));
      for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (X >= 0 && Y >= 0 && X < w && Y < h && skin[Y * w + X] && !seen[Y * w + X]) { seen[Y * w + X] = 1; q.push(Y * w + X); }
    }
    const run = Math.max(on[1], on[2]) / 3 / h, run2 = Math.max(on[3], on[4]) / 3 / w, area = q.length / N;
    // a finger is a blob of limited width; a coloured band along a whole side is part of the page
    if (area < 0.0006 || area > 0.14 || deep < 3 || run > 0.45 || run2 > 0.5) continue;
    // a finger lies on paper; a skin-coloured part of a printed picture has other colours around it
    let round = 0, onPaper = 0; const mine = new Set(q);
    for (let n = 0; n < q.length; n += 1) { const x = q[n] % w, y = (q[n] / w) | 0; for (const [X, Y] of [[x + 6, y], [x - 6, y], [x, y + 6], [x, y - 6]]) { if (X < 0 || Y < 0 || X >= w || Y >= h || mine.has(Y * w + X)) continue; const k = Y * w + X, hi = Math.max(ch[0][k], ch[1][k], ch[2][k]); round++; if ((hi - Math.min(ch[0][k], ch[1][k], ch[2][k])) / (hi + 1) < Math.max(0.14, t0 + 0.1)) onPaper++; } }
    if (onPaper < round * 0.72) continue;
    any++; for (const j of q) mask[j] = 1;
  }
  if (!any) return 0;
  // grow the shape to take in its outline and shadow, and close holes such as a nail or a highlight
  const grow = (m, r) => { const f = Float32Array.from(m), b = blur(f, w, h, r), o = new Uint8Array(N); for (let i = 0; i < N; i++) o[i] = b[i] > 0.004 ? 1 : 0; return o; };
  const shrink = (m, r) => { const inv = m.map(v => 1 - v), g = grow(inv, r); return g.map(v => 1 - v); };
  let m = grow(mask, 7);
  const big = m; m = shrink(m, 3);
  for (let i = 0; i < N; i++) m[i] = big[i] && m[i] ? 1 : 0;
  // fill colour: spread the paper colour in from around the shape
  const fill = ch.map(a => Float32Array.from(a)), known = m.map(v => 1 - v);
  const lumAt = i => ch[0][i] * 0.3 + ch[1][i] * 0.59 + ch[2][i] * 0.11;
  for (let i = 0; i < N; i++) if (known[i]) { // writing must not bleed into the fill
    const x = i % w, y = (i / w) | 0; if (lumAt(i) < (base(0, x, y) * 0.3 + base(1, x, y) * 0.59 + base(2, x, y) * 0.11) * 0.86) known[i] = 0;
  }
  let front = []; const done = Uint8Array.from(known);
  for (let guard = 0; guard < 400; guard++) {
    front = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (done[i]) continue;
      let n = 0, r = 0, g = 0, b = 0;
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) { const j = Y * w + X; if (done[j]) { n++; r += fill[0][j]; g += fill[1][j]; b += fill[2][j]; } }
      if (n) front.push([i, r / n, g / n, b / n]);
    }
    if (!front.length) break;
    for (const [i, r, g, b] of front) { fill[0][i] = r; fill[1][i] = g; fill[2][i] = b; done[i] = 1; }
  }
  // just outside the shape, take out the soft shadow but leave ink alone
  const halo = grow(m, 7);
  for (let i = 0; i < N; i++) if (halo[i] && !m[i] && known[i]) m[i] = 1;
  const soft = blur(Float32Array.from(m), w, h, 1), D = im.data;
  for (let y = 0, j = 0; y < im.height; y++) {
    const fy = clamp((y + 0.5) * k - 0.5, 0, h - 1.001), yi = fy | 0, ty = fy - yi;
    for (let x = 0; x < im.width; x++, j += 4) {
      const fx = clamp((x + 0.5) * k - 0.5, 0, w - 1.001), xi = fx | 0, tx = fx - xi, i = yi * w + xi;
      const at = a => (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + w] * (1 - tx) + a[i + w + 1] * tx) * ty;
      const a = clamp(at(soft) * 1.6, 0, 1); if (a <= 0) continue;
      D[j] += (at(fill[0]) - D[j]) * a; D[j + 1] += (at(fill[1]) - D[j + 1]) * a; D[j + 2] += (at(fill[2]) - D[j + 2]) * a;
    }
  }
  return any;
}

/* whitens the thin dark slivers of table that can remain along the cut edge */
function trimEdges(im, P) {
  const { width: w, height: h, data: d } = im, reach = Math.round(Math.max(w, h) * 0.014);
  const go = (n, len, at) => { for (let a = 0; a < n; a++) {
    let k = 0, lit = 0;
    while (k < reach && lit < 3) { const i = at(a, k); lit = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 > 205 ? lit + 1 : 0; k++; }
    if (lit < 3 || k <= 3) continue; if (P?.art) { const i = at(a, 1) / 4, x = i % w, y = (i / w) | 0; if (P.art[Math.min(P.gh - 1, y / P.cell | 0) * P.gw + Math.min(P.gw - 1, x / P.cell | 0)] > 0.3) continue; }
    for (let j = 0; j < k; j++) { const i = at(a, j); d[i] = d[i + 1] = d[i + 2] = 255; }
  } };
  go(w, h, (a, k) => (k * w + a) * 4); go(w, h, (a, k) => ((h - 1 - k) * w + a) * 4);
  go(h, w, (a, k) => (a * w + k) * 4); go(h, w, (a, k) => (a * w + w - 1 - k) * 4);
}

/* Cleans the border of a finished page: shadows, dark gaps and bits of what lay around the sheet turn white.
   Works on what touches the end of the page. Pen strokes, print and stamps are thin, so they are told apart and stay.
   Anything that reaches further in than a border, such as a printed picture, is left alone. */
function cleanBorder(im, P) {
  const { width: W, height: H, data: d } = im, k = Math.min(1, 800 / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k), N = w * h, S = Math.min(w, h);
  const c0 = canvasOf(W, H); c0.getContext('2d').putImageData(im, 0, 0); const s = pixels(c0, w, h).data, g = new Float32Array(N), sat = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const a = s[i * 4], b = s[i * 4 + 1], c = s[i * 4 + 2]; g[i] = a * 0.3 + b * 0.59 + c * 0.11; sat[i] = Math.max(a, b, c) - Math.min(a, b, c) > 70 ? 1 : 0; }
  const r = Math.round(Math.max(w, h) / 130), bare = spread(spread(g, w, h, r, false), w, h, r, true), dirt = new Uint8Array(N), gone = new Uint8Array(N), seen = new Uint8Array(N), stack = new Int32Array(N);
  const walk = (i, on) => {
    const list = []; let n = 0; stack[n++] = i; seen[i] = 1;
    while (n) { const j = stack[--n], x = j % w, y = (j / w) | 0; list.push(j); for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) { const q = Y * w + X; if (on[q] && !seen[q]) { seen[q] = 1; stack[n++] = q; } } }
    return list;
  };
  const rim = []; for (let e = 0; e < 0.016 * S; e++) { for (let x = 0; x < w; x++) rim.push(e * w + x, (h - 1 - e) * w + x); for (let y = 0; y < h; y++) rim.push(y * w + e, y * w + w - 1 - e); }
  const depth = j => { const x = j % w, y = (j / w) | 0; return Math.min(x, y, w - 1 - x, h - 1 - y); };
  let any = 0;
  // 1. broad dark or grey areas that come in from the end of the page
  const dim = new Uint8Array(N); for (let i = 0; i < N; i++) dim[i] = bare[i] < 240 ? 1 : 0;
  for (const i of rim) {
    if (!dim[i] || seen[i]) continue; const list = walk(i, dim); let deep = 0, colour = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (const j of list) { const x = j % w, y = (j / w) | 0; deep = Math.max(deep, depth(j)); colour += sat[j]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const band = colour > list.length * 0.5 && Math.max((x1 - x0) / w, (y1 - y0) / h) > 0.6; // a printed colour band
    let print = 0; for (const j of list) print += bare[j] - g[j];
    if (band || deep > 0.26 * S || (deep > 0.1 * S && (colour > list.length * 0.15 || print > list.length * 7))) continue; // deep and smooth is a shadow, deep and detailed is a picture
    any++; for (const j of list) dirt[j] = 1;
  }
  // 2. thin straight lines that run off the page close to its side or across a corner: the gap beside the next sheet, or a fold
  seen.fill(0); const thin = new Uint8Array(N); for (let i = 0; i < N; i++) thin[i] = bare[i] - g[i] > 14 ? 1 : 0;
  const near = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = Math.min(x, w - 1 - x) / w, b = Math.min(y, h - 1 - y) / h; near[y * w + x] = Math.min(a, b) < 0.07 || a + b < 0.3 ? 1 : 0; }
  for (const i of rim) {
    if (!thin[i] || seen[i]) continue; const list = walk(i, thin); if (list.length < 0.05 * S || list.some(j => !near[j])) continue;
    let hug = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; for (const j of list) { const x = j % w, y = (j / w) | 0; hug = Math.max(hug, depth(j)); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (Math.max(x1 - x0, y1 - y0) > 0.15 * S && (hug < 0.05 * S || (hug < 0.3 * S && Math.min(x1 - x0, y1 - y0) > 0.15 * S && list.filter(j => depth(j) > 0.05 * S).length < list.length * 0.05))) { any++; for (const j of list) gone[j] = 1; continue; }
    let mx = 0, my = 0, xx = 0, xy = 0, yy = 0; for (const j of list) { mx += j % w; my += (j / w) | 0; } mx /= list.length; my /= list.length;
    for (const j of list) { const x = j % w - mx, y = ((j / w) | 0) - my; xx += x * x; xy += x * y; yy += y * y; }
    const a = 0.5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(a), q = Math.sin(a), n = list.length, wide = Math.sqrt(Math.max(0, (xx * q * q - 2 * xy * c * q + yy * c * c) / n)), long = Math.sqrt((xx * c * c + 2 * xy * c * q + yy * q * q) / n) * 3.46;
    if (long < 0.07 * S || wide > 0.006 * S || long < wide * 14) continue;
    any++; for (const j of list) gone[j] = 1;
    // when it crosses the whole side or corner, what lies beyond it is another sheet
    const at = (x, y) => (x - mx) * -q + (y - my) * c, mid = at(w / 2, h / 2) > 0 ? 1 : -1, ends = []; let lo = 1e9, hi = -1e9; for (const j of list) { const t = (j % w - mx) * c + (((j / w) | 0) - my) * q; if (t < lo) { lo = t; ends[0] = j; } if (t > hi) { hi = t; ends[1] = j; } }
    if (depth(ends[0]) > 3 || depth(ends[1]) > 3) continue;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y) * mid < 0) gone[y * w + x] = 1;
  }
  // 3. a folded corner: a line from side to side, even where it runs into print
  const mark = (x, y) => { for (const [a, b] of [[0, 0], [1, 0], [0, 1]]) { const j = (y + b) * w + x + a; if (x + a < w && y + b < h && thin[j]) return 1; } return 0; };
  for (const [cx, cy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    let top = 0.62, pick = null;
    for (let a = 0.04; a < 0.34; a += 0.006) for (let b = 0.04; b < 0.34; b += 0.006) {
      const A = a * S, B = b * S; if (A / B > 4 || B / A > 4) continue; const n = Math.ceil(Math.hypot(A, B) / 2), part = [0, 0, 0];
      for (let t = 0; t < n; t++) { const u = (t + 0.5) / n, x = Math.round(A * u), y = Math.round(B * (1 - u)); part[Math.min(2, u * 3 | 0)] += mark(cx ? w - 1 - x : x, cy ? h - 1 - y : y); }
      const all = (part[0] + part[1] + part[2]) / n; if (all > top && Math.min(...part) > n * 0.13) { top = all; pick = [A, B]; }
    }
    if (!pick) continue; const [A, B] = pick, m = 1 + 5 / Math.min(A, B); let busy = 0, all = 0;
    for (let y = 0; y < B; y++) for (let x = 0; x < A; x++) if (x / A + y / B < 2 - m) { all++; busy += thin[(cy ? h - 1 - y : y) * w + (cx ? w - 1 - x : x)]; }
    if (busy > all * 0.12) continue; any++; // print in the corner: not a fold
    for (let y = 0; y <= B * m; y++) for (let x = 0; x <= A * m; x++) if (x / A + y / B < m) gone[(cy ? h - 1 - y : y) * w + (cx ? w - 1 - x : x)] = 1;
  }
  if (!any) return 0;
  const grow = (m, r) => { const b = blur(Float32Array.from(m), w, h, r); return b.map(v => Math.min(1, v * 3)); };
  const A = grow(dirt, 4), B = grow(gone, 2);
  for (let y = 0, i = 0; y < H; y++) {
    const fy = clamp((y + 0.5) * k - 0.5, 0, h - 1.001), yi = fy | 0, ty = fy - yi;
    for (let x = 0; x < W; x++, i += 4) {
      const fx = clamp((x + 0.5) * k - 0.5, 0, w - 1.001), xi = fx | 0, tx = fx - xi, j = yi * w + xi; if (!(A[j] || B[j] || A[j + w + 1] || B[j + w + 1] || A[j + 1] || B[j + 1] || A[j + w] || B[j + w])) continue;
      const at = a => (a[j] * (1 - tx) + a[j + 1] * tx) * (1 - ty) + (a[j + w] * (1 - tx) + a[j + w + 1] * tx) * ty, keep = P?.art ? 1 - clamp(P.art[Math.min(P.gh - 1, y / P.cell | 0) * P.gw + Math.min(P.gw - 1, x / P.cell | 0)] * 2, 0, 1) : 1, a = at(A) * keep, b = at(B) * keep, p = at(bare);
      const m = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, ink = p < 120 ? 0 : clamp((p - m - 12) / 40, 0, 1) * clamp((p - 120) / 40, 0, 1); // writing that lies in the shadow stays
      for (let c = 0; c < 3; c++) { let v = d[i + c]; v += ((1 - ink) * 255 + ink * Math.min(255, v * 250 / Math.max(p, 1)) - v) * a; d[i + c] = v + (255 - v) * b; }
    }
  }
  return any;
}

/* ---------- book pages ---------- */
/* finds the fold and returns the left and right page */
function splitBook(src, quad) {
  const W = 400, H = 300, im = warp(src, quad, W, H).data;
  const fold = (y0, y1) => {
    const col = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      for (let y = y0; y < y1; y++) { const i = (y * W + x) * 4; col[x] += im[i] * 0.3 + im[i + 1] * 0.59 + im[i + 2] * 0.11; }
      col[x] /= y1 - y0;
    }
    let best = W / 2, bs = 5;
    for (let x = Math.round(W * 0.36); x < W * 0.64; x++) {
      let near = 0, l = 0, r = 0;
      for (let k = -2; k <= 2; k++) near += col[x + k] / 5;
      for (let k = 14; k < 34; k++) { l += col[x - k] / 20; r += col[x + k] / 20; }
      const s = Math.min(l, r) - near + 0.4 * ((l + r) / 2 - near) - Math.abs(x - W / 2) * 0.12;
      if (s > bs) { bs = s; best = x; }
    }
    return best / W;
  };
  let top = fold(8, H / 2), bottom = fold(H / 2, H - 8);
  if (Math.abs(top - bottom) > 0.06) top = bottom = fold(8, H - 8);
  const t = clamp(top + (top - bottom) / 2, 0.3, 0.7), b = clamp(bottom + (bottom - top) / 2, 0.3, 0.7);
  const M = homography(quad), a = project(M, t, 0), c = project(M, b, 1);
  return [[quad[0], a, c, quad[3]], [a, quad[1], quad[2], c]];
}

/* ---------- clean-up ---------- */
/* a curve for each picture on the page: its darkest and lightest parts are spread out, and a dark one is made lighter */
function tones(im, P) {
  const { width: w, height: h, data: d } = im, hist = Array.from({ length: P.zones + 1 }, () => new Uint32Array(256)), step = Math.max(2, Math.round(Math.max(w, h) / 700));
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const c = Math.min(P.gh - 1, y / P.cell | 0) * P.gw + Math.min(P.gw - 1, x / P.cell | 0), z = P.zone[c]; if (!z || !P.core[c]) continue; const i = (y * w + x) * 4; hist[z][Math.min(255, (d[i] * 0.3 * 240 / Math.max(24, P.g[0][c]) + d[i + 1] * 0.59 * 240 / Math.max(24, P.g[1][c]) + d[i + 2] * 0.11 * 240 / Math.max(24, P.g[2][c]))) | 0]++; }
  return hist.map(H => {
    const all = H.reduce((a, b) => a + b, 0), at = f => { let s = 0; for (let i = 0; i < 256; i++) if ((s += H[i]) >= all * f) return i; return 255; }, c = new Float32Array(256); if (all < 30) { for (let i = 0; i < 256; i++) c[i] = Math.min(255, i * 1.06); return c; }
    const lo = Math.min(at(0.01) * 0.85, 70), hi = Math.max(at(0.985), lo + 95), mid = clamp((at(0.5) - lo) / (hi - lo), 0.05, 0.95), goal = P.full ? 0.58 : 0.68, y = mid < goal ? Math.max(0.5, Math.log(goal) / Math.log(mid)) : 1;
    for (let i = 0; i < 256; i++) c[i] = 255 * Math.pow(clamp((i - lo) / (hi - lo), 0, 1), y); return c;
  });
}
/* estimates the colour of the bare paper across the page, so shadows can be divided out */
function paper(im) {
  const { width: w, height: h, data: d } = im, cell = Math.max(8, Math.round(Math.max(w, h) / 48));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), n = gw * gh;
  let g = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], lum = new Float32Array(n);
  const hist = new Uint16Array(64), step = cell > 24 ? 2 : 1;
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    hist.fill(0); let count = 0;
    const x1 = Math.min(w, (cx + 1) * cell), y1 = Math.min(h, (cy + 1) * cell);
    for (let y = cy * cell; y < y1; y += step) for (let x = cx * cell; x < x1; x += step) {
      const i = (y * w + x) * 4; hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 10]++; count++;
    }
    let t = 63, left = count * 0.25; while (t > 0 && (left -= hist[t]) > 0) t--;
    let r = 0, gg = 0, b = 0, m = 0;
    for (let y = cy * cell; y < y1; y += step) for (let x = cx * cell; x < x1; x += step) {
      const i = (y * w + x) * 4;
      if ((d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 10 >= t) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; m++; }
    }
    const k = cy * gw + cx; m = m || 1;
    g[0][k] = r / m; g[1][k] = gg / m; g[2][k] = b / m; lum[k] = (r * 0.3 + gg * 0.59 + b * 0.11) / m;
  }
  // cells much darker than their surroundings are pictures or heavy print: borrow the paper colour nearby
  // a page that is one big picture, such as a printed photo, has light and dark parts side by side everywhere. Paper with writing does not
  const soft0 = blur(lum, gw, gh, 2); let rough = 0; for (let i = 0; i < n; i++) rough += Math.abs(lum[i] / (soft0[i] + 1) - 1) > 0.1 ? 1 : 0;
  if (rough > n * 0.28) {
    const by = [...lum.keys()].sort((a, b) => lum[b] - lum[a]).slice(Math.floor(n * 0.01), Math.ceil(n * 0.08)).filter(i => Math.max(g[0][i], g[1][i], g[2][i]) - Math.min(g[0][i], g[1][i], g[2][i]) < 45), one = c => { const v = by.map(i => g[c][i]).sort((a, b) => a - b); return v[v.length >> 1] || 240; };
    return { g: g.map((_, c) => new Float32Array(n).fill(one(c))), gw, gh, cell, art: new Float32Array(n).fill(1), core: new Uint8Array(n).fill(1), zone: new Uint8Array(n).fill(1), zones: 1, full: true };
  }
  // dark copies of cards and small pictures: a block with a sharp edge, far darker than the paper right around it. A shadow fades out instead
  const block = new Uint8Array(n); {
    const wideMax = spread(lum, gw, gh, 9, false), low = new Uint8Array(n), seen = new Uint8Array(n); for (let i = 0; i < n; i++) low[i] = lum[i] < wideMax[i] * 0.66 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      if (!low[i] || seen[i]) continue; const q = [i]; seen[i] = 1; let x0 = gw, x1 = 0, y0 = gh, y1 = 0;
      for (let k = 0; k < q.length; k++) { const j = q[k], x = j % gw, y = (j / gw) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (X >= 0 && Y >= 0 && X < gw && Y < gh) { const t = Y * gw + X; if (low[t] && !seen[t]) { seen[t] = 1; q.push(t); } } }
      const W = x1 - x0 + 1, H = y1 - y0 + 1; if (q.length < 14 || Math.min(W, H) < 4 || q.length < W * H * 0.55 || x0 < 1 || y0 < 1 || x1 > gw - 2 || y1 > gh - 2) continue;
      const mid = a => a.sort((p, r) => p - r)[a.length >> 1], ring = []; for (let y = Math.max(0, y0 - 2); y <= Math.min(gh - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(gw - 1, x1 + 2); x++) if ((x < x0 || x > x1 || y < y0 || y > y1) && !low[y * gw + x]) ring.push(lum[y * gw + x]);
      const rim = []; for (const j of q) { const x = j % gw, y = (j / gw) | 0; if (x - x0 < 2 || x1 - x < 2 || y - y0 < 2 || y1 - y < 2) rim.push(lum[j]); }
      if (ring.length < 8 || mid(rim) > mid(ring) * 0.62) continue; for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) block[y * gw + x] = 1;
    }
  }
  const from = new Int32Array(n), R = 6;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let best = y * gw + x, bv = lum[best];
    for (let r = 1; r <= R; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r], [r, -r], [-r, r]]) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue;
      if (lum[Y * gw + X] > bv * 1.0) { bv = lum[Y * gw + X]; best = Y * gw + X; }
    }
    // a shadow keeps the paper's tint; a coloured box does not
    const i = y * gw + x, si = g[0][i] + g[1][i] + g[2][i] + 1, sb = g[0][best] + g[1][best] + g[2][best] + 1, ratio = lum[i] / bv;
    const tint = Math.max(Math.abs(g[0][i] / si - g[0][best] / sb), Math.abs(g[2][i] / si - g[2][best] / sb));
    from[i] = ratio < 0.42 || (ratio < 0.88 && tint > 0.03) ? best : i;
  }
  // a printed colour, such as the head of a stamp paper, is not a tint of the light: take the paper from around it
  const red = new Float32Array(n), blue = new Float32Array(n); for (let i = 0; i < n; i++) { const t = g[0][i] + g[1][i] + g[2][i] + 1; red[i] = g[0][i] / t; blue[i] = g[2][i] / t; }
  const mid = a => Float32Array.from(a).sort()[n >> 1], r0 = mid(red), b0 = mid(blue), known = new Uint8Array(n); let few = 0;
  for (let i = 0; i < n; i++) known[i] = Math.abs(red[i] - r0) < 0.026 && Math.abs(blue[i] - b0) < 0.026 ? 1 : 0;
  // a picture has patches in the paper's own tint: what lies between its colours belongs to it
  const near = (m, v, R) => { const o = new Uint8Array(n); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let Y = Math.max(0, y - R); Y <= Math.min(gh - 1, y + R) && !o[y * gw + x]; Y++) for (let X = Math.max(0, x - R); X <= Math.min(gw - 1, x + R); X++) if (m[Y * gw + X] === v) { o[y * gw + x] = 1; break; } return o; };
  for (let i = 0; i < n; i++) if (block[i]) known[i] = 0;
  const wide = near(known, 0, 3), back = near(wide, 0, 3); for (let i = 0; i < n; i++) { if (!back[i]) known[i] = 0; few += known[i]; }
  if (few < n * 0.45) { known.fill(1); few = 0; for (let i = 0; i < n; i++) { if (block[i]) known[i] = 0; few += known[i]; } }
  g = g.map(c => {
    const o = new Float32Array(n), ok = Uint8Array.from(known); for (let i = 0; i < n; i++) o[i] = c[known[from[i]] ? from[i] : i];
    for (let left = 1, guard = 0; left && guard < 99; guard++) { left = 0; const was = Uint8Array.from(ok); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; if (was[i]) continue; let t = 0, m = 0; for (let Y = Math.max(0, y - 2); Y <= Math.min(gh - 1, y + 2); Y++) for (let X = Math.max(0, x - 2); X <= Math.min(gw - 1, x + 2); X++) if (was[Y * gw + X]) { t += o[Y * gw + X]; m++; } if (m) { o[i] = t / m; ok[i] = 1; } else left++; } }
    return blur(blur(o, gw, gh, 1), gw, gh, 1);
  });
  const art = Float32Array.from(near(near(known, 1, 3), 0, 3)); // only wide ones: a strip of table beside the sheet is not a picture
  for (let i = 0; i < n; i++) if (block[i]) art[i] = 1;
  // each picture on the page gets its own number, so each is lightened by what it needs
  const big = near(Uint8Array.from(art), 1, 1), zone = new Uint8Array(n); let zones = 0;
  for (let i = 0; i < n; i++) { if (!big[i] || zone[i] || zones > 200) continue; const q = [i]; zone[i] = ++zones; for (let k = 0; k < q.length; k++) { const x = q[k] % gw, y = (q[k] / gw) | 0; for (const [X, Y] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (X >= 0 && Y >= 0 && X < gw && Y < gh && big[Y * gw + X] && !zone[Y * gw + X]) { zone[Y * gw + X] = zones; q.push(Y * gw + X); } } }
  const rimmed = near(big, 0, 2), core = rimmed.map((v, i) => big[i] && !v ? 1 : 0);
  return { core, g, gw, gh, cell, art: zones ? blur(Float32Array.from(big), gw, gh, 1) : null, zone, zones }; // art: where the page is a printed picture
}

function clean(im, filter, bright, contrast) {
  const { width: w, height: h, data: d } = im, flat = filter !== 'photo';
  const P = flat ? paper(im) : null;
  const lut = new Uint8ClampedArray(256), k = 1 + contrast / 60;
  const [lo, hi] = filter === 'photo' ? [0, 255] : filter === 'board' ? [70, 236] : [34, 234];
  for (let i = 0; i < 256; i++) {
    let v = (i - lo) * 255 / (hi - lo);
    if (filter === 'bw') v = (i - 158) * 255 / 46; // a soft threshold keeps letters smooth
    if (filter !== 'photo' && filter !== 'bw') v = 255 * Math.pow(clamp(v / 255, 0, 1), 1.3); // firmer ink
    lut[i] = (v - 128) * k + 128 + bright * 1.6;
  }
  const row = new Float32Array(w * 3), art = P && P.art, soft = new Float32Array(w), T = art && tones(im, P);
  for (let y = 0, i = 0; y < h; y++) {
    if (flat) {
      const { g, gw, gh, cell } = P, fy = clamp((y + 0.5) / cell - 0.5, 0, gh - 1), y0 = fy | 0, y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = clamp((x + 0.5) / cell - 0.5, 0, gw - 1), x0 = fx | 0, x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
        for (let c = 0; c < 3; c++) {
          const G = g[c], v = (G[y0 * gw + x0] * (1 - tx) + G[y0 * gw + x1] * tx) * (1 - ty) + (G[y1 * gw + x0] * (1 - tx) + G[y1 * gw + x1] * tx) * ty;
          row[x * 3 + c] = 240 / Math.max(24, v);
        }
        if (art) soft[x] = (art[y0 * gw + x0] * (1 - tx) + art[y0 * gw + x1] * tx) * (1 - ty) + (art[y1 * gw + x0] * (1 - tx) + art[y1 * gw + x1] * tx) * ty;
      }
    }
    for (let x = 0; x < w; x++, i += 4) {
      let r = d[i], g = d[i + 1], b = d[i + 2];
      if (flat) { r = Math.min(255, r * row[x * 3]); g = Math.min(255, g * row[x * 3 + 1]); b = Math.min(255, b * row[x * 3 + 2]); }
      let light = -1, t = 0; if (art && soft[x] > 0.02) { const z = P.zone[Math.min(P.gh - 1, y / P.cell | 0) * P.gw + Math.min(P.gw - 1, x / P.cell | 0)]; if (z) { light = T[z][Math.min(255, r * 0.3 + g * 0.59 + b * 0.11) | 0]; t = Math.min(1, soft[x] * 1.3); } }
      if (filter === 'grey' || filter === 'bw') {
        const m = r * 0.3 + g * 0.59 + b * 0.11; d[i] = d[i + 1] = d[i + 2] = filter === 'bw' ? lut[Math.min(255, t ? m + (light - m) * t : m) | 0] : t ? lut[m | 0] * (1 - t) + light * t : lut[m | 0];
      } else {
        const r0 = r, g0 = g, b0 = b;
        if (filter === 'auto' || filter === 'board') { // keep inks and stamps lively
          const s = filter === 'board' ? 1.7 : 1.2, m = r * 0.3 + g * 0.59 + b * 0.11;
          r = clamp(m + (r - m) * s, 0, 255); g = clamp(m + (g - m) * s, 0, 255); b = clamp(m + (b - m) * s, 0, 255);
        }
        d[i] = lut[r | 0]; d[i + 1] = lut[g | 0]; d[i + 2] = lut[b | 0];
if (t) { const k = light / Math.max(8, r0 * 0.3 + g0 * 0.59 + b0 * 0.11), put = (o, v) => { d[i + o] += (Math.min(255, light + (v * k - light) * 1.05) - d[i + o]) * t; }; put(0, r0); put(1, g0); put(2, b0); } // printed pictures keep their own colours, only lighter
      }
    }
  }
  return P;
}

/* paints strokes over with the paper colour just around them */
function erase(im, strokes) {
  const { width: w, height: h, data: d } = im, src = new Uint8ClampedArray(d);
  for (const st of strokes) {
    const R = Math.max(3, st.r * w), pts = [];
    st.p.forEach(([x, y], n) => {
      const X = x * w, Y = y * h;
      if (!n) return pts.push([X, Y]);
      const [a, b] = pts[pts.length - 1], L = Math.hypot(X - a, Y - b), m = Math.floor(L / (R / 2));
      for (let k = 1; k <= m; k++) pts.push([a + (X - a) * k / m, b + (Y - b) * k / m]);
    });
    for (const [X, Y] of pts) {
      const ring = [];
      for (let a = 0; a < 48; a++) for (const f of [1.25, 1.6, 2.1]) {
        const x = Math.round(X + Math.cos(a / 7.64) * R * f), y = Math.round(Y + Math.sin(a / 7.64) * R * f);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4; ring.push([src[i] * 0.3 + src[i + 1] * 0.59 + src[i + 2] * 0.11, i]);
      }
      if (!ring.length) continue;
      ring.sort((p, q) => p[0] - q[0]);
      const i = ring[Math.floor(ring.length * 0.75)][1], c = [src[i], src[i + 1], src[i + 2]];
      for (let y = Math.max(0, Math.floor(Y - R)); y <= Math.min(h - 1, Y + R); y++) for (let x = Math.max(0, Math.floor(X - R)); x <= Math.min(w - 1, X + R); x++) {
        const q = R - Math.hypot(x - X, y - Y); if (q <= 0) continue;
        const a = Math.min(1, q / 2), j = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) d[j + k] = d[j + k] * (1 - a) + c[k] * a;
      }
    }
  }
}

function rotate(im, turns) {
  turns = ((turns % 4) + 4) % 4;
  if (!turns) return im;
  const { width: w, height: h } = im, s = new Uint32Array(im.data.buffer), W = turns % 2 ? h : w, H = turns % 2 ? w : h;
  const out = new ImageData(W, H), o = new Uint32Array(out.data.buffer);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = turns === 1 ? h - 1 - y : turns === 2 ? w - 1 - x : y, Y = turns === 1 ? x : turns === 2 ? h - 1 - y : w - 1 - x;
    o[Y * W + X] = s[y * w + x];
  }
  return out;
}

/* the turns that set a page upright: by its writing, or else as it was photographed */
function setUpright(bm, pages) {
  const src = pixels(bm, bm.width * Math.min(1, 1600 / Math.max(bm.width, bm.height)), bm.height * Math.min(1, 1600 / Math.max(bm.width, bm.height)));
  for (const p of pages) {
    const [W, H] = sheetSize(p.quad, src.width, src.height), k = 1200 / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k), im = warp(src, p.quad, w, h, p.bend).data, g = new Float32Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = im[i * 4] * 0.3 + im[i * 4 + 1] * 0.59 + im[i * 4 + 2] * 0.11;
    const t = uprightTurns(g, w, h); if (t !== null) p.turns = t; p.upright = t !== null;
  }
  return pages;
}

/* the sheet, or the two pages of a book, in a photo: corners, bow, turns, and whether the edges were clear */
function fitPages(bm, book, whole) {
  const f = whole ? null : detectIn(bm), w = bm.width, h = bm.height; let quad = f ? f.quad : FULL;
  if (!f && !whole && !book) { const t = findTilt(bm); if (t) quad = tilted(t, w, h); }
  const pages = (book ? splitBook(pixels(bm, w / 3, h / 3), quad) : [quad]).map(q => f ? straighten(f.sheet, q) : { quad: q, bend: null, turns: 0 });
  if (!whole) setUpright(bm, pages);
  return { pages, found: !!f && f.sure };
}

/* ---------- jobs ---------- */
const jobs = {
  detect({ image }) { const f = detect(image); return f && { quad: f.quad, ends: f.ends }; },

  /* a new photo: keep a sensible original, find the page or the two book pages */
  async ingest({ blob, book, whole }) {
    const bm = await createImageBitmap(blob);
    const k = Math.min(1, MAX_ORIGINAL / Math.max(bm.width, bm.height));
    const w = Math.round(bm.width * k), h = Math.round(bm.height * k);
    let original = blob;
    if (k < 1 || blob.type !== 'image/jpeg') original = await jpeg(pixels(bm, w, h), 0.9);
    const { pages, found } = fitPages(bm, book, whole);
    bm.close();
    return { original, pages, found };
  },

  async split({ blob, quad }) {
    const bm = await createImageBitmap(blob);
    const k = Math.min(1, 800 / Math.max(bm.width, bm.height)), { sheet } = surfaces(pixels(bm, bm.width * k, bm.height * k));
    const two = setUpright(bm, splitBook(pixels(bm, bm.width / 3, bm.height / 3), quad).map(q => straighten(sheet, q))); bm.close(); return two;
  },

  async find({ blob }) {
    const bm = await createImageBitmap(blob), { pages, found } = fitPages(bm, false, false); bm.close();
    return { ...pages[0], found };
  },

  async render({ blob, quad, bend, fingers, edges, turns, filter, bright, contrast, strokes }) {
    const bm = await createImageBitmap(blob), src = pixels(bm, bm.width, bm.height); bm.close();
    const [W, H] = sheetSize(quad, src.width, src.height);
    let im = warp(src, quad, W, H, bend);
    const hidden = fingers === false ? 0 : removeFingers(im);
    const P = clean(im, filter, bright || 0, contrast || 0);
    if (filter !== 'photo' && filter !== 'board' && (edges || fingers !== false)) cleanBorder(im, P);
    if (filter !== 'photo' && (edges || fingers !== false)) trimEdges(im, P);
    if (strokes && strokes.length) erase(im, strokes);
    im = rotate(im, turns);
    const page = await jpeg(im, 0.85), c = canvasOf(im.width, im.height);
    c.getContext('2d').putImageData(im, 0, 0);
    const k = Math.min(1, 360 / Math.max(im.width, im.height)), t = canvasOf(im.width * k, im.height * k), x = t.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, t.width, t.height);
    return { page, thumb: await t.convertToBlob({ type: 'image/jpeg', quality: 0.8 }), w: im.width, h: im.height, hidden };
  },

  /* a black and white page as pure black dots on white: sharp and very small */
  async bits({ blob, side }) {
    const bm = await createImageBitmap(blob), k = Math.min(1, side / Math.max(bm.width, bm.height)), im = pixels(bm, bm.width * k, bm.height * k); bm.close();
    const w = im.width, h = im.height, row = Math.ceil(w / 8), d = im.data, raw = new Uint8Array((row + 1) * h); let old = new Uint8Array(row);
    for (let y = 0; y < h; y++) {
      const now = new Uint8Array(row); for (let x = 0, i = y * w * 4; x < w; x++, i += 4) if (d[i] > 127) now[x >> 3] |= 128 >> (x & 7);
      const o = y * (row + 1); raw[o] = 2; for (let x = 0; x < row; x++) raw[o + 1 + x] = now[x] - old[x]; old = now;
    }
    const z = await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    return { bits: new Blob([z]), w, h };
  },

  /* smaller copy for a smaller file */
  async shrink({ blob, side, quality }) {
    const bm = await createImageBitmap(blob), k = Math.min(1, side / Math.max(bm.width, bm.height));
    const c = canvasOf(bm.width * k, bm.height * k), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(bm, 0, 0, c.width, c.height); bm.close();
    const out = await c.convertToBlob({ type: 'image/jpeg', quality });
    return { blob: out, w: c.width, h: c.height };
  },

  /* front and back of a card, at real size, on one A4 sheet */
  async join({ blobs }) {
    const W = 1654, H = 2339, c = canvasOf(W, H), x = c.getContext('2d'), n = blobs.length;
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high';
    for (let i = 0; i < n; i++) {
      const bm = await createImageBitmap(blobs[i]), cellH = H / n, real = 85.6 / 210 * W * 1.35;
      const cardlike = Math.abs(Math.max(bm.width, bm.height) / Math.min(bm.width, bm.height) - 1.586) < 0.22;
      let k = Math.min(W * 0.86 / bm.width, cellH * 0.88 / bm.height);
      if (cardlike) k = Math.min(k, real / Math.max(bm.width, bm.height));
      const w = bm.width * k, h = bm.height * k;
      x.drawImage(bm, (W - w) / 2, cellH * i + (cellH - h) / 2, w, h); bm.close();
    }
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  }
};

self.onmessage = async e => {
  const { id, job, args } = e.data;
  try { self.postMessage({ id, ok: await jobs[job](args) }); }
  catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
