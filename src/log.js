// Turns TeX's log into a list of problems: { level, file, line, message, hint }.
export function parseLog(log, tool, files, mainDir) {
  const out = [], stack = [];
  const toProject = p => {
    const clean = (mainDir + p.replace(/^\.\//, '')).replace(/[^/]+\/\.\.\//g, '');
    return files.has(clean) ? clean : files.has(clean + '.tex') ? clean + '.tex' : null;
  };
  const here = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i]; return null; };
  const add = p => { if (!out.some(q => q.level === p.level && q.file === p.file && q.line === p.line && q.message === p.message)) out.push(p); };

  const lines = log.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    const err = (m = l.match(/^(\S.*?\.\w+):(\d+): (.+)$/)) ? { file: toProject(m[1]), line: +m[2], message: m[3] }
      : (m = l.match(/^! (.+)$/)) ? { file: here(), line: 0, message: m[1] } : null;
    if (err) {
      if (/==> Fatal error|^Emergency stop/.test(err.message) && out.some(p => p.level === 'error')) continue;
      let near = '';
      for (let j = i + 1; j < Math.min(i + 14, lines.length); j++) {
        const at = lines[j].match(/^l\.(\d+) ?(.*)$/);
        if (at) { err.line ||= +at[1]; near = at[2]; break; }
        if (/^(! |\S+:\d+: )/.test(lines[j])) break;
      }
      const cs = /^Undefined control sequence/.test(err.message) && near.match(/(\\(?:[A-Za-z@]+|.))\s*$/);
      if (cs) err.message = `Undefined command ${cs[1]}`;
      add({ level: 'error', ...err, hint: hint(err.message) });
      continue;
    }
    if ((m = l.match(/^(?:LaTeX|Package|Class)(?: (\S+))? (?:Font )?Warning: (.*)$/))) {
      let msg = m[2];
      while (lines[i + 1]?.match(/^\(\S+\)\s{2,}\S/)) msg += ' ' + lines[++i].replace(/^\(\S+\)\s+/, '');
      const at = msg.match(/ on input line (\d+)/);
      if (/^(There were undefined|Label\(s\) may have|Shell escape feature is not enabled)/.test(msg)) continue;
      add({ level: 'warning', file: here(), line: at ? +at[1] : 0, message: msg.replace(/ on input line \d+\.?/, '').trim() });
      continue;
    }
    if ((m = l.match(/^((?:Over|Under)full \\[hv]box .*?)(?: in paragraph| in alignment| detected| has occurred).*?(?:at lines? (\d+))?/))) {
      const at = l.match(/lines? (\d+)/);
      const pts = l.match(/\(([\d.]+)pt too (wide|high)\)/);
      add({ level: 'info', file: here(), line: at ? +at[1] : 0, message: pts ? `Text sticks out ${(+pts[1]).toFixed(1)}pt (${pts[2] === 'wide' ? 'too wide for the line' : 'too tall for the page'})` : 'Loosely spaced ' + (/hbox/.test(l) ? 'line' : 'page') });
      if (!/has occurred/.test(l)) i++; // the next line quotes document text
      continue;
    }
    // Follow "(file ... )" nesting to know which file a warning is about.
    for (const t of l.matchAll(/\((\.{0,2}\/[^\s()]+)|\(|\)/g)) {
      if (t[0] === ')') stack.pop(); else stack.push(t[1] ? toProject(t[1]) : null);
    }
  }

  const bib = [...files.keys()].find(p => p.endsWith('.bib')) || null;
  for (const l of tool.split('\n')) {
    let m;
    if ((m = l.match(/^(?:Warning--|WARN - )(.*)$/))) add({ level: 'warning', file: bib, line: 0, message: 'Bibliography: ' + m[1] });
    else if ((m = l.match(/^ERROR - (.*)$/))) add({ level: 'error', file: bib, line: 0, message: 'Bibliography: ' + m[1] });
    else if ((m = l.match(/^(I couldn't open .*|.*---line (\d+) of file .*)$/))) add({ level: 'error', file: bib, line: +m[2] || 0, message: 'Bibliography: ' + m[1].replace(/---line.*/, '') });
  }
  const rank = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

function hint(msg) {
  let m;
  if ((m = msg.match(/File `([^']+)' not found/)))
    return /\.(sty|cls|def|bst)$/.test(m[1]) ? `Not in this site's TeX Live. Upload ${m[1]} to the project, or add its package to packages.txt.` : `Check the name and folder. Nothing in the project matches ${m[1]}.`;
  if (/^Undefined command/.test(msg)) return 'Check the spelling, or load the package that defines it.';
  if (/^Missing \$ inserted/.test(msg)) return 'Math symbols such as _ and ^ need $…$ around them in text.';
  if (/Runaway argument|File ended while scanning|Paragraph ended before/.test(msg)) return 'A closing } is probably missing above this line.';
  if ((m = msg.match(/\\begin\{(.+?)\}.*ended by \\end\{(.+?)\}/))) return `Close ${m[1]} before ending ${m[2]}.`;
  if (/Misplaced alignment tab/.test(msg)) return 'Write \\& for a plain ampersand.';
  if (/Extra alignment tab/.test(msg)) return 'This row has more & separators than the table has columns.';
  if (/Environment .* undefined/.test(msg)) return 'Check the spelling, or load the package that defines it.';
  if (/Too many }|Extra }/.test(msg)) return 'There is one } too many.';
  return '';
}
