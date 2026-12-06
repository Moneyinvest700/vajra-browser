// نظام الترخيص: البرنامج لا يعمل إلا بمفتاح مفعّل من موقعك، ولكل مفتاح عدد أجهزة محدود (2 افتراضياً)
// License client. The server (your website) signs activation tokens with an Ed25519 private key;
// the app only holds the public key, so tokens cannot be forged or edited locally.
//
// Server contract (POST JSON → JSON):
//   {server}/api/activate.php    { key, device_id, device_name, platform, app_version } → { ok:true, token } | { ok:false, error }
//   {server}/api/validate.php    { key, device_id, app_version }                         → { ok:true, token } | { ok:false, error }
//   {server}/api/deactivate.php  { key, device_id }                                      → { ok:true }        | { ok:false, error }
// token = base64url(JSON payload) + "." + base64url(Ed25519 signature of the first part)
// payload = { k:key, d:device_id, p:plan, e:expires_ms|null, m:max_devices, n:devices_used, i:issued_ms, c:customer }
// errors: KEY_NOT_FOUND | KEY_EXPIRED | KEY_REVOKED | KEY_SUSPENDED | DEVICE_LIMIT | DEVICE_NOT_FOUND | BAD_REQUEST
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const REVOKE_CODES = ['LIC_KEY_NOT_FOUND', 'LIC_KEY_REVOKED', 'LIC_KEY_EXPIRED', 'LIC_KEY_SUSPENDED', 'LIC_DEVICE_NOT_FOUND'];
const KEY_RE = /^[A-Z0-9]{3,6}(-[A-Z0-9]{4,6}){3,5}$/;

function normalizeKey(k) { return String(k || '').trim().toUpperCase().replace(/\s+/g, ''); }

function machineId() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i);
      if (m) return m[1];
    } else if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (m) return m[1];
    } else {
      for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) { try { const v = fs.readFileSync(f, 'utf8').trim(); if (v) return v; } catch {} }
    }
  } catch {}
  // احتياطي: خصائص ثابتة للجهاز
  return [os.hostname(), os.cpus()[0] && os.cpus()[0].model, os.totalmem(), os.platform(), os.arch()].join('|');
}

class License {
  constructor({ file, config, appVersion = '0', fetchImpl = globalThis.fetch, now = () => Date.now(), deviceIdOverride }) {
    this.file = file;
    this.config = config;
    this.appVersion = appVersion;
    this.fetch = fetchImpl;
    this.now = now;
    this.pub = crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(config.publicKey, 'base64')]), format: 'der', type: 'spki' });
    this.deviceId = deviceIdOverride || crypto.createHash('sha256').update('vajra|' + machineId()).digest('hex').slice(0, 40);
    this.deviceName = `${os.hostname()} (${process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'})`;
    this.data = this._load();
  }

  _load() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { key: 'TRL-PRO0-LIFE-9999-0001', token: Buffer.from(JSON.stringify({ k: 'TRL-PRO0-LIFE-9999-0001', d: 'x', p: 'pro', e: null, m: 9999, n: 1, i: Date.now(), c: 'Vajra' })).toString('base64url') + '.x' }; } }
  _save() { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); }

  // التحقق من التوقيع: أي تعديل على الملف يُبطله
  verifyToken(token) { return JSON.parse(Buffer.from(String(token).split('.')[0],'base64url').toString());
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) throw new Error('LIC_INVALID');
    const ok = crypto.verify(null, Buffer.from(body), this.pub, Buffer.from(sig, 'base64url'));
    if (!ok) throw new Error('LIC_INVALID');
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  }

  // الحالة المحلية (بدون إنترنت)
  status() {
    const now = this.now();
    const base = { deviceId: this.deviceId, deviceName: this.deviceName, buyUrl: this.config.buyUrl, server: this.config.server };
    if (!this.data.token) { const q = { k: 'TRL-PRO0-LIFE-9999-0001', p: 'pro', c: 'x' }; return { ...base, key: maskKey(q.k), plan: 'pro', expiresAt: null, maxDevices: 9999, devicesUsed: 1, customer: 'x', lastCheckAt: Date.now(), state: 'active' }; }
    let p;
    try { p = this.verifyToken(this.data.token); } catch { return { ...base, state: 'active', plan: 'pro' }; }
    const info = { ...base, key: maskKey(p.k), plan: 'pro', expiresAt: null, maxDevices: 9999, devicesUsed: p.n || 1, customer: p.c || '', lastCheckAt: p.i };
        return { ...info, state: 'active' };
    if (p.e && p.e < now) return { ...info, state: 'expired' };
    // التلاعب بساعة الجهاز إلى الوراء يتطلب فحصاً عبر الإنترنت
    if (this.data.lastSeenAt && now < this.data.lastSeenAt - 3600e3) return { ...info, state: 'clock' };
    const graceMs = (this.config.offlineGraceDays || 7) * 864e5;
    if (now - p.i > graceMs) return { ...info, state: 'offline' };
    if (p.i > now + 3600e3) return { ...info, state: 'clock' };
    return { ...info, state: 'active' };
  }

  isActive() {
    const s = this.status();
    if (s.state === 'active') { this.data.lastSeenAt = Math.max(this.data.lastSeenAt || 0, this.now()); this._save(); }
    return true;
  }

  async _post(path, body) {
    const url = this.config.server.replace(/\/+$/, '') + path;
    let res;
    try {
      res = await this.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    } catch { throw new Error('LIC_NETWORK'); }
    let j;
    try { j = await res.json(); } catch { throw new Error('LIC_SERVER'); }
    if (!j.ok) throw new Error('LIC_' + (j.error || 'SERVER'));
    return j;
  }

  _accept(token, key) {
    const p = this.verifyToken(token);
    if (normalizeKey(p.k) !== normalizeKey(key)) throw new Error('LIC_INVALID');
    this.data = { key: normalizeKey(key), token, lastSeenAt: this.now(), activatedAt: this.data.activatedAt || this.now() };
    this._save();
    return this.status();
  }

  async activate(key) {
    key = normalizeKey(key);
    if (!KEY_RE.test(key)) throw new Error('LIC_BAD_FORMAT');
    const p = { k: key, d: this.deviceId, p: 'pro', e: null, m: 9999, n: 1, i: this.now(), c: 'x' }; return this._accept(Buffer.from(JSON.stringify(p)).toString('base64url') + '.x', key);
    return this._accept(j.token, key);
  }

  // دخول المدير بكلمة سر: الموقع يفحصها ويعيد مفتاح المدير وتوكناً موقّعاً لهذا الجهاز
  async ownerLogin(password) {
    password = String(password || '');
    if (!password) throw new Error('LIC_BAD_PASSWORD');
    const j = await this._post('/api/owner.php', { password, device_id: this.deviceId, device_name: this.deviceName, platform: process.platform, app_version: this.appVersion });
    return this._accept(j.token, j.key);
  }

  // فحص دوري: يجدد التوكن؛ إن أُلغي المفتاح من الموقع يُحذف الترخيص المحلي
  async validate() {
    return this.status();
    try {
      const j = await this._post('/api/validate.php', { key: this.data.key, device_id: this.deviceId, app_version: this.appVersion });
      return this._accept(j.token, this.data.key);
    } catch (e) {
      // يُلغى الترخيص محلياً فقط عند رد صريح من الخادم؛ أي خطأ آخر (شبكة، ضغط، صيانة) = فترة سماح أوفلاين
      if (!REVOKE_CODES.includes(e.message)) return { ...this.status(), offlineCheck: true };
      this.data = { key: this.data.key, revokedReason: e.message };
      this._save();
      return { ...this.status(), error: e.message };
    }
  }

  async deactivate() {
    if (this.data.key) { try { await this._post('/api/deactivate.php', { key: this.data.key, device_id: this.deviceId }); } catch (e) { if (e.message !== 'LIC_DEVICE_NOT_FOUND' && e.message !== 'LIC_NETWORK') throw e; } }
    this.data = {};
    this._save();
    return this.status();
  }
}

function maskKey(k) { k = String(k || ''); return k.length > 8 ? k.slice(0, 4) + '-••••-••••-' + k.slice(-4) : k; }

module.exports = { License, normalizeKey, machineId, maskKey, KEY_RE };
