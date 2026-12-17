// Runs pdfLaTeX, BibTeX, Biber and makeindex inside the browser.
// TeX asks for files by name; anything not in the project is looked up in the
// TeX Live index and pulled in as a small bundle, then cached for offline use.
import { gunzipSync } from 'fflate';

const CACHE = 'texbench-tex-v1';
const PROJECT = '/home/web_user/project';
const TEXMF = '/texlive/texmf-dist';
const FMT = TEXMF + '/pdflatex.fmt';
const HEADER = 2 ** 26; // the engine keeps its initial memory below this line
const NativeXHR = self.XMLHttpRequest;

let base, index, Module, memory, currentProject = null;
let written = new Map();   // project files already on TeX's disk
let lastBib = '';          // fingerprint of what BibTeX/Biber last saw
const byName = new Map();  // file name -> index entries
const bundles = new Map(); // bundle number -> gzipped bytes
const opened = new Map();  // bundle number -> unpacked bytes (recent few)
const toCache = [];

const say = (type, data) => postMessage({ type, ...data });
const unzip = b => (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b);

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') await init(data.base);
    if (data.type === 'compile') say('result', { id: data.id, ...(await compile(data)) });
  } catch (e) {
    say('fatal', { id: data.id, message: String(e?.message || e) });
  }
};

// ---- setup -----------------------------------------------------------------
async function cacheOpen() { try { return await caches.open(CACHE); } catch { return null; } }

async function getFile(name, version, { fresh = false } = {}) {
  const url = `${base}${name}${version ? '?v=' + version : ''}`;
  const cache = await cacheOpen();
  const hit = async () => (await cache?.match(url))?.arrayBuffer();
  if (!fresh) { const b = await hit(); if (b) return new Uint8Array(b); }
  let res;
  try { res = await fetch(url, fresh ? { cache: 'no-cache' } : {}); } catch { /* offline */ }
  if (!res?.ok) {
    const b = await hit();
    if (b) return new Uint8Array(b);
    throw new Error(res ? `The LaTeX engine file ${name} is missing from this site (HTTP ${res.status}).`
      : 'You are offline and the LaTeX engine has not been downloaded yet.');
  }
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total > 1e6) say('progress', { name, got, total });
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  try { await cache?.put(url, new Response(bytes)); } catch { /* storage full: still works online */ }
  return bytes;
}

async function init(baseUrl) {
  base = baseUrl;
  index = JSON.parse(new TextDecoder().decode(unzip(await getFile('index.json.gz', '', { fresh: true }))));
  index.files.forEach(f => {
    const n = f[0].slice(f[0].lastIndexOf('/') + 1);
    if (byName.has(n)) byName.get(n).push(f); else byName.set(n, [f]);
  });
  const v = index.version;
  await dropStale(v);
  const [js, wasm, fmt, cnf, map] = await Promise.all(
    ['busytex.js', 'busytex.wasm.gz', 'pdflatex.fmt.gz', 'texmf.cnf.gz', 'pdftex.map.gz'].map(n => getFile(n, v)));
  (0, eval)(new TextDecoder().decode(js) + '\n;self.busytex = busytex;');
  const compiled = await WebAssembly.compile(unzip(wasm));
  self.XMLHttpRequest = PackageRequest;

  const M = {
    thisProgram: '/bin/busytex', noInitialRun: true, out: '',
    print: t => { M.out += t + '\n'; }, printErr: t => { M.out += t + '\n'; },
    instantiateWasm(imports, done) { WebAssembly.instantiate(compiled, imports).then(done); return {}; },
    preRun: [() => {
      Object.assign(M.ENV, {
        TEXMFCNF: TEXMF + '/web2c', TEXMFDIST: TEXMF, TEXMFVAR: TEXMF + '/texmf-var',
        TEXMFLOG: '/tmp/texmf.log', TEXLIVE_REMOTE_ENDPOINT: 'tl:', max_print_line: '10000',
      });
      const FS = M.FS;
      for (const d of ['/bin', '/texlive', TEXMF, TEXMF + '/web2c', TEXMF + '/texmf-var', PROJECT])
        if (!FS.analyzePath(d).exists) FS.mkdir(d);
      FS.writeFile('/bin/busytex', ''); // TeX locates itself on startup
      FS.writeFile(TEXMF + '/web2c/texmf.cnf', unzip(cnf));
      FS.writeFile(FMT, unzip(fmt));
    }],
  };
  Module = await self.busytex(M);
  Module.kpse_remote_register('pdftex.map', 11, unzip(map));
  memory = Module.HEAPU8.slice(0, HEADER);
  say('ready', { version: v, packages: index.files.filter(f => /^tex\/(latex|generic)\/.*\.sty$/.test(f[0])).map(f => f[0].slice(f[0].lastIndexOf('/') + 1, -4)) });
}

// Load packages cached on earlier visits, and forget ones no longer used.
async function dropStale(version) {
  const cache = await cacheOpen();
  if (!cache) return;
  const ids = new Map(index.bundles.map((id, i) => [id, i]));
  for (const req of await cache.keys()) {
    const url = new URL(req.url), id = url.pathname.split('/b/')[1];
    if (id) {
      if (ids.has(id)) bundles.set(ids.get(id), new Uint8Array(await (await cache.match(req)).arrayBuffer()));
      else await cache.delete(req);
    } else if (url.searchParams.has('v') && url.searchParams.get('v') !== version) await cache.delete(req);
  }
}

// ---- TeX Live lookups --------------------------------------------------------
// kpathsea file type -> [suffixes to try, where that type lives]
const TYPES = {
  3: [['.tfm'], /^fonts\/tfm\//], 6: [['.bib'], /^bibtex\/bib\//], 7: [['.bst'], /^bibtex\/bst\//],
  11: [['.map'], /^fonts\/map\//], 25: [['', '.pdf', '.png', '.jpg'], /^tex\//], 26: [['', '.tex'], /^tex\//],
  32: [['', '.pfb', '.pfa'], /^fonts\/type1\//], 33: [['.vf'], /^fonts\/vf\//], 35: [['.ist'], /^makeindex\//],
  36: [['', '.ttf', '.ttc'], /^fonts\/truetype\//], 44: [['', '.enc'], /^fonts\/enc\//],
  45: [['', '.cmap'], /^fonts\/cmap\//], 47: [['', '.otf'], /^fonts\/opentype\//],
};
const ORDER = ['tex/latex/', 'tex/generic/', 'tex/plain/', 'tex/xelatex/', 'tex/xetex/'];

function find(name, type) {
  const [suffixes, where] = TYPES[type] || [[''], /^/];
  for (const s of suffixes) {
    for (const full of s && name.endsWith(s) ? [name] : [name + s]) {
      const hits = (byName.get(full) || []).filter(f => where.test(f[0]));
      if (hits.length > 1) {
        const rank = f => { const i = ORDER.findIndex(o => f[0].startsWith(o)); return i < 0 ? 9 : i; };
        hits.sort((a, b) => rank(a) - rank(b));
      }
      if (hits.length) return hits[0];
    }
  }
  return null;
}

function read([, bundle, at, size]) {
  let data = opened.get(bundle);
  if (!data) {
    let gz = bundles.get(bundle);
    if (!gz) {
      const url = `${base}b/${index.bundles[bundle]}`;
      const xhr = new NativeXHR();
      xhr.open('GET', url, false); // TeX is waiting, so this has to be synchronous
      xhr.responseType = 'arraybuffer';
      try { xhr.send(); } catch { /* offline */ }
      if (xhr.status !== 200) return null;
      gz = new Uint8Array(xhr.response);
      bundles.set(bundle, gz);
      toCache.push([url, gz]);
    }
    data = unzip(gz);
    opened.set(bundle, data);
    if (opened.size > 12) opened.delete(opened.keys().next().value);
  }
  return data.slice(at, at + size);
}

let missing = new Set();
// The engine fetches unknown files with a synchronous XMLHttpRequest to
// "<endpoint>/<type>/<name>". This answers those requests from the index.
class PackageRequest {
  open(_method, url) {
    this.local = url.startsWith('tl:/');
    if (this.local) [, this.kind, this.name] = url.split('/');
    else { this.real = new NativeXHR(); this.real.open(...arguments); return this.real; }
  }
  send() {
    const name = decodeURIComponent(this.name), hit = find(name, +this.kind);
    if (hit) say('package', { name });
    const data = hit && read(hit);
    if (hit && !data) missing.add(name);
    this.status = data ? 200 : hit ? 503 : 404;
    this.response = data ? data.buffer : null;
  }
}

// ---- running programs --------------------------------------------------------
function run(...args) {
  const FS = Module.FS;
  const before = new Set(FS.streams.filter(Boolean).map(s => s.fd));
  Module.out = '';
  let code;
  try {
    code = Module.callMain(args);
    Module._flush_streams?.();
  } finally {
    for (const s of FS.streams) if (s && !before.has(s.fd)) { try { FS.close(s); } catch { /* already closed */ } }
    Module.HEAPU8.fill(0);
    Module.HEAPU8.set(memory);
  }
  return { code, out: Module.out };
}

const exists = p => Module.FS.analyzePath(p).exists;
const text = p => (exists(p) ? new TextDecoder().decode(Module.FS.readFile(p)) : '');
function mkdirs(path) {
  let at = '';
  for (const part of path.split('/').slice(1, -1)) { at += '/' + part; if (!exists(at)) Module.FS.mkdir(at); }
}
function wipe(dir) {
  const FS = Module.FS;
  for (const n of FS.readdir(dir)) {
    if (n === '.' || n === '..') continue;
    const p = dir + '/' + n;
    if (FS.isDir(FS.stat(p).mode)) { wipe(p); FS.rmdir(p); } else FS.unlink(p);
  }
}

function syncProject({ project, files, clean }) {
  const FS = Module.FS;
  FS.chdir('/');
  if (clean || project !== currentProject) { wipe(PROJECT); written = new Map(); lastBib = ''; currentProject = project; }
  const now = new Set(files.map(f => f.path));
  for (const p of written.keys()) if (!now.has(p)) { if (exists(`${PROJECT}/${p}`)) FS.unlink(`${PROJECT}/${p}`); written.delete(p); }
  for (const { path, data } of files) {
    if (typeof data === 'string' && written.get(path) === data) continue;
    const full = `${PROJECT}/${path}`;
    mkdirs(full);
    FS.writeFile(full, data);
    written.set(path, data);
  }
  // \include writes .aux files next to their sources, so those folders exist already.
}

async function compile(job) {
  if (!Module) throw new Error('The LaTeX engine is not ready yet.');
  const started = performance.now();
  missing = new Set();
  syncProject(job);
  const slash = job.main.lastIndexOf('/');
  const dir = PROJECT + (slash < 0 ? '' : '/' + job.main.slice(0, slash));
  const file = job.main.slice(slash + 1), stem = file.replace(/\.[^.]*$/, '');
  const at = ext => `${dir}/${stem}.${ext}`;
  const FS = Module.FS;
  for (const ext of ['pdf', 'synctex.gz', 'log']) if (exists(at(ext))) FS.unlink(at(ext));

  let passes = 0, log = '', tool = '', terminal = '';
  const latex = () => {
    passes++;
    say('status', { text: `pdfLaTeX, pass ${passes}` });
    FS.chdir(dir);
    terminal = run('pdflatex', '-synctex=1', '--no-shell-escape', '-file-line-error', '--interaction=nonstopmode', '--fmt', FMT, file).out;
    log = text(at('log')) || terminal;
  };
  const auxState = () => ['aux', 'toc', 'lof', 'lot', 'out', 'bbl', 'ind'].map(e => text(at(e))).join('\0');

  let before = auxState();
  latex();
  const stopped = () => /Fatal error occurred|Emergency stop|no output PDF file produced/.test(log);

  if (!stopped()) {
    const bibFiles = job.files.filter(f => /\.(bib|bst)$/i.test(f.path));
    const bibText = bibFiles.map(f => (typeof f.data === 'string' ? f.data : new TextDecoder().decode(f.data))).join('\0');
    const bcf = text(at('bcf'));
    const cites = allAux(dir, stem).split('\n').filter(l => /^\\(citation|bibdata|bibstyle)/.test(l)).join('\n');
    if (bcf) {
      if (lastBib !== bcf + bibText || !exists(at('bbl'))) {
        say('status', { text: 'Biber' });
        const r = await biber(stem, bcf, bibFiles);
        tool += r.out;
        if (r.bbl != null) { FS.writeFile(at('bbl'), r.bbl); lastBib = bcf + bibText; }
      }
    } else if (/\\bibdata/.test(cites)) {
      if (lastBib !== cites + bibText || !exists(at('bbl'))) {
        say('status', { text: 'BibTeX' });
        FS.chdir(dir);
        run('bibtex8', '--8bit', stem);
        tool += text(at('blg'));
        lastBib = cites + bibText;
      }
    }
    if (text(at('idx')).trim()) { say('status', { text: 'makeindex' }); FS.chdir(dir); tool += run('makeindex', stem + '.idx').out; }

    // Repeat until the table of contents, references and citations settle.
    while (passes < 5 && !stopped()) {
      const after = auxState();
      if (after === before && (passes > 2 || !/Rerun to get|Rerun LaTeX|rerunfilecheck.*has changed/.test(log))) break;
      before = after;
      latex();
    }
  }

  const pdf = exists(at('pdf')) ? FS.readFile(at('pdf')) : null;
  const synctex = exists(at('synctex.gz')) ? unzip(FS.readFile(at('synctex.gz'))) : null;
  FS.chdir('/');
  keepPackages();
  return {
    pdf: pdf?.length ? pdf : null, synctex: synctex && new TextDecoder().decode(synctex), root: dir, projectDir: PROJECT,
    log, tool, passes, ms: Math.round(performance.now() - started), missing: [...missing],
  };
}

// The main .aux plus the ones \include creates.
function allAux(dir, stem) {
  const main = text(`${dir}/${stem}.aux`);
  return main + '\n' + [...main.matchAll(/\\@input\{([^}]+)\}/g)].map(m => text(`${dir}/${m[1]}`)).join('\n');
}

async function keepPackages() {
  const cache = await cacheOpen();
  while (cache && toCache.length) {
    const [url, bytes] = toCache.pop();
    try { await cache.put(url, new Response(bytes)); } catch { return; }
  }
}

// ---- Biber ---------------------------------------------------------------------
let biberCode = null;
async function biber(stem, bcf, bibFiles) {
  biberCode ??= (async () => {
    const [js, wasm] = await Promise.all([getFile('biber.js', index.version), getFile('biber.wasm', index.version)]);
    self.XMLHttpRequest = NativeXHR;
    (0, eval)(new TextDecoder().decode(js) + '\n;self.biber = biber;');
    return WebAssembly.compile(wasm);
  })();
  let compiled;
  try { compiled = await biberCode; } catch (e) { biberCode = null; return { bbl: null, out: 'ERROR - ' + e.message }; }
  let out = '';
  self.XMLHttpRequest = NativeXHR;
  try {
    // Biber is a Perl program that can only run once per instance.
    const data = await getFile('biber.data', index.version);
    const B = await self.biber({
      noInitialRun: true,
      getPreloadedPackage: () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      locateFile: p => base + p,
      instantiateWasm(imports, done) { WebAssembly.instantiate(compiled, imports).then(done); return {}; },
      print: t => { out += t + '\n'; }, printErr: t => { out += t + '\n'; },
    });
    const dir = '/home/web_user/biber';
    B.FS.chdir(dir);
    B.FS.writeFile(`${dir}/${stem}.bcf`, bcf);
    for (const f of bibFiles) {
      const p = `${dir}/${f.path}`;
      let d = '';
      for (const part of p.split('/').slice(1, -1)) { d += '/' + part; if (!B.FS.analyzePath(d).exists) B.FS.mkdir(d); }
      B.FS.writeFile(p, f.data);
    }
    try {
      B.callMain(['/opt/perl-wasm/bin/biber', '--output-format=bbl', `--outfile=${stem}.bbl`, '--nolog', stem + '.bcf']);
    } catch (e) { if (typeof e.status !== 'number') throw e; }
    const p = `${dir}/${stem}.bbl`;
    return { bbl: B.FS.analyzePath(p).exists ? B.FS.readFile(p, { encoding: 'utf8' }) : null, out };
  } catch (e) {
    return { bbl: null, out: out + '\nERROR - ' + (e.message || e) };
  } finally { self.XMLHttpRequest = PackageRequest; }
}
