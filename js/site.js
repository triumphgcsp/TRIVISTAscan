/* GPS photos for site inspection and survey work: where the phone is, the strip printed under each photo, and the PDF report.
   The place comes from the phone's own location service and is kept only with the photo. It is never sent to a map or address site.
   A missing, old or rough reading is always shown as that, never as an exact place. */
'use strict';
const Site = (() => {
  const A = () => window.App, OLD = 30000, ROUGH = 50; // milliseconds, metres
  const set = { msg: '', small: false };

  /* ---------- where the phone is ---------- */
  let watching = null, clock = null, asking = false, fix = null, state = 'wait', draw = () => {};
  const age = () => fix ? Math.max(0, Date.now() - fix.t) : Infinity;
  function got({ coords: c, timestamp: t }) {
    asking = false; const lag = Date.now() - t;
    if (![c.latitude, c.longitude, c.accuracy].every(Number.isFinite)) return;
    if (lag > OLD || lag < -120000) { if (age() > OLD) state = 'clock'; return draw(); } // a remembered place, or a phone clock that is wrong
    fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, t }; state = 'ok'; draw();
  }
  function lost(e) { asking = false; if (e.code === 1) { state = 'off'; fix = null; halt(); } else if (age() > OLD) state = e.code === 2 ? 'none' : state === 'ok' ? 'wait' : state; draw(); }
  const halt = () => { if (watching !== null) navigator.geolocation.clearWatch(watching); watching = null; };
  function start(onchange) {
    draw = onchange; if (!navigator.geolocation) { state = 'none'; return draw(); } if (watching !== null) return draw();
    const how = { enableHighAccuracy: true, maximumAge: 0 }; state = 'wait'; fix = null; asking = false; watching = navigator.geolocation.watchPosition(got, lost, how);
    clearInterval(clock); clock = setInterval(() => { // some phones report only when they move, so a fresh reading is asked for
      if (watching !== null && !asking && age() > 6000 && !document.hidden) { asking = true; navigator.geolocation.getCurrentPosition(got, lost, { ...how, timeout: 12000 }); } draw();
    }, 1000); draw();
  }
  function stop() { halt(); clearInterval(clock); clock = null; fix = null; state = 'wait'; }
  /* what is known at this moment: kept with the photo and never filled in later */
  function now() {
    const d = new Date(), g = { t: d.getTime(), off: -d.getTimezoneOffset(), lat: null, lon: null, acc: null, gap: 0 };
    if (age() <= OLD) Object.assign(g, { lat: fix.lat, lon: fix.lon, acc: fix.acc, gap: Math.round(age() / 1000) }); return g;
  }

  /* ---------- in words ---------- */
  const two = v => String(v).padStart(2, '0'), MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const zone = off => `GMT${off < 0 ? '-' : '+'}${Math.floor(Math.abs(off) / 60)}:${two(Math.abs(off) % 60)}`;
  const day = g => { const d = new Date(g.t + g.off * 60000); return `${two(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  const hour = (g, sec = true) => { const d = new Date(g.t + g.off * 60000), h = d.getUTCHours(); return `${two(h % 12 || 12)}:${two(d.getUTCMinutes())}${sec ? ':' + two(d.getUTCSeconds()) : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  const has = g => g.lat !== null, rough = g => has(g) && g.acc > ROUGH;
  const digits = g => g.acc <= ROUGH ? 6 : g.acc <= 500 ? 4 : g.acc <= 5000 ? 3 : 2; // no more decimals than the reading deserves
  const lat = g => `${Math.abs(g.lat).toFixed(digits(g))}° ${g.lat < 0 ? 'S' : 'N'}`, lon = g => `${Math.abs(g.lon).toFixed(digits(g))}° ${g.lon < 0 ? 'W' : 'E'}`;
  const metres = a => a >= 1000 ? `${(a / 1000).toFixed(1)} km` : `${Math.max(1, Math.ceil(a))} m`;
  const exact = g => !has(g) ? '' : (rough(g) ? `Approximate place only, within ${metres(g.acc)}` : `Accuracy ±${metres(g.acc)}`) + (g.gap >= 5 ? `, GPS reading ${g.gap} s before the photo` : '');
  const where = g => has(g) ? [`Latitude ${lat(g)}`, `Longitude ${lon(g)}`] : ['Location not available when this photo was taken'];
  const facts = g => [where(g), [`${day(g)}, ${hour(g)} ${zone(g.off)}`, exact(g)].filter(Boolean)];
  const text = p => [p.msg, ...facts(p.geo).map(r => r.join('  '))].filter(Boolean).join('\n');

  /* ---------- the strip under the photo ---------- */
  const FACE = 'Anek, "Noto Sans Tamil", "Noto Sans Devanagari", system-ui, sans-serif';
  const fonts = () => Promise.all(['400 20px Anek', '700 20px Anek'].map(f => document.fonts.load(f)));
  function wrap(x, s, width, most = 99) {
    const out = []; for (const line of String(s).split('\n')) { let l = ''; for (let w of line.split(/\s+/).filter(Boolean)) { if (l && x.measureText(l + ' ' + w).width > width) { out.push(l); l = ''; } while (x.measureText(w).width > width && w.length > 1) { let n = w.length - 1; while (n > 1 && x.measureText(w.slice(0, n)).width > width) n--; out.push(w.slice(0, n)); w = w.slice(n); } l = l ? l + ' ' + w : w; } if (l) out.push(l); }
    if (out.length > most) { out.length = most; out[most - 1] = out[most - 1].replace(/.{1,2}$/, '') + '…'; } return out;
  }
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
  const jpg = (c, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('the picture could not be made')), 'image/jpeg', q));
  /* the whole photo stays visible: the strip is added below it, not laid over it */
  async function stamp(blob, p) {
    await fonts(); const b = await createImageBitmap(blob), t = ((p.turns % 4) + 4) % 4, k = Math.min(1, 3200 / Math.max(b.width, b.height)), w = b.width * k, h = b.height * k, W = Math.round(t % 2 ? h : w), H = Math.round(t % 2 ? w : h);
    const px = Math.max(13, Math.min(W, H) * 0.036), pad = px * 0.8, c = canvas(W, H), x = c.getContext('2d'), normal = `500 ${px}px ${FACE}`, bold = `700 ${px * 1.12}px ${FACE}`, rows = [];
    x.font = bold; if (p.msg) for (const l of wrap(x, p.msg, W - 2 * pad, 4)) rows.push([l, bold, '#ffffff']);
    x.font = normal; for (const r of facts(p.geo)) { const one = r.join('     '); for (const l of x.measureText(one).width <= W - 2 * pad ? [one] : r.flatMap(s => wrap(x, s, W - 2 * pad))) rows.push([l, normal, rough(p.geo) || !has(p.geo) ? '#ffcc00' : '#ffffff']); }
    const strip = Math.round(rows.length * px * 1.4 + pad * 1.1); c.height = H + strip; x.imageSmoothingQuality = 'high'; x.fillStyle = '#14203a'; x.fillRect(0, 0, W, H + strip);
    x.save(); x.translate(W / 2, H / 2); x.rotate(t * Math.PI / 2); x.drawImage(b, -w / 2, -h / 2, w, h); x.restore(); b.close();
    x.textBaseline = 'alphabetic'; rows.forEach(([l, f, col], i) => { x.font = f; x.fillStyle = col; x.fillText(l, pad, H + pad * 0.55 + px * (1.4 * i + 1.02)); });
    const page = await jpg(c, p.small ? 0.7 : 0.9), s = Math.min(1, 420 / Math.max(W, c.height)), m = canvas(W * s, c.height * s), y = m.getContext('2d'); y.imageSmoothingQuality = 'high'; y.drawImage(c, 0, 0, m.width, m.height);
    const out = { page, thumb: await jpg(m, 0.8), w: W, h: c.height, hidden: 0, text: null }; c.width = 0; return out;
  }

  /* ---------- the live panel in the camera ---------- */
  const SAY = { wait: 'Finding your place. Stay outdoors, under open sky.', off: 'Location is off for this app. Tap here to turn it on.', none: 'No location. Turn on Location in your phone settings.', clock: 'The GPS reading is old, or this phone’s date and time are wrong.' };
  function panel(box) {
    const { el } = A(), g = now(), line = (t, c = '') => el('span', { textContent: t, className: c });
    box.classList.toggle('poor', !has(g) || rough(g)); const at = has(g);
    box.replaceChildren(line(set.msg || 'Tap here to add your message', set.msg ? 'msg' : 'msg none'), line(at ? where(g).join('   ') : SAY[state === 'ok' ? 'wait' : state]), line([`${day(g)}, ${hour(g)}`, exact(g)].filter(Boolean).join('   ')));
  }
  function denied(again) {
    const { el, sheet, $ } = A(); sheet(el('h2', { textContent: 'Turn on location' }), el('ol', { className: 'tips' }, ...['Turn on Location in your phone’s quick settings.', 'In Chrome, tap the icon at the left of the web address, then Permissions, and allow Location. If you opened the app from its icon, hold the icon, tap App info, then Permissions.', 'Choose Precise location if the phone asks. Approximate can be wrong by more than a kilometre.', 'Come back here and tap Try again.'].map(t => el('li', { textContent: t }))),
      el('p', { className: 'note', textContent: 'The place is printed on your photos and kept on this device. This app does not send it anywhere.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Try again', onclick: () => { $('#sheet').close(); again(); } }), el('button', { textContent: 'Write my message', onclick: () => edit() })));
  }
  const area = (label, value, max, o) => A().el('textarea', { className: 'short', value, maxLength: max, placeholder: label, 'aria-label': label, ...o });
  let changed = () => {};
  /* the message and photo size used for the next photos */
  function edit(last) {
    const { el, sheet, chips, $ } = A(), m = area('Such as project, place, survey number or your name', set.msg, 200), note = el('p', { className: 'note' }), say = () => { note.textContent = set.small ? 'Small file: good for WhatsApp and email. Fine detail is lower.' : 'Clear: full detail for zooming in and printing.'; }; say();
    const old = last && last !== set.msg ? el('button', { className: 'plain', textContent: 'Use again: ' + last.replace(/\s+/g, ' ').slice(0, 60), onclick: () => { m.value = last; } }) : null, keep = () => { set.msg = m.value.trim(); changed(); };
    const d = sheet(el('h2', { textContent: 'Message on the photos' }), el('p', { className: 'note', textContent: 'Printed under every photo you take from now on, with latitude, longitude, date and time.' }), m, old, el('h3', { textContent: 'Photo size' }), chips([['clear', 'Clear'], ['small', 'Small file']], [set.small ? 'small' : 'clear'], v => { set.small = v === 'small'; say(); changed(); }), note, el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Done', onclick: () => $('#sheet').close() }))); d.onclose = keep;
  }
  /* other words under photos that are already taken. Their place and time cannot be changed */
  function reword(ps) {
    const { el, sheet, $, count, queue, render, failed, toast } = A(), m = area('Message', ps[0].msg || '', 200);
    sheet(el('h2', { textContent: `Message on ${count(ps.length, 'photo')}` }), m, el('p', { className: 'note', textContent: 'The place, date and time stay as they were recorded.' }), el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Save', onclick: async () => { $('#sheet').close(); const v = m.value.trim(); await Promise.all(ps.map(p => queue(async () => { p.msg = v; await render(p); }).catch(failed))); toast('Message changed'); } })));
  }

  /* ---------- the report ---------- */
  const SIZES = { small: [1000, 0.55, 'Smallest file, for WhatsApp and email.'], medium: [1500, 0.68, 'Good on screen and in ordinary prints.'], clear: [2200, 0.82, 'Best for printing and zooming in. Largest file.'] };
  const GREY = '#55607a', INK = '#14203a', LINE = '#c9cfdb', PW = 1240, PH = 1754, M = 84;
  const NOTE = 'Latitude and longitude are WGS 84 readings from the phone. Accuracy is the phone’s own estimate. Date and time are from the phone’s clock.';
  async function make(ps, o, tick) {
    await fonts(); const { flat, Store } = A(), gps = ps.filter(p => p.geo), times = gps.map(p => p.geo).sort((a, b) => a.t - b.t), [side, q] = SIZES[o.size], k = side / PW, per = o.per, draws = [], probe = canvas(1, 1).getContext('2d');
    const font = (px, w = 500) => `${w} ${px}px ${FACE}`, fit = (s, px, w, width, most) => { probe.font = font(px, w); return wrap(probe, s, width, most); };
    // the top of the first page
    const head = [], add = (s, px, w, col, most) => { for (const l of fit(s, px, w, PW - 2 * M, most)) head.push([l, px, w, col]); }; add(o.title, 44, 700, INK, 3); if (o.about) add(o.about, 27, 500, INK, 8);
    const span = times.length ? [times[0], times.at(-1)] : null, same = span && day(span[0]) === day(span[1]);
    const facts1 = [o.by && `Prepared by: ${o.by}`, `Photos: ${ps.length}`, span && (same && hour(span[0], false) === hour(span[1], false) ? `Taken: ${day(span[0])}, ${hour(span[0], false)}` : `Taken: ${day(span[0])}, ${hour(span[0], false)} to ${same ? '' : day(span[1]) + ', '}${hour(span[1], false)}`), (g => `Report made: ${day(g)}, ${hour(g, false)}`)(now0())].filter(Boolean); facts1.forEach(s => add(s, 23, 400, GREY, 2));
    const headH = head.reduce((n, h) => n + h[1] * 1.35, 0) + 34, noteLines = fit(NOTE, 19, 400, PW - 2 * M), foot = PH - 74;
    for (let i = 0; i < ps.length; i += per) { const first = i === 0; draws.push(async pen => {
      let top = M; if (first) { for (const [s, px, w, col] of head) { top += px * 1.35; pen.text(s, M, top - px * 0.32, px, w, col); } pen.rule(M, top + 16, PW - M); top += 34; }
      const last = i + per >= ps.length, bottom = foot - 30 - (last && !o.table ? noteLines.length * 26 + 14 : 0), cols = per === 4 ? 2 : 1, rows = per === 1 ? 1 : 2, gap = 30, cw = (PW - 2 * M - gap * (cols - 1)) / cols, ch = (bottom - top - gap * (rows - 1)) / rows;
      for (const [j, p] of ps.slice(i, i + per).entries()) {
        const x0 = M + (j % cols) * (cw + gap), y0 = top + Math.floor(j / cols) * (ch + gap), b = await createImageBitmap(await flat(p)), under = p.geo ? 0 : 54, s = Math.min(cw / b.width, (ch - 34 - under) / b.height), w = b.width * s, h = b.height * s, x = x0 + (cw - w) / 2, y = y0 + 34;
        pen.text(`Photo ${i + j + 1}`, x, y0 + 24, 23, 700, INK); pen.pic(b, x, y, w, h); b.close();
        if (p.geo) { const ls = text(p).split('\n'); ls.forEach((l, n) => pen.unseen(l, x + 8, y + h - (ls.length - n) * 20, 18, w - 16)); } else fit('Added from the phone’s files. This app did not record its place and time.', 20, 400, cw, 2).forEach((l, n) => pen.text(l, x0, y + h + 24 + n * 25, 20, 400, GREY));
      }
      if (last && !o.table) noteLines.forEach((l, n) => pen.text(l, M, foot - 30 - (noteLines.length - 1 - n) * 26, 19, 400, GREY));
    }); }
    if (o.table) {
      const C = [[0, 'Photo'], [80, 'Date and time'], [370, 'Latitude'], [545, 'Longitude'], [725, 'Accuracy'], [850, 'Message']], wide = PW - 2 * M - 850, rows = ps.map((p, i) => { const g = p.geo, m = fit(p.msg || '', 19, 400, wide, 3); return { c: [String(i + 1), g ? `${day(g)}, ${hour(g)}` : 'Not recorded', g && has(g) ? lat(g) : 'Not available', g && has(g) ? lon(g) : 'Not available', g && has(g) ? (rough(g) ? 'about ' : '±') + metres(g.acc) : ''], m, late: g?.gap >= 5 ? g.gap : 0, h: Math.max(1, m.length, g?.gap >= 5 ? 2 : 1) * 25 + 16 }; });
      const sheets = [[]]; let y = 0; const room = foot - M - 130 - noteLines.length * 26; for (const r of rows) { if (y + r.h > room) { sheets.push([]); y = 0; } sheets.at(-1).push(r); y += r.h; }
      for (const rs of sheets) draws.push(async pen => {
        let t = M + 34; pen.text('Places and times', M, t, 32, 700, INK); t += 48; C.forEach(([x, s]) => pen.text(s, M + x, t, 20, 700, INK)); t += 14; pen.rule(M, t, PW - M);
        for (const r of rs) { r.c.forEach((s, n) => pen.text(s, M + C[n][0], t + 27, 19, n ? 400 : 700, INK)); if (r.late) pen.text(`GPS reading ${r.late} s before`, M + 370, t + 52, 17, 400, GREY); r.m.forEach((s, n) => pen.text(s, M + 850, t + 27 + n * 25, 19, 400, INK)); t += r.h; pen.rule(M, t, PW - M); }
        noteLines.forEach((l, n) => pen.text(l, M, foot - 30 - (noteLines.length - 1 - n) * 26, 19, 400, GREY));
      });
    }
    const short = fit(o.title, 18, 400, 800, 1)[0] || ''; void Store;
    return Files.pdf({ count: draws.length, title: o.title, size: 'a4', password: o.password, font: A().FONT, onPage: i => tick(i, draws.length), getPage: async i => {
      const c = canvas(side, side * PH / PW), x = c.getContext('2d'), lines = []; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.scale(k, k); x.imageSmoothingQuality = 'high';
      const unseen = (s, X, Y, px, width) => { const ws = s.split(/\s+/).filter(Boolean); if (!ws.length) return; x.font = font(px, 500); const full = Math.max(1, x.measureText(ws.join(' ')).width), z = width ? Math.min(1, width / full) : 1; let at = X; lines.push({ y0: (Y - px * 0.8) / PH, y1: (Y + px * 0.2) / PH, words: ws.map(t => { const w = x.measureText(t).width * z, o2 = { t, x0: at / PW, x1: (at + w) / PW }; at += w + x.measureText(' ').width * z; return o2; }) }); };
      const pen = { unseen, text: (s, X, Y, px, w, col) => { x.font = font(px, w); x.fillStyle = col; x.fillText(s, X, Y); unseen(s, X, Y, px); }, rule: (a, Y, b) => { x.fillStyle = LINE; x.fillRect(a, Y, b - a, 1.5); }, pic: (b, ...at) => x.drawImage(b, ...at) };
      await draws[i](pen); pen.text(short, M, PH - 46, 18, 400, GREY); const n = `Page ${i + 1} of ${draws.length}`; x.font = font(18, 400); pen.text(n, PW - M - x.measureText(n).width, PH - 46, 18, 400, GREY);
      const blob = await jpg(c, q), r = { blob, w: c.width, h: c.height, lines }; c.width = 0; return r;
    } });
  }
  const now0 = () => { const d = new Date(); return { t: d.getTime(), off: -d.getTimezoneOffset() }; };
  function report(ps, choose) {
    const { el, sheet, chips, count, doc, saveDoc, cleanName, toast, ready, size } = A(); if (!ps.length) return toast('Take or add photos first.');
    const says = [...new Set(ps.map(p => p.msg).filter(Boolean))], o = { title: doc.name, about: says.length === 1 ? says[0].split('\n').filter(l => l.trim() !== doc.name).join('\n') : '', by: '', per: 2, size: 'small', table: true, ...doc.report }, field = (ph, v, max) => el('input', { className: 'field', placeholder: ph, 'aria-label': ph, value: v, maxLength: max }), title = field('Report title', o.title, 120), by = field('Prepared by, if you like', o.by, 80), about = area('Details at the top, such as project, client, site address', o.about, 600), note = el('p', { className: 'note', textContent: SIZES[o.size][2] });
    sheet(el('h2', { textContent: `Report from ${count(ps.length, 'photo')}` }), choose ? el('button', { className: 'plain', textContent: 'Choose only some photos', onclick: choose }) : null, title, about, by, el('h3', { textContent: 'Photos on each page' }), chips([[1, '1'], [2, '2'], [4, '4']], [o.per], v => { o.per = v; }), el('h3', { textContent: 'File size' }), chips([['small', 'Small'], ['medium', 'Medium'], ['clear', 'Clear']], [o.size], v => { o.size = v; note.textContent = SIZES[v][2]; }), note,
      el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: o.table, onchange: e => { o.table = e.target.checked; } }), 'Add a table of places and times at the end'),
      el('div', { className: 'acts' }, el('button', { className: 'do', textContent: 'Make PDF report', onclick: async () => {
        Object.assign(o, { title: title.value.trim() || doc.name, about: about.value.trim(), by: by.value.trim() }); doc.report = { ...o }; await saveDoc(doc); await ready(ps); const bare = ps.filter(p => p.geo && !has(p.geo)).length, far = ps.filter(p => p.geo && rough(p.geo)).length;
        const f = await Tools.during('Making the report', 1, t => make(ps, o, t)); if (f) Tools.offer(f, cleanName(o.title) + ' report.pdf', bare || far ? el('p', { className: 'note', textContent: [bare && `${count(bare, 'photo')} without a location`, far && `${count(far, 'photo')} with only an approximate place`].filter(Boolean).join(', ') + '. The report says so beside them.' }) : ''); void size;
      } })));
  }
  /* records from a backup file are let in only in this shape */
  const fine = (v, a, b) => Number.isFinite(v) && v >= a && v <= b, sound = g => g == null || (typeof g === 'object' && fine(g.t, 0, 4e12) && Number.isInteger(g.off) && fine(g.off, -900, 900) && fine(g.gap, 0, 60) && (g.lat === null || (fine(g.lat, -90, 90) && fine(g.lon, -180, 180) && fine(g.acc, 0, 1e8))));
  return { set, start, stop, now, panel, denied, edit, reword, stamp, report, make, text, day, hour, sound, get state() { return state; }, set onset(f) { changed = f; } };
})();
