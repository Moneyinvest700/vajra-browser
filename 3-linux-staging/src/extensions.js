// مكتبة الإضافات: تثبيت من مجلد / zip / crx / متجر كروم، إصدارات متعددة، تفعيل وتعطيل، ربط بالبروفايلات
// Extension library: install from folder / .zip / .crx / Chrome Web Store, versioning, enable/disable, per-profile assignment.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const AdmZip = require('adm-zip');

function readManifest(dir) {
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) throw new Error('ERR_EXT_NO_MANIFEST');
  const m = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  let name = m.name || 'Extension';
  const msg = name.match(/^__MSG_(.+)__$/);
  if (msg) {
    const loc = m.default_locale || 'en';
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(dir, '_locales', loc, 'messages.json'), 'utf8'));
      const key = Object.keys(msgs).find((k) => k.toLowerCase() === msg[1].toLowerCase());
      if (key) name = msgs[key].message;
    } catch {}
  }
  return { name, version: m.version || '0', manifestVersion: m.manifest_version, description: m.description || '' };
}

// CRX2/CRX3 → محتوى zip
function crxToZip(buf) {
  if (buf.subarray(0, 4).toString() !== 'Cr24') return buf; // zip عادي
  const ver = buf.readUInt32LE(4);
  if (ver === 3) return buf.subarray(12 + buf.readUInt32LE(8));
  if (ver === 2) return buf.subarray(16 + buf.readUInt32LE(8) + buf.readUInt32LE(12));
  throw new Error('ERR_EXT_BAD_CRX');
}

function findManifestRoot(dir) {
  if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  const subs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  if (subs.length === 1) return findManifestRoot(path.join(dir, subs[0].name));
  throw new Error('ERR_EXT_NO_MANIFEST');
}

class ExtensionLibrary {
  constructor(store) {
    this.store = store;
    this.dir = store.extensionsDir;
  }

  list() { return this.store.data.extensions; }

  _install(srcDir, source) {
    const root = findManifestRoot(srcDir);
    const info = readManifest(root);
    // نفس الإضافة (بالاسم) = إصدار جديد لها
    let ext = this.list().find((e) => e.name === info.name && e.source.kind === source.kind && (source.kind !== 'store' || e.source.id === source.id));
    const vdir = path.join(this.dir, ext ? ext.id : (ext = null, crypto.randomUUID()), info.version);
    const id = path.basename(path.dirname(vdir));
    fs.rmSync(vdir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(vdir), { recursive: true });
    fs.cpSync(root, vdir, { recursive: true });
    if (ext) {
      ext.versions = [...new Set([...(ext.versions || []), info.version])];
      ext.activeVersion = info.version;
      ext.path = vdir;
      ext.updatedAt = Date.now();
      this.store.log('extension.version', null, { name: ext.name, version: info.version });
      return ext;
    }
    return this.store.addExtension({
      id, name: info.name, description: info.description, version: info.version, versions: [info.version], activeVersion: info.version,
      manifestVersion: info.manifestVersion, path: vdir, enabled: true, source, createdAt: Date.now(), updatedAt: Date.now()
    });
  }

  addFromFolder(folder) { return this._install(folder, { kind: 'folder', path: folder }); }

  addFromFile(file) {
    const buf = crxToZip(fs.readFileSync(file));
    const tmp = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
    try {
      new AdmZip(buf).extractAllTo(tmp, true);
      return this._install(tmp, { kind: 'file', file: path.basename(file) });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // متجر كروم: يقبل رابط الصفحة أو المعرّف (32 حرفاً)
  async addFromStore(input, chromeMajor = 130) {
    const m = String(input).match(/([a-p]{32})/);
    if (!m) throw new Error('ERR_EXT_BAD_ID');
    const id = m[1];
    const url = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chromeMajor}.0.0.0&acceptformat=crx2,crx3&x=id%3D${id}%26uc`;
    const buf = await download(url);
    const tmp = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
    try {
      new AdmZip(crxToZip(buf)).extractAllTo(tmp, true);
      return this._install(tmp, { kind: 'store', id });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  setEnabled(id, enabled) { return this.store.updateExtension(id, { enabled: !!enabled }); }

  setVersion(id, version) {
    const e = this.list().find((x) => x.id === id);
    if (!e || !(e.versions || []).includes(version)) throw new Error('ERR_NOT_FOUND');
    return this.store.updateExtension(id, { activeVersion: version, version, path: path.join(this.dir, id, version) });
  }

  removeVersion(id, version) {
    const e = this.list().find((x) => x.id === id);
    if (!e) throw new Error('ERR_NOT_FOUND');
    if (e.versions.length === 1) return this.remove(id);
    fs.rmSync(path.join(this.dir, id, version), { recursive: true, force: true });
    const versions = e.versions.filter((v) => v !== version);
    const active = e.activeVersion === version ? versions[versions.length - 1] : e.activeVersion;
    return this.store.updateExtension(id, { versions, activeVersion: active, version: active, path: path.join(this.dir, id, active) });
  }

  remove(id) { this.store.removeExtension(id); fs.rmSync(path.join(this.dir, id), { recursive: true, force: true }); }

  // ربط جماعي: add | remove | set
  assign(profileIds, extIds, mode = 'add') {
    for (const pid of profileIds) {
      const p = this.store.must(pid);
      let ids = new Set(p.extensionIds);
      if (mode === 'set') ids = new Set(extIds);
      else if (mode === 'add') extIds.forEach((x) => ids.add(x));
      else extIds.forEach((x) => ids.delete(x));
      p.extensionIds = [...ids];
    }
    this.store.log('extension.assign', null, { profiles: profileIds.length, extensions: extIds.length, mode });
  }

  // مسارات الإضافات المفعّلة لبروفايل (عزل: كل بروفايل له تخزين إضافات خاص داخل مجلده)
  pathsFor(profile) {
    return profile.extensionIds
      .map((id) => this.list().find((e) => e.id === id))
      .filter((e) => e && e.enabled && fs.existsSync(e.path))
      .map((e) => e.path);
  }
}

function download(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).href, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('ERR_EXT_DOWNLOAD_' + res.statusCode)); }
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

module.exports = { ExtensionLibrary, readManifest, crxToZip };
