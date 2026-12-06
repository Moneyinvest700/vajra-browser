// مدير محركات المتصفح: اكتشاف Chrome/Edge/Brave/Chromium المثبتة، الإصدارات، القنوات، التشخيص، وتحميل Chromium
// Browser engine manager: detection of installed Chromium-based browsers, versions, channels, diagnostics, runtime download.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const MIN_MAJOR = 110; // أقدم إصدار مدعوم (CDP + Client Hints)

function candidates() {
  const env = process.env;
  const PF = env['PROGRAMFILES'] || 'C:\\Program Files';
  const PF86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const LAD = env['LOCALAPPDATA'] || '';
  if (process.platform === 'win32') {
    return [
      { id: 'chrome', name: 'Google Chrome', channel: 'stable', paths: [path.join(PF, 'Google\\Chrome\\Application\\chrome.exe'), path.join(PF86, 'Google\\Chrome\\Application\\chrome.exe'), path.join(LAD, 'Google\\Chrome\\Application\\chrome.exe')] },
      { id: 'chrome-beta', name: 'Google Chrome Beta', channel: 'beta', paths: [path.join(PF, 'Google\\Chrome Beta\\Application\\chrome.exe'), path.join(LAD, 'Google\\Chrome Beta\\Application\\chrome.exe')] },
      { id: 'chrome-dev', name: 'Google Chrome Dev', channel: 'dev', paths: [path.join(PF, 'Google\\Chrome Dev\\Application\\chrome.exe'), path.join(LAD, 'Google\\Chrome Dev\\Application\\chrome.exe')] },
      { id: 'chrome-canary', name: 'Google Chrome Canary', channel: 'canary', paths: [path.join(LAD, 'Google\\Chrome SxS\\Application\\chrome.exe')] },
      { id: 'edge', name: 'Microsoft Edge', channel: 'stable', paths: [path.join(PF86, 'Microsoft\\Edge\\Application\\msedge.exe'), path.join(PF, 'Microsoft\\Edge\\Application\\msedge.exe')] },
      { id: 'edge-beta', name: 'Microsoft Edge Beta', channel: 'beta', paths: [path.join(PF86, 'Microsoft\\Edge Beta\\Application\\msedge.exe'), path.join(PF, 'Microsoft\\Edge Beta\\Application\\msedge.exe')] },
      { id: 'brave', name: 'Brave', channel: 'stable', paths: [path.join(PF, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'), path.join(LAD, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')] }
    ];
  }
  if (process.platform === 'darwin') {
    return [
      { id: 'chrome', name: 'Google Chrome', channel: 'stable', paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] },
      { id: 'chrome-beta', name: 'Google Chrome Beta', channel: 'beta', paths: ['/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta'] },
      { id: 'chrome-canary', name: 'Google Chrome Canary', channel: 'canary', paths: ['/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary'] },
      { id: 'edge', name: 'Microsoft Edge', channel: 'stable', paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] },
      { id: 'brave', name: 'Brave', channel: 'stable', paths: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'] }
    ];
  }
  return [
    { id: 'chrome', name: 'Google Chrome', channel: 'stable', paths: ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/chrome'] },
    { id: 'chrome-beta', name: 'Google Chrome Beta', channel: 'beta', paths: ['/usr/bin/google-chrome-beta'] },
    { id: 'edge', name: 'Microsoft Edge', channel: 'stable', paths: ['/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge'] },
    { id: 'brave', name: 'Brave', channel: 'stable', paths: ['/usr/bin/brave-browser'] },
    { id: 'chromium', name: 'Chromium', channel: 'stable', paths: ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'] }
  ];
}

// قراءة الإصدار دون تشغيل المتصفح على ويندوز (مجلد الإصدار بجانب exe)
function readVersion(exe) {
  try {
    if (process.platform === 'win32') {
      const dir = path.dirname(exe);
      const v = fs.readdirSync(dir).filter((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d)).sort(cmpVer).pop();
      if (v) return v;
    }
    if (process.platform === 'darwin') {
      const plist = path.join(exe, '..', '..', 'Info.plist');
      const m = fs.readFileSync(plist, 'utf8').match(/<key>CFBundleShortVersionString<\/key>\s*<string>([\d.]+)<\/string>/);
      if (m) return m[1];
    }
    const out = execFileSync(exe, ['--version'], { timeout: 8000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return (out.match(/(\d+\.\d+\.\d+\.\d+)/) || [])[1] || null;
  } catch { return null; }
}
function cmpVer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

class EngineManager {
  constructor({ runtimesDir, extraPaths = [] } = {}) {
    this.runtimesDir = runtimesDir; // Chromium المحمّل داخل التطبيق
    this.extraPaths = extraPaths;
    this.cache = null;
    this.diagnostics = {};
  }

  detect(force = false) {
    if (this.cache && !force) return this.cache;
    const found = [];
    for (const c of candidates()) {
      const exe = c.paths.find((p) => { try { return p && fs.existsSync(p); } catch { return false; } });
      if (exe) found.push(this._entry({ id: c.id, name: c.name, channel: c.channel, path: exe, source: 'system' }));
    }
    // Chromium المضمّن / المحمّل (Playwright)
    for (const exe of this._bundled()) found.push(this._entry({ id: 'bundled-' + path.basename(path.dirname(path.dirname(exe))), name: 'Chromium (Vajra Browser)', channel: 'stable', path: exe, source: 'bundled' }));
    // Safari (WebKit من Playwright) — محرك منفصل لبروفايلات ماك/آيفون
    const wk = this.webkitInfo();
    if (wk.installed) found.push({ id: 'webkit', kind: 'webkit', name: 'Safari (WebKit)', channel: 'stable', path: wk.path, source: 'bundled', version: wk.version, major: wk.major, compatible: true, extensionsSupported: false, diagnostics: this.diagnostics.webkit || null });
    for (const [i, p] of this.extraPaths.entries()) if (fs.existsSync(p)) found.push(this._entry({ id: 'custom-' + i, name: 'Custom', channel: 'custom', path: p, source: 'custom' }));
    this.cache = found;
    return found;
  }

  _entry(e) {
    const version = readVersion(e.path);
    const major = version ? parseInt(version, 10) : null;
    const compatible = !!major && major >= MIN_MAJOR;
    // كروم الرسمي 137+ أزال دعم --load-extension
    const extensionsSupported = !(e.id.startsWith('chrome') && major >= 137);
    return { ...e, version, major, compatible, extensionsSupported, diagnostics: this.diagnostics[e.id] || null };
  }

  _bundled() {
    const out = [];
    const roots = [this.runtimesDir, process.env.PLAYWRIGHT_BROWSERS_PATH].filter(Boolean);
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      for (const d of fs.readdirSync(root).filter((x) => /^chromium-\d+$/.test(x))) {
        const base = path.join(root, d);
        const exe = process.platform === 'win32' ? path.join(base, 'chrome-win', 'chrome.exe')
          : process.platform === 'darwin' ? path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
          : path.join(base, 'chrome-linux64', 'chrome');
        const alt = process.platform === 'win32' ? path.join(base, 'chrome-win64', 'chrome.exe') : process.platform === 'darwin' ? path.join(base, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium') : path.join(base, 'chrome-linux', 'chrome');
        if (fs.existsSync(exe)) out.push(exe); else if (fs.existsSync(alt)) out.push(alt);
      }
    }
    return [...new Set(out)];
  }

  webkitInfo() {
    let version = null;
    try { const f = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'); version = (JSON.parse(fs.readFileSync(f, 'utf8')).browsers.find((b) => b.name === 'webkit') || {}).browserVersion || null; } catch {}
    let exe = null;
    try { exe = require('playwright').webkit.executablePath(); } catch {}
    // نفس المسار لكن داخل مجلد التحميل الخاص بالتطبيق (لا يعتمد على وقت تحميل Playwright)
    if (exe && this.runtimesDir && !fs.existsSync(exe)) {
      const parts = exe.split(/[\\/]/); const i = parts.findIndex((x) => /^webkit-\d+$/.test(x));
      if (i >= 0) { const alt = path.join(this.runtimesDir, ...parts.slice(i)); if (fs.existsSync(alt)) exe = alt; }
    }
    return { installed: !!exe && fs.existsSync(exe), path: exe, version, major: version ? parseInt(version, 10) : 27 };
  }

  // اختيار المحرك: المحدد في البروفايل، وإلا الأفضل المتاح (Safari لا يُختار تلقائياً لبروفايلات كروم)
  resolve(engineId = 'auto') {
    if (engineId === 'webkit') {
      const w = this.detect().find((e) => e.id === 'webkit');
      if (!w) throw new Error('ERR_SAFARI_NOT_INSTALLED');
      return w;
    }
    const list = this.detect().filter((e) => e.compatible && e.kind !== 'webkit');
    if (engineId && engineId !== 'auto') {
      const e = list.find((x) => x.id === engineId);
      if (e) return e;
    }
    const order = ['chrome', 'edge', 'brave', 'chromium'];
    const stable = list.filter((e) => e.channel === 'stable');
    for (const id of order) { const e = stable.find((x) => x.id === id); if (e) return e; }
    const b = list.find((e) => e.source === 'bundled');
    if (b) return b;
    if (list[0]) return list[0];
    throw new Error('ERR_NO_BROWSER');
  }

  // تشخيص: تشغيل headless والتحقق من الإصدار وCDP وزمن الإقلاع
  async verify(engineId) {
    const { chromium, webkit } = require('playwright');
    const e = this.detect().find((x) => x.id === engineId);
    if (!e) throw new Error('ERR_NOT_FOUND');
    const t0 = Date.now();
    const result = { at: Date.now(), ok: false };
    try {
      const b = e.kind === 'webkit' ? await webkit.launch({ headless: true, timeout: 30000 }) : await chromium.launch({ executablePath: e.path, headless: true, timeout: 30000 });
      const page = await b.newPage();
      await page.setContent('<p>ok</p>');
      result.cdpVersion = b.version();
      result.jsOk = (await page.evaluate(() => 1 + 1)) === 2;
      await b.close();
      result.ok = result.jsOk;
      result.startupMs = Date.now() - t0;
    } catch (err) {
      result.error = err.message.split('\n')[0];
    }
    this.diagnostics[e.id] = result;
    this.cache = null;
    return result;
  }

  // مسار سطر أوامر Playwright (خارج app.asar لأن الملفات المضغوطة لا تُشغَّل كعملية منفصلة)
  static cliPath() {
    const cli = path.join(path.dirname(require.resolve('playwright')), 'cli.js');
    return cli.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  }

  // تحميل Chromium الخاص بالتطبيق (عبر Playwright) مع تقدّم مباشر
  download(onProgress, { execPath = process.execPath, browser = 'chromium' } = {}) {
    if (!['chromium', 'webkit'].includes(browser)) return Promise.reject(new Error('ERR_BAD_BROWSER'));
    return new Promise((resolve, reject) => {
      fs.mkdirSync(this.runtimesDir, { recursive: true });
      const cli = EngineManager.cliPath();
      const child = spawn(execPath, browser === 'webkit' ? [cli, 'install', 'webkit'] : [cli, 'install', 'chromium', '--no-shell'], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAYWRIGHT_BROWSERS_PATH: this.runtimesDir }
      });
      let log = '';
      const onOut = (d) => {
        const s = d.toString();
        log += s;
        const m = s.match(/(\d+)%/g);
        if (m) onProgress && onProgress(parseInt(m[m.length - 1], 10), s.trim().slice(-120));
        else onProgress && onProgress(null, s.trim().slice(-120));
      };
      child.stdout.on('data', onOut); child.stderr.on('data', onOut);
      child.on('error', reject);
      child.on('close', (code) => {
        this.cache = null;
        code === 0 ? resolve(this.detect(true)) : reject(new Error('ERR_DOWNLOAD_FAILED: ' + log.trim().split('\n').pop()));
      });
    });
  }
}

module.exports = { EngineManager, cmpVer, MIN_MAJOR };
