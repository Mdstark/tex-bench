import { createElement, Files, Search, ListTree, Settings, Play, Square, X, FileText, FilePlus, FolderUp, Image, Book, Ellipsis, ChevronDown, ChevronRight, CircleX, TriangleAlert, Info, ZoomIn, ZoomOut, MoveHorizontal, Download, Locate, Star, PanelBottom, Check, Folder, Pencil, Trash2, Archive, Plus, GitBranch } from 'lucide';
const ICONS = { Files, Search, ListTree, Settings, Play, Square, X, FileText, FilePlus, FolderUp, Image, Book, Ellipsis, ChevronDown, ChevronRight, CircleX, TriangleAlert, Info, ZoomIn, ZoomOut, MoveHorizontal, Download, Locate, Star, PanelBottom, Check, Folder, Pencil, Trash2, Archive, Plus, GitBranch };
export const icon = name => createElement(ICONS[name], { 'aria-hidden': 'true', class: 'i' });

export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v != null && v !== false) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
export const btn = (ic, label, onclick, props = {}) => h('button.icon', { type: 'button', title: label, 'aria-label': label, onclick, ...props }, icon(ic));

function dialog(build) {
  return new Promise(resolve => {
    const d = h('dialog', { onclose: () => { d.remove(); resolve(d.result ?? null); }, onclick: e => { if (e.target === d) d.close(); } });
    d.append(build(r => { d.result = r; d.close(); }));
    document.body.append(d);
    d.showModal();
    const f = d.querySelector('input');
    if (f) { f.focus(); const dot = f.value.lastIndexOf('.'), sl = f.value.lastIndexOf('/') + 1; f.setSelectionRange(sl, dot > sl ? dot : f.value.length); }
  });
}
export const ask = (title, value, ok, check = () => '') => dialog(done => {
  const input = h('input', { type: 'text', value, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': title });
  const err = h('p.err', { role: 'alert' });
  return h('form', { onsubmit: e => { e.preventDefault(); const v = input.value.trim(), bad = v ? check(v) : 'Enter a name.'; if (bad) err.textContent = bad; else done(v); } },
    h('h2', {}, title), input, err, h('.row', {}, h('button', { type: 'button', onclick: () => done(null) }, 'Cancel'), h('button.primary', {}, ok)));
});
export const confirm = (title, body, ok) => dialog(done => h('form', { onsubmit: e => { e.preventDefault(); done(true); } },
  h('h2', {}, title), h('p', {}, body), h('.row', {}, h('button', { type: 'button', onclick: () => done(null) }, 'Cancel'), h('button.primary', {}, ok))));

export const choice = (title, body, options) => dialog(done => h('form', { onsubmit: e => e.preventDefault() }, h('h2', {}, title), h('p', {}, body),
  h('.choices', {}, options.map(([id, label, detail]) => h('button', { type: 'button', onclick: () => done(id) }, h('strong', {}, label), h('span', {}, detail)))),
  h('.row', {}, h('button', { type: 'button', onclick: () => done(null) }, 'Decide later'))));

export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const close = () => { m.remove(); removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true); };
  const away = e => { if (!m.contains(e.target)) close(); };
  const key = e => {
    const all = [...m.querySelectorAll('button')], i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { close(); anchor.focus?.(); }
    else if (e.key === 'ArrowDown') all[(i + 1) % all.length].focus();
    else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length].focus();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  const m = h('.menu', { role: 'menu' }, items.filter(Boolean).map(it => it === '-' ? h('hr')
    : h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); it.run(); } }, it.icon ? icon(it.icon) : h('span.i'), h('span', {}, it.label), it.key && h('kbd', {}, it.key))));
  document.body.append(m);
  const a = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(a.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (a.bottom + m.offsetHeight + 8 > innerHeight ? Math.max(8, a.top - m.offsetHeight - 4) : a.bottom + 4) + 'px';
  addEventListener('pointerdown', away, true); addEventListener('keydown', key, true);
  m.querySelector('button')?.focus();
}

// Command palette and quick open share one picker.
export function pick(placeholder, items) {
  return dialog(done => {
    const list = h('ul', { role: 'listbox' });
    let shown = [], at = 0;
    const score = (s, q) => { s = s.toLowerCase(); let i = -1, gap = 0; const hit = s.indexOf(q); if (hit >= 0) return hit; for (const c of q) { const j = s.indexOf(c, i + 1); if (j < 0) return -1; gap += j - i; i = j; } return 100 + gap; };
    const draw = () => {
      const q = input.value.toLowerCase().replace(/\s+/g, ' ').trim();
      shown = items.map(it => [it, q ? score(it.label, q) : 0]).filter(([, s]) => s >= 0).sort((a, b) => a[1] - b[1]).slice(0, 60).map(([it]) => it);
      at = Math.min(at, Math.max(0, shown.length - 1));
      list.replaceChildren(...(shown.length ? shown.map((it, i) => h('li', { role: 'option', 'aria-selected': String(i === at), onclick: () => done(it) }, h('span', {}, it.label), it.key && h('kbd', {}, it.key))) : [h('li.none', {}, 'No matches')]));
      list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    const input = h('input', { type: 'text', placeholder, 'aria-label': placeholder, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', oninput: () => { at = 0; draw(); },
      onkeydown: e => { if (e.key === 'ArrowDown') at = (at + 1) % (shown.length || 1); else if (e.key === 'ArrowUp') at = (at - 1 + shown.length) % (shown.length || 1); else if (e.key === 'Enter') { e.preventDefault(); if (shown[at]) done(shown[at]); return; } else return; e.preventDefault(); draw(); } });
    draw();
    return h('.picker', {}, input, list);
  });
}

let timer;
export function toast(text) {
  const el = document.querySelector('#toast');
  el.textContent = text; el.classList.add('on');
  clearTimeout(timer); timer = setTimeout(() => el.classList.remove('on'), 3500);
}

export async function giveFile(name, bytes, type) {
  const file = new File([bytes], name, { type });
  // On iPad and iPhone the share sheet offers "Save to Files"; plain downloads are unreliable from the Home Screen.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
