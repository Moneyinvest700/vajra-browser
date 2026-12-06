// طبقة البروكسي: تحليل الصيغ، الاتصال عبر HTTP/HTTPS/SOCKS4/SOCKS5 (مع المصادقة)،
// جسر محلي لكل بروفايل (عدّاد ترافيك دقيق + SOCKS5 بكلمة مرور)، واختبار البروكسي وموقعه الجغرافي.
// Proxy layer: parsing, upstream tunnelling (HTTP/HTTPS/SOCKS4/SOCKS5 with auth),
// a local per-profile bridge (exact bandwidth metering, auth for SOCKS5) and proxy/geo testing.
const net = require('net');
const tls = require('tls');
const http = require('http');
const { EventEmitter } = require('events');

const TYPES = ['http', 'https', 'socks4', 'socks5'];

// ---------- تحليل الصيغ الشائعة ----------
// type://user:pass@host:port | user:pass@host:port | host:port | host:port:user:pass | type://host:port:user:pass
function parseProxyLine(line, defaultType = 'http') {
  let s = String(line || '').trim();
  if (!s || s.startsWith('#')) return null;
  let type = defaultType;
  const m = s.match(/^(\w+):\/\//);
  if (m) { type = m[1].toLowerCase(); s = s.slice(m[0].length); }
  if (type === 'socks') type = 'socks5';
  if (!TYPES.includes(type)) throw new Error('ERR_PROXY_TYPE');
  let username = '', password = '', host, port;
  if (s.includes('@')) {
    const at = s.lastIndexOf('@');
    const cred = s.slice(0, at), hp = s.slice(at + 1);
    const ci = cred.indexOf(':');
    username = decodeURIComponent(ci >= 0 ? cred.slice(0, ci) : cred);
    password = decodeURIComponent(ci >= 0 ? cred.slice(ci + 1) : '');
    [host, port] = splitHostPort(hp);
  } else {
    const parts = s.split(':');
    if (parts.length === 4) { [host, port, username, password] = parts; }
    else if (parts.length === 2) { [host, port] = parts; }
    else throw new Error('ERR_PROXY_FORMAT');
  }
  port = Number(port);
  if (!host || !port || port < 1 || port > 65535) throw new Error('ERR_PROXY_FORMAT');
  return { type, host, port, username, password };
}
function splitHostPort(hp) {
  const i = hp.lastIndexOf(':');
  if (i < 0) throw new Error('ERR_PROXY_FORMAT');
  return [hp.slice(0, i).replace(/^\[|\]$/g, ''), hp.slice(i + 1)];
}
function parseProxyList(text, defaultType) {
  const ok = [], bad = [];
  String(text || '').split(/\r?\n/).forEach((l, i) => {
    try { const p = parseProxyLine(l, defaultType); if (p) ok.push(p); } catch (e) { if (l.trim()) bad.push({ line: i + 1, text: l.trim(), error: e.message }); }
  });
  return { ok, bad };
}
function fromServer(px) { // { server: 'socks5://h:p', username, password } -> upstream
  if (!px || !px.server) return null;
  const u = parseProxyLine(px.server);
  if (px.username) u.username = px.username;
  if (px.password) u.password = px.password;
  return u;
}

// ---------- قراءة دقيقة من المقبس ----------
function readBytes(sock, n, timeout) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => done(new Error('ERR_PROXY_TIMEOUT')), timeout);
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= n) done(null, buf.subarray(0, n), buf.subarray(n));
    };
    const onErr = (e) => done(e || new Error('ERR_PROXY_CLOSED'));
    const onEnd = () => done(new Error('ERR_PROXY_CLOSED'));
    function done(err, val, rest) {
      clearTimeout(t);
      sock.off('data', onData); sock.off('error', onErr); sock.off('end', onEnd); sock.off('close', onEnd);
      sock.pause(); // يجب الإيقاف قبل إرجاع البايتات الزائدة وإلا تتكرر حلقة data
      if (rest && rest.length) sock.unshift(rest);
      err ? reject(err) : resolve(val);
    }
    sock.on('data', onData); sock.on('error', onErr); sock.on('end', onEnd); sock.on('close', onEnd);
    sock.resume();
  });
}
function readHttpHead(sock, timeout) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => done(new Error('ERR_PROXY_TIMEOUT')), timeout);
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf('\r\n\r\n');
      if (i >= 0) done(null, buf.subarray(0, i).toString('latin1'), buf.subarray(i + 4));
      else if (buf.length > 65536) done(new Error('ERR_PROXY_BAD_RESPONSE'));
    };
    const onErr = (e) => done(e || new Error('ERR_PROXY_CLOSED'));
    const onEnd = () => done(new Error('ERR_PROXY_CLOSED'));
    function done(err, val, rest) {
      clearTimeout(t);
      sock.off('data', onData); sock.off('error', onErr); sock.off('end', onEnd);
      sock.pause();
      if (rest && rest.length) sock.unshift(rest);
      err ? reject(err) : resolve(val);
    }
    sock.on('data', onData); sock.on('error', onErr); sock.on('end', onEnd);
    sock.resume();
  });
}

function rawConnect(host, port, timeout, useTls = false) {
  return new Promise((resolve, reject) => {
    const sock = useTls ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host }) : net.connect({ host, port });
    const t = setTimeout(() => { sock.destroy(); reject(new Error('ERR_PROXY_TIMEOUT')); }, timeout);
    sock.once(useTls ? 'secureConnect' : 'connect', () => { clearTimeout(t); sock.setNoDelay(true); resolve(sock); });
    sock.once('error', (e) => { clearTimeout(t); reject(mapNetErr(e)); });
  });
}
function mapNetErr(e) {
  if (!e) return new Error('ERR_PROXY_CLOSED');
  if (['ECONNREFUSED'].includes(e.code)) return new Error('ERR_PROXY_REFUSED');
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(e.code)) return new Error('ERR_PROXY_DNS');
  if (['ETIMEDOUT'].includes(e.code)) return new Error('ERR_PROXY_TIMEOUT');
  return e;
}

// ---------- إنشاء نفق إلى host:port عبر البروكسي ----------
async function connectVia(up, host, port, timeout = 15000) {
  if (!up) return rawConnect(host, port, timeout);
  const sock = await rawConnect(up.host, up.port, timeout, up.type === 'https');
  try {
    if (up.type === 'http' || up.type === 'https') {
      const target = net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
      let req = `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n`;
      if (up.username) req += `Proxy-Authorization: Basic ${Buffer.from(`${up.username}:${up.password}`).toString('base64')}\r\n`;
      sock.write(req + '\r\n');
      const head = await readHttpHead(sock, timeout);
      const code = Number((head.match(/^HTTP\/\d\.\d\s+(\d+)/) || [])[1]);
      if (code === 407) throw new Error('ERR_PROXY_AUTH');
      if (code !== 200) throw new Error('ERR_PROXY_CONNECT_' + (code || 'BAD'));
    } else if (up.type === 'socks5') {
      const auth = !!up.username;
      sock.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
      const g = await readBytes(sock, 2, timeout);
      if (g[0] !== 5) throw new Error('ERR_PROXY_BAD_RESPONSE');
      if (g[1] === 2) {
        const u = Buffer.from(up.username || ''), p = Buffer.from(up.password || '');
        sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
        const a = await readBytes(sock, 2, timeout);
        if (a[1] !== 0) throw new Error('ERR_PROXY_AUTH');
      } else if (g[1] === 0xff) throw new Error('ERR_PROXY_AUTH');
      let addr;
      if (net.isIPv4(host)) addr = Buffer.from([1, ...host.split('.').map(Number)]);
      else { const h = Buffer.from(host); addr = Buffer.concat([Buffer.from([3, h.length]), h]); } // DNS عن بُعد
      sock.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, Buffer.from([port >> 8, port & 255])]));
      const r = await readBytes(sock, 4, timeout);
      if (r[1] !== 0) throw new Error('ERR_PROXY_CONNECT_SOCKS' + r[1]);
      const atyp = r[3];
      const len = atyp === 1 ? 4 : atyp === 4 ? 16 : (await readBytes(sock, 1, timeout))[0];
      await readBytes(sock, len + 2, timeout);
    } else if (up.type === 'socks4') {
      const user = Buffer.from(up.username || '');
      const ip4 = net.isIPv4(host);
      const head = Buffer.from([4, 1, port >> 8, port & 255, ...(ip4 ? host.split('.').map(Number) : [0, 0, 0, 1])]);
      const parts = [head, user, Buffer.from([0])];
      if (!ip4) parts.push(Buffer.from(host), Buffer.from([0])); // SOCKS4a
      sock.write(Buffer.concat(parts));
      const r = await readBytes(sock, 8, timeout);
      if (r[1] !== 0x5a) throw new Error('ERR_PROXY_CONNECT_SOCKS4');
    }
    return sock;
  } catch (e) {
    sock.destroy();
    throw e;
  }
}

// ---------- جسر محلي: المتصفح ← 127.0.0.1:port ← البروكسي الحقيقي ----------
class ProxyBridge extends EventEmitter {
  constructor(upstream, { timeout = 20000 } = {}) {
    super();
    this.upstream = upstream;
    this.timeout = timeout;
    this.bytesUp = 0;
    this.bytesDown = 0;
    this.errors = 0;
    this.lastError = null;
    this.sockets = new Set();
  }

  _meter(sock) {
    sock.on('data', (d) => { this.bytesDown += d.length; });
    const w = sock.write.bind(sock);
    sock.write = (chunk, ...a) => { if (chunk) this.bytesUp += Buffer.byteLength(chunk); return w(chunk, ...a); };
    this.sockets.add(sock);
    sock.on('close', () => this.sockets.delete(sock));
  }

  _fail(e) {
    this.errors++;
    this.lastError = { at: Date.now(), message: e.message };
    this.emit('upstream-error', e);
  }

  start() {
    this.server = http.createServer((req, res) => this._onHttp(req, res));
    this.server.on('connect', (req, client, head) => this._onConnect(req, client, head));
    this.server.on('clientError', (e, s) => s.destroy());
    return new Promise((resolve, reject) => {
      this.server.listen(0, '127.0.0.1', () => { this.port = this.server.address().port; resolve(this.port); });
      this.server.once('error', reject);
    });
  }

  async _onConnect(req, client, head) {
    client.on('error', () => {});
    const [host, port] = splitHostPort(req.url);
    let up;
    try { up = await connectVia(this.upstream, host, Number(port), this.timeout); }
    catch (e) { this._fail(e); client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return; }
    up.on('error', () => client.destroy());
    this._meter(up);
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) up.write(head);
    up.pipe(client); client.pipe(up);
    up.resume();
  }

  async _onHttp(req, res) {
    let url;
    try { url = new URL(req.url); } catch { res.writeHead(400); return res.end(); }
    let up;
    try { up = await connectVia(this.upstream, url.hostname, Number(url.port || 80), this.timeout); }
    catch (e) { this._fail(e); res.writeHead(502); return res.end(); }
    up.on('error', () => req.socket.destroy());
    this._meter(up);
    const lines = [`${req.method} ${url.pathname}${url.search} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      if (/^(proxy-|connection$|keep-alive$)/i.test(k)) continue;
      lines.push(`${k}: ${req.rawHeaders[i + 1]}`);
    }
    lines.push('Connection: close');
    up.write(lines.join('\r\n') + '\r\n\r\n');
    req.pipe(up, { end: false });
    const client = req.socket;
    res.detachSocket?.(client);
    up.pipe(client);
    up.on('end', () => client.end());
    up.resume();
  }

  stats() { return { bytesUp: this.bytesUp, bytesDown: this.bytesDown, errors: this.errors, lastError: this.lastError }; }

  stop() {
    for (const s of this.sockets) s.destroy();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}

// ---------- طلب HTTPS عبر بروكسي (لاختبار البروكسي ومعرفة موقعه) ----------
async function fetchVia(up, url, { timeout = 15000, headers = {} } = {}) {
  const u = new URL(url);
  const secure = u.protocol === 'https:';
  const port = Number(u.port || (secure ? 443 : 80));
  const t0 = Date.now();
  const raw = await connectVia(up, u.hostname, port, timeout);
  const sock = secure ? await new Promise((resolve, reject) => {
    const s = tls.connect({ socket: raw, servername: u.hostname });
    s.once('secureConnect', () => resolve(s));
    s.once('error', reject);
    raw.resume();
  }) : raw;
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: u.hostname, path: u.pathname + u.search, method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json', Connection: 'close', Host: u.host, ...headers },
      createConnection: () => sock
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body, latency: Date.now() - t0 }));
    });
    req.setTimeout(timeout, () => req.destroy(new Error('ERR_PROXY_TIMEOUT')));
    req.on('error', reject);
    req.end();
    setImmediate(() => sock.resume()); // المقبس متوقف بعد المصافحة؛ نستأنفه بعد أن يربط http مستمعيه
  });
}

// مزودو معرفة الموقع من IP (مع بديل احتياطي)
const GEO_PROVIDERS = [
  { url: 'https://ipwho.is/', map: (j) => j.success === false ? null : ({ ip: j.ip, country: j.country, countryCode: j.country_code, region: j.region, city: j.city, lat: j.latitude, lon: j.longitude, timezone: j.timezone && j.timezone.id }) },
  { url: 'https://ipinfo.io/json', map: (j) => { const [lat, lon] = String(j.loc || ',').split(',').map(Number); return { ip: j.ip, country: j.country, countryCode: j.country, region: j.region, city: j.city, lat, lon, timezone: j.timezone }; } }
];

async function checkProxy(up, { timeout = 15000 } = {}) {
  const providers = process.env.MYLOGIN_GEO_URL
    ? [{ url: process.env.MYLOGIN_GEO_URL, map: (j) => j }]
    : GEO_PROVIDERS;
  let lastErr;
  for (const p of providers) {
    try {
      const r = await fetchVia(up, p.url, { timeout });
      if (r.status !== 200) throw new Error('ERR_GEO_HTTP_' + r.status);
      const geo = p.map(JSON.parse(r.body));
      if (!geo || !geo.ip) throw new Error('ERR_GEO_BAD');
      return { ok: true, at: Date.now(), latency: r.latency, ...geo };
    } catch (e) { lastErr = e; }
  }
  return { ok: false, at: Date.now(), error: lastErr ? lastErr.message : 'ERR_PROXY' };
}

// لغة مناسبة لبلد الـ IP (للضبط التلقائي)
const COUNTRY_LANGS = {
  US: ['en-US', 'en'], GB: ['en-GB', 'en'], CA: ['en-CA', 'en', 'fr'], AU: ['en-AU', 'en'], IE: ['en-IE', 'en'],
  FR: ['fr-FR', 'fr', 'en'], BE: ['fr-BE', 'fr', 'nl', 'en'], CH: ['de-CH', 'de', 'fr', 'en'], DE: ['de-DE', 'de', 'en'], AT: ['de-AT', 'de', 'en'],
  ES: ['es-ES', 'es', 'en'], MX: ['es-MX', 'es', 'en'], AR: ['es-AR', 'es', 'en'], IT: ['it-IT', 'it', 'en'], PT: ['pt-PT', 'pt', 'en'], BR: ['pt-BR', 'pt', 'en'],
  NL: ['nl-NL', 'nl', 'en'], PL: ['pl-PL', 'pl', 'en'], TR: ['tr-TR', 'tr', 'en'], RU: ['ru-RU', 'ru', 'en'], UA: ['uk-UA', 'uk', 'en'],
  JP: ['ja-JP', 'ja', 'en'], KR: ['ko-KR', 'ko', 'en'], CN: ['zh-CN', 'zh', 'en'], IN: ['en-IN', 'en', 'hi'], ID: ['id-ID', 'id', 'en'],
  TN: ['ar-TN', 'ar', 'fr', 'en'], MA: ['ar-MA', 'ar', 'fr', 'en'], DZ: ['ar-DZ', 'ar', 'fr', 'en'], EG: ['ar-EG', 'ar', 'en'], SA: ['ar-SA', 'ar', 'en'], AE: ['ar-AE', 'ar', 'en']
};
const langsForCountry = (cc) => COUNTRY_LANGS[(cc || '').toUpperCase()] || ['en-US', 'en'];

module.exports = { parseProxyLine, parseProxyList, fromServer, connectVia, ProxyBridge, fetchVia, checkProxy, langsForCountry, TYPES };
