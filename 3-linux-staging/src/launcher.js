// مشغّل البروفايلات (الإصدار 2)
// Profile launcher v2: engine selection, proxy bridge, auto timezone/language/geo from proxy IP,
// extensions, bookmarks, image blocking, session restore, CDP endpoint, crash detection, metering.
const fs = require('fs');
const path = require('path');
const playwright = require('playwright');
const { buildInjection } = require('./inject');
const { buildUserAgent, buildUAMetadata, isSafari } = require('./fingerprint');
const { ProxyBridge, fromServer, checkProxy, langsForCountry } = require('./proxy');
const { writeChromeBookmarks } = require('./bookmarks');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Launcher {
  constructor({ store, engines, extensions, onStatus = () => {}, onEvent = () => {}, browserTypes = playwright }) {
    this.bt = browserTypes; // { chromium, webkit } — قابل للاستبدال في الاختبارات
    this.store = store;
    this.engines = engines;
    this.extensions = extensions;
    this.onStatus = onStatus;
    this.onEvent = onEvent;
    this.running = new Map();   // id -> session
    this.launching = new Set(); // يمنع تشغيلين متزامنين لنفس البروفايل
  }

  isRunning(id) { return this.running.has(id); }
  isLaunching(id) { return this.launching.has(id); }
  runningIds() { return [...this.running.keys()]; }
  state(id) { return this.launching.has(id) ? 'launching' : this.running.has(id) ? 'running' : 'stopped'; }

  async launch(id, opts = {}) {
    if (this.running.has(id)) return this.info(id);
    if (this.launching.has(id)) throw new Error('ERR_ALREADY_LAUNCHING');
    const profile = this.store.must(id);
    if (profile.deletedAt) throw new Error('ERR_IN_TRASH');
    const max = this.store.data.settings.maxConcurrent || 20;
    if (this.running.size + this.launching.size >= max) throw new Error('ERR_MAX_CONCURRENT');
    this.launching.add(id);
    this.onStatus(id, 'launching');
    let bridge = null;
    try {
      const fp = JSON.parse(JSON.stringify(profile.fingerprint));
      const safari = isSafari(fp);
      const wanted = opts.engine || profile.engine;
      const engine = this.engines.resolve(safari ? 'webkit' : (wanted === 'webkit' ? 'auto' : wanted));
      const proxy = this.store.resolveProxy(profile);
      const upstream = proxy ? fromServer(proxy) : null;

      // ---------- الموقع من IP (للضبط التلقائي) ----------
      const needGeo = fp.timezoneMode === 'auto' || fp.languageMode === 'auto' || (fp.geolocation.mode !== 'block' && fp.geolocation.source === 'auto');
      let geo = null;
      if (needGeo || upstream) {
        geo = await checkProxy(upstream, { timeout: 12000 });
        if (proxy && proxy.id) this.store.recordProxyCheck(proxy.id, geo);
        if (!geo.ok) {
          if (upstream) throw new Error('ERR_PROXY_DEAD:' + geo.error);
          geo = null; // بدون بروكسي: نستعمل القيم اليدوية
          this.onEvent({ type: 'warn', profileId: id, code: 'GEO_LOOKUP_FAILED' });
        } else {
          profile.lastGeo = geo;
        }
      }
      if (geo && fp.timezoneMode === 'auto' && geo.timezone) fp.timezone = geo.timezone;
      if (geo && fp.languageMode === 'auto') fp.languages = langsForCountry(geo.countryCode);

      // ---------- الجسر المحلي للبروكسي ----------
      if (upstream) {
        bridge = new ProxyBridge(upstream);
        await bridge.start();
        bridge.on('upstream-error', (e) => this.onEvent({ type: 'proxy-error', profileId: id, message: e.message }));
      }

      const userDataDir = this.store.userDataDir(id) + (safari ? '-webkit' : '');
      fs.mkdirSync(userDataDir, { recursive: true });
      if (safari) return await this._launchSafari({ id, profile, fp, engine, geo, bridge, userDataDir, opts });
      try { fs.rmSync(path.join(userDataDir, 'DevToolsActivePort'), { force: true }); } catch {}

      // ---------- الإشارات والإضافات ----------
      writeChromeBookmarks(userDataDir, profile.bookmarks || []);
      const extPaths = this.extensions.pathsFor(profile);
      if (extPaths.length && !engine.extensionsSupported) this.onEvent({ type: 'warn', profileId: id, code: 'EXT_UNSUPPORTED_ENGINE', engine: engine.name });

      const major = engine.major || 130;
      const userAgent = buildUserAgent(fp, major);
      const uaMeta = buildUAMetadata(fp, major);
      const headless = opts.headless ?? profile.headless;

      const args = [
        fp.mobile ? `--window-size=${fp.screen.width + 16},${Math.min(fp.screen.height + 90, 1000)}` : `--window-size=${Math.min(fp.screen.width, 1600)},${Math.min(fp.screen.height - 80, 1000)}`,
        `--lang=${fp.languages[0]}`,
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0' // لربط Playwright/Puppeteer الخارجي (wsUrl)
      ];
      if (fp.webrtc !== 'real') args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp');
      if (profile.blockImages) args.push('--blink-settings=imagesEnabled=false');
      if (profile.restoreSession) args.push('--restore-last-session');
      if (extPaths.length) args.push(`--disable-extensions-except=${extPaths.join(',')}`, `--load-extension=${extPaths.join(',')}`);

      const geoMode = fp.geolocation.mode;
      let coords = null;
      if (geoMode !== 'block') {
        if (fp.geolocation.source === 'manual' && fp.geolocation.latitude != null) coords = { latitude: Number(fp.geolocation.latitude), longitude: Number(fp.geolocation.longitude), accuracy: Number(fp.geolocation.accuracy) || 100 };
        else if (geo && geo.lat != null) coords = { latitude: geo.lat, longitude: geo.lon, accuracy: 100 };
      }

      const options = {
        executablePath: engine.path,
        headless,
        viewport: null,
        userAgent,
        locale: fp.languages[0],
        timezoneId: fp.timezone,
        ignoreDefaultArgs: ['--enable-automation', '--disable-extensions', '--disable-component-extensions-with-background-pages'],
        args,
        timeout: 60000
      };
      if (fp.mobile) {
        // وضع الهاتف: نافذة بحجم الهاتف، لمس، meta viewport، وأحداث touch
        options.viewport = { width: fp.screen.width, height: Math.min(fp.screen.height, 900) };
        options.screen = { width: fp.screen.width, height: fp.screen.height };
        options.deviceScaleFactor = fp.screen.dpr;
        options.isMobile = true;
        options.hasTouch = true;
      }
      if (coords) options.geolocation = coords;
      if (geoMode === 'allow') options.permissions = ['geolocation'];
      if (bridge) options.proxy = { server: `http://127.0.0.1:${bridge.port}` };

      const t0 = Date.now();
      const context = await this.bt.chromium.launchPersistentContext(userDataDir, options);
      const session = { id, context, bridge, engine, startedAt: Date.now(), startupMs: Date.now() - t0, stopping: false, bytesDirect: 0, crashes: 0, geo, effective: { timezone: fp.timezone, languages: fp.languages, coords } };
      await context.addInitScript(buildInjection(fp));

      // ---------- لكل صفحة: Client Hints + عدّاد الترافيك (بدون بروكسي) + كشف الأعطال ----------
      const perPage = async (page) => {
        page.on('crash', () => { session.crashes++; this.onEvent({ type: 'page-crash', profileId: id, url: page.url() }); this.store.log('browser.page_crash', id, { url: page.url() }); });
        try {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: fp.languages.join(','), platform: fp.platform, userAgentMetadata: uaMeta });
          if (!bridge) {
            await cdp.send('Network.enable');
            cdp.on('Network.loadingFinished', (e) => { session.bytesDirect += e.encodedDataLength || 0; });
          }
          if (geoMode === 'block') await cdp.send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied' }).catch(() => {});
          page._mlcdp = cdp;
        } catch {}
      };
      context.on('page', perPage);
      for (const p of context.pages()) await perPage(p);

      // ---------- عنوان CDP للأتمتة الخارجية ----------
      session.cdpPort = await readDevToolsPort(userDataDir);
      if (session.cdpPort) session.wsUrl = await fetchWsUrl(session.cdpPort);

      this.running.set(id, session);
      profile.lastOpened = Date.now();
      profile.launchCount = (profile.launchCount || 0) + 1;
      profile.lastError = null;
      this.store.save();
      this.store.log('browser.start', id, { engine: engine.name, version: engine.version, headless, proxy: !!bridge, startupMs: session.startupMs }, opts.actor || 'app');
      this.onStatus(id, 'running');

      context.on('close', () => this._onClosed(session));

      // صفحة البداية: لا نستبدل الألسنة المستعادة
      const pages = context.pages();
      const restored = pages.filter((p) => p.url() && p.url() !== 'about:blank');
      const first = pages.find((p) => p.url() === 'about:blank') || (restored.length ? null : await context.newPage());
      const startUrl = opts.startUrl || profile.startUrl;
      if (first && startUrl && !(profile.restoreSession && restored.length)) await first.goto(startUrl, { timeout: 30000 }).catch(() => {});
      else if (first && restored.length) await first.close().catch(() => {});

      return this.info(id);
    } catch (e) {
      if (bridge) await bridge.stop().catch(() => {});
      profile.lastError = { at: Date.now(), message: e.message };
      this.store.log('browser.start_failed', id, { error: e.message.split('\n')[0] }, opts.actor || 'app');
      this.onStatus(id, 'stopped');
      throw new Error(e.message.split('\n')[0]);
    } finally {
      this.launching.delete(id);
    }
  }

  // ---------- Safari (WebKit): نفس العزل والبروكسي والبصمة، بدون CDP/إضافات ----------
  async _launchSafari({ id, profile, fp, engine, geo, bridge, userDataDir, opts }) {
    if (this.extensions.pathsFor(profile).length) this.onEvent({ type: 'warn', profileId: id, code: 'EXT_UNSUPPORTED_ENGINE', engine: engine.name });
    // WebKit لا يملك خيار منع UDP خارج البروكسي: مع البروكسي نعطّل WebRTC لمنع تسريب IP الحقيقي
    if (bridge && fp.webrtc === 'proxy') fp.webrtc = 'disabled';
    const headless = opts.headless ?? profile.headless;
    const userAgent = buildUserAgent(fp, engine.major || 27);
    const geoMode = fp.geolocation.mode;
    let coords = null;
    if (geoMode !== 'block') {
      if (fp.geolocation.source === 'manual' && fp.geolocation.latitude != null) coords = { latitude: Number(fp.geolocation.latitude), longitude: Number(fp.geolocation.longitude), accuracy: Number(fp.geolocation.accuracy) || 100 };
      else if (geo && geo.lat != null) coords = { latitude: geo.lat, longitude: geo.lon, accuracy: 100 };
    }
    const options = { ...(engine && engine.path ? { executablePath: engine.path } : {}), headless, userAgent, locale: fp.languages[0], timezoneId: fp.timezone, timeout: 60000,
      screen: { width: fp.screen.width, height: fp.screen.height } };
    if (fp.mobile) Object.assign(options, { viewport: { width: fp.screen.width, height: Math.min(fp.screen.height - 100, 860) }, deviceScaleFactor: fp.screen.dpr, isMobile: true, hasTouch: true });
    else options.viewport = { width: Math.min(fp.screen.width, 1440), height: Math.min(fp.screen.height - 160, 860) };
    if (coords) options.geolocation = coords;
    if (geoMode === 'allow') options.permissions = ['geolocation'];
    if (bridge) options.proxy = { server: `http://127.0.0.1:${bridge.port}` };
    if (fp.languages.length) options.extraHTTPHeaders = { 'Accept-Language': fp.languages.map((l, i) => (i ? `${l};q=${Math.max(0.1, 1 - i * 0.1).toFixed(1)}` : l)).join(',') };

    const t0 = Date.now();
    const context = await this.bt.webkit.launchPersistentContext(userDataDir, options);
    const session = { id, context, bridge, engine, startedAt: Date.now(), startupMs: Date.now() - t0, stopping: false, bytesDirect: 0, crashes: 0, geo, safari: true, effective: { timezone: fp.timezone, languages: fp.languages, coords } };
    await context.addInitScript(buildInjection(fp));
    const perPage = (page) => page.on('crash', () => { session.crashes++; this.onEvent({ type: 'page-crash', profileId: id, url: page.url() }); this.store.log('browser.page_crash', id, { url: page.url() }); });
    context.on('page', perPage);
    for (const p of context.pages()) perPage(p);

    this.running.set(id, session);
    profile.lastOpened = Date.now();
    profile.launchCount = (profile.launchCount || 0) + 1;
    profile.lastError = null;
    this.store.save();
    this.store.log('browser.start', id, { engine: engine.name, version: engine.version, headless, proxy: !!bridge, startupMs: session.startupMs }, opts.actor || 'app');
    this.onStatus(id, 'running');
    context.on('close', () => this._onClosed(session));

    const first = context.pages()[0] || await context.newPage();
    const startUrl = opts.startUrl || profile.startUrl;
    if (startUrl) await first.goto(startUrl, { timeout: 30000 }).catch(() => {});
    return this.info(id);
  }

  async _onClosed(session) {
    const { id } = session;
    if (this.running.get(id) !== session) return;
    this.running.delete(id);
    const p = this.store.get(id);
    const traffic = this._traffic(session);
    if (session.bridge) await session.bridge.stop().catch(() => {});
    const secs = Math.round((Date.now() - session.startedAt) / 1000);
    if (p) {
      p.runSeconds = (p.runSeconds || 0) + secs;
      p.trafficBytes = (p.trafficBytes || 0) + traffic.total;
      const px = p.proxyId && this.store.getProxy(p.proxyId);
      if (px) px.trafficBytes = (px.trafficBytes || 0) + traffic.total;
      // إغلاق المتصفح من نافذته = إيقاف عادي وليس عطلاً (أعطال الألسنة تُرصد عبر حدث page-crash)
      if (p.lastError && p.lastError.message === 'ERR_BROWSER_CRASHED') p.lastError = null;
      this.store.save();
    }
    this.store.log(session.stopping ? 'browser.stop' : 'browser.closed', id, { seconds: secs, bytes: traffic.total, byUser: !session.stopping });
    this.onStatus(id, 'stopped');
  }

  _traffic(s) {
    if (s.bridge) { const b = s.bridge.stats(); return { up: b.bytesUp, down: b.bytesDown, total: b.bytesUp + b.bytesDown, metered: 'proxy-bridge' }; }
    return { up: 0, down: s.bytesDirect, total: s.bytesDirect, metered: s.safari ? 'none' : 'cdp' };
  }

  info(id) {
    const s = this.running.get(id);
    if (!s) return { id, state: this.state(id) };
    return {
      id, state: 'running', startedAt: s.startedAt, startupMs: s.startupMs, uptime: Math.round((Date.now() - s.startedAt) / 1000),
      engine: { id: s.engine.id, name: s.engine.name, version: s.engine.version }, wsUrl: s.wsUrl || null, cdpPort: s.cdpPort || null,
      proxied: !!s.bridge, traffic: this._traffic(s), crashes: s.crashes, effective: s.effective, geo: s.geo && s.geo.ok ? { ip: s.geo.ip, country: s.geo.country, city: s.geo.city } : null
    };
  }

  async metrics(id) {
    const s = this.running.get(id);
    if (!s) throw new Error('ERR_NOT_RUNNING');
    const pages = s.context.pages();
    if (s.safari) return { ...this.info(id), tabs: pages.length, jsHeapBytes: null, domNodes: null, documents: null };
    let heap = 0, nodes = 0, docs = 0;
    for (const p of pages) {
      try {
        const cdp = p._mlcdp || await s.context.newCDPSession(p);
        await cdp.send('Performance.enable').catch(() => {});
        const { metrics } = await cdp.send('Performance.getMetrics');
        const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
        heap += m.JSHeapUsedSize || 0; nodes += m.Nodes || 0; docs += m.Documents || 0;
      } catch {}
    }
    return { ...this.info(id), tabs: pages.length, jsHeapBytes: heap, domNodes: nodes, documents: docs };
  }

  async screenshot(id) {
    const s = this.running.get(id);
    if (!s) throw new Error('ERR_NOT_RUNNING');
    const page = s.context.pages().slice(-1)[0];
    if (!page) throw new Error('ERR_NO_PAGE');
    return (await page.screenshot({ type: 'png' })).toString('base64');
  }

  context(id) { const s = this.running.get(id); return s ? s.context : null; }

  async stop(id) {
    const s = this.running.get(id);
    if (!s) return;
    s.stopping = true;
    await s.context.close().catch(() => {});
    for (let i = 0; i < 50 && this.running.get(id) === s; i++) await sleep(50);
  }

  async stopAll() { await Promise.all(this.runningIds().map((id) => this.stop(id))); }

  async exportCookies(id) {
    const s = this.running.get(id);
    if (!s) throw new Error('ERR_OPEN_EXPORT');
    return s.context.cookies();
  }

  async importCookies(id, cookies) {
    const s = this.running.get(id);
    if (!s) throw new Error('ERR_OPEN_IMPORT');
    const list = normalizeCookies(cookies);
    await s.context.addCookies(list);
    this.store.log('cookies.import', id, { count: list.length });
    return list.length;
  }
}

// يقبل صيغة Playwright وصيغة إضافات EditThisCookie / Netscape cookies.txt
function normalizeCookies(input) {
  if (typeof input === 'string') {
    const t = input.trim();
    if (t.startsWith('[') || t.startsWith('{')) input = JSON.parse(t);
    else {
      return t.split(/\r?\n/).filter((l) => l && (!l.startsWith('#') || l.startsWith('#HttpOnly_'))).map((l) => {
        const httpOnly = l.startsWith('#HttpOnly_');
        const [domain, , p, secure, exp, name, value] = l.replace('#HttpOnly_', '').split('\t');
        const c = { domain, path: p || '/', secure: secure === 'TRUE', name, value: value || '', httpOnly };
        if (Number(exp) > 0) c.expires = Number(exp);
        return c;
      }).filter((c) => c.name && c.domain);
    }
  }
  if (!Array.isArray(input)) input = input.cookies || [];
  return input.map((c) => {
    const o = { name: c.name, value: String(c.value ?? ''), domain: c.domain, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
    const exp = c.expires ?? c.expirationDate;
    if (exp && exp > 0) o.expires = Math.round(exp);
    const ss = String(c.sameSite || '').toLowerCase();
    if (ss === 'lax') o.sameSite = 'Lax'; else if (ss === 'strict') o.sameSite = 'Strict'; else if (ss === 'none' || ss === 'no_restriction') { o.sameSite = 'None'; o.secure = true; }
    return o;
  }).filter((c) => c.name && c.domain);
}

async function readDevToolsPort(dir) {
  const f = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 40; i++) {
    try { const port = parseInt(fs.readFileSync(f, 'utf8').split('\n')[0], 10); if (port) return port; } catch {}
    await sleep(100);
  }
  return null;
}

function fetchWsUrl(port) {
  return new Promise((resolve) => {
    require('http').get({ host: '127.0.0.1', port, path: '/json/version', timeout: 3000 }, (res) => {
      let b = ''; res.on('data', (d) => (b += d));
      res.on('end', () => { try { resolve(JSON.parse(b).webSocketDebuggerUrl); } catch { resolve(null); } });
    }).on('error', () => resolve(null));
  });
}

module.exports = { Launcher, normalizeCookies };
