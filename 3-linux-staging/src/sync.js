// مزامن الإجراءات: يكرر ما تفعله في متصفح "رئيسي" على متصفحات "تابعة" (نقر، كتابة، تمرير، تنقل، ألسنة)
// Action Synchronizer: mirrors trusted user input from a master profile to follower profiles.
const { EventEmitter } = require('events');

const CAPTURE = `(() => {
  if (window.__mlSyncInstalled || !window.__mlSync) return;
  window.__mlSyncInstalled = true;
  const send = (e) => { try { window.__mlSync(e); } catch (x) {} };
  const sel = (el) => {
    if (!el || el.nodeType !== 1) return null;
    if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id)) return '#' + el.id;
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id)) { parts.unshift('#' + el.id); break; }
      let i = 1, s = el;
      while ((s = s.previousElementSibling)) if (s.tagName === el.tagName) i++;
      parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
      el = el.parentElement;
    }
    return parts.join(' > ');
  };
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const t = e.target, r = t.getBoundingClientRect ? t.getBoundingClientRect() : { left: 0, top: 0, width: 1, height: 1 };
    send({ type: 'click', x: e.clientX / innerWidth, y: e.clientY / innerHeight, sel: sel(t), ox: r.width ? (e.clientX - r.left) / r.width : 0.5, oy: r.height ? (e.clientY - r.top) / r.height : 0.5, button: e.button });
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.metaKey && 'Meta', e.shiftKey && e.key.length > 1 && 'Shift'].filter(Boolean);
    send({ type: 'key', key: [...mods, e.key].join('+') });
  }, true);
  let st = null;
  addEventListener('scroll', () => {
    clearTimeout(st);
    st = setTimeout(() => {
      const h = Math.max(1, document.documentElement.scrollHeight - innerHeight), w = Math.max(1, document.documentElement.scrollWidth - innerWidth);
      send({ type: 'scroll', x: scrollX / w, y: scrollY / h });
    }, 120);
  }, true);
})();`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Synchronizer extends EventEmitter {
  constructor(launcher, store) {
    super();
    this.launcher = launcher;
    this.store = store;
    this.state = 'idle'; // idle | running | paused
    this.log = [];
    this.followers = new Map(); // id -> { enabled, chain, errors, consecutive, status }
    this.gen = 0; // يزداد عند كل إيقاف: الأحداث القديمة في الطوابير تُلغى
  }

  status() {
    return {
      state: this.state, masterId: this.masterId || null, options: this.options || null,
      followers: [...this.followers.entries()].map(([id, f]) => ({ id, enabled: f.enabled, status: f.status, errors: f.errors, processed: f.processed })),
      log: this.log.slice(-200)
    };
  }

  _log(level, msg, extra = {}) {
    const e = { at: Date.now(), level, msg, ...extra };
    this.log.push(e);
    if (this.log.length > 1000) this.log.shift();
    this.emit('log', e);
    this.emit('status', this.status());
  }

  async start({ masterId, followerIds, options = {} }) {
    if (this.state !== 'idle') throw new Error('ERR_SYNC_ACTIVE');
    if (!masterId || !followerIds || !followerIds.length) throw new Error('ERR_SYNC_SELECT');
    if (followerIds.includes(masterId)) throw new Error('ERR_SYNC_MASTER_FOLLOWER');
    const master = this.launcher.context(masterId);
    if (!master) throw new Error('ERR_SYNC_NOT_RUNNING');
    for (const id of followerIds) if (!this.launcher.context(id)) throw new Error('ERR_SYNC_NOT_RUNNING');

    this.options = { mouse: true, keyboard: true, scroll: true, navigation: true, tabs: true, ...options };
    this.masterId = masterId;
    this.followers = new Map(followerIds.map((id) => [id, { enabled: true, chain: Promise.resolve(), errors: 0, consecutive: 0, status: 'ok', processed: 0 }]));
    this.state = 'running';

    if (!master.__mlSyncBound) {
      await master.exposeBinding('__mlSync', (src, ev) => this._fromMaster(src.page, ev));
      await master.addInitScript(CAPTURE);
      master.__mlSyncBound = true;
    }
    for (const p of master.pages()) await p.evaluate(CAPTURE).catch(() => {});

    // التنقل والألسنة
    this._onFrameNav = (frame) => { if (frame === frame.page().mainFrame()) this._fromMaster(frame.page(), { type: 'nav', url: frame.url() }); };
    this._onPage = (page) => {
      page.on('framenavigated', this._onFrameNav);
      page.on('close', () => this._fromMaster(page, { type: 'tab-close' }, true));
      this._fromMaster(page, { type: 'tab-open' }, true);
    };
    for (const p of master.pages()) { p.on('framenavigated', this._onFrameNav); p.on('close', () => this._fromMaster(p, { type: 'tab-close' }, true)); }
    master.on('page', this._onPage);
    this._master = master;
    this._pageIndex = new Map(master.pages().map((p, i) => [p, i]));
    this._log('info', 'SYNC_STARTED', { master: masterId, followers: followerIds.length });
    return this.status();
  }

  _idx(page) {
    if (!this._pageIndex.has(page)) this._pageIndex.set(page, this._master.pages().indexOf(page));
    return this._pageIndex.get(page);
  }

  _fromMaster(page, ev, isTab = false) {
    if (this.state !== 'running') return;
    const o = this.options;
    if ((ev.type === 'click' && !o.mouse) || (ev.type === 'key' && !o.keyboard) || (ev.type === 'scroll' && !o.scroll) || (ev.type === 'nav' && !o.navigation) || (isTab && !o.tabs)) return;
    const idx = this._idx(page);
    const gen = this.gen;
    for (const [id, f] of this.followers) {
      if (!f.enabled || f.status === 'error') continue;
      // طابور لكل تابع: الأحداث تُنفّذ بالترتيب حتى لو كان أبطأ
      f.chain = f.chain.then(() => this._apply(id, f, idx, ev, gen)).catch(() => {});
    }
  }

  async _followerPage(id, idx) {
    const ctx = this.launcher.context(id);
    if (!ctx) throw new Error('ERR_SYNC_NOT_RUNNING');
    const pages = ctx.pages();
    return pages[Math.min(idx, pages.length - 1)] || (await ctx.newPage());
  }

  async _apply(id, f, idx, ev, gen) {
    while (this.state === 'paused' && gen === this.gen) await sleep(100); // الإيقاف المؤقت يجمّد الطابور
    if (gen !== this.gen || this.state === 'idle') return;
    try {
      const ctx = this.launcher.context(id);
      if (!ctx) throw new Error('ERR_SYNC_NOT_RUNNING');
      if (ev.type === 'tab-open') { if (ctx.pages().length <= idx) await ctx.newPage(); }
      else if (ev.type === 'tab-close') { const p = ctx.pages()[idx]; if (p && ctx.pages().length > 1) await p.close(); }
      else {
        const page = await this._followerPage(id, idx);
        if (ev.type === 'click') {
          let done = false;
          if (ev.sel) {
            const loc = page.locator(ev.sel).first();
            if (await loc.count().catch(() => 0)) {
              const box = await loc.boundingBox().catch(() => null);
              if (box) { await page.mouse.click(box.x + box.width * ev.ox, box.y + box.height * ev.oy, { button: ['left', 'middle', 'right'][ev.button] || 'left' }); done = true; }
            }
          }
          if (!done) {
            const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
            await page.mouse.click(ev.x * w, ev.y * h);
          }
        } else if (ev.type === 'key') {
          await page.keyboard.press(ev.key, { delay: 5 });
        } else if (ev.type === 'scroll') {
          await page.evaluate(([x, y]) => scrollTo(x * Math.max(0, document.documentElement.scrollWidth - innerWidth), y * Math.max(0, document.documentElement.scrollHeight - innerHeight)), [ev.x, ev.y]);
        } else if (ev.type === 'nav') {
          // انتظار قصير: إن كانت النقرة المكررة قد نقلت التابع بالفعل فلا داعي للتنقل
          await sleep(700);
          if (page.url() !== ev.url && /^https?:|^about:blank/.test(ev.url)) await page.goto(ev.url, { timeout: 30000 }).catch(() => {});
        }
      }
      f.processed++;
      f.consecutive = 0;
      if (f.status !== 'ok') { f.status = 'ok'; this.emit('status', this.status()); }
    } catch (e) {
      f.errors++;
      f.consecutive++;
      this._log('error', 'SYNC_ACTION_FAILED', { follower: id, event: ev.type, error: e.message.split('\n')[0] });
      if (f.consecutive >= 5) { f.status = 'error'; this._log('error', 'SYNC_FOLLOWER_DISABLED', { follower: id }); }
    }
  }

  setFollower(id, enabled) {
    const f = this.followers.get(id);
    if (!f) throw new Error('ERR_NOT_FOUND');
    f.enabled = !!enabled;
    if (enabled) { f.status = 'ok'; f.consecutive = 0; }
    this._log('info', enabled ? 'SYNC_FOLLOWER_ON' : 'SYNC_FOLLOWER_OFF', { follower: id });
  }

  pause() { if (this.state === 'running') { this.state = 'paused'; this._log('info', 'SYNC_PAUSED'); } return this.status(); }
  resume() { if (this.state === 'paused') { this.state = 'running'; this._log('info', 'SYNC_RESUMED'); } return this.status(); }

  async idle() { await Promise.all([...this.followers.values()].map((f) => f.chain)); }

  stop(emergency = false) {
    if (this.state === 'idle') return this.status();
    this.state = 'idle';
    this.gen++;
    if (this._master) {
      this._master.off('page', this._onPage);
      for (const p of this._master.pages()) p.off('framenavigated', this._onFrameNav);
    }
    this._log(emergency ? 'warn' : 'info', emergency ? 'SYNC_EMERGENCY_STOP' : 'SYNC_STOPPED');
    this.store.log('sync.stop', this.masterId, { emergency });
    return this.status();
  }
}

module.exports = { Synchronizer };
