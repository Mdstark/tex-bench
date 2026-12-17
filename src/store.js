// Projects live in IndexedDB, in this browser only.
import { zipSync, unzipSync, strToU8 } from 'fflate';

let db;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = t => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });

export async function openStore() {
  const r = indexedDB.open('texbench', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('projects', { keyPath: 'id' });
    r.result.createObjectStore('files', { keyPath: ['project', 'path'] });
  };
  db = await req(r);
  navigator.storage?.persist?.().catch(() => {});
}

export async function listProjects() {
  const all = await req(db.transaction('projects').objectStore('projects').getAll());
  return all.sort((a, b) => b.updated - a.updated);
}
const range = id => IDBKeyRange.bound([id], [id, []]);

export async function loadProject(id) {
  const t = db.transaction(['projects', 'files']);
  const [meta, files] = await Promise.all([req(t.objectStore('projects').get(id)), req(t.objectStore('files').getAll(range(id)))]);
  return meta && { ...meta, files: new Map(files.map(f => [f.path, f.data])) };
}

const metaOf = ({ files, ...meta }) => meta;

export async function createProject(name, files) {
  const p = { id: crypto.randomUUID(), name, main: guessMain(files), updated: Date.now(), files };
  const t = db.transaction(['projects', 'files'], 'readwrite');
  t.objectStore('projects').put(metaOf(p));
  for (const [path, data] of files) t.objectStore('files').put({ project: p.id, path, data });
  await done(t);
  return p;
}
export async function saveFiles(p, paths) {
  p.updated = Date.now();
  const t = db.transaction(['projects', 'files'], 'readwrite');
  t.objectStore('projects').put(metaOf(p));
  for (const path of paths) {
    if (p.files.has(path)) t.objectStore('files').put({ project: p.id, path, data: p.files.get(path) });
    else t.objectStore('files').delete([p.id, path]);
  }
  await done(t);
}
export async function deleteProject(id) {
  const t = db.transaction(['projects', 'files'], 'readwrite');
  t.objectStore('projects').delete(id);
  t.objectStore('files').delete(range(id));
  await done(t);
}

export function guessMain(files) {
  const tex = [...files].filter(([p, d]) => /\.tex$/i.test(p) && typeof d === 'string' && /^[^%\n]*\\documentclass/m.test(d)).map(([p]) => p);
  return tex.find(p => /(^|\/)main\.tex$/i.test(p)) || tex.sort((a, b) => a.split('/').length - b.split('/').length)[0]
    || [...files.keys()].find(p => /\.tex$/i.test(p)) || '';
}

const BINARY = /\.(pdf|png|jpe?g|gif|webp|eps|ttf|otf|pfb|tfm|vf|zip|gz)$/i;
export function decodeFile(path, bytes) {
  if (BINARY.test(path)) return bytes;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n'); } catch { /* not UTF-8 */ }
  return /\.(tex|bib|sty|cls|bst|txt)$/i.test(path) ? new TextDecoder('windows-1252').decode(bytes).replace(/\r\n?/g, '\n') : bytes;
}

export function cleanPath(p) {
  const parts = p.replace(/\\/g, '/').split('/').map(s => s.trim()).filter(s => s && s !== '.');
  return parts.includes('..') || /[\0-\x1f]/.test(p) ? '' : parts.join('/');
}

export function readZip(bytes) {
  const raw = Object.entries(unzipSync(bytes)).filter(([p]) => !p.endsWith('/') && !/(^|\/)(__MACOSX|\.)/.test(p));
  const top = raw.length && raw[0][0].split('/')[0] + '/';
  const strip = raw.every(([p]) => p.startsWith(top)) ? top.length : 0; // unwrap a single outer folder
  return new Map(raw.map(([p, b]) => [cleanPath(p.slice(strip)), b]).filter(([p]) => p).map(([p, b]) => [p, decodeFile(p, b)]));
}
export const makeZip = files => zipSync(Object.fromEntries([...files].map(([p, d]) => [p, typeof d === 'string' ? strToU8(d) : d])));
