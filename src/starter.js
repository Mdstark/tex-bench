export const starter = () => new Map([
  ['main.tex', String.raw`\documentclass[11pt]{article}
\usepackage[T1]{fontenc}
\usepackage{lmodern, microtype, amsmath, siunitx, booktabs, pgfplots}
\usepackage[margin=1in]{geometry}
\usepackage[skip=6pt]{caption}
\usepackage[round]{natbib}
\usepackage[hidelinks]{hyperref}
\usepackage{cleveref}
\pgfplotsset{compat=1.18}

\title{A short test document}
\author{}
\date{\today}

\begin{document}
\maketitle

\section{Try it}
Change some text and press Cmd+S or Ctrl+S to compile. Double-click or
double-tap the PDF to jump to that line here. Type a backslash to see suggestions.

\input{sections/example}

\section{A citation}
\citet{knuth1984} treats a program as something written for people to read.

\bibliographystyle{plainnat}
\bibliography{references}
\end{document}
`],
  ['sections/example.tex', String.raw`\section{Math, a table and a plot}
\Cref{eq:decay} gives exponential decay with time constant $\tau$:
\begin{equation}
  y(t) = y_0 \, e^{-t/\tau}
  \label{eq:decay}
\end{equation}

\begin{table}[ht]
  \centering
  \caption{\Cref{eq:decay} with $y_0 = 1$ and $\tau = \SI{2}{\hour}$.}
  \label{tab:decay}
  \begin{tabular}{S[table-format=1.0] S[table-format=1.2]}
    \toprule
    {Time (\si{\hour})} & {$y$} \\
    \midrule
    0 & 1.00 \\
    2 & 0.37 \\
    4 & 0.14 \\
    \bottomrule
  \end{tabular}
\end{table}

\begin{figure}[ht]
  \centering
  \begin{tikzpicture}
    \begin{axis}[width=9cm, height=5.5cm, xlabel={Time (h)}, ylabel={$y$},
                 domain=0:8, samples=60, ymin=0, axis lines=left]
      \addplot[thick] {exp(-x/2)};
    \end{axis}
  \end{tikzpicture}
  \caption{The same curve, drawn with pgfplots.}
  \label{fig:decay}
\end{figure}
`],
  ['references.bib', String.raw`@article{knuth1984,
  author  = {Donald E. Knuth},
  title   = {Literate Programming},
  journal = {The Computer Journal},
  year    = {1984},
  volume  = {27},
  number  = {2},
  pages   = {97--111},
  doi     = {10.1093/comjnl/27.2.97}
}
`],
]);
export const blank = () => new Map([['main.tex', '\\documentclass{article}\n\n\\begin{document}\n\n\n\n\\end{document}\n']]);
