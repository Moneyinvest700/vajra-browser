const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os')
app.commandLine.appendSwitch('ignore-certificate-errors');

// الانتقال من الاسم القديم Vajra: نقل مجلد البيانات مرة واحدة (البروفايلات، الكوكيز، الترخيص)
try {
  const oldDir = path.join(app.getPath('appData'), 'Vajra');
  const newDir = app.getPath('userData');
  if (oldDir !== newDir && fs.existsSync(oldDir) && !fs.existsSync(path.join(newDir, 'data'))) {
    fs.mkdirSync(path.dirname(newDir), { recursive: true });
    if (fs.existsSync(newDir)) { for (const n of fs.readdirSync(oldDir)) { const t = path.join(newDir, n); if (!fs.existsSync(t)) fs.renameSync(path.join(oldDir, n), t); } }
    else fs.renameSync(oldDir, newDir);
  }
} catch (e) { console.error('data migration failed', e); }

// Chromium المضمّن/المحمّل: داخل بيانات التطبيق (قابل للتحديث بدون إعادة تثبيت)
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(app.getPath('userData'), 'runtimes');

const { autoUpdater } = require('electron-updater');
const { Store } = require('./store');
const { Launcher } = require('./launcher');
const { EngineManager } = require('./engines');
const { ExtensionLibrary } = require('./extensions');
const { Snapshots } = require('./snapshots');
const { Synchronizer } = require('./sync');
const { CookieBot } = require('./cookiebot');
const { ApiServer } = require('./api');
const { parseProxyList, checkProxy, fromServer } = require('./proxy');
const { consistencyReport } = require('./fingerprint');
const bookmarks = require('./bookmarks');

let win, store, launcher, engines, extensions, snapshots, sync, cookieBot, api, license;
const { License } = require('./license');

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 860, minWidth: 1024, minHeight: 640,
    backgroundColor: '#0d0f17', title: 'Vajra Browser',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true, titleBarStyle: "hidden", titleBarOverlay: { color: "#151b28", symbolColor: "#eac57f", height: 30 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.maximize(); win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

const send = (ch, ...a) => win && !win.isDestroyed() && win.webContents.send(ch, ...a);

function notify(kind, title, body) {
  const n = store && store.data.settings.notifications;
  if (n && n[kind] === false) return;
  if (Notification.isSupported()) new Notification({ title, body, icon: path.join(__dirname, '..', 'build', 'icon.png') }).show();
}

// ---------- التحديث التلقائي ----------
let lastUpdate = { state: 'idle' };
let updatesEnabled = false;
function setUpdate(u) { lastUpdate = u; send('update', u); }
function setupUpdater() {
  if (!app.isPackaged) return;
  if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  updatesEnabled = true;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => setUpdate({ state: 'latest' }));
  autoUpdater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => setUpdate({ ...lastUpdate, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => setUpdate({ state: 'error', message: e.message }));
  const check = () => Promise.resolve();
  setTimeout(check, 3000);
  setInterval(check, 4 * 3600e3);
}

// ---------- حجم المجلدات (للوحة الصحة) ----------
let sizeCache = { at: 0, total: 0, profiles: {} };
function dirSize(d) {
  let n = 0;
  try {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) n += dirSize(f); else try { n += fs.statSync(f).size; } catch {}
    }
  } catch {}
  return n;
}
function sizes() {
  if (Date.now() - sizeCache.at < 120000) return sizeCache;
  const profiles = {};
  for (const p of store.list({ includeDeleted: true })) profiles[p.id] = dirSize(store.userDataDir(p.id));
  sizeCache = { at: Date.now(), total: dirSize(store.baseDir), profiles };
  return sizeCache;
}

function dashboard() {
  const now = Date.now(), day = 864e5;
  const metrics = app.getAppMetrics();
  const appCpu = metrics.reduce((s, m) => s + (m.cpu ? m.cpu.percentCPUUsage : 0), 0);
  const appMem = metrics.reduce((s, m) => s + (m.memory ? m.memory.workingSetSize : 0), 0) * 1024;
  const audit = store.data.audit;
  const recentErr = audit.filter((a) => a.at > now - day && /start_failed|crash|error|dr_test/.test(a.action) && !(a.action === 'backup.dr_test' && a.detail && a.detail.ok));
  // ترافيك يومي (14 يوماً) من سجلات الإغلاق
  const daily = {};
  for (let i = 13; i >= 0; i--) daily[new Date(now - i * day).toISOString().slice(0, 10)] = 0;
  for (const a of audit) if (a.action === 'browser.stop' || a.action === 'browser.crash') { const k = new Date(a.at).toISOString().slice(0, 10); if (k in daily) daily[k] += (a.detail && a.detail.bytes) || 0; }
  for (const id of launcher.runningIds()) daily[new Date(now).toISOString().slice(0, 10)] += launcher.info(id).traffic.total;
  const days = Object.values(daily);
  const avg7 = days.slice(-7).reduce((s, v) => s + v, 0) / 7;
  const costPerGB = Number(store.data.settings.costPerGB) || 0;
  const px = store.data.proxies;
  const healthy = px.filter((x) => x.lastCheck && x.lastCheck.ok && now - x.lastCheck.at < day);
  const failing = px.filter((x) => x.lastCheck && !x.lastCheck.ok);
  const lat = healthy.map((x) => x.lastCheck.latency).filter(Boolean);
  const sz = sizes();
  // توزيع التكلفة حسب المجلد
  const byFolder = {};
  for (const p of store.list()) { const k = p.folderId || '_'; byFolder[k] = (byFolder[k] || 0) + (p.trafficBytes || 0); }
  const lastAuto = audit.filter((a) => a.action === 'backup.auto').pop();
  const lastDR = audit.filter((a) => a.action === 'backup.dr_test').pop();
  return {
    at: now,
    system: { platform: process.platform, cpus: os.cpus().length, totalMem: os.totalmem(), freeMem: os.freemem(), load: os.loadavg(), uptime: os.uptime() },
    app: { cpuPercent: Math.round(appCpu * 10) / 10, memBytes: appMem, version: app.getVersion(), dataBytes: sz.total },
    browsers: { running: launcher.runningIds().length, max: store.data.settings.maxConcurrent, list: launcher.runningIds().map((id) => ({ ...launcher.info(id), name: (store.get(id) || {}).name })) },
    proxies: { total: px.length, healthy: healthy.length, failing: failing.length, unchecked: px.length - healthy.length - failing.length, avgLatency: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null },
    api: { running: api.running(), port: api.port, ...api.stats },
    errors24h: recentErr.length,
    recentErrors: recentErr.slice(-15).reverse(),
    traffic: { daily, avg7, forecastMonthBytes: avg7 * 30, costPerGB, forecastMonthCost: (avg7 * 30 / 1e9) * costPerGB },
    byFolder: Object.entries(byFolder).map(([k, v]) => ({ folderId: k === '_' ? null : k, bytes: v, cost: (v / 1e9) * costPerGB })),
    topProfiles: store.list().map((p) => ({ id: p.id, name: p.name, trafficBytes: (p.trafficBytes || 0) + (launcher.isRunning(p.id) ? launcher.info(p.id).traffic.total : 0), runSeconds: p.runSeconds || 0, launches: p.launchCount || 0, diskBytes: sz.profiles[p.id] || 0 })).sort((a, b) => b.trafficBytes + b.diskBytes / 10 - (a.trafficBytes + a.diskBytes / 10)).slice(0, 10),
    backups: { lastAuto: lastAuto ? lastAuto.at : null, lastDR: lastDR ? { at: lastDR.at, ...lastDR.detail } : null, autoEnabled: store.data.settings.autoBackup.enabled }
  };
}

// ---------- النسخ الاحتياطي التلقائي ----------
function autoBackupTick() {
  const ab = store.data.settings.autoBackup;
  if (!ab.enabled || !ab.passphrase) return;
  const last = store.data.audit.filter((a) => a.action === 'backup.auto').pop();
  if (last && Date.now() - last.at < ab.everyHours * 3600e3) return;
  try { snapshots.autoBackup(ab.passphrase, ab.keep); } catch (e) { store.log('backup.auto_failed', null, { error: e.message }); notify('crash', 'Vajra Browser', 'Backup failed: ' + e.message); }
}

async function applyApiSettings() {
  const s = store.data.settings;
  if (s.apiEnabled && license && license.isActive()) {
    try { await api.start(s.apiPort, s.apiToken); } catch (e) { await api.stop(); store.log('api.start_failed', null, { error: e.message }); throw new Error(e.code === 'EADDRINUSE' ? 'ERR_PORT_IN_USE' : e.message); }
  } else await api.stop();
}

// ---------- الخدمات المتاحة للواجهة ----------
function services() {
  const pick = async (opts) => { const r = await dialog.showOpenDialog(win, opts); return r.canceled ? null : r.filePaths; };
  const save = async (opts) => { const r = await dialog.showSaveDialog(win, opts); return r.canceled ? null : r.filePath; };
  const view = (p) => ({ ...p, state: launcher.state(p.id) });
  return {
    'app.info': () => ({ version: app.getVersion(), update: lastUpdate, packaged: updatesEnabled, platform: process.platform, dataDir: store.baseDir }),
    'app.checkUpdate': () => updatesEnabled && autoUpdater.checkForUpdates(),
    'app.installUpdate': async () => { await launcher.stopAll(); setImmediate(() => autoUpdater.quitAndInstall(false, true)); },
    'app.openDataDir': () => shell.openPath(store.baseDir),
    'app.dashboard': () => dashboard(),
    'app.bootstrap': () => ({
      profiles: store.list({ includeDeleted: true }).map(view), folders: store.data.folders, statuses: store.data.statuses, proxies: store.data.proxies,
      templates: store.data.templates, defaults: store.data.defaults, extensions: store.data.extensions, settings: store.data.settings,
      engines: engines.detect(), sync: sync.status(), api: { running: api.running(), port: api.port }
    }),

    'profiles.list': () => store.list({ includeDeleted: true }).map(view),
    'profiles.create': (d) => view(store.create(d)),
    'profiles.update': (id, patch) => view(store.update(id, patch)),
    'profiles.bulkUpdate': (ids, patch) => store.bulkUpdate(ids, patch),
    'profiles.regen': (id, os2) => { if (launcher.isRunning(id)) throw new Error('ERR_STOP_FIRST'); return view(store.regenerateFingerprint(id, os2)); },
    'profiles.clone': (id) => view(store.clone(id)),
    'profiles.bulkClone': (ids) => ids.map((id) => store.clone(id).id),
    'profiles.remove': async (ids) => { for (const id of [].concat(ids)) { await launcher.stop(id); store.remove(id); } },
    'profiles.restore': (ids) => { for (const id of [].concat(ids)) store.restore(id); },
    'profiles.purge': async (ids) => { for (const id of [].concat(ids)) { await launcher.stop(id); store.purgeProfile(id); } },
    'profiles.reorder': (ids) => store.reorder(ids),
    'profiles.consistency': (id) => { const p = store.must(id); return consistencyReport(p.fingerprint, p.lastGeo); },
    'profiles.launch': (id, opts) => launcher.launch(id, opts || {}),
    'profiles.launchMany': async (ids, opts) => {
      const out = [];
      for (const id of ids) { try { await launcher.launch(id, opts || {}); out.push({ id, ok: true }); } catch (e) { out.push({ id, ok: false, error: e.message }); } }
      return out;
    },
    'profiles.stop': (id) => launcher.stop(id),
    'profiles.stopMany': (ids) => Promise.all(ids.map((id) => launcher.stop(id))),
    'profiles.info': (id) => launcher.info(id),
    'profiles.metrics': (id) => launcher.metrics(id),
    'profiles.audit': (id) => store.auditList({ profileId: id, limit: 300 }),
    'profiles.exportCookies': async (id) => {
      const cookies = await launcher.exportCookies(id);
      const f = await save({ defaultPath: `cookies-${store.must(id).name}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (!f) return null;
      fs.writeFileSync(f, JSON.stringify(cookies, null, 2));
      store.log('cookies.export', id, { count: cookies.length });
      return cookies.length;
    },
    'profiles.cookies': (id) => launcher.exportCookies(id),
    'profiles.importCookiesText': (id, text) => launcher.importCookies(id, text),
    'profiles.importCookiesFile': async (id) => {
      const f = await pick({ filters: [{ name: 'Cookies', extensions: ['json', 'txt'] }], properties: ['openFile'] });
      if (!f) return null;
      return launcher.importCookies(id, fs.readFileSync(f[0], 'utf8'));
    },
    'profiles.export': async (ids, passphrase, includeData = true) => {
      const f = await save({ defaultPath: `vajra-${ids.length}-profiles.mlbak`, filters: [{ name: 'Vajra Browser backup', extensions: ['mlbak'] }] });
      if (!f) return null;
      const { buffer } = snapshots.buildBackup(ids, passphrase || null, { includeData });
      fs.writeFileSync(f, buffer);
      store.log('backup.export', null, { profiles: ids.length, encrypted: !!passphrase, size: buffer.length });
      return { file: f, size: buffer.length };
    },
    'profiles.import': async (passphrase) => {
      const f = await pick({ filters: [{ name: 'Vajra Browser backup', extensions: ['mlbak'] }], properties: ['openFile'] });
      if (!f) return null;
      return snapshots.importBackup(fs.readFileSync(f[0]), passphrase);
    },

    'bookmarks.parse': (text) => bookmarks.parseBookmarks(text),
    'bookmarks.format': (list) => bookmarks.formatBookmarks(list),
    'bookmarks.importFile': async () => {
      const f = await pick({ filters: [{ name: 'Bookmarks', extensions: ['html', 'htm', 'txt'] }], properties: ['openFile'] });
      if (!f) return null;
      const text = fs.readFileSync(f[0], 'utf8');
      return /<DL>/i.test(text) ? bookmarks.fromNetscapeHTML(text) : bookmarks.parseBookmarks(text).ok;
    },
    'bookmarks.exportFile': async (list) => {
      const f = await save({ defaultPath: 'bookmarks.html', filters: [{ name: 'HTML', extensions: ['html'] }] });
      if (!f) return null;
      fs.writeFileSync(f, bookmarks.toNetscapeHTML(list));
      return f;
    },

    'folders.add': (name) => store.addFolder(name),
    'folders.rename': (id, name) => store.renameFolder(id, name),
    'folders.remove': (id) => store.removeFolder(id),
    'statuses.set': (list) => store.setStatuses(list),

    'proxies.list': () => store.data.proxies,
    'proxies.add': (p) => store.addProxy(p),
    'proxies.importText': (text, type) => { const { ok, bad } = parseProxyList(text, type); return { added: ok.map((p) => store.addProxy(p)), invalid: bad }; },
    'proxies.update': (id, patch) => store.updateProxy(id, patch),
    'proxies.remove': (ids) => { for (const id of [].concat(ids)) store.removeProxy(id); },
    'proxies.check': async (id) => {
      const x = store.getProxy(id);
      if (!x) throw new Error('ERR_NOT_FOUND');
      const r = await checkProxy(fromServer({ server: `${x.type}://${x.host}:${x.port}`, username: x.username, password: x.password }));
      store.recordProxyCheck(id, r);
      if (!r.ok) notify('proxyFail', 'Vajra Browser', `Proxy ${x.name}: ${r.error}`);
      return r;
    },
    'proxies.checkCustom': (px) => checkProxy(fromServer(px)),
    'proxies.replace': (oldId, newId) => { let n = 0; for (const p of store.list()) if (p.proxyId === oldId) { p.proxyId = newId; n++; } store.log('proxy.replace', null, { from: oldId, to: newId, profiles: n }); return n; },

    'templates.save': (name, config) => store.saveTemplate(name, config),
    'templates.remove': (id) => store.removeTemplate(id),
    'defaults.set': (d) => store.setDefaults(d),
    'defaults.reset': () => store.resetDefaults(),

    'extensions.addFolder': async () => { const f = await pick({ properties: ['openDirectory'] }); return f ? extensions.addFromFolder(f[0]) : null; },
    'extensions.addFile': async () => { const f = await pick({ filters: [{ name: 'Extension', extensions: ['crx', 'zip'] }], properties: ['openFile'] }); return f ? extensions.addFromFile(f[0]) : null; },
    'extensions.addStore': (url) => extensions.addFromStore(url, (engines.resolve('auto') || {}).major || 130),
    'extensions.setEnabled': (id, on) => extensions.setEnabled(id, on),
    'extensions.setVersion': (id, v) => extensions.setVersion(id, v),
    'extensions.removeVersion': (id, v) => extensions.removeVersion(id, v),
    'extensions.remove': (id) => extensions.remove(id),
    'extensions.assign': (pids, eids, mode) => extensions.assign(pids, eids, mode),

    'engines.list': (force) => engines.detect(force),
    'engines.verify': (id) => engines.verify(id),
    'engines.download': (browser) => engines.download((pct, line) => send('engine-download', { pct, line, browser: browser || 'chromium' }), { execPath: process.execPath, browser: browser || 'chromium' }),

    'snapshots.list': (pid) => snapshots.list(pid),
    'snapshots.create': (pid, label) => snapshots.create(pid, label),
    'snapshots.restore': (id) => snapshots.restore(id),
    'snapshots.remove': (id) => snapshots.remove(id),
    'snapshots.verify': (id) => snapshots.verify(id),
    'backups.list': () => snapshots.backups(),
    'backups.runNow': () => { const ab = store.data.settings.autoBackup; if (!ab.passphrase) throw new Error('ERR_WEAK_PASSPHRASE'); return snapshots.autoBackup(ab.passphrase, ab.keep); },
    'backups.drTest': (file, pass) => snapshots.disasterRecoveryTest(file, pass || store.data.settings.autoBackup.passphrase),
    'backups.reveal': (file) => shell.showItemInFolder(file),

    'sync.status': () => sync.status(),
    'sync.start': (cfg) => sync.start(cfg),
    'sync.pause': () => sync.pause(),
    'sync.resume': () => sync.resume(),
    'sync.stop': (emergency) => sync.stop(!!emergency),
    'sync.setFollower': (id, on) => sync.setFollower(id, on),

    'bot.list': () => cookieBot.list(),
    'bot.get': (id) => cookieBot.get(id),
    'bot.start': (cfg) => cookieBot.start(cfg),
    'bot.stop': (id) => cookieBot.stop(id),

    'audit.list': (opts) => store.auditList(opts || {}),
    'fingerprint.presets': () => { const { OS_DATA, LOCALES } = require('./fingerprint'); return { OS_DATA, LOCALES }; },

    'settings.set': async (patch) => {
      const prev = { ...store.data.settings };
      store.setSettings(patch);
      if (['apiEnabled', 'apiPort', 'apiToken'].some((k) => k in patch)) {
        try { await applyApiSettings(); } catch (e) { store.setSettings({ apiEnabled: prev.apiEnabled }); throw e; }
      }
      return store.data.settings;
    },
    'settings.newApiToken': async () => { store.setSettings({ apiToken: require('crypto').randomBytes(24).toString('hex') }); await applyApiSettings(); return store.data.settings.apiToken; },
    'api.status': () => ({ running: api.running(), port: api.port, ...api.stats }),
    'api.openDocs': () => shell.openExternal(`http://127.0.0.1:${store.data.settings.apiPort}/openapi.json`)
  };
}

app.whenReady().then(async () => {
  store = new Store(path.join(app.getPath('userData'), 'data'));
  engines = new EngineManager({ runtimesDir: process.env.PLAYWRIGHT_BROWSERS_PATH });
  extensions = new ExtensionLibrary(store);
  launcher = new Launcher({
    store, engines, extensions,
    onStatus: (id, status) => send('status', id, status),
    onEvent: (e) => {
      send('event', e);
      if (e.type === 'crash') notify('crash', 'Vajra Browser', `${e.name}: browser crashed`);
      if (e.type === 'proxy-error') send('event', { ...e, type: 'proxy-error' });
    }
  });
  snapshots = new Snapshots(store, launcher);
  sync = new Synchronizer(launcher, store);
  sync.on('status', (s) => send('sync', s));
  cookieBot = new CookieBot(launcher, store);
  cookieBot.on('update', (r) => send('bot', r));
  cookieBot.on('done', (r) => notify('botDone', 'Vajra Browser', `Cookie Bot: ${r.status}`));
  api = new ApiServer({ version: app.getVersion(), store, launcher, engines, extensions, snapshots, sync, cookieBot, isLicensed: () => license && license.isActive() });
  // ---------- الترخيص ----------
  const licCfg = { ...require('./license.config.json') };
  if (!app.isPackaged && process.env.MYLOGIN_LICENSE_SERVER) { licCfg.server = process.env.MYLOGIN_LICENSE_SERVER; licCfg.publicKey = process.env.MYLOGIN_LICENSE_PUBKEY; }
  license = new License({ file: path.join(app.getPath('userData'), 'license.json'), config: licCfg, appVersion: app.getVersion() });
  const onLicenseLost = async (st) => {
    sync.stop(true);
    await launcher.stopAll();
    await api.stop();
    send('license', st);
  };
  const checkOnline = async () => {
    if (!license.data.key) return;
    const before = license.isActive();
    const st = await license.validate();
    if (before && st.state !== 'active') onLicenseLost(st);
    else if (!before && st.state === 'active') { applyApiSettings().catch(() => {}); send('license', st); }
  };
  setTimeout(checkOnline, 5000);
  setInterval(checkOnline, (licCfg.validateEveryHours || 6) * 3600e3);
  // فحص محلي كل دقيقة (انتهاء الصلاحية / مهلة عدم الاتصال)
  setInterval(() => { if (license.data.token && !license.isActive() && launcher.runningIds().length) onLicenseLost(license.status()); }, 60e3);

  applyApiSettings().catch(() => {});

  const svc = services();
  Object.assign(svc, {
    'license.status': () => license.status(),
    'license.owner': async (password) => { const st = await license.ownerLogin(password); store.log('license.owner', null, { key: st.key }); applyApiSettings().catch(() => {}); return st; },
    'license.activate': async (key) => { const st = await license.activate(key); store.log('license.activate', null, { key: st.key }); applyApiSettings().catch(() => {}); return st; },
    'license.refresh': async () => { await checkOnline(); return license.status(); },
    'license.deactivate': async () => { await onLicenseLost({ state: 'none' }); const st = await license.deactivate(); store.log('license.deactivate', null, {}); return st; },
    'license.openBuy': () => shell.openExternal(licCfg.buyUrl)
  });
  const OPEN = new Set(['app.info', 'app.checkUpdate', 'app.installUpdate', 'license.status', 'license.activate', 'license.owner', 'license.refresh', 'license.deactivate', 'license.openBuy']);
  ipcMain.handle('call', async (_e, name, ...args) => {
    const fn = svc[name];
    if (!fn) return { ok: false, error: 'ERR_NO_METHOD' };
    if (!OPEN.has(name) && !license.isActive()) return { ok: false, error: 'ERR_LICENSE_REQUIRED' };
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { return { ok: false, error: err.message.split('\n')[0] }; }
  });

  createWindow();
  setupUpdater();
  setInterval(autoBackupTick, 10 * 60e3);
  setTimeout(autoBackupTick, 60e3);
});

let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting) return;
  if (launcher && (launcher.runningIds().length || api.running())) {
    e.preventDefault();
    quitting = true;
    sync.stop();
    await launcher.stopAll(); // إغلاق آمن: يحفظ الكوكيز والجلسات
    await api.stop();
    app.quit();
  }
});
app.on('window-all-closed', () => app.quit());
