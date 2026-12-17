// Minimal SyncTeX reader: PDF position <-> source line. Coordinates are PDF points from the top left.
export function readSyncTeX(src, projectDir) {
  const inputs = new Map(), pages = [];
  let unit = 1, mag = 1000, page = null, v0 = 0;
  const boxes = [];
  for (const l of src.split('\n')) {
    const c = l[0];
    if (c === 'I' && l.startsWith('Input:')) {
      const [, tag, path] = l.match(/^Input:(\d+):(.*)$/) || [];
      if (path?.startsWith(projectDir)) inputs.set(+tag, path.slice(projectDir.length + 1).replace(/(^|\/)\.\//g, '$1'));
    } else if (l.startsWith('Unit:')) unit = +l.slice(5);
    else if (l.startsWith('Magnification:')) mag = +l.slice(14);
    else if (c === '{') { page = { marks: [], boxes: [] }; pages[+l.slice(1) - 1] = page; boxes.length = 0; }
    else if (c === '}') page = null;
    else if (page && (c === ']' || c === ')')) boxes.pop();
    else if (page) {
      const m = l.match(/^([[(hvxkg$r])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(=|-?\d+)(?::(-?\d+),(-?\d+),(-?\d+))?/);
      if (!m) continue;
      const k = unit * mag / 1000 / 65536 * 72 / 72.27;
      const v = m[5] === '=' ? v0 : (v0 = +m[5]);
      const mark = { tag: +m[2], line: +m[3], x: +m[4] * k, y: v * k, box: boxes.at(-1) || null };
      if (m[6] && c !== 'g' && c !== 'k') Object.assign(mark, { w: +m[6] * k, h: +m[7] * k, d: +m[8] * k });
      if (c === '[' || c === '(') { boxes.push(mark); if (c === '(') page.boxes.push(mark); }
      else page.marks.push(mark);
    }
  }
  const holds = (b, x, y, pad) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - b.h - pad && y <= b.y + b.d + pad;
  return {
    toSource(n, x, y) {
      const p = pages[n - 1];
      if (!p) return null;
      const ok = m => inputs.has(m.tag);
      const inside = p.boxes.filter(b => ok(b) && holds(b, x, y, 2)).sort((a, b) => a.w * (a.h + a.d) - b.w * (b.h + b.d))[0];
      const near = p.marks.filter(m => ok(m) && (!inside || m.box === inside));
      const best = near.sort((a, b) => Math.hypot(a.x - x, 4 * (a.y - y)) - Math.hypot(b.x - x, 4 * (b.y - y)))[0] || inside;
      return best ? { file: inputs.get(best.tag), line: best.line } : null;
    },
    toPdf(file, line) {
      const tags = new Set([...inputs].filter(([, f]) => f === file).map(([t]) => t));
      let best = null;
      pages.forEach((p, i) => {
        for (const m of p?.marks || []) {
          if (!tags.has(m.tag) || m.line < line) continue;
          if (!best || m.line < best.line) best = { line: m.line, page: i + 1, y: m.y, box: m.box };
        }
      });
      if (!best) return null;
      const b = best.box;
      return { page: best.page, x: b?.x ?? 72, y: (b ? b.y - b.h : best.y - 8), w: b?.w || 200, h: b ? b.h + b.d : 10 };
    },
  };
}
