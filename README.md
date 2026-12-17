# TeX Bench

A LaTeX editor that runs entirely in your browser. Files, tabs, a command
palette and a problems list on one side; the PDF on the other. There is no
server: pdfLaTeX, BibTeX and Biber (TeX Live 2026) run on your own device, so
GitHub Pages can host it for free and it keeps working offline.

## Hosting

Every push to `main` builds the site and publishes it to GitHub Pages. This needs
**Settings > Pages > Source** set to **GitHub Actions** once. The TeX files are
built by the workflow, so they never go into the repository.

On an iPad, open the site and use **Share > Add to Home Screen**.

## Syncing with a private repository

Keep your writing in its own private repository, separate from this one.

1. Open the GitHub panel in the sidebar and follow the link to create a
   fine-grained access token. Choose **Only select repositories**, and pick the
   ones you write in.
2. Paste the token into the panel.
3. Choose **Open a project from GitHub**, or **Sync this project** to send one up.

How it behaves:

- Opening a project, or coming back to the app, brings in new changes from GitHub.
  Nothing is sent until you press **Sync** (Cmd+Shift+S).
- Edits to different lines of the same file are merged. If the same lines changed
  in both places, you choose which version to keep, or keep both.
- It uses the repository's default branch and can be limited to one folder.
- Hidden files, LaTeX build files (`.aux`, `.log` and so on) and files over
  25 MB are left alone on GitHub.

The token is stored in your browser. Every site at `mdstark.github.io` shares
that storage, so limit the token to your writing repositories. You can revoke it
at any time in GitHub's settings.

## Your files

- Projects are stored in the browser until you sync them, and clearing website
  data deletes them. Safari can also clear data for sites you haven't opened in a
  while; adding the app to the Home Screen avoids that.
- To bring in an Overleaf project, download its source as a .zip there, then use
  **project menu > Import .zip**.

## Keys

| Keys (Ctrl instead of Cmd on Windows) | Action |
|---|---|
| Cmd+S or Cmd+Enter | Compile |
| Cmd+Shift+S | Sync with GitHub |
| Cmd+P | Go to file |
| Cmd+Shift+P | Command palette |
| Cmd+Shift+J | Show the current line in the PDF |
| Double-click or double-tap the PDF | Go to that line in the source |
| Cmd+B, Cmd+J | Toggle sidebar, problems |
| Cmd+Shift+F, Cmd+F | Search project, search file |
| Cmd+/ | Comment lines |

## Adding LaTeX packages

About 20,000 TeX Live files are built in, including TikZ, pgfplots, siunitx,
biblatex and beamer. `packages.txt` lists extra ones that the build fetches from
CTAN. Add a name, push, and the site rebuilds. If a package can't be fetched,
the build continues and the Actions log shows a warning. You can also upload any
`.sty`, `.cls` or `.bst` file straight into a project.

## Limits

- pdfLaTeX only. XeLaTeX and LuaLaTeX documents (anything using `fontspec`) won't compile.
- No shell escape, so `minted` and automatic EPS conversion don't work. Use
  `listings`, and convert EPS figures to PDF.
- No live collaboration. Version history is whatever you sync to GitHub.

## Working on it

```sh
npm install
npm run texlive   # once: downloads about 600 MB and builds public/texlive
npm run dev
```

| File | What it does |
|---|---|
| `src/main.js` | Interface, files, commands |
| `src/editor.js` | CodeMirror setup, completion, folding |
| `src/tex.worker.js` | Runs TeX and fetches packages on demand |
| `src/log.js`, `src/synctex.js` | Problems list, source-to-PDF links |
| `src/github.js` | GitHub sync and merging |
| `src/pdf.js` | PDF preview |
| `src/store.js` | Saving, zip import and export |
| `scripts/build-texlive.mjs` | Splits TeX Live into small downloads |

## License

AGPL-3.0, because the TeX engine is
[texlyre-busytex](https://github.com/TeXlyre/texlyre-busytex) by Fares Abawi,
built on [BusyTeX](https://github.com/busytex/busytex). Keeping the repository
public satisfies it. LaTeX packages keep their own licenses.
