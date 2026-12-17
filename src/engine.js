// Starts the compile worker and restarts it if TeX crashes or runs away.
import TexWorker from './tex.worker.js?worker';

export class Engine {
  constructor(on) { this.on = on; this.state = 'off'; this.start(); }
  start() {
    this.state = 'loading';
    this.ready = new Promise((ok, no) => { this.ok = ok; this.no = no; });
    this.ready.catch(() => {});
    this.worker = new TexWorker();
    this.worker.onmessage = ({ data }) => this.receive(data);
    this.worker.onerror = e => this.receive({ type: 'fatal', message: e.message || 'The LaTeX engine stopped unexpectedly.' });
    this.worker.postMessage({ type: 'init', base: new URL('texlive/', document.baseURI).href });
  }
  receive(d) {
    if (d.type === 'ready') { this.state = 'ready'; this.ok(); this.on('ready', d); }
    else if (d.type === 'result') { this.settle()?.ok(d); }
    else if (d.type === 'fatal') {
      const err = new Error(d.message);
      if (this.state === 'loading') { this.state = 'failed'; this.no(err); this.on('failed', d); }
      const job = this.settle();
      if (job) { job.no(err); this.restart(); }
    } else this.on(d.type, d);
  }
  settle() { const j = this.job; this.job = null; clearTimeout(this.timer); return j; }
  restart() { this.worker.terminate(); this.start(); }
  stop() { const j = this.settle(); if (j) { j.no(new Error('Stopped.')); this.restart(); } }
  async compile(job) {
    if (this.state === 'failed') this.restart();
    await this.ready;
    return new Promise((ok, no) => {
      this.job = { ok, no };
      this.timer = setTimeout(() => { const j = this.settle(); if (j) { j.no(new Error('Stopped after 5 minutes. The document may contain an endless loop.')); this.restart(); } }, 300000);
      this.worker.postMessage({ type: 'compile', ...job });
    });
  }
}
