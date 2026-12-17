import * as store from './store.js';
import { Engine } from './engine.js';
import { Editor, outline } from './editor.js';
import { PdfView } from './pdf.js';
import { parseLog } from './log.js';
import { readSyncTeX } from './synctex.js';
import { starter, blank } from './starter.js';
import * as hub from './github.js';
import { h, btn, icon, ask, confirm, choice, menu, pick, toast, giveFile } from './ui.js';

const $ = s => document.querySelector(s);
const prefs = { theme: 'system', wrap: true, size: 14, auto: false, keys: matchMedia('(pointer: coarse)').matches, side: 'files', sideOpen: innerWidth > 1000, panelOpen: false, split: 0.5 };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('texbench.prefs') || '{}')); } catch { /* storage blocked */ }
const savePrefs = () => { try { localStorage.setItem('texbench.prefs', JSON.stringify(prefs)); } catch { /* storage blocked */ } };
const narrow = () => innerWidth < 760, overlay = () => innerWidth <= 1000;
const mac = /Mac|iPad|iPhone/.test(navigator.platform), cmd = mac ? '⌘' : 'Ctrl+';

let P = null;               // open project: { id, name, main, files: Map }
let tabs = [], active = null, problems = [], lastPdf = null, sync = null, log = '', panelTab = 'problems', shut = new Set();
let lastLine = 1;
let busy = false, again = false, autoTimer, packages = [], engineNote = 'Loading LaTeX…';

// ---- layout --------------------------------------------------------------------
const compileBtn = h('button.primary.compile', { type: 'button', onclick: () => (busy ? engine.stop() : compile()) });
const projectBtn = h('button.project', { type: 'button', title: 'Projects', onclick: e => projectMenu(e.currentTarget) });
const sideNav = [['files', 'Files', 'Files'], ['search', 'Search', 'Search in project'], ['outline', 'ListTree', 'Outline'], ['github', 'GitBranch', 'GitHub sync'], ['settings', 'Settings', 'Settings']]
  .map(([id, ic, label]) => btn(ic, label, () => showSide(id), { 'data-side': id }));
const side = h('aside.side', { 'aria-label': 'Sidebar' });
const tabBar = h('.tabs', { role: 'tablist' });
const host = h('.host'), asset = h('.asset', { hidden: true });
const KEYS = [['\\'], ['{', '}'], ['$', '$'], ['_'], ['^'], ['&'], ['[', ']'], ['%'], ['\\\\'], ['~'], ['='], ['\\frac{', '}{}', 'frac'], ['\\textbf{', '}', 'bold'], ['\\emph{', '}', 'emph'], ['\\cite{', '}', 'cite'], ['\\ref{', '}', 'ref']];
const keyBar = h('.keys', { role: 'toolbar', 'aria-label': 'LaTeX symbols' }, KEYS.map(([a, b = '', label]) =>
  h('button', { type: 'button', 'aria-label': 'Insert ' + (label || a + b), onpointerdown: e => e.preventDefault(), onclick: () => editor.insert(a, b) }, label || (b ? a + b : a))));
const panelBody = h('.panelbody'), panelTabs = h('.paneltabs');
const panel = h('section.panel', { 'aria-label': 'Compile results' }, h('header', {}, panelTabs, btn('X', 'Close panel', () => togglePanel(false))), panelBody);
const pdfRoot = h('.pages', { tabindex: '0', 'aria-label': 'PDF preview' });
const pdfEmpty = h('.empty'), pageNo = h('span.pageno');
const pdfPane = h('section.pdf', { 'aria-label': 'PDF' },
  h('.bar', {}, pageNo, h('span.grow'), btn('Locate', 'Show the current line in the PDF', () => jumpToPdf()), btn('ZoomOut', 'Zoom out', () => pdf.setZoom(pdf.zoom / 1.2)), btn('ZoomIn', 'Zoom in', () => pdf.setZoom(pdf.zoom * 1.2)),
    btn('MoveHorizontal', 'Fit width', () => pdf.fitWidth()), btn('Download', 'Save PDF', () => savePdf())), pdfRoot, pdfEmpty);
const divider = h('.divider', { role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize PDF', tabindex: '0' });
const views = h('.views', { role: 'group', 'aria-label': 'View' }, ['code', 'pdf'].map(v => h('button', { type: 'button', 'data-v': v, onclick: () => setView(v) }, v === 'code' ? 'Code' : 'PDF')));
const statusProblems = h('button', { type: 'button', title: 'Problems', onclick: () => togglePanel() });
const statusSync = h('button', { type: 'button', title: 'Sync with GitHub', onclick: () => (P.git ? syncNow() : showSide('github')) });
const statusEngine = h('span.engine', { role: 'status' }), statusPos = h('span'), statusAuto = h('button', { type: 'button', onclick: () => set('auto', !prefs.auto) });

$('#app').append(
  h('header.top', {}, projectBtn, h('span.grow'), views, compileBtn),
  h('nav.rail', { 'aria-label': 'Views' }, sideNav),
  side, h('.scrim', { onclick: () => toggleSide(false) }),
  h('main', {}, h('.code', {}, tabBar, host, asset, keyBar, panel), divider, pdfPane),
  h('footer', {}, statusProblems, statusSync, statusEngine, h('span.grow'), statusAuto, statusPos));

const dark = () => prefs.theme === 'dark' || (prefs.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
const editor = new Editor(host, {
  project: () => ({ files: P?.files || new Map(), packages }), isDark: dark, onChange: edited,
  onCursor: (l, c) => { lastLine = l; statusPos.textContent = `Ln ${l}, Col ${c}`; },
});
const pdf = new PdfView(pdfRoot, {
  onPage: (n, of) => { pageNo.textContent = of ? `${n} / ${of}` : ''; },
  onSource: (n, x, y) => { const hit = sync?.toSource(n, x, y); if (hit && P.files.has(hit.file)) { if (narrow()) setView('code'); open(hit.file, hit.line); } },
});
const engine = new Engine((type, d) => {
  if (type === 'ready') { engineNote = 'Ready'; packages = d.packages.map(label => ({ label, type: 'text' })); }
  if (type === 'failed') engineNote = d.message;
  if (type === 'progress') engineNote = `Downloading LaTeX, ${(d.got / 1e6).toFixed(0)} of ${(d.total / 1e6).toFixed(0)} MB`;
  if (type === 'status') engineNote = d.text;
  if (type === 'package') engineNote = `Loading ${d.name}`;
  drawStatus();
});

// ---- preferences -----------------------------------------------------------------
function applyPrefs() {
  document.documentElement.dataset.theme = dark() ? 'dark' : 'light';
  document.documentElement.style.setProperty('--code-size', prefs.size + 'px');
  document.documentElement.style.setProperty('--split', prefs.split);
  document.body.classList.toggle('side-open', prefs.sideOpen);
  document.body.classList.toggle('panel-open', prefs.panelOpen);
  keyBar.hidden = !prefs.keys;
  editor.wrapOn = prefs.wrap;
  if (editor.path) editor.restyle();
  sideNav.forEach(b => b.setAttribute('aria-pressed', String(prefs.sideOpen && b.dataset.side === prefs.side)));
  drawStatus();
}
function set(key, value) { prefs[key] = value; savePrefs(); applyPrefs(); if (prefs.side === 'settings') drawSide(); if (key === 'auto' && value) compile(); }
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyPrefs);

function setView(v) { document.body.dataset.view = v; views.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); if (v === 'pdf' && pdf.fit) pdf.fitWidth(); }
function toggleSide(on = !prefs.sideOpen) { prefs.sideOpen = on; savePrefs(); applyPrefs(); }
function showSide(id) {
  const same = prefs.side === id && prefs.sideOpen;
  prefs.side = id; drawSide(); toggleSide(!same);
  if (!same && id === 'search') side.querySelector('input')?.focus();
}
function togglePanel(on = !prefs.panelOpen) { prefs.panelOpen = on; savePrefs(); applyPrefs(); drawPanel(); }

const resize = x => { const m = $('main').getBoundingClientRect(); prefs.split = Math.min(0.8, Math.max(0.2, (x - m.left) / m.width)); document.documentElement.style.setProperty('--split', prefs.split); };
divider.addEventListener('pointerdown', e => { e.preventDefault(); divider.setPointerCapture(e.pointerId); divider.onpointermove = ev => resize(ev.clientX); });
for (const t of ['pointerup', 'pointercancel']) divider.addEventListener(t, () => { divider.onpointermove = null; savePrefs(); });
divider.addEventListener('keydown', e => { const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (d) { e.preventDefault(); resize(divider.getBoundingClientRect().left + d); savePrefs(); } });

// ---- projects ----------------------------------------------------------------------
async function openProject(id) {
  await flush();
  const p = await store.loadProject(id);
  if (!p) return false;
  P = p; tabs = []; active = null; problems = []; log = ''; sync = null; lastPdf = null; shut = new Set();
  editor.reset(); pdf.clear();
  try { localStorage.setItem('texbench.last', id); } catch { /* storage blocked */ }
  document.title = P.name + ' · TeX Bench';
  projectBtn.replaceChildren(h('span', {}, P.name), icon('ChevronDown'));
  open(P.files.has(P.main) ? P.main : [...P.files.keys()].sort()[0]);
  drawAll();
  countChanges();
  compile();
  if (P.git && token && navigator.onLine) syncNow({ quiet: true });
  return true;
}
async function newProject(files, name) {
  try { const p = await store.createProject(name, files); await openProject(p.id); } catch (e) { toast(storageError(e)); }
}
const storageError = e => (e?.name === 'QuotaExceededError' ? 'This browser is out of storage. Delete a project or export one first.' : 'Could not save: ' + (e?.message || e));

async function projectMenu(anchor) {
  await flush();
  const all = await store.listProjects();
  menu(anchor, [
    ...all.slice(0, 12).map(p => ({ label: p.name, icon: p.id === P.id ? 'Check' : null, run: () => p.id !== P.id && openProject(p.id) })), '-',
    { label: 'New project', icon: 'Plus', run: async () => { const n = await ask('New project', 'Untitled', 'Create'); if (n) newProject(blank(), n); } },
    { label: 'Open from GitHub', icon: 'GitBranch', run: openFromGitHub },
    { label: 'Import .zip', icon: 'FolderUp', run: () => chooseFiles('.zip,application/zip', false, importZips) },
    { label: 'Export .zip', icon: 'Archive', run: exportZip }, '-',
    { label: 'Rename project', icon: 'Pencil', run: async () => { const n = await ask('Rename project', P.name, 'Rename'); if (n) { P.name = n; await store.saveFiles(P, []); projectBtn.firstChild.textContent = n; document.title = n + ' · TeX Bench'; } } },
    { label: 'Delete project', icon: 'Trash2', run: async () => {
      if (!await confirm(`Delete “${P.name}”?`, P.git ? `This removes it from this browser, including anything not synced yet. ${P.git.repo} on GitHub is not affected.` : 'This removes every file in it from this browser. It can’t be undone.', 'Delete')) return;
      clearTimeout(saveTimer); dirty.clear();
      await store.deleteProject(P.id);
      const [next] = await store.listProjects();
      if (next) openProject(next.id); else newProject(starter(), 'Example');
    } },
  ]);
}
async function importZips(list) {
  for (const f of list) {
    try {
      const files = store.readZip(new Uint8Array(await f.arrayBuffer()));
      if (!files.size) throw new Error('the archive is empty');
      await newProject(files, f.name.replace(/\.zip$/i, ''));
    } catch (e) { toast(`Could not import ${f.name}: ${e.message}`); }
  }
}
const safeName = () => P.name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'project';
function exportZip() { giveFile(safeName() + '.zip', store.makeZip(P.files), 'application/zip'); }
function savePdf() { if (lastPdf) giveFile(safeName() + '.pdf', lastPdf, 'application/pdf'); else toast('Compile first to make a PDF.'); }

function chooseFiles(accept, multiple, then) {
  const i = h('input', { type: 'file', accept: accept || null, multiple, hidden: true, onchange: () => { then([...i.files]); i.remove(); } });
  document.body.append(i); i.click();
}

// ---- saving --------------------------------------------------------------------------
const dirty = new Set();
let saveTimer;
function edited(path, text) {
  P.files.set(path, text); touch(path);
  if (prefs.auto) { clearTimeout(autoTimer); autoTimer = setTimeout(compile, 1200); }
}
let outlineTimer;
function touch(...paths) {
  paths.forEach(p => dirty.add(p));
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 400);
  clearTimeout(outlineTimer); outlineTimer = setTimeout(() => prefs.side === 'outline' && drawSide(), 500);
}
async function flush() {
  clearTimeout(saveTimer);
  if (!dirty.size || !P) return;
  const paths = [...dirty]; dirty.clear();
  try { await store.saveFiles(P, paths); } catch (e) { paths.forEach(p => dirty.add(p)); toast(storageError(e)); }
  countChanges();
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

// ---- files ----------------------------------------------------------------------------
const isImage = p => /\.(png|jpe?g|gif|webp|svg)$/i.test(p);
function open(path, line) {
  if (!P.files.has(path)) return;
  if (!tabs.includes(path)) tabs.push(path);
  active = path;
  const data = P.files.get(path), text = typeof data === 'string';
  host.hidden = !text; asset.hidden = text; keyBar.hidden = !text || !prefs.keys;
  if (text) {
    const pos = editor.open(path, data);
    if (pos) statusPos.textContent = `Ln ${pos[0]}, Col ${pos[1]}`;
    editor.problems(problems.filter(p => p.file === path));
    if (line) editor.goto(line);
  } else {
    statusPos.textContent = '';
    if (asset.firstChild?.src) URL.revokeObjectURL(asset.firstChild.src);
    asset.replaceChildren(isImage(path) ? h('img', { src: URL.createObjectURL(new Blob([data])), alt: path }) : h('p', {}, `${path} isn’t a text file, so it can’t be edited here.`), h('p', {}, (data.length / 1024).toFixed(0) + ' KB'));
  }
  if (overlay() && prefs.sideOpen) toggleSide(false);
  drawTabs(); if (prefs.side === 'files' || prefs.side === 'outline') drawSide();
}
function closeTab(path) {
  const i = tabs.indexOf(path);
  tabs.splice(i, 1);
  if (active === path) { if (tabs.length) open(tabs[Math.min(i, tabs.length - 1)]); else { active = null; host.hidden = true; asset.hidden = false; asset.replaceChildren(h('p', {}, 'No file open')); drawTabs(); drawSide(); } } else drawTabs();
}
const checkPath = old => v => { const p = store.cleanPath(v); return !p ? 'That name can’t be used.' : p !== old && P.files.has(p) ? 'A file with that name already exists.' : ''; };
async function newFile(folder = '') {
  const v = await ask('New file', folder + 'untitled.tex', 'Create', checkPath());
  if (!v) return;
  const p = store.cleanPath(v); P.files.set(p, ''); touch(p); open(p);
}
async function rename(old) {
  const v = await ask('Rename or move', old, 'Rename', checkPath(old));
  const p = v && store.cleanPath(v);
  if (!p || p === old) return;
  P.files.set(p, P.files.get(old)); P.files.delete(old);
  if (P.main === old) P.main = p;
  editor.forget(old); tabs = tabs.map(t => (t === old ? p : t));
  touch(old, p); if (active === old) open(p); drawAll();
}
async function remove(path) {
  if (!await confirm(`Delete ${path}?`, 'This can’t be undone.', 'Delete')) return;
  P.files.delete(path); editor.forget(path);
  if (P.main === path) P.main = store.guessMain(P.files);
  touch(path); if (tabs.includes(path)) closeTab(path); drawAll();
}
async function addFiles(list, folder = '') {
  const zips = list.filter(f => /\.zip$/i.test(f.name)), rest = list.filter(f => !zips.includes(f));
  const clash = rest.filter(f => P.files.has(folder + f.name));
  if (clash.length && !await confirm(`Replace ${clash.length === 1 ? clash[0].name : clash.length + ' files'}?`, 'The project already has files with these names.', 'Replace')) return;
  for (const f of rest) {
    const p = store.cleanPath(folder + f.name);
    if (!p) continue;
    P.files.set(p, store.decodeFile(p, new Uint8Array(await f.arrayBuffer()))); editor.forget(p); touch(p);
    if (active === p) open(p);
  }
  if (!P.main) P.main = store.guessMain(P.files);
  if (rest.length) { drawAll(); toast(rest.length === 1 ? `Added ${rest[0].name}` : `Added ${rest.length} files`); }
  if (zips.length) importZips(zips);
}
addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if (e.dataTransfer?.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });

const fileMenu = (anchor, p) => menu(anchor, [
  /\.tex$/i.test(p) && p !== P.main && { label: 'Set as main file', icon: 'Star', run: () => { P.main = p; touch(); store.saveFiles(P, []); drawAll(); compile(); } },
  { label: 'Rename or move', icon: 'Pencil', run: () => rename(p) },
  { label: 'Save a copy', icon: 'Download', run: () => giveFile(p.split('/').pop(), P.files.get(p), 'application/octet-stream') },
  { label: 'Delete', icon: 'Trash2', run: () => remove(p) },
]);

// ---- GitHub --------------------------------------------------------------------------------
const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new?name=TeX+Bench&description=Sync+LaTeX+projects&contents=write&expires_in=366';
let token = '', login = '', unsent = [], syncing = false, syncNote = '', syncError = '';
try { ({ token = '', login = '' } = JSON.parse(localStorage.getItem('texbench.github') || '{}')); } catch { /* storage blocked */ }

let counting = 0;
async function countChanges() {
  const turn = ++counting, p = P;
  const list = p?.git ? await hub.localChanges(p.git, p.files) : [];
  if (turn !== counting || p !== P) return;
  unsent = list; drawStatus();
  if (prefs.side === 'github' && !side.contains(document.activeElement)) drawSide();
  else if (prefs.side === 'files') drawSide();
}

async function connect(value) {
  login = await hub.whoAmI(value);
  token = value;
  try { localStorage.setItem('texbench.github', JSON.stringify({ token, login })); } catch { /* kept for this visit only */ }
}
function disconnect() {
  token = login = '';
  try { localStorage.removeItem('texbench.github'); } catch { /* storage blocked */ }
  drawSide();
}

// Returns { repo, dir }, or null if cancelled.
async function chooseRepo(verb) {
  if (!token) { prefs.side = 'github'; drawSide(); toggleSide(true); toast('Connect GitHub first.'); return null; }
  let repos;
  try { repos = await hub.listRepos(token); } catch (e) { toast(e.message); return null; }
  if (!repos.length) { toast('This token can’t see any repositories. Edit it on GitHub and add one.'); return null; }
  const r = await pick(`${verb} which repository?`, repos.map(r => ({ label: r.name, key: r.private ? 'private' : 'public', repo: r })));
  if (!r) return null;
  if (!r.repo.private && !await confirm(`${r.repo.name} is public`, 'Anyone can read what you sync there. Use it anyway?', 'Use it')) return null;
  const dir = await ask('Folder in the repository', '/', 'Continue', v => (v === '/' || store.cleanPath(v) ? '' : 'That folder name can’t be used.'));
  return dir == null ? null : { repo: r.repo.name, dir: dir === '/' ? '' : store.cleanPath(dir), base: {} };
}
async function openFromGitHub() {
  const git = await chooseRepo('Open');
  if (!git) return;
  const draft = { files: new Map(), git };
  toast('Downloading from GitHub');
  try { await hub.sync(token, draft, { push: false, choose: async () => 'theirs' }); } catch (e) { toast(e.message); return; }
  if (!draft.files.size) { toast('There are no files in that folder yet. Link a project to it instead.'); return; }
  try {
    const p = await store.createProject(git.dir.split('/').pop() || git.repo.split('/')[1], draft.files);
    p.git = git; await store.saveFiles(p, []);
    await openProject(p.id);
  } catch (e) { toast(storageError(e)); }
}
async function linkProject() {
  const project = P, git = await chooseRepo('Sync with');
  if (!git || P !== project) return;
  P.git = git; await store.saveFiles(P, []);
  syncNow();
}
const askConflict = (path, text) => choice(`${path} changed in both places`,
  text ? 'The same lines were edited here and on GitHub, so they can’t be combined automatically.' : 'This file was replaced here and on GitHub.',
  [['both', 'Keep both', 'GitHub’s version stays in place and yours is saved next to it as a copy.'], ['mine', 'Keep mine', 'Replaces GitHub’s version. The old one stays in the history.'], ['theirs', 'Keep GitHub’s', 'Discards your edits to this file.']]);

async function syncNow({ quiet = false, message = '' } = {}) {
  if (syncing || !P?.git) return;
  if (!token) { showSide('github'); return; }
  await flush();
  const p = P;
  syncing = true; syncError = ''; syncNote = 'Syncing'; drawStatus(); if (prefs.side === 'github') drawSide();
  // Shows incoming files straight away, before anything else can be typed over them.
  const applied = touched => {
    touched.forEach(t => { if (p === P) editor.forget(t); });
    if (!p.files.has(p.main)) p.main = store.guessMain(p.files);
    if (p === P && touched.length) {
      const pane = host.querySelector('.cm-scroller'), top = pane.scrollTop, focused = host.contains(document.activeElement), at = focused ? lastLine : 0;
      tabs = tabs.filter(t => P.files.has(t));
      if (active && P.files.has(active)) { if (touched.includes(active)) { open(active, at || undefined); requestAnimationFrame(() => { pane.scrollTop = top; }); } }
      else if (P.files.size) open(tabs[0] || P.main || [...P.files.keys()][0]);
      drawAll(); compile();
    }
    return store.saveFiles(p, touched).catch(e => toast(storageError(e)));
  };
  try {
    // Opening a project only brings changes in. Sending always waits for you to ask.
    const r = await hub.sync(token, p, { push: !quiet, message, choose: quiet ? null : askConflict, applied, status: t => { syncNote = t; drawStatus(); } });
    const said = [r.pulled.length && `${r.pulled.length} updated from GitHub`, r.sent.length && `${r.sent.length} sent`, r.merged.length && `${r.merged.length} merged`].filter(Boolean).join(', ');
    if (said || !quiet) toast(said || (r.waiting.length ? 'Nothing synced yet' : 'Already up to date'));
    if (r.waiting.length) { syncError = `Still to settle: ${r.waiting.join(', ')}. Sync again to choose.`; }
  } catch (e) {
    syncError = e.message;
    if (!quiet) toast(e.message);
  }
  try { await store.saveFiles(p, []); } catch (e) { toast(storageError(e)); }
  syncing = false;
  if (p === P) await countChanges();
  drawStatus(); if (prefs.side === 'github') drawSide();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && P?.git && token && Date.now() - (P.git.synced || 0) > 60000) syncNow({ quiet: true }); });

const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
function githubPanel() {
  const box = h('.scroll.settings');
  if (!token) {
    const err = h('p.err', { role: 'alert' });
    const input = h('input', { type: 'password', name: 'github-token', placeholder: 'github_pat_…', 'aria-label': 'GitHub access token', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    box.append(
      h('p', {}, 'Keep projects in a private repository and edit them from any device.'),
      h('ol', {}, h('li', {}, h('a', { href: TOKEN_PAGE, target: '_blank', rel: 'noopener' }, 'Create an access token'), ' on GitHub.'), h('li', {}, 'Under Repository access, choose “Only select repositories” and pick the ones you write in.'), h('li', {}, 'Generate it, then paste it here.')),
      h('form', { onsubmit: async e => {
        e.preventDefault();
        const v = input.value.trim(); if (!v) return;
        err.textContent = ''; go.disabled = true;
        try { await connect(v); drawSide(); } catch (x) { err.textContent = x.message; go.disabled = false; }
      } }, input, err, h('button.primary', {}, 'Connect')),
      h('p.note', {}, 'The token is stored in this browser and sent only to GitHub. Your other sites on the same github.io address share that storage, so limit the token to your writing repositories.'));
    const go = box.querySelector('button.primary');
    return box;
  }
  if (P.git) {
    const note = h('input', { type: 'text', placeholder: 'Commit message (optional)', 'aria-label': 'Commit message' });
    box.append(
      h('p', {}, h('a', { href: `https://github.com/${P.git.repo}/tree/${P.git.branch || 'HEAD'}/${P.git.dir}`, target: '_blank', rel: 'noopener' }, P.git.repo + (P.git.dir ? '/' + P.git.dir : '')), h('br'), h('em', {}, P.git.synced ? `Checked ${ago(P.git.synced)}` : 'Not synced yet')),
      h('form', { onsubmit: e => { e.preventDefault(); syncNow({ message: note.value.trim() }); } }, note, h('button.primary', { disabled: syncing }, syncing ? 'Syncing' : 'Sync now')),
      syncError && h('p.err', { role: 'alert' }, syncError),
      h('div', {}, h('h3', {}, unsent.length ? 'Changed here' : 'No changes here to send'), ...unsent.map(p => h('.file', {}, P.files.has(p) ? h('button', { type: 'button', onclick: () => open(p) }, h('span', {}, p)) : h('button', { type: 'button', disabled: true }, h('span', {}, p), h('em', {}, 'deleted'))))),
      h('button', { type: 'button', onclick: async () => { if (await confirm('Unlink this project?', 'The files stay here and on GitHub, but they stop syncing.', 'Unlink')) { delete P.git; syncError = ''; await store.saveFiles(P, []); countChanges(); drawAll(); } } }, 'Unlink project'));
  } else {
    box.append(h('button.primary', { type: 'button', onclick: linkProject }, 'Sync this project'), h('button', { type: 'button', onclick: openFromGitHub }, 'Open a project from GitHub'));
  }
  box.append(h('p.note', {}, `Connected as ${login}. `, h('button.link', { type: 'button', onclick: disconnect }, 'Disconnect')));
  return box;
}

// ---- drawing ------------------------------------------------------------------------------
function drawAll() { drawTabs(); drawSide(); drawPanel(); drawStatus(); drawPdfEmpty(); }
function drawTabs() {
  tabBar.replaceChildren(...tabs.map(p => h('.tab', { class: p === active ? 'tab on' : 'tab', title: p },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(p === active), onclick: () => open(p) }, p.split('/').pop(), problems.some(q => q.file === p && q.level === 'error') && icon('CircleX')),
    btn('X', 'Close ' + p, () => closeTab(p)))));
  tabBar.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const fileIcon = p => (/\.bib$/i.test(p) ? 'Book' : isImage(p) || /\.(pdf|eps)$/i.test(p) ? 'Image' : 'FileText');

function drawSide() {
  if (!P) return;
  const head = (title, ...b) => h('header', {}, h('h2', {}, title), h('span.grow'), b);
  if (prefs.side === 'files') {
    const tree = {};
    for (const p of P.files.keys()) { let n = tree; const parts = p.split('/'); parts.forEach((s, i) => { if (i === parts.length - 1) n[s] = p; else n = n['\0' + s] ||= {}; }); }
    const rows = (node, depth, prefix) => Object.keys(node).sort((a, b) => a.localeCompare(b)).flatMap(k => {
      if (k[0] === '\0') {
        const name = k.slice(1), path = prefix + name + '/', isShut = shut.has(path);
        return [h('.file', { style: `--d:${depth}` }, h('button', { type: 'button', 'aria-expanded': String(!isShut), onclick: () => { isShut ? shut.delete(path) : shut.add(path); drawSide(); } }, icon(isShut ? 'ChevronRight' : 'ChevronDown'), name),
          btn('Ellipsis', 'Options for ' + name, e => menu(e.currentTarget, [{ label: 'New file here', icon: 'FilePlus', run: () => newFile(path) }, { label: 'Upload here', icon: 'FolderUp', run: () => chooseFiles('', true, l => addFiles(l, path)) }]))),
        ...(isShut ? [] : rows(node[k], depth + 1, path))];
      }
      const p = node[k];
      return [h('.file', { class: p === active ? 'file on' : 'file', style: `--d:${depth}`, oncontextmenu: e => { e.preventDefault(); fileMenu(e.currentTarget, p); } },
        h('button', { type: 'button', onclick: () => open(p) }, icon(fileIcon(p)), h('span', {}, k), p === P.main && h('em', {}, 'main')), btn('Ellipsis', 'Options for ' + k, e => fileMenu(e.currentTarget, p)))];
    });
    side.replaceChildren(head('Files', btn('FilePlus', 'New file', () => newFile()), btn('FolderUp', 'Upload files', () => chooseFiles('', true, l => addFiles(l)))),
      h('.scroll', {}, rows(tree, 0, '')), P.git ? h('p.note', {}, unsent.length ? `${unsent.length} not on GitHub yet. ` : 'Synced with GitHub. ', h('button.link', { type: 'button', onclick: () => syncNow() }, 'Sync now'))
        : h('p.note', {}, 'Saved in this browser only. ', h('button.link', { type: 'button', onclick: () => showSide('github') }, 'Sync with GitHub'), ' or ', h('button.link', { type: 'button', onclick: exportZip }, 'export a .zip'), '.'));
  } else if (prefs.side === 'outline') {
    const text = active && P.files.get(active), items = typeof text === 'string' ? outline(text) : [], top = Math.min(...items.map(i => i.level));
    side.replaceChildren(head('Outline'), h('.scroll', {}, items.length ? items.map(i => h('.file', { style: `--d:${i.level - top}` }, h('button', { type: 'button', onclick: () => { if (narrow()) setView('code'); open(active, i.line); } }, i.title))) : h('p.note', {}, 'Section headings in the open file appear here.')));
  } else if (prefs.side === 'search') {
    const out = h('.scroll');
    const find = () => {
      const q = input.value.toLowerCase(); out.replaceChildren(); if (q.length < 2) return;
      let n = 0;
      for (const [p, d] of [...P.files].sort()) {
        if (typeof d !== 'string') continue;
        const hits = d.split('\n').flatMap((l, i) => { const at = l.toLowerCase().indexOf(q); return at < 0 ? [] : [[i + 1, l, at]]; });
        if (!hits.length || n > 300) continue;
        n += hits.length;
        out.append(h('h3', {}, p, h('em', {}, String(hits.length))), ...hits.slice(0, 100).map(([line, l, at]) => {
          const from = Math.max(0, at - 18);
          return h('.file.hit', {}, h('button', { type: 'button', onclick: () => { if (narrow()) setView('code'); open(p); editor.goto(line, q.length, at); } }, h('span', {}, (from ? '…' : '') + l.slice(from, at), h('mark', {}, l.slice(at, at + q.length)), l.slice(at + q.length, at + 80))));
        }));
      }
      if (!n) out.append(h('p.note', {}, 'No matches.'));
    };
    const input = h('input', { type: 'search', placeholder: 'Search in project', 'aria-label': 'Search in project', autocapitalize: 'off', oninput: find });
    side.replaceChildren(head('Search'), h('.field', {}, input), out);
  } else if (prefs.side === 'github') {
    side.replaceChildren(head('GitHub'), githubPanel());
  } else {
    const check = (key, label) => h('label.opt', {}, h('input', { type: 'checkbox', checked: prefs[key], onchange: e => set(key, e.target.checked) }), label);
    side.replaceChildren(head('Settings'), h('.scroll.settings', {},
      h('label', {}, 'Theme', h('select', { onchange: e => set('theme', e.target.value) }, [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: prefs.theme === v }, l)))),
      h('label', {}, 'Text size', h('input', { type: 'number', min: 10, max: 28, value: prefs.size, onchange: e => set('size', Math.min(28, Math.max(10, +e.target.value || 14))) })),
      check('auto', 'Compile as I type'), check('wrap', 'Wrap long lines'), check('keys', 'Symbol bar'),
      h('button', { type: 'button', onclick: () => compile(true) }, 'Rebuild from scratch'), h('p.note', {}, 'Clears auxiliary files. Try it if references or the contents page look stuck.')));
  }
}

const LEVELS = { error: ['CircleX', 'Error'], warning: ['TriangleAlert', 'Warning'], info: ['Info', 'Layout note'] };
function drawPanel() {
  panelTabs.replaceChildren(...[['problems', `Problems${problems.length ? ' ' + problems.length : ''}`], ['log', 'Log']].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(panelTab === id), onclick: () => { panelTab = id; drawPanel(); } }, label)));
  if (!prefs.panelOpen) return;
  if (panelTab === 'log') { panelBody.replaceChildren(h('pre', {}, log || 'Nothing compiled yet.')); panelBody.scrollTop = panelBody.scrollHeight; return; }
  panelBody.replaceChildren(...(problems.length ? problems.map(p => h('button.problem', { type: 'button', class: 'problem ' + p.level, onclick: () => p.file && open(p.file, p.line) },
    (() => { const i = icon(LEVELS[p.level][0]); i.removeAttribute('aria-hidden'); i.setAttribute('role', 'img'); i.setAttribute('aria-label', LEVELS[p.level][1]); return i; })(),
    h('span', {}, p.message, p.hint && h('small', {}, p.hint)), p.file && h('code', {}, p.file + (p.line ? ':' + p.line : ''))))
    : [h('p.note', {}, log ? 'No problems.' : 'Nothing compiled yet.')]));
}
function drawStatus() {
  const n = l => problems.filter(p => p.level === l).length;
  statusProblems.replaceChildren(icon('CircleX'), String(n('error')), icon('TriangleAlert'), String(n('warning')));
  statusProblems.setAttribute('aria-label', `${n('error')} errors, ${n('warning')} warnings`);
  statusEngine.textContent = engineNote;
  statusSync.replaceChildren(icon('GitBranch'), !P?.git ? 'Not synced' : syncing ? syncNote : unsent.length ? `${unsent.length} to sync` : 'Synced');
  statusSync.hidden = !P;
  statusAuto.textContent = 'Auto: ' + (prefs.auto ? 'on' : 'off'); statusAuto.title = 'Compile as I type';
  compileBtn.replaceChildren(icon(busy ? 'Square' : 'Play'), busy ? 'Stop' : 'Compile');
  if (busy && !lastPdf) drawPdfEmpty();
}
function drawPdfEmpty(message) {
  pdfEmpty.hidden = !!lastPdf;
  if (!lastPdf) pdfEmpty.replaceChildren(h('p', {}, message || (busy ? engineNote : 'The PDF appears here.')));
}

// ---- compiling -------------------------------------------------------------------------------
async function compile(clean = false) {
  clearTimeout(autoTimer);
  if (!P) return;
  if (busy) { again = true; return; }
  if (!P.main) { toast('Choose a main .tex file first, from its menu in Files.'); return; }
  flush();
  busy = true; again = false;
  const project = P;
  if (engine.state === 'ready') engineNote = 'Compiling';
  drawStatus();
  try {
    const r = await engine.compile({ id: 1, project: P.id, main: P.main, clean: clean === true, files: [...P.files].map(([path, data]) => ({ path, data })) });
    if (P !== project) return;
    const dir = P.main.includes('/') ? P.main.slice(0, P.main.lastIndexOf('/') + 1) : '';
    log = r.log + (r.tool ? '\n\n' + r.tool : '');
    problems = parseLog(r.log, r.tool, P.files, dir);
    if (r.missing.length) problems.unshift({ level: 'error', file: null, line: 0, message: `Could not download ${r.missing.slice(0, 4).join(', ')}`, hint: 'Reconnect and compile again. Packages you have used before work offline.' });
    if (r.pdf) {
      lastPdf = r.pdf; sync = r.synctex ? readSyncTeX(r.synctex, r.projectDir) : null;
      await pdf.show(r.pdf);
    } else if (!problems.some(p => p.level === 'error')) problems.unshift({ level: 'error', file: null, line: 0, message: 'LaTeX produced no pages.', hint: 'See the Log tab.' });
    const errors = problems.filter(p => p.level === 'error').length;
    engineNote = !r.pdf ? 'No PDF: see Problems' : errors ? `Compiled with ${errors} error${errors > 1 ? 's' : ''}` : `Compiled in ${(r.ms / 1000).toFixed(1)} s`;
    if (errors && !prefs.panelOpen && !prefs.auto) { panelTab = 'problems'; togglePanel(true); }
    if (!r.pdf) drawPdfEmpty('No PDF yet. The Problems panel says why.');
  } catch (e) {
    if (P === project) { engineNote = e.message; toast(e.message); }
  } finally {
    busy = false;
    drawTabs(); drawPanel(); drawStatus(); drawPdfEmpty(lastPdf ? '' : pdfEmpty.textContent);
    if (active && typeof P.files.get(active) === 'string') editor.problems(problems.filter(p => p.file === active));
    if (again || P !== project) compile();
  }
}
function jumpToPdf() {
  const at = sync && active && sync.toPdf(active, editor.line);
  if (!at) return toast(sync ? 'That line has no place in the PDF.' : 'Compile first, then try again.');
  if (narrow()) setView('pdf');
  pdf.reveal(at);
}

// ---- commands and keys -------------------------------------------------------------------------
const COMMANDS = [
  { label: 'Compile', key: cmd + 'S', run: () => compile() }, { label: 'Rebuild from scratch', run: () => compile(true) },
  { label: 'Show the current line in the PDF', key: cmd + (mac ? '⇧J' : 'Shift+J'), run: jumpToPdf }, { label: 'Save PDF', run: savePdf },
  { label: 'New file', run: () => newFile() }, { label: 'Upload files', run: () => chooseFiles('', true, l => addFiles(l)) },
  { label: 'Sync with GitHub', key: cmd + (mac ? '⇧S' : 'Shift+S'), run: () => (P.git ? syncNow() : showSide('github')) }, { label: 'Open a project from GitHub', run: openFromGitHub },
  { label: 'Import project from .zip', run: () => chooseFiles('.zip', false, importZips) }, { label: 'Export project as .zip', run: exportZip },
  { label: 'Switch project', run: () => projectMenu(projectBtn) }, { label: 'Toggle sidebar', key: cmd + 'B', run: () => toggleSide() },
  { label: 'Toggle problems panel', key: cmd + 'J', run: () => togglePanel() }, { label: 'Search in project', key: cmd + (mac ? '⇧F' : 'Shift+F'), run: () => { prefs.side = 'search'; drawSide(); toggleSide(true); side.querySelector('input').focus(); } },
  { label: 'Compile as I type: on or off', run: () => set('auto', !prefs.auto) }, { label: 'Wrap long lines: on or off', run: () => set('wrap', !prefs.wrap) }, { label: 'Symbol bar: on or off', run: () => set('keys', !prefs.keys) },
  { label: 'Light theme', run: () => set('theme', 'light') }, { label: 'Dark theme', run: () => set('theme', 'dark') }, { label: 'Match device theme', run: () => set('theme', 'system') },
];
const palette = async () => (await pick('Type a command', COMMANDS))?.run();
const quickOpen = async () => { const f = await pick('Go to file', [...P.files.keys()].sort().map(label => ({ label }))); if (f) { if (narrow()) setView('code'); open(f.label); } };
addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || document.querySelector('dialog')) return;
  const k = e.key.toLowerCase(), s = e.shiftKey;
  const run = k === 's' && !s || k === 'enter' ? () => compile() : k === 'p' ? (s ? palette : quickOpen) : k === 'b' && !s ? () => toggleSide() : k === 'j' ? (s ? jumpToPdf : () => togglePanel())
    : k === 's' && s ? () => (P.git ? syncNow() : showSide('github')) : k === 'f' && s ? COMMANDS.find(c => c.label === 'Search in project').run : null;
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}, true);

// Keep the symbol bar and status line above the on-screen keyboard.
const fitKeyboard = () => {
  const v = window.visualViewport, open = innerHeight - v.height > 120 && v.scale < 1.05;
  $('#app').style.bottom = open ? `${innerHeight - v.height}px` : '';
  document.body.classList.toggle('typing', open);
  if (open) scrollTo(0, 0);
};
window.visualViewport?.addEventListener('resize', fitKeyboard);

// ---- start ----------------------------------------------------------------------------------------
setView('code'); applyPrefs();
try {
  await store.openStore();
  const all = await store.listProjects();
  let last; try { last = localStorage.getItem('texbench.last'); } catch { /* storage blocked */ }
  if (!all.length) await newProject(starter(), 'Example');
  else if (!(all.some(p => p.id === last) && await openProject(last))) await openProject(all[0].id);
} catch (e) { drawPdfEmpty('This browser is blocking storage, so projects can’t be saved. Private browsing is the usual cause.'); console.error(e); }
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
