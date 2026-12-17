// Two-way sync between a project and a folder in a GitHub repository.
//
// For every synced file the project remembers the version both sides last agreed
// on ("base"). Comparing each side with that base shows who changed what, so
// edits made here and edits pushed from a computer can be combined.
import { diff3Merge } from 'node-diff3';
import { decodeFile } from './store.js';

const API = 'https://api.github.com';
const MAX = 25e6; // bytes; larger files are left alone
const SKIP = /(^|\/)\.|\.(aux|log|out|toc|lof|lot|fls|fdb_latexmk|synctex\.gz|synctex|blg|bcf|run\.xml|nav|snm|vrb|idx|ilg|ind)$/i;
export const syncs = path => !SKIP.test(path);

export class GitHubError extends Error { constructor(message, status) { super(message); this.status = status; } }

async function call(token, path, { method = 'GET', body, raw } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw new GitHubError('Can’t reach GitHub. Your edits are safe here; sync when you’re back online.', 0); }
  if (!res.ok) {
    const { message = '' } = await res.json().catch(() => ({}));
    throw new GitHubError(res.status === 401 ? 'GitHub didn’t accept the access token. It may have expired.'
      : res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0' ? 'GitHub’s hourly limit was reached. Try again later.'
      : res.status === 403 ? 'The access token isn’t allowed to do that. It needs “Contents: Read and write” for this repository.'
      : res.status === 404 ? 'GitHub can’t find that repository with this token.' : `GitHub said: ${message || res.status}`, res.status);
  }
  return raw ? new Uint8Array(await res.arrayBuffer()) : res.status === 204 ? null : res.json();
}

export const whoAmI = token => call(token, '/user').then(u => u.login);
export async function listRepos(token) {
  const all = [];
  for (let page = 1; page < 6; page++) {
    const part = await call(token, `/user/repos?per_page=100&sort=pushed&page=${page}`);
    all.push(...part);
    if (part.length < 100) break;
  }
  return all.filter(r => !r.archived && r.permissions?.push !== false).map(r => ({ name: r.full_name, private: r.private }));
}

const enc = new TextEncoder();
const toBytes = d => (typeof d === 'string' ? enc.encode(d) : d);
async function gitSha(data) {
  const body = toBytes(data), head = enc.encode(`blob ${body.length}\0`), all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
async function pool(items, work, n = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await work(queue.shift()); }));
}

const repoUrl = g => `/repos/${g.repo}`;
const inRepo = (g, path) => (g.dir ? g.dir + '/' : '') + path;

async function remoteState(token, g) {
  if (!g.branch) g.branch = (await call(token, repoUrl(g))).default_branch || 'main';
  let head;
  try { head = (await call(token, `${repoUrl(g)}/git/ref/heads/${g.branch.split('/').map(encodeURIComponent).join('/')}`)).object.sha; } catch (e) {
    if (e.status === 409) return { head: null, files: new Map() }; // no commits yet
    if (e.status === 404) {
      const info = await call(token, repoUrl(g)); // a clear error if the repository itself is gone
      if (info.size === 0) return { head: null, files: new Map() };
      throw new GitHubError(`The branch “${g.branch}” no longer exists.`, 404);
    }
    throw e;
  }
  const commit = await call(token, `${repoUrl(g)}/git/commits/${head}`);
  const tree = await call(token, `${repoUrl(g)}/git/trees/${commit.tree.sha}?recursive=1`);
  if (tree.truncated) throw new GitHubError('This repository has too many files to sync. Use a smaller one for writing.', 0);
  const files = new Map(), blocked = new Set(), prefix = g.dir ? g.dir + '/' : '';
  for (const t of tree.tree) {
    if (!t.path.startsWith(prefix)) continue;
    const path = t.path.slice(prefix.length);
    if (t.type === 'tree' || !syncs(path)) continue;
    // Links, submodules and very large files stay on GitHub untouched.
    if (t.type !== 'blob' || !/^100/.test(t.mode) || t.size > MAX) blocked.add(path);
    else files.set(path, { sha: t.sha, mode: t.mode });
  }
  return { head, tree: commit.tree.sha, files, blocked };
}

async function getBlob(token, g, path, sha) {
  const bytes = await call(token, `${repoUrl(g)}/git/blobs/${sha}`, { raw: true });
  const data = decodeFile(path, bytes);
  return { data, crlf: typeof data === 'string' && bytes.includes(13) };
}

// Which files changed here since the last sync.
export async function localChanges(g, files) {
  const out = [];
  for (const [path, data] of files) if (syncs(path) && g.base[path]?.local !== await gitSha(data)) out.push(path);
  for (const path of Object.keys(g.base)) if (!files.has(path)) out.push(path);
  return out.sort();
}

// project: { files: Map, git: { repo, dir, branch, base } }
// applied(paths) is called as soon as incoming files are in project.files.
// choose(path) is asked only when the same lines changed on both sides: 'mine' | 'theirs' | 'both' | null
// Returns what happened; changes project.files and project.git in place.
export async function sync(token, project, { push = true, message = '', choose, status = () => {}, applied = async () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await syncOnce(token, project, { push, message, choose, status, applied }); } catch (e) {
      // Someone pushed between our read and our write: start over from the new state.
      if (attempt < 3 && (e.status === 422 || e.status === 409)) continue;
      throw e;
    }
  }
}

async function syncOnce(token, project, { push, message, choose, status, applied }) {
  const g = project.git, files = project.files;
  status('Checking GitHub');
  const remote = await remoteState(token, g);
  const before = new Map(files), shas = new Map();
  for (const [path, data] of before) if (syncs(path) && !remote.blocked?.has(path)) shas.set(path, await gitSha(data));

  const incoming = new Map(); // path -> { data, base } or null to delete
  const outgoing = new Map(); // path -> data or null to delete
  const base = {}, waiting = [], merged = [], get = [];
  const paths = new Set([...Object.keys(g.base), ...shas.keys(), ...remote.files.keys()]);
  for (const path of paths) {
    const b = g.base[path], mine = shas.get(path), theirs = remote.files.get(path)?.sha;
    const iChanged = mine !== b?.local, theyChanged = theirs !== b?.remote;
    if (!iChanged && !theyChanged) base[path] = b;
    else if (mine === theirs) { if (mine) base[path] = { remote: theirs, local: mine }; }
    else if (!iChanged) { if (theirs) get.push({ path, sha: theirs }); else incoming.set(path, null); }
    else if (!theyChanged) { outgoing.set(path, mine ? before.get(path) : null); if (b) base[path] = b; }
    else if (!theirs) { outgoing.set(path, before.get(path)); } // deleted there, edited here: keep the edit
    else if (!mine) get.push({ path, sha: theirs });            // deleted here, edited there: keep the edit
    else get.push({ path, sha: theirs, both: true, old: b });
  }

  let n = 0;
  await pool(get, async job => {
    const theirs = await getBlob(token, g, job.path, job.sha);
    status(`Downloading ${++n} of ${get.length}`);
    const local = await gitSha(theirs.data);
    job.theirs = theirs;
    job.entry = { remote: job.sha, local, ...(theirs.crlf && { crlf: true }) };
    if (job.both && job.old?.remote) job.origin = await getBlob(token, g, job.path, job.old.remote).catch(() => null);
  });
  for (const { path, theirs, entry, both, old, origin } of get) {
    if (!both) { incoming.set(path, { data: theirs.data, entry }); base[path] = entry; continue; }
    const mine = before.get(path);
    if (mine === theirs.data || shas.get(path) === entry.local) { base[path] = entry; continue; }
    const auto = typeof mine === 'string' && typeof theirs.data === 'string' && typeof origin?.data === 'string' && merge(mine, origin.data, theirs.data);
    if (auto != null && auto !== false) {
      incoming.set(path, { data: auto, entry }); base[path] = entry; outgoing.set(path, auto); merged.push(path);
      continue;
    }
    const pick = choose ? await choose(path, typeof mine === 'string' && typeof theirs.data === 'string') : null;
    if (pick === 'theirs') { incoming.set(path, { data: theirs.data, entry }); base[path] = entry; }
    else if (pick === 'mine') { outgoing.set(path, mine); base[path] = entry; }
    else if (pick === 'both') {
      const copy = freeName(path, p => paths.has(p) || incoming.has(p));
      incoming.set(path, { data: theirs.data, entry }); base[path] = entry;
      incoming.set(copy, { data: mine }); outgoing.set(copy, mine);
    } else { waiting.push(path); if (old) base[path] = old; }
  }

  // Bring GitHub's changes in. Anything typed while we were waiting wins and is
  // picked up, and merged, by the next sync.
  const pulled = [], touched = [];
  for (const [path, change] of incoming) {
    if (files.get(path) !== before.get(path)) {
      if (g.base[path]) base[path] = g.base[path]; else delete base[path];
      outgoing.delete(path); waiting.push(path);
      continue;
    }
    if (change) files.set(path, change.data); else files.delete(path);
    touched.push(path);
    if (!outgoing.has(path) || merged.includes(path)) pulled.push(path);
  }
  Object.assign(g, { base, commit: remote.head, synced: Date.now() });
  // Runs before any further waiting, so the editor never holds outdated text.
  await applied(touched);

  const sent = [];
  if (push && outgoing.size) {
    status('Sending changes');
    sent.push(...await commit(token, project, remote, outgoing, message));
  }
  return { pulled, sent, merged, waiting };
}

async function commit(token, project, remote, outgoing, message) {
  const g = project.git, paths = [...outgoing.keys()], next = {};
  const title = message || (paths.length === 1 ? `Update ${paths[0]}` : `Update ${paths.length} files`);
  const body = title + (paths.length > 1 && !message ? '\n\n' + paths.slice(0, 40).join('\n') : '') + '\n\nSent from TeX Bench';
  const send = path => {
    const data = outgoing.get(path);
    return toBytes(typeof data === 'string' && g.base[path]?.crlf ? data.replace(/\n/g, '\r\n') : data);
  };
  if (!remote.head) {
    // An empty repository has nothing to build on, so the first file goes in by itself.
    const path = paths.find(p => outgoing.get(p) != null);
    if (!path) return [];
    await call(token, `${repoUrl(g)}/contents/${inRepo(g, path).split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT', body: { message: body, content: base64(send(path)), branch: g.branch } });
    remote = await remoteState(token, g);
  }
  const tree = [];
  await pool(paths, async path => {
    if (outgoing.get(path) == null) {
      if (remote.files.has(path)) tree.push({ path: inRepo(g, path), mode: '100644', type: 'blob', sha: null });
      next[path] = null;
      return;
    }
    const bytes = send(path), sha = await gitSha(bytes);
    next[path] = { remote: sha, local: await gitSha(outgoing.get(path)), ...(g.base[path]?.crlf && { crlf: true }) };
    if (remote.files.get(path)?.sha === sha) return;
    await call(token, `${repoUrl(g)}/git/blobs`, { method: 'POST', body: { content: base64(bytes), encoding: 'base64' } });
    tree.push({ path: inRepo(g, path), mode: remote.files.get(path)?.mode || '100644', type: 'blob', sha });
  }, 4);
  let head = remote.head;
  if (tree.length) {
    const t = await call(token, `${repoUrl(g)}/git/trees`, { method: 'POST', body: { base_tree: remote.tree, tree } });
    const c = await call(token, `${repoUrl(g)}/git/commits`, { method: 'POST', body: { message: body, tree: t.sha, parents: [remote.head] } });
    // force:false makes GitHub refuse if anyone else pushed in the meantime.
    await call(token, `${repoUrl(g)}/git/refs/heads/${g.branch.split('/').map(encodeURIComponent).join('/')}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
    head = c.sha;
  }
  for (const [path, entry] of Object.entries(next)) if (entry) g.base[path] = entry; else delete g.base[path];
  g.commit = head;
  return paths;
}

// Line-by-line three-way merge. Null when both sides changed the same lines.
function merge(mine, origin, theirs) {
  const parts = diff3Merge(mine.split('\n'), origin.split('\n'), theirs.split('\n'), { excludeFalseConflicts: true });
  return parts.some(p => p.conflict) ? null : parts.flatMap(p => p.ok).join('\n');
}
function freeName(path, taken) {
  const dot = path.lastIndexOf('.') > path.lastIndexOf('/') ? path.lastIndexOf('.') : path.length;
  for (let n = 1; ; n++) { const p = `${path.slice(0, dot)}-mine${n > 1 ? n : ''}${path.slice(dot)}`; if (!taken(p)) return p; }
}
