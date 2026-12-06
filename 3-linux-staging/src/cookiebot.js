// روبوت الكوكيز: يتصفح قائمة مواقع داخل بروفايل لجمع الكوكيز وسجل تصفح طبيعي، مع حدود أمان صارمة
// Cookie Bot: browses a site list inside profiles to build up cookies/history, with strict safety limits.
const { EventEmitter } = require('events');
const crypto = require('crypto');

const CONSENT_RE = /^(accept( all)?( cookies)?|allow( all)?( cookies)?|agree|i agree|i accept|got it|ok(ay)?|yes,? i agree|accepter( tout)?|tout accepter|j'accepte|alle akzeptieren|akzeptieren|zustimmen|aceptar( todo)?|accetta( tutto)?|aceitar( todos)?|موافق|قبول( الكل)?|أوافق)$/i;
// روابط لا يجب أبداً النقر عليها
const DANGER_RE = /(log ?out|sign ?out|delete|remove|unsubscribe|subscribe|checkout|cart|basket|buy|order|pay|purchase|download|install|register|sign ?up|account|settings|password|admin)/i;
const BAD_EXT = /\.(pdf|zip|rar|7z|exe|msi|dmg|apk|iso|mp4|mp3|avi|mov|docx?|xlsx?|pptx?)(\?|$)/i;

const LIMITS = { maxSites: 100, maxPagesPerSite: 20, maxNavigationsPerRun: 500, minDelayMs: 1500, maxDurationPerSiteSec: 600, maxConcurrency: 5 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);

class CookieBot extends EventEmitter {
  constructor(launcher, store) {
    super();
    this.launcher = launcher;
    this.store = store;
    this.runs = new Map();
  }

  list() { return [...this.runs.values()].map((r) => this._public(r)).sort((a, b) => b.startedAt - a.startedAt); }
  get(id) { const r = this.runs.get(id); if (!r) throw new Error('ERR_NOT_FOUND'); return this._public(r, true); }
  _public(r, full = false) {
    const o = { id: r.id, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt, config: r.config, navigations: r.navigations, profiles: Object.values(r.profiles).map((p) => ({ ...p, log: undefined, history: full ? p.history : undefined, logCount: p.log.length })) };
    if (full) o.log = Object.values(r.profiles).flatMap((p) => p.log).sort((a, b) => a.at - b.at).slice(-500);
    return o;
  }

  validate(cfg) {
    const urls = [...new Set((cfg.urls || []).map((u) => String(u).trim()).filter(Boolean).filter((u) => !/^[a-z][\w+.-]*:\/\//i.test(u) || /^https?:\/\//i.test(u)).map((u) => (/^https?:\/\//i.test(u) ? u : 'https://' + u)))]
      .filter((u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } });
    if (!urls.length) throw new Error('ERR_BOT_NO_URLS');
    if (!cfg.profileIds || !cfg.profileIds.length) throw new Error('ERR_BOT_NO_PROFILES');
    return {
      profileIds: cfg.profileIds,
      urls: urls.slice(0, LIMITS.maxSites),
      secondsPerSite: Math.min(Math.max(Number(cfg.secondsPerSite) || 20, 3), LIMITS.maxDurationPerSiteSec),
      pagesPerSite: Math.min(Math.max(Number(cfg.pagesPerSite) || 2, 1), LIMITS.maxPagesPerSite),
      scroll: cfg.scroll !== false,
      blockImages: !!cfg.blockImages,
      acceptConsent: cfg.acceptConsent !== false,
      shuffle: !!cfg.shuffle,
      headless: !!cfg.headless,
      closeAfter: cfg.closeAfter !== false,
      concurrency: Math.min(Math.max(Number(cfg.concurrency) || 1, 1), LIMITS.maxConcurrency),
      minDelayMs: Math.max(Number(cfg.minDelayMs) || LIMITS.minDelayMs, LIMITS.minDelayMs)
    };
  }

  start(input) {
    const config = this.validate(input);
    const id = crypto.randomUUID();
    const run = { id, status: 'running', startedAt: Date.now(), endedAt: null, config, navigations: 0, stop: false, profiles: {} };
    for (const pid of config.profileIds) {
      const p = this.store.must(pid);
      run.profiles[pid] = { id: pid, name: p.name, status: 'queued', visited: 0, sitesDone: 0, cookiesBefore: null, cookiesAfter: null, consentClicks: 0, errors: 0, history: [], log: [] };
    }
    this.runs.set(id, run);
    this.store.log('cookiebot.start', null, { run: id, profiles: config.profileIds.length, sites: config.urls.length });
    this._run(run).catch((e) => { run.status = 'error'; run.error = e.message; });
    return this._public(run);
  }

  stop(id) {
    const r = this.runs.get(id);
    if (!r) throw new Error('ERR_NOT_FOUND');
    r.stop = true;
    if (r.status === 'running') r.status = 'stopping';
    return this._public(r);
  }

  _plog(run, pr, level, msg, extra = {}) {
    const e = { at: Date.now(), profileId: pr.id, level, msg, ...extra };
    pr.log.push(e);
    if (pr.log.length > 2000) pr.log.shift();
    this.emit('update', this._public(run));
  }

  async _run(run) {
    const queue = [...run.config.profileIds];
    const worker = async () => { while (queue.length && !run.stop) await this._profile(run, run.profiles[queue.shift()]); };
    await Promise.all(Array.from({ length: run.config.concurrency }, worker));
    for (const pr of Object.values(run.profiles)) if (pr.status === 'queued') pr.status = 'skipped';
    run.status = run.stop ? 'stopped' : Object.values(run.profiles).some((p) => p.status === 'error') ? 'done-with-errors' : 'done';
    run.endedAt = Date.now();
    this.store.log('cookiebot.end', null, { run: run.id, status: run.status, navigations: run.navigations });
    this.emit('update', this._public(run));
    this.emit('done', this._public(run));
  }

  async _profile(run, pr) {
    const cfg = run.config;
    pr.status = 'running';
    let launchedHere = false, page;
    try {
      if (!this.launcher.isRunning(pr.id)) { await this.launcher.launch(pr.id, { headless: cfg.headless, startUrl: 'about:blank', actor: 'cookiebot' }); launchedHere = true; }
      const ctx = this.launcher.context(pr.id);
      pr.cookiesBefore = (await ctx.cookies()).length;
      page = await ctx.newPage();
      if (cfg.blockImages) await page.route('**/*', (r) => (['image', 'media', 'font'].includes(r.request().resourceType()) ? r.abort() : r.continue()));
      // لا نسمح بفتح نوافذ منبثقة أو تنزيلات
      page.on('popup', (p) => p.close().catch(() => {}));
      page.on('download', (d) => d.cancel().catch(() => {}));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      const urls = cfg.shuffle ? [...cfg.urls].sort(() => Math.random() - 0.5) : cfg.urls;
      for (const url of urls) {
        if (run.stop) break;
        await this._site(run, pr, page, url);
        pr.sitesDone++;
      }
      pr.cookiesAfter = (await ctx.cookies()).length;
      pr.status = run.stop ? 'stopped' : 'done';
      this._plog(run, pr, 'info', 'BOT_PROFILE_DONE', { cookies: pr.cookiesAfter });
    } catch (e) {
      pr.status = 'error'; pr.errors++;
      this._plog(run, pr, 'error', 'BOT_PROFILE_ERROR', { error: e.message.split('\n')[0] });
    } finally {
      if (page) await page.close().catch(() => {});
      if (launchedHere && run.config.closeAfter) await this.launcher.stop(pr.id).catch(() => {});
    }
  }

  async _nav(run, pr, page, url) {
    if (run.navigations >= LIMITS.maxNavigationsPerRun) { run.stop = true; this._plog(run, pr, 'warn', 'BOT_NAV_LIMIT'); return false; }
    run.navigations++;
    const t0 = Date.now();
    const res = await page.goto(url, { timeout: 30000, waitUntil: 'domcontentloaded' });
    pr.visited++;
    pr.history.push({ at: Date.now(), url: page.url(), title: await page.title().catch(() => ''), status: res ? res.status() : null, ms: Date.now() - t0 });
    this._plog(run, pr, 'info', 'BOT_VISIT', { url: page.url(), status: res ? res.status() : null });
    return true;
  }

  async _site(run, pr, page, url) {
    const cfg = run.config;
    const deadline = Date.now() + cfg.secondsPerSite * 1000;
    let host;
    try { host = new URL(url).host; } catch { return; }
    try {
      if (!(await this._nav(run, pr, page, url))) return;
      for (let n = 0; n < cfg.pagesPerSite && !run.stop; n++) {
        if (cfg.acceptConsent) await this._consent(run, pr, page);
        const dwell = Math.max(cfg.minDelayMs, (deadline - Date.now()) / Math.max(1, cfg.pagesPerSite - n));
        if (cfg.scroll) await this._scroll(page, Math.min(dwell, 15000), () => run.stop);
        else await sleep(Math.min(dwell, 15000));
        if (n === cfg.pagesPerSite - 1 || Date.now() > deadline || run.stop) break;
        const next = await this._pickLink(page, host);
        if (!next) break;
        await sleep(rnd(cfg.minDelayMs, cfg.minDelayMs * 1.5));
        if (!(await this._nav(run, pr, page, next))) break;
      }
    } catch (e) {
      pr.errors++;
      this._plog(run, pr, 'warn', 'BOT_SITE_ERROR', { url, error: e.message.split('\n')[0] });
    }
  }

  async _consent(run, pr, page) {
    for (const frame of page.frames()) {
      try {
        const handle = await frame.evaluateHandle((reSrc) => {
          const re = new RegExp(reSrc, 'i');
          const els = [...document.querySelectorAll('button, [role=button], a, input[type=button], input[type=submit]')];
          return els.find((el) => {
            const txt = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ');
            if (!txt || txt.length > 40 || !re.test(txt)) return false;
            const form = el.closest('form');
            if (form && form.querySelector('input[type=password], input[type=email], input[type=tel]')) return false; // لا نرسل نماذج حساسة
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          }) || null;
        }, CONSENT_RE.source);
        const el = handle.asElement();
        if (el) {
          await el.click({ timeout: 3000 });
          pr.consentClicks++;
          this._plog(run, pr, 'info', 'BOT_CONSENT', { url: page.url() });
          return true;
        }
      } catch {}
    }
    return false;
  }

  async _scroll(page, ms, stopped) {
    const end = Date.now() + ms;
    while (Date.now() < end && !stopped()) {
      await page.mouse.wheel(0, rnd(150, 600)).catch(() => {});
      await sleep(rnd(400, 1200));
      if (Math.random() < 0.15) await page.mouse.wheel(0, -rnd(100, 300)).catch(() => {});
    }
  }

  async _pickLink(page, host) {
    const links = await page.$$eval('a[href]', (as) => as.map((a) => ({ href: a.href, text: (a.innerText || '').trim().slice(0, 60), target: a.target }))).catch(() => []);
    const ok = links.filter((l) => {
      try {
        const u = new URL(l.href);
        return ['http:', 'https:'].includes(u.protocol) && u.host === host && !BAD_EXT.test(u.pathname) && !DANGER_RE.test(l.text + ' ' + u.pathname) && u.href.split('#')[0] !== page.url().split('#')[0];
      } catch { return false; }
    });
    return ok.length ? ok[Math.floor(Math.random() * ok.length)].href : null;
  }
}

module.exports = { CookieBot, LIMITS, CONSENT_RE, DANGER_RE };
