// Builds public/texlive/: the TeX engine plus TeX Live split into small bundles.
//
// The engine project ships TeX Live as one ~340 MB file, too much for a tablet
// browser tab. This splits it into ~1 MB-or-less gzipped bundles plus an index,
// so the app downloads only what a document actually uses.
//
// Usage: node scripts/build-texlive.mjs [--assets <folder with the engine files>]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const ENGINE_VERSION = '1.4.1';
const ENGINE_URL = `https://github.com/TeXlyre/texlyre-busytex/releases/download/assets-v${ENGINE_VERSION}/busytex-assets.tar.gz`;
const CTAN = process.env.CTAN_MIRROR || 'https://mirror.ctan.org/systems/texlive/tlnet/archive';
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'public/texlive');
const MAX_BUNDLE = 1_200_000; // uncompressed bytes

const argAssets = process.argv.indexOf('--assets');
const assets = argAssets > 0 ? path.resolve(process.argv[argAssets + 1]) : await downloadEngine();

async function download(url, dest) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
      return;
    } catch (e) {
      if (attempt === 3 || /HTTP 404/.test(e.message)) throw e;
      await new Promise(r => setTimeout(r, 2000 * attempt)); // CTAN mirrors can be flaky
    }
  }
}

async function downloadEngine() {
  const cache = path.join(root, '.engine-cache', ENGINE_VERSION);
  if (!fs.existsSync(path.join(cache, 'busytex/texlive-extra.data'))) {
    fs.mkdirSync(cache, { recursive: true });
    const archive = path.join(cache, 'assets.tar.gz');
    console.log('Downloading the TeX engine (about 600 MB, build machine only)…');
    await download(ENGINE_URL, archive);
    execFileSync('tar', ['xzf', archive, '-C', cache]);
    fs.unlinkSync(archive);
  }
  return path.join(cache, 'busytex');
}

// ---- read Emscripten's LZ4 data package -----------------------------------
function readDataPackage(name) {
  const js = fs.readFileSync(path.join(assets, name + '.js'), 'utf8');
  const data = fs.readFileSync(path.join(assets, name + '.data'));
  const files = [...js.matchAll(/"filename": "([^"]+)", "start": (\d+), "end": (\d+)/g)]
    .map(m => ({ path: m[1], start: +m[2], end: +m[3] }));
  const grab = key => JSON.parse('[' + js.match(new RegExp(`"${key}":\\[([\\d,]*)\\]`))[1] + ']');
  const offsets = grab('offsets'), sizes = grab('sizes'), compressed = grab('successes');
  const CHUNK = 2048, total = files.at(-1).end, all = Buffer.alloc(sizes.length * CHUNK);
  for (let i = 0; i < sizes.length; i++) {
    const src = data.subarray(offsets[i], offsets[i] + sizes[i]);
    if (compressed[i]) lz4Block(src, all, i * CHUNK); else src.copy(all, i * CHUNK);
  }
  if (!files.length || all.length < total) throw new Error('Unexpected data package layout');
  return files.map(f => ({ path: f.path, data: all.subarray(f.start, f.end) }));
}

function lz4Block(src, dst, at) {
  let i = 0, o = at;
  while (i < src.length) {
    const token = src[i++];
    let n = token >> 4;
    if (n === 15) { let b; do { b = src[i++]; n += b; } while (b === 255); }
    while (n--) dst[o++] = src[i++];
    if (i >= src.length) break;
    const back = src[i++] | (src[i++] << 8);
    let len = token & 15;
    if (len === 15) { let b; do { b = src[i++]; len += b; } while (b === 255); }
    len += 4;
    while (len--) { dst[o] = dst[o - back]; o++; }
  }
}

// ---- collect files ---------------------------------------------------------
const WANT = /^(tex\/(latex|generic|xelatex|xetex|plain)|fonts\/(tfm|vf|type1|enc|map|opentype|truetype|cmap|sfd)|bibtex\/(bst|bib|csf)|makeindex)\//;
const store = new Map(); // path inside texmf-dist -> Buffer
const special = {};
for (const f of readDataPackage('texlive-extra')) {
  const rel = f.path.replace(/^\/texlive\/texmf-dist\//, '');
  if (f.path === '/texlive/texmf-dist/web2c/texmf.cnf') special['texmf.cnf'] = f.data;
  if (f.path.endsWith('/pdflatex.fmt')) special['pdflatex.fmt'] = f.data;
  if (f.path.endsWith('/updmap/pdftex.map')) special['pdftex.map'] = f.data;
  if (WANT.test(rel) && !/\.(pl|py|sh|lua)$/.test(rel)) store.set(rel, f.data);
}
for (const need of ['texmf.cnf', 'pdflatex.fmt', 'pdftex.map'])
  if (!special[need]) throw new Error(`Engine package has no ${need}`);

// ---- extra packages from CTAN ---------------------------------------------
const wanted = fs.readFileSync(path.join(root, 'packages.txt'), 'utf8')
  .split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean);
let map = special['pdftex.map'].toString('latin1');
const failed = [];
for (const pkg of wanted) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctan-'));
  try {
    if (!/^[\w.+-]+$/.test(pkg)) throw new Error('not a package name');
    const archive = path.join(tmp, 'p.tar.xz');
    if (CTAN.startsWith('/')) fs.copyFileSync(path.join(CTAN, pkg + '.tar.xz'), archive);
    else await download(`${CTAN}/${pkg}.tar.xz`, archive);
    const dir = path.join(tmp, 'x');
    fs.mkdirSync(dir);
    execFileSync('tar', ['xJf', archive, '-C', dir]);
    let added = 0;
    for (const full of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!full.isFile()) continue;
      const abs = path.join(full.parentPath, full.name);
      const rel = path.relative(dir, abs).split(path.sep).join('/').replace(/^(texmf-dist|RELOC)\//, '');
      if (!WANT.test(rel)) continue;
      const data = fs.readFileSync(abs);
      store.set(rel, data); added++;
      // Type 1 fonts need their map lines, or pdfTeX can't embed them.
      if (/^fonts\/map\/(dvips|pdftex)\/.*\.map$/.test(rel)) {
        const known = new Set(map.split('\n').map(l => l.split(/\s/)[0]));
        map += data.toString('latin1').split('\n')
          .filter(l => /\.pf[ab]/.test(l) && !/^[%#]/.test(l) && !known.has(l.split(/\s/)[0])).join('\n') + '\n';
      }
    }
    console.log(`  + ${pkg} (${added} files)`);
  } catch (e) {
    failed.push(pkg);
    console.log(`::warning::Could not add package "${pkg}" from packages.txt: ${e.message}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
special['pdftex.map'] = Buffer.from(map, 'latin1');

// ---- write bundles ---------------------------------------------------------
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'b'), { recursive: true });
const groups = new Map();
for (const p of [...store.keys()].sort()) {
  const parts = p.split('/');
  // Fonts load one face at a time; TeX code loads a package at a time.
  const key = /^fonts\/(type1|opentype|truetype)/.test(p) ? p : parts.slice(0, Math.min(p.startsWith('fonts') ? 4 : 3, parts.length - 1)).join('/');
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(p);
}
const index = { version: '', bundles: [], files: [] };
let bytes = 0;
const { createHash } = await import('node:crypto');
const versionHash = createHash('sha256');
function writeBundle(paths) {
  const bufs = paths.map(p => store.get(p));
  const gz = zlib.gzipSync(Buffer.concat(bufs), { level: 9, mtime: 0 });
  const id = createHash('sha256').update(paths.join('\n')).update(gz).digest('hex').slice(0, 16);
  versionHash.update(id);
  fs.writeFileSync(path.join(out, 'b', id), gz);
  bytes += gz.length;
  const b = index.bundles.push(id) - 1;
  let at = 0;
  paths.forEach((p, i) => { index.files.push([p, b, at, bufs[i].length]); at += bufs[i].length; });
}
for (const paths of groups.values()) {
  let cur = [], size = 0;
  for (const p of paths) {
    const n = store.get(p).length;
    if (cur.length && size + n > MAX_BUNDLE) { writeBundle(cur); cur = []; size = 0; }
    cur.push(p); size += n;
  }
  if (cur.length) writeBundle(cur);
}
const gz = (name, buf) => {
  const z = zlib.gzipSync(buf, { level: 9 });
  if (name !== 'index.json') versionHash.update(z);
  fs.writeFileSync(path.join(out, name + '.gz'), z);
  return z.length;
};
let first = 0;
for (const [name, buf] of Object.entries(special)) first += gz(name, buf);
for (const name of ['busytex.wasm']) first += gz(name, fs.readFileSync(path.join(assets, name)));
fs.copyFileSync(path.join(assets, 'busytex.js'), path.join(out, 'busytex.js'));
for (const name of ['biber.js', 'biber.wasm', 'biber.data']) fs.copyFileSync(path.join(assets, name), path.join(out, name));
index.version = versionHash.digest('hex').slice(0, 12);
first += gz('index.json', Buffer.from(JSON.stringify(index)));
console.log(`TeX Live: ${index.files.length} files in ${index.bundles.length} bundles, ${(bytes / 1e6).toFixed(0)} MB hosted.`);
console.log(`First-visit engine download: ${(first / 1e6).toFixed(1)} MB.`);
if (failed.length) console.log(`Not added: ${failed.join(', ')}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `complete=${!failed.length}\n`);
