// Scrolling PDF preview. Only pages near the viewport keep a canvas, to stay light on tablets.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export class PdfView {
  constructor(root, { onSource, onPage }) {
    Object.assign(this, { root, onSource, onPage, pages: [], zoom: 1, fit: true });
    this.seen = new IntersectionObserver(es => es.forEach(e => {
      const p = this.pages[e.target.dataset.n - 1];
      if (!p || p.el !== e.target) return;
      p.near = e.isIntersecting;
      if (p.near) this.draw(p); else { p.task?.cancel(); p.el.querySelector('canvas')?.remove(); p.drawn = 0; }
    }), { root, rootMargin: '600px 0px' });
    root.addEventListener('scroll', () => this.report(), { passive: true });
    root.addEventListener('dblclick', e => this.clicked(e));
    root.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); this.setZoom(this.zoom * Math.exp(-e.deltaY / 200), e); } }, { passive: false });
    let from;
    root.addEventListener('gesturestart', e => { e.preventDefault(); from = this.zoom; });
    root.addEventListener('gesturechange', e => { e.preventDefault(); this.setZoom(from * e.scale, e); });
    new ResizeObserver(() => { if (this.fit && this.pages.length) this.fitWidth(); }).observe(root);
  }
  async show(bytes) {
    const old = this.loading, loading = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const doc = await loading.promise;
    const sizes = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
      const page = await doc.getPage(i + 1), v = page.getViewport({ scale: 1 });
      return { page, w: v.width, h: v.height };
    }));
    this.loading = loading;
    const keep = this.pages;
    this.pages = sizes.map((s, i) => {
      const el = keep[i]?.el || Object.assign(document.createElement('div'), { className: 'page' });
      el.dataset.n = i + 1;
      if (!keep[i]) { this.root.append(el); this.seen.observe(el); }
      return { ...s, el, n: i + 1, near: keep[i]?.near, drawn: 0 };
    });
    keep.slice(sizes.length).forEach(p => { this.seen.unobserve(p.el); p.el.remove(); });
    if (this.fit) this.fitWidth(); else this.layout();
    old?.destroy();
    this.report();
  }
  clear() { this.pages.forEach(p => { this.seen.unobserve(p.el); p.el.remove(); }); this.pages = []; this.loading?.destroy(); this.loading = null; this.report(); }
  fitWidth() {
    const room = this.root.clientWidth - 24;
    if (room < 50 || !this.pages.length) return;
    this.fit = true; this.zoom = room / Math.max(...this.pages.map(p => p.w));
    this.layout();
  }
  setZoom(z, e) {
    this.fit = false;
    z = Math.min(6, Math.max(0.25, z));
    const box = this.root.getBoundingClientRect(), k = z / this.zoom;
    const px = e ? e.clientX - box.left : box.width / 2, py = e ? e.clientY - box.top : box.height / 2;
    const x = (this.root.scrollLeft + px) * k - px, y = (this.root.scrollTop + py) * k - py;
    this.zoom = z; this.layout();
    this.root.scrollTo(x, y);
  }
  layout() {
    for (const p of this.pages) { p.el.style.width = p.w * this.zoom + 'px'; p.el.style.height = p.h * this.zoom + 'px'; }
    clearTimeout(this.redraw);
    this.redraw = setTimeout(() => this.pages.forEach(p => p.near && this.draw(p)), 60);
  }
  async draw(p) {
    if (p.drawn === this.zoom) return;
    p.task?.cancel();
    p.drawn = this.zoom;
    // Safari refuses canvases above about 16 million pixels.
    const scale = Math.min(this.zoom * Math.min(devicePixelRatio || 1, 2), Math.sqrt(15e6 / (p.w * p.h)));
    const v = p.page.getViewport({ scale }), canvas = document.createElement('canvas');
    canvas.width = Math.floor(v.width); canvas.height = Math.floor(v.height);
    p.task = p.page.render({ canvas, viewport: v });
    try { await p.task.promise; } catch { return; }
    if (this.pages[p.n - 1] !== p || !p.near) return;
    p.el.querySelector('canvas')?.remove();
    p.el.prepend(canvas);
  }
  report() {
    const mid = this.root.scrollTop + this.root.clientHeight / 2;
    let n = 0;
    for (const p of this.pages) if (p.el.offsetTop <= mid) n = p.n;
    this.onPage(n, this.pages.length);
  }
  clicked(e) {
    const el = e.target.closest('.page');
    if (!el) return;
    const b = el.getBoundingClientRect();
    this.onSource(+el.dataset.n, (e.clientX - b.left) / this.zoom, (e.clientY - b.top) / this.zoom);
  }
  reveal({ page, x, y, w, h }) {
    const p = this.pages[page - 1];
    if (!p) return;
    const z = this.zoom, mark = Object.assign(document.createElement('div'), { className: 'mark' });
    mark.style.cssText = `left:${(x - 3) * z}px;top:${(y - 2) * z}px;width:${(w + 6) * z}px;height:${(h + 4) * z}px`;
    p.el.append(mark);
    this.root.scrollTo({ top: p.el.offsetTop + y * z - this.root.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    setTimeout(() => mark.remove(), 1800);
  }
}
