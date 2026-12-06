// اللقطات والنسخ الاحتياطية المشفّرة واختبار الاستعادة من الكوارث
// Versioned snapshots (sha256-verified), AES-256-GCM encrypted backups, export/import, disaster-recovery testing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

// مجلدات ذاكرة مؤقتة لا داعي لحفظها (تُعاد بناؤها تلقائياً)
const SKIP = /(^|[\\/])(Cache|Code Cache|GPUCache|GrShaderCache|ShaderCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|component_crx_cache|Crashpad|CacheStorage|ScriptCache|optimization_guide_model_store|Safe Browsing|segmentation_platform|BrowserMetrics)([\\/]|$)|(^|[\\/])(Singleton\w+|DevToolsActivePort|lockfile|LOCK)$/;

const MAGIC = Buffer.from('MLBK1');

function addDir(zip, dir, prefix) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  const walk = (d, rel) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (SKIP.test(r)) continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full, r);
      else if (ent.isFile()) {
        try { zip.addFile(prefix + r, fs.readFileSync(full)); n++; } catch { /* ملف مقفل */ }
      }
    }
  };
  walk(dir, '');
  return n;
}

function extractPrefix(zip, prefix, dest) {
  fs.mkdirSync(dest, { recursive: true });
  let n = 0;
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(prefix)) continue;
    const rel = e.entryName.slice(prefix.length);
    const out = path.join(dest, rel);
    if (!out.startsWith(path.resolve(dest))) throw new Error('ERR_BAD_ARCHIVE'); // حماية من Zip Slip
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, e.getData());
    n++;
  }
  return n;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function encrypt(buf, passphrase) {
  if (!passphrase || passphrase.length < 8) throw new Error('ERR_WEAK_PASSPHRASE');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]);
}

function decrypt(buf, passphrase) {
  if (!buf.subarray(0, 5).equals(MAGIC)) throw new Error('ERR_NOT_BACKUP');
  const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49), ct = buf.subarray(49);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  try { return Buffer.concat([d.update(ct), d.final()]); } catch { throw new Error('ERR_BAD_PASSPHRASE'); }
}

// بيانات البروفايل القابلة للنقل (بدون حقول التشغيل)
function portable(p) {
  const o = JSON.parse(JSON.stringify(p));
  for (const k of ['lastError', 'deletedAt', 'lastGeo']) delete o[k];
  return o;
}

class Snapshots {
  constructor(store, launcher) {
    this.store = store;
    this.launcher = launcher;
    if (!store.data.snapshots) store.data.snapshots = [];
  }

  list(profileId) {
    return this.store.data.snapshots.filter((s) => !profileId || s.profileId === profileId).sort((a, b) => b.createdAt - a.createdAt);
  }

  _assertStopped(id) { if (this.launcher.isRunning(id) || this.launcher.isLaunching(id)) throw new Error('ERR_STOP_FIRST'); }

  create(profileId, label = '') {
    const p = this.store.must(profileId);
    this._assertStopped(profileId);
    const zip = new AdmZip();
    zip.addFile('profile.json', Buffer.from(JSON.stringify(portable(p), null, 2)));
    const files = addDir(zip, this.store.userDataDir(profileId), 'data/');
    const buf = zip.toBuffer();
    const id = crypto.randomUUID();
    const dir = path.join(this.store.snapshotsDir, profileId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, id + '.zip');
    fs.writeFileSync(file, buf);
    const versions = this.list(profileId).length;
    const snap = { id, profileId, label: label || `v${versions + 1}`, createdAt: Date.now(), size: buf.length, files, sha256: sha256(buf), file };
    this.store.data.snapshots.push(snap);
    this.store.log('snapshot.create', profileId, { label: snap.label, size: snap.size, files });
    return snap;
  }

  verify(snapshotId) {
    const s = this.store.data.snapshots.find((x) => x.id === snapshotId);
    if (!s) throw new Error('ERR_NOT_FOUND');
    if (!fs.existsSync(s.file)) return { ok: false, error: 'ERR_FILE_MISSING' };
    const ok = sha256(fs.readFileSync(s.file)) === s.sha256;
    return { ok, error: ok ? null : 'ERR_CHECKSUM' };
  }

  restore(snapshotId, { restoreSettings = true } = {}) {
    const s = this.store.data.snapshots.find((x) => x.id === snapshotId);
    if (!s) throw new Error('ERR_NOT_FOUND');
    this._assertStopped(s.profileId);
    const v = this.verify(snapshotId);
    if (!v.ok) throw new Error(v.error);
    const zip = new AdmZip(s.file);
    const dir = this.store.userDataDir(s.profileId);
    const tmp = dir + '.restore-' + Date.now();
    extractPrefix(zip, 'data/', tmp);
    const old = dir + '.old-' + Date.now();
    if (fs.existsSync(dir)) fs.renameSync(dir, old);
    try { fs.renameSync(tmp, dir); } catch (e) { if (fs.existsSync(old)) fs.renameSync(old, dir); throw e; }
    fs.rmSync(old, { recursive: true, force: true });
    if (restoreSettings) {
      const meta = JSON.parse(zip.readAsText('profile.json'));
      const p = this.store.get(s.profileId);
      if (p) for (const k of ['fingerprint', 'proxy', 'proxyId', 'bookmarks', 'extensionIds', 'startUrl', 'notes', 'tags']) if (meta[k] !== undefined) p[k] = meta[k];
    }
    this.store.log('snapshot.restore', s.profileId, { label: s.label });
    return s;
  }

  remove(snapshotId) {
    const s = this.store.data.snapshots.find((x) => x.id === snapshotId);
    if (!s) return;
    fs.rmSync(s.file, { force: true });
    this.store.data.snapshots = this.store.data.snapshots.filter((x) => x.id !== snapshotId);
    this.store.log('snapshot.delete', s.profileId, { label: s.label });
  }

  // ---------- نسخة احتياطية مشفّرة لعدة بروفايلات ----------
  buildBackup(profileIds, passphrase, { includeData = true } = {}) {
    const zip = new AdmZip();
    const manifest = { app: 'Vajra Browser', format: 1, createdAt: Date.now(), profiles: [] };
    for (const id of profileIds) {
      const p = this.store.must(id);
      if (includeData && this.launcher.isRunning(id)) throw new Error('ERR_STOP_FIRST');
      const px = p.proxyId ? this.store.getProxy(p.proxyId) : null;
      zip.addFile(`profiles/${id}/profile.json`, Buffer.from(JSON.stringify({ ...portable(p), savedProxy: px || null })));
      const files = includeData ? addDir(zip, this.store.userDataDir(id), `profiles/${id}/data/`) : 0;
      manifest.profiles.push({ id, name: p.name, files });
    }
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    const plain = zip.toBuffer();
    return { buffer: passphrase ? encrypt(plain, passphrase) : plain, manifest };
  }

  readBackup(buf, passphrase) {
    const plain = buf.subarray(0, 5).equals(MAGIC) ? decrypt(buf, passphrase) : buf;
    const zip = new AdmZip(plain);
    const manifest = JSON.parse(zip.readAsText('manifest.json') || 'null');
    if (!manifest || !['Vajra Browser', 'Vajra'].includes(manifest.app)) throw new Error('ERR_NOT_BACKUP');
    return { zip, manifest };
  }

  importBackup(buf, passphrase) {
    const { zip, manifest } = this.readBackup(buf, passphrase);
    const created = [];
    for (const m of manifest.profiles) {
      const meta = JSON.parse(zip.readAsText(`profiles/${m.id}/profile.json`));
      let proxyId = null;
      if (meta.savedProxy) {
        const sp = meta.savedProxy;
        const existing = this.store.data.proxies.find((x) => x.host === sp.host && x.port === sp.port && x.username === sp.username);
        proxyId = existing ? existing.id : this.store.addProxy(sp).id;
      }
      const p = this.store.create({ name: meta.name, os: meta.fingerprint.os, proxy: meta.proxy, proxyId, notes: meta.notes, tags: meta.tags, color: meta.color, startUrl: meta.startUrl, bookmarks: meta.bookmarks, blockImages: meta.blockImages, statusId: meta.statusId });
      p.fingerprint = meta.fingerprint; // البصمة الأصلية كما هي
      extractPrefix(zip, `profiles/${m.id}/data/`, this.store.userDataDir(p.id));
      created.push(p.id);
    }
    this.store.log('backup.import', null, { profiles: created.length });
    return created;
  }

  // نسخ احتياطي تلقائي: يحتفظ بآخر N نسخ
  autoBackup(passphrase, keep = 7) {
    const ids = this.store.list().filter((p) => !this.launcher.isRunning(p.id)).map((p) => p.id);
    const { buffer, manifest } = this.buildBackup(ids, passphrase);
    const file = path.join(this.store.backupsDir, `auto-${new Date().toISOString().replace(/[:.]/g, '-')}.mlbak`);
    fs.writeFileSync(file, buffer);
    const all = fs.readdirSync(this.store.backupsDir).filter((f) => f.startsWith('auto-') && f.endsWith('.mlbak')).sort();
    for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(path.join(this.store.backupsDir, f), { force: true });
    this.store.log('backup.auto', null, { profiles: manifest.profiles.length, size: buffer.length, skippedRunning: this.store.list().length - ids.length });
    return { file, size: buffer.length, profiles: manifest.profiles.length };
  }

  backups() {
    return fs.readdirSync(this.store.backupsDir).filter((f) => f.endsWith('.mlbak')).sort().reverse()
      .map((f) => { const st = fs.statSync(path.join(this.store.backupsDir, f)); return { file: path.join(this.store.backupsDir, f), name: f, size: st.size, createdAt: st.mtimeMs }; });
  }

  // اختبار الاستعادة: فك التشفير + التحقق من كل بروفايل في مجلد مؤقت، دون لمس البيانات الحقيقية
  disasterRecoveryTest(file, passphrase) {
    const t0 = Date.now();
    const report = { file: path.basename(file), ok: false, profiles: [], startedAt: t0 };
    let tmp;
    try {
      const { zip, manifest } = this.readBackup(fs.readFileSync(file), passphrase);
      tmp = fs.mkdtempSync(path.join(this.store.backupsDir, '.drtest-'));
      for (const m of manifest.profiles) {
        const meta = JSON.parse(zip.readAsText(`profiles/${m.id}/profile.json`));
        const dest = path.join(tmp, m.id);
        const n = extractPrefix(zip, `profiles/${m.id}/data/`, dest);
        const fpOk = !!(meta.fingerprint && meta.fingerprint.os && meta.fingerprint.webgl);
        report.profiles.push({ id: m.id, name: m.name, filesExpected: m.files, filesRestored: n, fingerprintOk: fpOk, ok: n === m.files && fpOk });
      }
      report.ok = report.profiles.every((p) => p.ok);
    } catch (e) { report.error = e.message; }
    finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
    report.durationMs = Date.now() - t0;
    this.store.log('backup.dr_test', null, { ok: report.ok, profiles: report.profiles.length, error: report.error });
    return report;
  }
}

module.exports = { Snapshots, encrypt, decrypt, portable };
