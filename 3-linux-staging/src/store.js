// تخزين بيانات التطبيق (الإصدار 2) مع ترحيل تلقائي من الإصدار 1
// App data store (schema v2) with automatic migration from v1.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generateFingerprint, normalizeFingerprint, isSafari } = require('./fingerprint');
// Safari = محرك WebKit؛ آيفون لا يعمل إلا بـ Safari
const wantsSafari = (engine, os) => engine === 'webkit' || os === 'ios';

const SCHEMA = 2;
const uid = () => crypto.randomUUID();
const clone = (o) => JSON.parse(JSON.stringify(o));

const DEFAULT_STATUSES = [
  { id: 'new', name: 'New', color: '#8a90a8' },
  { id: 'active', name: 'Active', color: '#34d399' },
  { id: 'warming', name: 'Warming', color: '#ffcc4d' },
  { id: 'banned', name: 'Banned', color: '#ff5c7a' }
];

const DEFAULT_SETTINGS = {
  lang: 'ar',
  apiEnabled: false,
  apiPort: 36912,
  apiToken: '',
  auditRetentionDays: 90,
  trashRetentionDays: 30,
  autoBackup: { enabled: false, everyHours: 24, keep: 7, passphrase: '' },
  notifications: { crash: true, proxyFail: true, botDone: true },
  maxConcurrent: 20,
  costPerGB: 0,
  currency: 'USD'
};

const PROFILE_DEFAULTS = {
  os: 'windows',
  startUrl: 'https://browserleaks.com/canvas',
  proxyId: null,
  blockImages: false,
  restoreSession: true,
  headless: false,
  engine: 'auto',
  languageMode: 'manual',
  timezoneMode: 'manual',
  webrtc: 'proxy',
  geolocationMode: 'prompt'
};

class Store {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.file = path.join(baseDir, 'profiles.json');
    this.profilesDir = path.join(baseDir, 'profiles');
    this.snapshotsDir = path.join(baseDir, 'snapshots');
    this.extensionsDir = path.join(baseDir, 'extensions');
    this.backupsDir = path.join(baseDir, 'backups');
    for (const d of [this.profilesDir, this.snapshotsDir, this.extensionsDir, this.backupsDir]) fs.mkdirSync(d, { recursive: true });
    this.data = this._migrate(this._load());
    this._purge();
    this._save();
  }

  // ---------- تحميل / حفظ ----------
  _load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch {
      // محاولة الاستعادة من آخر نسخة سليمة
      try { return JSON.parse(fs.readFileSync(this.file + '.bak', 'utf8')); } catch { return {}; }
    }
  }

  _save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    if (fs.existsSync(this.file)) { try { fs.copyFileSync(this.file, this.file + '.bak'); } catch {} }
    fs.renameSync(tmp, this.file);
  }

  _migrate(d) {
    d.profiles = d.profiles || [];
    d.proxies = d.proxies || [];
    d.folders = d.folders || [];
    d.statuses = d.statuses || clone(DEFAULT_STATUSES);
    d.templates = d.templates || [];
    d.extensions = d.extensions || [];
    d.audit = d.audit || [];
    d.snapshots = d.snapshots || [];
    d.settings = { ...clone(DEFAULT_SETTINGS), ...(d.settings || {}) };
    d.settings.autoBackup = { ...DEFAULT_SETTINGS.autoBackup, ...(d.settings.autoBackup || {}) };
    d.settings.notifications = { ...DEFAULT_SETTINGS.notifications, ...(d.settings.notifications || {}) };
    if (!d.settings.apiToken) d.settings.apiToken = crypto.randomBytes(24).toString('hex');
    d.defaults = { ...PROFILE_DEFAULTS, ...(d.defaults || {}) };
    for (const p of d.profiles) this._normalizeProfile(p);
    d.schema = SCHEMA;
    return d;
  }

  _normalizeProfile(p) {
    p.notes = p.notes || '';
    p.tags = p.tags || [];
    p.color = p.color || '#2f7bff';
    p.folderId = p.folderId ?? null;
    p.statusId = p.statusId ?? 'new';
    p.favorite = !!p.favorite;
    p.locked = !!p.locked;
    p.deletedAt = p.deletedAt ?? null;
    p.proxyId = p.proxyId ?? null;
    p.proxy = p.proxy ?? null;
    p.bookmarks = p.bookmarks || [];
    p.extensionIds = p.extensionIds || [];
    p.blockImages = !!p.blockImages;
    p.restoreSession = p.restoreSession !== false;
    p.headless = !!p.headless;
    p.engine = p.engine || 'auto';
    p.launchCount = p.launchCount || 0;
    p.runSeconds = p.runSeconds || 0;
    p.lastError = p.lastError ?? null;
    p.order = p.order ?? 0;
    p.updatedAt = p.updatedAt || p.createdAt || Date.now();
    normalizeFingerprint(p.fingerprint);
    return p;
  }

  _purge() {
    const now = Date.now();
    const s = this.data.settings;
    const auditCut = now - s.auditRetentionDays * 864e5;
    this.data.audit = this.data.audit.filter((a) => a.at >= auditCut).slice(-20000);
    const trashCut = now - s.trashRetentionDays * 864e5;
    for (const p of this.data.profiles.filter((p) => p.deletedAt && p.deletedAt < trashCut)) this.purgeProfile(p.id, true);
  }

  // ---------- سجل النشاط ----------
  log(action, profileId = null, detail = null, actor = 'app') {
    const e = { id: uid(), at: Date.now(), action, profileId, detail, actor };
    this.data.audit.push(e);
    if (this.data.audit.length > 20000) this.data.audit.splice(0, this.data.audit.length - 20000);
    this._save();
    return e;
  }
  auditList({ profileId, limit = 500 } = {}) {
    let a = this.data.audit;
    if (profileId) a = a.filter((x) => x.profileId === profileId);
    return a.slice(-limit).reverse();
  }

  // ---------- البروفايلات ----------
  list({ includeDeleted = false } = {}) {
    return this.data.profiles.filter((p) => includeDeleted || !p.deletedAt);
  }
  trash() { return this.data.profiles.filter((p) => p.deletedAt); }
  get(id) { return this.data.profiles.find((p) => p.id === id); }
  must(id) { const p = this.get(id); if (!p) throw new Error('ERR_NOT_FOUND'); return p; }
  userDataDir(id) { return path.join(this.profilesDir, id); }

  create(input = {}) {
    const d = this.data.defaults;
    const tpl = input.templateId ? this.data.templates.find((t) => t.id === input.templateId) : null;
    const base = { ...d, ...(tpl ? tpl.config : {}), ...stripUndef(input) };
    const safari = wantsSafari(base.engine, base.os);
    const fp = generateFingerprint(base.os, { browser: safari ? 'safari' : 'chrome' });
    if (safari) base.engine = 'webkit';
    // تطبيق إعدادات افتراضية/قالب على البصمة
    if (base.timezoneMode) fp.timezoneMode = base.timezoneMode;
    if (base.languageMode) fp.languageMode = base.languageMode;
    if (base.webrtc) fp.webrtc = base.webrtc;
    if (base.geolocationMode) fp.geolocation.mode = base.geolocationMode;
    if (input.fingerprint) Object.assign(fp, input.fingerprint);
    const profile = this._normalizeProfile({
      id: uid(),
      name: input.name || `Profile ${this.data.profiles.length + 1}`,
      notes: base.notes || '',
      tags: base.tags || [],
      color: base.color || '#2f7bff',
      startUrl: base.startUrl || '',
      folderId: base.folderId || null,
      statusId: base.statusId || 'new',
      proxyId: base.proxyId || null,
      proxy: base.proxy || null,
      bookmarks: base.bookmarks || [],
      extensionIds: base.extensionIds || [],
      blockImages: !!base.blockImages,
      restoreSession: base.restoreSession !== false,
      headless: !!base.headless,
      engine: base.engine || 'auto',
      fingerprint: fp,
      createdAt: Date.now(),
      lastOpened: null,
      order: -Date.now()
    });
    this.data.profiles.unshift(profile);
    this.log('profile.create', profile.id, { name: profile.name });
    return profile;
  }

  update(id, patch) {
    const p = this.must(id);
    if (p.locked && !('locked' in patch && Object.keys(patch).length === 1)) throw new Error('ERR_LOCKED');
    const fpPatch = patch.fingerprint;
    const rest = { ...patch };
    delete rest.fingerprint; delete rest.id; delete rest.createdAt;
    Object.assign(p, rest, { updatedAt: Date.now() });
    if (fpPatch) {
      const geo = fpPatch.geolocation ? { ...p.fingerprint.geolocation, ...fpPatch.geolocation } : p.fingerprint.geolocation;
      const screen = fpPatch.screen ? { ...p.fingerprint.screen, ...fpPatch.screen } : p.fingerprint.screen;
      const webgl = fpPatch.webgl ? { ...p.fingerprint.webgl, ...fpPatch.webgl } : p.fingerprint.webgl;
      const md = fpPatch.mediaDevices ? { ...p.fingerprint.mediaDevices, ...fpPatch.mediaDevices } : p.fingerprint.mediaDevices;
      Object.assign(p.fingerprint, fpPatch, { geolocation: geo, screen, webgl, mediaDevices: md });
    }
    // تغيّر نوع المتصفح (Chrome ↔ Safari): نولّد بصمة مطابقة للمحرك الجديد
    if (wantsSafari(p.engine, p.fingerprint.os) !== isSafari(p.fingerprint)) this.regenerateFingerprint(id, p.engine === 'webkit' && !['macos', 'ios'].includes(p.fingerprint.os) ? 'macos' : (p.engine !== 'webkit' && p.fingerprint.os === 'ios' ? 'macos' : p.fingerprint.os));
    this._normalizeProfile(p);
    this.log('profile.update', id, { fields: Object.keys(patch) });
    return p;
  }

  bulkUpdate(ids, patch) {
    const done = [], failed = [];
    for (const id of ids) {
      try { this.update(id, patch); done.push(id); } catch (e) { failed.push({ id, error: e.message }); }
    }
    return { done, failed };
  }

  regenerateFingerprint(id, os) {
    const p = this.must(id);
    if (p.locked) throw new Error('ERR_LOCKED');
    const old = p.fingerprint;
    const target = os || old.os;
    if (target === 'ios') p.engine = 'webkit';
    else if (p.engine === 'webkit' && target !== 'macos') p.engine = 'auto';
    const fp = generateFingerprint(target, { browser: wantsSafari(p.engine, target) ? 'safari' : 'chrome' });
    // نحتفظ بالخيارات التي اختارها المستخدم
    for (const k of ['canvasMode', 'audioMode', 'webglMode', 'webrtc', 'timezoneMode', 'languageMode', 'localFonts', 'mediaDevicesMode']) fp[k] = old[k];
    fp.geolocation = { ...old.geolocation };
    if (old.timezoneMode === 'manual') fp.timezone = old.timezone;
    p.fingerprint = fp;
    p.updatedAt = Date.now();
    this.log('profile.regen', id, { os: fp.os });
    return p;
  }

  clone(id) {
    const src = this.must(id);
    const p = this.create({
      name: src.name + ' (2)', os: src.fingerprint.os, proxy: src.proxy, proxyId: src.proxyId,
      notes: src.notes, tags: [...src.tags], color: src.color, startUrl: src.startUrl, folderId: src.folderId,
      bookmarks: clone(src.bookmarks), extensionIds: [...src.extensionIds], blockImages: src.blockImages,
      engine: src.engine
    });
    for (const k of ['canvasMode', 'audioMode', 'webglMode', 'webrtc', 'timezoneMode', 'languageMode', 'localFonts', 'mediaDevicesMode']) p.fingerprint[k] = src.fingerprint[k];
    this._save();
    return p;
  }

  remove(id) { // سلة المحذوفات
    const p = this.must(id);
    if (p.locked) throw new Error('ERR_LOCKED');
    p.deletedAt = Date.now();
    this.log('profile.trash', id, { name: p.name });
  }

  restore(id) {
    const p = this.must(id);
    p.deletedAt = null;
    this.log('profile.restore', id, { name: p.name });
    return p;
  }

  purgeProfile(id, silent = false) {
    const p = this.get(id);
    this.data.profiles = this.data.profiles.filter((x) => x.id !== id);
    fs.rmSync(this.userDataDir(id), { recursive: true, force: true });
    if (!silent) this.log('profile.purge', id, { name: p && p.name });
    else this._save();
  }

  reorder(ids) {
    ids.forEach((id, i) => { const p = this.get(id); if (p) p.order = i; });
    this._save();
  }

  // ---------- المجلدات والحالات ----------
  addFolder(name) { const f = { id: uid(), name }; this.data.folders.push(f); this.log('folder.create', null, { name }); return f; }
  renameFolder(id, name) { const f = this.data.folders.find((x) => x.id === id); if (!f) throw new Error('ERR_NOT_FOUND'); f.name = name; this._save(); return f; }
  removeFolder(id) {
    this.data.folders = this.data.folders.filter((f) => f.id !== id);
    for (const p of this.data.profiles) if (p.folderId === id) p.folderId = null;
    this.log('folder.delete', null, { id });
  }
  setStatuses(list) { this.data.statuses = list.filter((s) => s.id && s.name); this._save(); return this.data.statuses; }

  // ---------- البروكسيات المحفوظة ----------
  addProxy(px) {
    const p = { id: uid(), name: px.name || `${px.host}:${px.port}`, type: px.type || 'http', host: px.host, port: Number(px.port), username: px.username || '', password: px.password || '', lastCheck: null, history: [], createdAt: Date.now() };
    this.data.proxies.push(p);
    this.log('proxy.create', null, { name: p.name });
    return p;
  }
  updateProxy(id, patch) {
    const p = this.data.proxies.find((x) => x.id === id);
    if (!p) throw new Error('ERR_NOT_FOUND');
    Object.assign(p, patch, { id });
    this._save();
    return p;
  }
  recordProxyCheck(id, result) {
    const p = this.data.proxies.find((x) => x.id === id);
    if (!p) return;
    p.lastCheck = result;
    p.history = [...(p.history || []), { at: result.at, ok: result.ok, latency: result.latency }].slice(-50);
    this._save();
  }
  removeProxy(id) {
    this.data.proxies = this.data.proxies.filter((p) => p.id !== id);
    for (const p of this.data.profiles) if (p.proxyId === id) p.proxyId = null;
    this.log('proxy.delete', null, { id });
  }
  getProxy(id) { return this.data.proxies.find((p) => p.id === id); }

  // البروكسي الفعلي للبروفايل (محفوظ أو مخصّص)
  resolveProxy(profile) {
    if (profile.proxyId) {
      const px = this.getProxy(profile.proxyId);
      if (px) return { server: `${px.type}://${px.host}:${px.port}`, username: px.username, password: px.password, id: px.id };
    }
    return profile.proxy && profile.proxy.server ? profile.proxy : null;
  }

  // ---------- القوالب والإعدادات الافتراضية ----------
  saveTemplate(name, config) { const t = { id: uid(), name, config: stripUndef(config) }; this.data.templates.push(t); this._save(); return t; }
  removeTemplate(id) { this.data.templates = this.data.templates.filter((t) => t.id !== id); this._save(); }
  setDefaults(d) { this.data.defaults = { ...PROFILE_DEFAULTS, ...stripUndef(d) }; this._save(); return this.data.defaults; }
  resetDefaults() { this.data.defaults = { ...PROFILE_DEFAULTS }; this._save(); return this.data.defaults; }

  // ---------- الإضافات ----------
  addExtension(ext) { this.data.extensions.push(ext); this.log('extension.add', null, { name: ext.name, version: ext.version }); return ext; }
  updateExtension(id, patch) { const e = this.data.extensions.find((x) => x.id === id); if (!e) throw new Error('ERR_NOT_FOUND'); Object.assign(e, patch); this._save(); return e; }
  removeExtension(id) {
    const e = this.data.extensions.find((x) => x.id === id);
    this.data.extensions = this.data.extensions.filter((x) => x.id !== id);
    for (const p of this.data.profiles) p.extensionIds = p.extensionIds.filter((x) => x !== id);
    if (e) fs.rmSync(e.path, { recursive: true, force: true });
    this.log('extension.remove', null, { name: e && e.name });
  }

  // ---------- الإعدادات ----------
  setSettings(patch) { this.data.settings = { ...this.data.settings, ...patch }; this._save(); return this.data.settings; }

  save() { this._save(); }
}

function stripUndef(o) {
  const r = {};
  for (const [k, v] of Object.entries(o || {})) if (v !== undefined) r[k] = v;
  return r;
}

module.exports = { Store, DEFAULT_STATUSES };
