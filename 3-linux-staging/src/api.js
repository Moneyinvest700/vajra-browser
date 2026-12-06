// واجهة REST محلية (127.0.0.1 فقط، بمفتاح API) + توثيق OpenAPI مولّد من جدول المسارات نفسه
// Local REST API (loopback only, token-protected) with OpenAPI generated from the same route table.
const http = require('http');
const crypto = require('crypto');
const { parseProxyList, checkProxy, fromServer } = require('./proxy');
const { consistencyReport } = require('./fingerprint');

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (cond, status, msg) => { if (!cond) throw new HttpError(status, msg); };

function buildRoutes(ctx) {
  const { store, launcher, snapshots, engines, cookieBot, sync, extensions } = ctx;
  const P = (id) => { const p = store.get(id); need(p, 404, 'ERR_NOT_FOUND'); return p; };
  const view = (p) => ({ ...p, state: launcher.state(p.id), proxy: p.proxy ? { ...p.proxy, password: p.proxy.password ? '***' : '' } : null });
  const pxView = (x) => ({ ...x, password: x.password ? '***' : '' });
  const R = [];
  const add = (method, path, tag, summary, handler, body) => R.push({ method, path, tag, summary, handler, body });

  add('GET', '/api/v1/health', 'System', 'Health check and version', () => ({ ok: true, version: ctx.version, running: launcher.runningIds().length }));

  // ---------- Profiles ----------
  add('GET', '/api/v1/profiles', 'Profiles', 'List profiles (filters: q, folderId, tag, statusId, state, includeDeleted)', ({ query }) => {
    let list = store.list({ includeDeleted: query.includeDeleted === 'true' });
    if (query.q) list = list.filter((p) => p.name.toLowerCase().includes(query.q.toLowerCase()) || p.notes.toLowerCase().includes(query.q.toLowerCase()));
    if (query.folderId) list = list.filter((p) => p.folderId === query.folderId);
    if (query.tag) list = list.filter((p) => p.tags.includes(query.tag));
    if (query.statusId) list = list.filter((p) => p.statusId === query.statusId);
    if (query.state) list = list.filter((p) => launcher.state(p.id) === query.state);
    return list.map(view);
  });
  add('POST', '/api/v1/profiles', 'Profiles', 'Create a profile', ({ body }) => view(store.create(body || {})), { name: 'string', os: 'windows|macos|linux', proxyId: 'string', proxy: { server: 'socks5://host:port', username: '', password: '' }, folderId: 'string', tags: ['string'], startUrl: 'string', templateId: 'string' });
  add('GET', '/api/v1/profiles/:id', 'Profiles', 'Get a profile', ({ params }) => view(P(params.id)));
  add('PATCH', '/api/v1/profiles/:id', 'Profiles', 'Update a profile (any field, incl. nested fingerprint)', ({ params, body }) => { P(params.id); return view(store.update(params.id, body || {})); }, { name: 'string', fingerprint: { timezoneMode: 'auto' } });
  add('DELETE', '/api/v1/profiles/:id', 'Profiles', 'Move to trash (?purge=true deletes permanently)', async ({ params, query }) => {
    P(params.id); await launcher.stop(params.id);
    if (query.purge === 'true') store.purgeProfile(params.id); else store.remove(params.id);
    return { ok: true };
  });
  add('POST', '/api/v1/profiles/:id/restore', 'Profiles', 'Restore from trash', ({ params }) => view(store.restore(P(params.id).id)));
  add('POST', '/api/v1/profiles/:id/clone', 'Profiles', 'Clone with a new fingerprint', ({ params }) => view(store.clone(P(params.id).id)));
  add('POST', '/api/v1/profiles/:id/fingerprint/regenerate', 'Fingerprint', 'Generate a new fingerprint', ({ params, body }) => {
    need(!launcher.isRunning(params.id), 409, 'ERR_STOP_FIRST');
    return view(store.regenerateFingerprint(P(params.id).id, body && body.os));
  }, { os: 'windows|macos|linux' });
  add('GET', '/api/v1/profiles/:id/fingerprint/consistency', 'Fingerprint', 'Fingerprint consistency report', ({ params }) => { const p = P(params.id); return consistencyReport(p.fingerprint, p.lastGeo); });
  add('POST', '/api/v1/profiles/bulk', 'Profiles', 'Bulk action: start | stop | clone | trash | restore | update | assignProxy | addTag', async ({ body }) => {
    need(body && Array.isArray(body.ids) && body.ids.length, 400, 'ERR_BAD_REQUEST');
    const results = [];
    for (const id of body.ids) {
      try {
        P(id);
        if (body.action === 'start') results.push({ id, ok: true, data: await launcher.launch(id, { headless: body.headless, actor: 'api' }) });
        else if (body.action === 'stop') { await launcher.stop(id); results.push({ id, ok: true }); }
        else if (body.action === 'clone') results.push({ id, ok: true, data: { id: store.clone(id).id } });
        else if (body.action === 'trash') { await launcher.stop(id); store.remove(id); results.push({ id, ok: true }); }
        else if (body.action === 'restore') { store.restore(id); results.push({ id, ok: true }); }
        else if (body.action === 'update') { store.update(id, body.patch || {}); results.push({ id, ok: true }); }
        else if (body.action === 'assignProxy') { store.update(id, { proxyId: body.proxyId || null }); results.push({ id, ok: true }); }
        else if (body.action === 'addTag') { const p = store.get(id); store.update(id, { tags: [...new Set([...p.tags, body.tag])] }); results.push({ id, ok: true }); }
        else throw new HttpError(400, 'ERR_BAD_ACTION');
      } catch (e) { if (e.status === 400) throw e; results.push({ id, ok: false, error: e.message }); }
    }
    return { results };
  }, { action: 'start', ids: ['id'], patch: {}, proxyId: 'string', tag: 'string', headless: false });

  // ---------- Browser ----------
  add('POST', '/api/v1/profiles/:id/start', 'Browser', 'Start the browser; returns wsUrl for Playwright/Puppeteer connectOverCDP', async ({ params, body }) => launcher.launch(P(params.id).id, { headless: body && body.headless, startUrl: body && body.startUrl, actor: 'api' }), { headless: false, startUrl: 'string' });
  add('POST', '/api/v1/profiles/:id/stop', 'Browser', 'Stop the browser', async ({ params }) => { await launcher.stop(P(params.id).id); return { ok: true }; });
  add('GET', '/api/v1/profiles/:id/status', 'Browser', 'Runtime status, wsUrl, traffic', ({ params }) => launcher.info(P(params.id).id));
  add('GET', '/api/v1/profiles/:id/metrics', 'Browser', 'Resource usage: tabs, JS heap, DOM nodes, traffic', ({ params }) => launcher.metrics(P(params.id).id));
  add('GET', '/api/v1/profiles/:id/screenshot', 'Browser', 'PNG screenshot of the active tab (base64)', async ({ params }) => ({ png: await launcher.screenshot(P(params.id).id) }));
  add('GET', '/api/v1/profiles/:id/cookies', 'Browser', 'Export cookies (profile must be running)', ({ params }) => launcher.exportCookies(P(params.id).id));
  add('POST', '/api/v1/profiles/:id/cookies', 'Browser', 'Import cookies: Playwright / EditThisCookie JSON or Netscape text', async ({ params, body }) => ({ imported: await launcher.importCookies(P(params.id).id, body.cookies ?? body) }), { cookies: [] });
  // GoLogin-compatible local endpoints
  add('POST', '/browser/start-profile', 'GoLogin compatible', 'Start profile (GoLogin local API compatible)', async ({ body }) => {
    need(body && body.profileId, 400, 'ERR_BAD_REQUEST');
    const info = await launcher.launch(P(body.profileId).id, { headless: body.headless, actor: 'api' });
    return { status: 'success', wsUrl: info.wsUrl };
  }, { profileId: 'string', sync: true });
  add('POST', '/browser/stop-profile', 'GoLogin compatible', 'Stop profile (GoLogin local API compatible)', async ({ body }) => { await launcher.stop(P(body.profileId).id); return { status: 'success' }; }, { profileId: 'string' });

  // ---------- Proxies ----------
  add('GET', '/api/v1/proxies', 'Proxies', 'List saved proxies', () => store.data.proxies.map(pxView));
  add('POST', '/api/v1/proxies', 'Proxies', 'Add a proxy', ({ body }) => pxView(store.addProxy(body)), { type: 'http|https|socks4|socks5', host: 'string', port: 8080, username: '', password: '', name: '' });
  add('POST', '/api/v1/proxies/import', 'Proxies', 'Bulk import (one per line, any common format)', ({ body }) => {
    const { ok, bad } = parseProxyList(body.text, body.defaultType);
    return { added: ok.map((p) => pxView(store.addProxy(p))), invalid: bad };
  }, { text: 'socks5://u:p@1.2.3.4:1080\nhost:port:user:pass', defaultType: 'http' });
  add('POST', '/api/v1/proxies/:id/check', 'Proxies', 'Test connectivity, latency, exit IP and location', async ({ params }) => {
    const px = store.getProxy(params.id); need(px, 404, 'ERR_NOT_FOUND');
    const r = await checkProxy(fromServer({ server: `${px.type}://${px.host}:${px.port}`, username: px.username, password: px.password }));
    store.recordProxyCheck(px.id, r);
    return r;
  });
  add('PATCH', '/api/v1/proxies/:id', 'Proxies', 'Update a proxy', ({ params, body }) => pxView(store.updateProxy(params.id, body)));
  add('DELETE', '/api/v1/proxies/:id', 'Proxies', 'Delete a proxy (profiles are unassigned)', ({ params }) => { store.removeProxy(params.id); return { ok: true }; });

  // ---------- Organisation ----------
  add('GET', '/api/v1/folders', 'Organisation', 'List folders', () => store.data.folders);
  add('POST', '/api/v1/folders', 'Organisation', 'Create a folder', ({ body }) => store.addFolder(body.name), { name: 'string' });
  add('DELETE', '/api/v1/folders/:id', 'Organisation', 'Delete a folder', ({ params }) => { store.removeFolder(params.id); return { ok: true }; });
  add('GET', '/api/v1/tags', 'Organisation', 'All tags with counts', () => {
    const m = {}; for (const p of store.list()) for (const t of p.tags) m[t] = (m[t] || 0) + 1;
    return Object.entries(m).map(([tag, count]) => ({ tag, count }));
  });
  add('GET', '/api/v1/statuses', 'Organisation', 'Custom status labels', () => store.data.statuses);
  add('PUT', '/api/v1/statuses', 'Organisation', 'Replace status labels', ({ body }) => store.setStatuses(body), [{ id: 'active', name: 'Active', color: '#34d399' }]);

  // ---------- Snapshots ----------
  add('GET', '/api/v1/profiles/:id/snapshots', 'Snapshots', 'List snapshots of a profile', ({ params }) => snapshots.list(P(params.id).id));
  add('POST', '/api/v1/profiles/:id/snapshots', 'Snapshots', 'Create a snapshot (profile must be stopped)', ({ params, body }) => snapshots.create(P(params.id).id, body && body.label), { label: 'string' });
  add('POST', '/api/v1/snapshots/:id/restore', 'Snapshots', 'Restore a snapshot (sha256 verified)', ({ params }) => snapshots.restore(params.id));
  add('DELETE', '/api/v1/snapshots/:id', 'Snapshots', 'Delete a snapshot', ({ params }) => { snapshots.remove(params.id); return { ok: true }; });

  // ---------- Engines / extensions ----------
  add('GET', '/api/v1/engines', 'Engines', 'Detected browser engines', () => engines.detect(true));
  add('POST', '/api/v1/engines/:id/verify', 'Engines', 'Run startup diagnostics', ({ params }) => engines.verify(params.id));
  add('GET', '/api/v1/extensions', 'Extensions', 'Extension library', () => extensions.list());
  add('POST', '/api/v1/extensions/assign', 'Extensions', 'Bulk assign extensions to profiles', ({ body }) => { extensions.assign(body.profileIds, body.extensionIds, body.mode); return { ok: true }; }, { profileIds: ['id'], extensionIds: ['id'], mode: 'add|remove|set' });

  // ---------- Automation ----------
  add('POST', '/api/v1/cookiebot/runs', 'Automation', 'Start a Cookie Bot run', ({ body }) => cookieBot.start(body), { profileIds: ['id'], urls: ['https://example.com'], secondsPerSite: 20, pagesPerSite: 2, scroll: true, blockImages: false, acceptConsent: true, headless: false, concurrency: 1 });
  add('GET', '/api/v1/cookiebot/runs', 'Automation', 'List Cookie Bot runs', () => cookieBot.list());
  add('GET', '/api/v1/cookiebot/runs/:id', 'Automation', 'Run details, history and logs', ({ params }) => cookieBot.get(params.id));
  add('POST', '/api/v1/cookiebot/runs/:id/stop', 'Automation', 'Stop a run', ({ params }) => cookieBot.stop(params.id));
  add('GET', '/api/v1/sync', 'Automation', 'Synchronizer status and log', () => sync.status());
  add('POST', '/api/v1/sync/start', 'Automation', 'Start synchronizing (profiles must be running)', ({ body }) => sync.start(body), { masterId: 'id', followerIds: ['id'], options: { mouse: true, keyboard: true, scroll: true, navigation: true, tabs: true } });
  add('POST', '/api/v1/sync/pause', 'Automation', 'Pause', () => sync.pause());
  add('POST', '/api/v1/sync/resume', 'Automation', 'Resume', () => sync.resume());
  add('POST', '/api/v1/sync/stop', 'Automation', 'Stop (emergency=true drops queued actions)', ({ body }) => sync.stop(!!(body && body.emergency)), { emergency: false });

  // ---------- Reporting ----------
  add('GET', '/api/v1/usage', 'Reporting', 'Traffic and run-time usage per profile and proxy', () => ({
    profiles: store.list().map((p) => ({ id: p.id, name: p.name, launches: p.launchCount, runSeconds: p.runSeconds, trafficBytes: p.trafficBytes || 0, live: launcher.isRunning(p.id) ? launcher.info(p.id).traffic : null })),
    proxies: store.data.proxies.map((x) => ({ id: x.id, name: x.name, trafficBytes: x.trafficBytes || 0, lastCheck: x.lastCheck }))
  }));
  add('GET', '/api/v1/audit', 'Reporting', 'Audit trail (profileId, limit)', ({ query }) => store.auditList({ profileId: query.profileId, limit: Number(query.limit) || 200 }));
  return R;
}

function compile(path) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  return { re, keys };
}

function openapi(routes, port) {
  const paths = {};
  for (const r of routes) {
    const p = r.path.replace(/:(\w+)/g, '{$1}');
    paths[p] = paths[p] || {};
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const op = { tags: [r.tag], summary: r.summary, parameters: params, responses: { 200: { description: 'OK' }, 401: { description: 'Missing/invalid token' }, 404: { description: 'Not found' }, 409: { description: 'Conflict (e.g. profile running)' } } };
    if (r.body) op.requestBody = { content: { 'application/json': { example: r.body } } };
    paths[p][r.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Vajra Browser Local API', version: '2.0.0', description: 'Local automation API. Listens on 127.0.0.1 only. Send `Authorization: Bearer <token>` (Settings → API).' },
    servers: [{ url: `http://127.0.0.1:${port}` }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearer: [] }],
    paths
  };
}

class ApiServer {
  constructor(ctx) {
    this.ctx = ctx;
    this.routes = buildRoutes(ctx).map((r) => ({ ...r, ...compile(r.path) }));
    this.hits = new Map(); // تحديد المعدل: 1200 طلب/دقيقة
    this.stats = { requests: 0, errors: 0, since: Date.now() };
  }

  async start(port, token) {
    await this.stop();
    this.token = token;
    this.port = port;
    this.server = http.createServer((req, res) => this._handle(req, res));
    await new Promise((resolve, reject) => { this.server.once('error', reject); this.server.listen(port, '127.0.0.1', resolve); });
    return this.server.address().port;
  }

  stop() { return new Promise((r) => (this.server ? this.server.close(() => { this.server = null; r(); }) : r())); }
  running() { return !!this.server; }

  _auth(req, url) {
    const h = req.headers.authorization || '';
    const t = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token') || req.headers['x-api-token'];
    if (!t || !this.token) return false;
    const a = Buffer.from(t), b = Buffer.from(this.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async _handle(req, res) {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    this.stats.requests++;
    // حماية من مواقع الويب: نرفض الطلبات القادمة من متصفح (CORS / DNS rebinding)
    const host = (req.headers.host || '').split(':')[0];
    if (!['127.0.0.1', 'localhost'].includes(host) || req.headers.origin) return send(403, { error: 'ERR_FORBIDDEN_ORIGIN' });
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/openapi.json') return send(200, openapi(this.routes, this.port));
    if (!this._auth(req, url)) { this.stats.errors++; return send(401, { error: 'ERR_UNAUTHORIZED' }); }
    if (this.ctx.isLicensed && !this.ctx.isLicensed()) return send(402, { error: 'ERR_LICENSE_REQUIRED' });
    const minute = Math.floor(Date.now() / 60000);
    const hit = this.hits.get(minute) || 0;
    if (hit >= 1200) return send(429, { error: 'ERR_RATE_LIMIT' });
    this.hits.clear(); this.hits.set(minute, hit + 1);

    const route = this.routes.find((r) => r.method === req.method && r.re.test(url.pathname));
    if (!route) return send(404, { error: 'ERR_NO_ROUTE' });
    const m = url.pathname.match(route.re);
    const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    let body = null;
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      const raw = await new Promise((r) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > 20e6) req.destroy(); }); req.on('end', () => r(b)); });
      if (raw) { try { body = JSON.parse(raw); } catch { return send(400, { error: 'ERR_BAD_JSON' }); } }
    }
    try {
      const out = await route.handler({ params, query: Object.fromEntries(url.searchParams), body });
      if (req.method !== 'GET') this.ctx.store.log('api.' + req.method.toLowerCase(), params.id || (body && body.profileId) || null, { path: route.path }, 'api');
      send(200, out === undefined ? { ok: true } : out);
    } catch (e) {
      this.stats.errors++;
      const code = e.status || (/NOT_FOUND/.test(e.message) ? 404 : /STOP_FIRST|LOCKED|ALREADY|ACTIVE|NOT_RUNNING|OPEN_/.test(e.message) ? 409 : /^ERR_/.test(e.message) ? 400 : 500);
      send(code, { error: e.message.split('\n')[0] });
    }
  }
}

module.exports = { ApiServer, openapi, buildRoutes };
