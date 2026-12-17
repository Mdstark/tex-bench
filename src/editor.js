// CodeMirror setup: LaTeX highlighting, completion and VS Code style keys.
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, highlightSpecialChars, dropCursor } from '@codemirror/view';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching, indentUnit, foldGutter, foldService, foldKeymap } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, snippetCompletion } from '@codemirror/autocomplete';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { setDiagnostics } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';

const latex = StreamLanguage.define({ ...stex, languageData: { commentTokens: { line: '%' }, closeBrackets: { brackets: ['(', '[', '{', '$'] } } });
const colors = HighlightStyle.define([
  { tag: [t.tagName, t.keyword], color: 'var(--syn-command)', fontWeight: '600' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.atom, t.string], color: 'var(--syn-name)' },
  { tag: [t.number, t.special(t.variableName)], color: 'var(--syn-math)' },
  { tag: [t.bracket, t.meta], color: 'var(--syn-brace)' },
]);

const c = (label, snip, detail) => snippetCompletion(snip, { label, detail, type: 'keyword' });
const COMMANDS = [
  c('\\section', '\\section{${}}', 'heading'), c('\\subsection', '\\subsection{${}}', 'heading'), c('\\subsubsection', '\\subsubsection{${}}', 'heading'),
  c('\\chapter', '\\chapter{${}}', 'heading'), c('\\paragraph', '\\paragraph{${}}', 'heading'),
  c('\\textbf', '\\textbf{${}}', 'bold'), c('\\textit', '\\textit{${}}', 'italic'), c('\\emph', '\\emph{${}}', 'emphasis'), c('\\texttt', '\\texttt{${}}', 'monospace'), c('\\underline', '\\underline{${}}'),
  c('\\frac', '\\frac{${a}}{${b}}', 'fraction'), c('\\dfrac', '\\dfrac{${a}}{${b}}'), c('\\sqrt', '\\sqrt{${}}', 'root'),
  c('\\sum', '\\sum_{${i=1}}^{${n}}', 'sum'), c('\\int', '\\int_{${a}}^{${b}}', 'integral'), c('\\lim', '\\lim_{${x \\to 0}}'), c('\\partial', '\\partial'),
  c('\\left(', '\\left( ${} \\right)'), c('\\left[', '\\left[ ${} \\right]'), c('\\mathbf', '\\mathbf{${}}'), c('\\mathrm', '\\mathrm{${}}'), c('\\mathbb', '\\mathbb{${}}'), c('\\mathcal', '\\mathcal{${}}'), c('\\text', '\\text{${}}'),
  c('\\hat', '\\hat{${}}'), c('\\bar', '\\bar{${}}'), c('\\dot', '\\dot{${}}'), c('\\ddot', '\\ddot{${}}'), c('\\vec', '\\vec{${}}'), c('\\overline', '\\overline{${}}'),
  c('\\cite', '\\cite{${}}', 'citation'), c('\\citep', '\\citep{${}}', 'citation'), c('\\citet', '\\citet{${}}', 'citation'), c('\\ref', '\\ref{${}}', 'reference'), c('\\eqref', '\\eqref{${}}', 'reference'), c('\\cref', '\\cref{${}}', 'reference'), c('\\label', '\\label{${}}'),
  c('\\begin', '\\begin{${}}', 'environment'), c('\\item', '\\item ${}'), c('\\footnote', '\\footnote{${}}'), c('\\href', '\\href{${url}}{${text}}', 'link'), c('\\url', '\\url{${}}'),
  c('\\input', '\\input{${}}', 'file'), c('\\include', '\\include{${}}', 'file'), c('\\usepackage', '\\usepackage{${}}'), c('\\includegraphics', '\\includegraphics[width=${\\linewidth}]{${}}', 'image'),
  c('\\caption', '\\caption{${}}'), c('\\newcommand', '\\newcommand{\\${name}}{${}}'), c('\\SI', '\\SI{${}}{${unit}}', 'siunitx'), c('\\qty', '\\qty{${}}{${unit}}', 'siunitx'), c('\\num', '\\num{${}}', 'siunitx'),
  ...'alpha beta gamma delta epsilon varepsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega infty nabla cdot times pm mp leq geq neq approx equiv sim propto rightarrow leftarrow Rightarrow Leftrightarrow mapsto in notin subset subseteq cup cap forall exists ldots cdots quad qquad centering noindent newpage clearpage tableofcontents maketitle hline toprule midrule bottomrule linewidth textwidth'
    .split(' ').map(n => ({ label: '\\' + n, type: 'constant' })),
];
const ENVS = {
  figure: '\\begin{figure}[${htbp}]\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{${file}}\n\t\\caption{${}}\n\t\\label{fig:${name}}\n\\end{figure}',
  table: '\\begin{table}[${htbp}]\n\t\\centering\n\t\\caption{${}}\n\t\\label{tab:${name}}\n\t\\begin{tabular}{${ll}}\n\t\t${}\n\t\\end{tabular}\n\\end{table}',
  itemize: '\\begin{itemize}\n\t\\item ${}\n\\end{itemize}', enumerate: '\\begin{enumerate}\n\t\\item ${}\n\\end{enumerate}',
  tabular: '\\begin{tabular}{${ll}}\n\t${}\n\\end{tabular}',
};
for (const e of 'equation equation* align align* gather cases pmatrix bmatrix abstract center quote verbatim theorem proof tikzpicture minipage description frame subequations split'.split(' '))
  ENVS[e] = `\\begin{${e}}\n\t\${}\n\\end{${e}}`;

function complete(project) {
  const texts = () => [...project().files].filter(([, d]) => typeof d === 'string');
  return ctx => {
    const line = ctx.state.doc.lineAt(ctx.pos), before = line.text.slice(0, ctx.pos - line.from);
    const arg = before.match(/\\([A-Za-z]+)\*?(?:\[[^\]]*\])*\{([^{}]*)$/);
    if (arg) {
      const [, cmd, typed] = arg, part = typed.split(',').pop().trimStart();
      const from = ctx.pos - part.length, validFor = /^[^,{}]*$/;
      if (/ref$/i.test(cmd)) {
        const seen = new Set(texts().flatMap(([p, d]) => /\.tex$/.test(p) ? [...d.matchAll(/\\label\{([^}]+)\}/g)].map(m => m[1]) : []));
        return { from, validFor, options: [...seen].map(label => ({ label, type: 'variable' })) };
      }
      if (/cite/i.test(cmd)) {
        const options = texts().flatMap(([p, d]) => /\.bib$/.test(p)
          ? [...d.matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g)].filter(m => !/^(comment|string|preamble)$/i.test(m[1]))
            .map(m => ({ label: m[2], type: 'text', detail: (m[3].match(/\btitle\s*=\s*[{"]+([^}"]{1,60})/i) || [])[1] }))
          : [...d.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)].map(m => ({ label: m[1], type: 'text' })));
        return { from, validFor, options };
      }
      if (cmd === 'begin') {
        // Replace the whole "\begin{...}" so the matching \end comes along.
        const start = ctx.pos - typed.length - 7, after = line.text[ctx.pos - line.from] === '}' ? 1 : 0;
        return { from, validFor, options: Object.entries(ENVS).map(([label, s]) => {
          const sn = snippetCompletion(s, { label, type: 'type' });
          return { ...sn, apply: (v, comp, _f, to) => sn.apply(v, comp, start, to + after) };
        }) };
      }
      if (cmd === 'end') {
        const open = [];
        for (const m of ctx.state.sliceDoc(0, start(ctx.pos, typed)).matchAll(/\\(begin|end)\{([^}]+)\}/g)) m[1] === 'begin' ? open.push(m[2]) : open.pop();
        return { from, validFor, options: open.reverse().slice(0, 1).map(label => ({ label, type: 'type' })) };
      }
      const want = { includegraphics: /\.(pdf|png|jpe?g)$/i, input: /\.tex$/, include: /\.tex$/, subfile: /\.tex$/, bibliography: /\.bib$/, addbibresource: /\.bib$/ }[cmd];
      if (want) return { from, validFor, options: [...project().files.keys()].filter(p => want.test(p)).map(p => ({ label: /^(input|include|bibliography)$/.test(cmd) ? p.replace(/\.\w+$/, '') : p, type: 'text' })) };
      if (cmd === 'usepackage' || cmd === 'RequirePackage') return { from, validFor, options: project().packages || [] };
      return null;
    }
    const word = ctx.matchBefore(/\\[A-Za-z]*$/);
    if (!word || (word.text === '\\' && !ctx.explicit && before.endsWith('\\\\'))) return null;
    const own = new Set(texts().flatMap(([p, d]) => /\.(tex|sty|cls)$/.test(p) ? [...d.matchAll(/\\(?:re)?newcommand\*?\{?(\\[A-Za-z]+)/g)].map(m => m[1]) : []));
    return { from: word.from, validFor: /^\\[A-Za-z]*$/, options: [...COMMANDS, ...[...own].map(label => ({ label, type: 'function', detail: 'yours' }))] };
  };
}
const start = (pos, typed) => pos - typed.length - 5;

const LEVEL = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
const heading = text => text.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\{(.*)/);
export function outline(text) {
  return text.split('\n').flatMap((l, i) => {
    const m = heading(l);
    return m ? [{ line: i + 1, level: LEVEL[m[1]], title: m[2].replace(/\}(?=[^}]*$).*/, '').replace(/\\[A-Za-z]+\s?|[{}$]/g, '') || 'Untitled' }] : [];
  });
}
const folding = foldService.of((state, from, to) => {
  const text = state.sliceDoc(from, to), doc = state.doc, n = doc.lineAt(from).number;
  const h = heading(text);
  if (h) {
    for (let i = n + 1; i <= doc.lines; i++) {
      const l = doc.line(i), m = heading(l.text);
      if ((m && LEVEL[m[1]] <= LEVEL[h[1]]) || /\\end\{document\}|\\bibliography\{|\\appendix/.test(l.text)) return i > n + 1 ? { from: to, to: l.from - 1 } : null;
    }
    return { from: to, to: doc.length };
  }
  const b = text.match(/^\s*\\begin\{([^}]+)\}/);
  if (b && b[1] !== 'document' && !text.includes(`\\end{${b[1]}}`)) {
    let depth = 1;
    for (let i = n + 1; i <= doc.lines; i++) {
      const l = doc.line(i);
      if (l.text.includes(`\\begin{${b[1]}}`)) depth++;
      if (l.text.includes(`\\end{${b[1]}}`) && --depth === 0) return { from: to, to: l.from - 1 };
    }
  }
  return null;
});

export class Editor {
  constructor(parent, { project, onChange, onCursor, isDark }) {
    this.wrap = new Compartment(); this.theme = new Compartment(); this.states = new Map();
    this.wrapOn = true; this.isDark = isDark;
    this.extensions = () => [
      lineNumbers(), foldGutter(), highlightActiveLineGutter(), highlightActiveLine(), highlightSpecialChars(), history(), drawSelection(), dropCursor(), rectangularSelection(),
      bracketMatching(), closeBrackets(), highlightSelectionMatches(), search({ top: true }), indentUnit.of('  '), EditorState.tabSize.of(2),
      latex, syntaxHighlighting(colors), folding, autocompletion({ override: [complete(project)], icons: false }),
      keymap.of([{ key: 'Mod-/', run: toggleComment }, ...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...defaultKeymap.filter(k => k.key !== 'Mod-Enter'), indentWithTab]),
      EditorView.contentAttributes.of({ 'aria-label': 'Source', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' }),
      this.wrap.of(this.wrapOn ? EditorView.lineWrapping : []), this.theme.of(EditorView.theme({}, { dark: this.isDark() })),
      EditorView.updateListener.of(u => {
        if (u.docChanged && !this.switching) onChange(this.path, u.state.doc.toString());
        if (u.docChanged || u.selectionSet) { const p = u.state.selection.main.head, l = u.state.doc.lineAt(p); onCursor(l.number, p - l.from + 1); }
      }),
    ];
    this.view = new EditorView({ parent });
  }
  open(path, text) {
    if (this.path === path) return;
    if (this.path) this.states.set(this.path, [this.view.state, this.view.scrollDOM.scrollTop]);
    this.path = path;
    const [state, top] = this.states.get(path) || [];
    this.switching = true;
    this.view.setState(state && state.doc.toString() === text ? state : EditorState.create({ doc: text, extensions: this.extensions() }));
    this.restyle();
    this.switching = false;
    requestAnimationFrame(() => { this.view.scrollDOM.scrollTop = top || 0; });
    const p = this.view.state.selection.main.head, l = this.view.state.doc.lineAt(p);
    return [l.number, p - l.from + 1];
  }
  forget(path) { this.states.delete(path); if (this.path === path) this.path = null; }
  reset() { this.states.clear(); this.path = null; }
  restyle() { this.view.dispatch({ effects: [this.wrap.reconfigure(this.wrapOn ? EditorView.lineWrapping : []), this.theme.reconfigure(EditorView.theme({}, { dark: this.isDark() }))] }); }
  goto(line, length = 0, col = 0) {
    const l = this.view.state.doc.line(Math.max(1, Math.min(line, this.view.state.doc.lines)));
    this.view.dispatch({ selection: { anchor: l.from + Math.min(col, l.length), head: l.from + Math.min(col + length, l.length) }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
    this.view.focus();
  }
  get line() { return this.view.state.doc.lineAt(this.view.state.selection.main.head).number; }
  insert(before, after = '') {
    const { from, to } = this.view.state.selection.main, picked = this.view.state.sliceDoc(from, to);
    this.view.dispatch({ changes: { from, to, insert: before + picked + after }, selection: { anchor: from + before.length, head: from + before.length + picked.length } });
    this.view.focus();
  }
  problems(list) {
    const doc = this.view.state.doc;
    this.view.dispatch(setDiagnostics(this.view.state, list.filter(p => p.line && p.line <= doc.lines && p.level !== 'info').map(p => {
      const l = doc.line(p.line), lead = l.text.length - l.text.trimStart().length;
      return { from: l.from + lead, to: Math.max(l.to, l.from + lead), severity: p.level, message: p.message + (p.hint ? '\n' + p.hint : '') };
    })));
  }
}
