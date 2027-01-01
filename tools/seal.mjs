/* Run before every release: node tools/seal.mjs
   Writes the SHA-256 fingerprint of every app file into sw.js, js/seals.js and index.html, and sets a new version.
   The app then refuses any file that does not match, such as one that was changed on the way or only half downloaded. */
import { readFileSync as read, writeFileSync as write, readdirSync as dir, statSync as stat } from 'fs';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
const root = fileURLToPath(new URL('..', import.meta.url)), sum = (f, as = 'hex') => createHash('sha256').update(read(root + f)).digest(as);
const walk = d => dir(root + d).flatMap(f => stat(root + d + '/' + f).isDirectory() ? walk(d + '/' + f) : [d + '/' + f]), put = (f, fn) => write(root + f, fn(read(root + f, 'utf8')));
write(root + 'js/seals.js', `/* made by tools/seal.mjs */\nself.SEALS = ${JSON.stringify(Object.fromEntries(['vendor/tesseract.min.js', 'vendor/pdf-lib.min.js', 'vendor/forge.min.js'].map(f => [f, 'sha256-' + sum(f, 'base64')])), null, 1)};\n`);
put('index.html', s => s.replace(/<script src="(js\/[\w.]+)[^>]*><\/script>/g, (_, f) => `<script src="${f}?v=${sum(f).slice(0, 8)}" integrity="sha256-${sum(f, 'base64')}"></script>`).replace(/<link rel="stylesheet"[^>]*>/, `<link rel="stylesheet" href="style.css?v=${sum('style.css').slice(0, 8)}" integrity="sha256-${sum('style.css', 'base64')}">`));
const files = ['index.html', 'style.css', 'manifest.webmanifest', 'logo.svg', 'mark.svg', 'icon.svg', 'icon-192.png', 'icon-512.png', 'sample.jpg', 'poster.jpg', ...walk('js'), ...walk('vendor'), ...walk('lang')], sums = Object.fromEntries(files.map(f => [f, sum(f)]));
const id = createHash('sha256').update(JSON.stringify(sums)).digest('hex').slice(0, 10);
put('sw.js', s => s.replace(/const VERSION = .*/, `const VERSION = 'trivista-${id}';`).replace(/const SUMS = .*/, `const SUMS = ${JSON.stringify(sums)};`));
console.log('sealed', files.length, 'files', id);
