// مولّد البصمات: كل بروفايل يحصل على بصمة متناسقة (نظام + شاشة + كرت شاشة + لغة + منطقة زمنية)
const crypto = require('crypto');

const pick = (arr) => arr[crypto.randomInt(arr.length)];

const OS_DATA = {
  windows: {
    platform: 'Win32',
    chPlatform: 'Windows',
    platformVersions: ['10.0.0', '15.0.0'],
    uaToken: 'Windows NT 10.0; Win64; x64',
    screens: [
      { width: 1920, height: 1080, dpr: 1 },
      { width: 1366, height: 768, dpr: 1 },
      { width: 1536, height: 864, dpr: 1.25 },
      { width: 2560, height: 1440, dpr: 1 },
      { width: 1440, height: 900, dpr: 1 }
    ],
    webgl: [
      { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)' },
      { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)' },
      { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)' },
      { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)' }
    ],
    arch: 'x86'
  },
  macos: {
    platform: 'MacIntel',
    chPlatform: 'macOS',
    platformVersions: ['13.6.0', '14.5.0', '15.1.0'],
    uaToken: 'Macintosh; Intel Mac OS X 10_15_7',
    screens: [
      { width: 1440, height: 900, dpr: 2 },
      { width: 1512, height: 982, dpr: 2 },
      { width: 1728, height: 1117, dpr: 2 },
      { width: 1920, height: 1080, dpr: 1 }
    ],
    webgl: [
      { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', arch: 'arm' },
      { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', arch: 'arm' },
      { vendor: 'Google Inc. (Intel Inc.)', renderer: 'ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics OpenGL Engine, OpenGL 4.1)', arch: 'x86' }
    ],
    arch: 'x86'
  },
  linux: {
    platform: 'Linux x86_64',
    chPlatform: 'Linux',
    platformVersions: ['6.5.0', '6.8.0'],
    uaToken: 'X11; Linux x86_64',
    screens: [
      { width: 1920, height: 1080, dpr: 1 },
      { width: 1366, height: 768, dpr: 1 },
      { width: 2560, height: 1440, dpr: 1 }
    ],
    webgl: [
      { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)' },
      { vendor: 'Google Inc. (NVIDIA Corporation)', renderer: 'ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1050 Ti/PCIe/SSE2, OpenGL 4.5.0)' }
    ],
    arch: 'x86'
  },
  // آيفون: Safari على iOS (محرك WebKit) — نظام التشغيل مجمّد في الـ UA عند 18_6 كما في Safari الحقيقي
  ios: {
    mobile: true,
    platform: 'iPhone',
    chPlatform: 'iOS',
    platformVersions: ['18.6'],
    uaToken: 'iPhone; CPU iPhone OS 18_6 like Mac OS X',
    devices: [
      { model: 'iPhone 13', screen: { width: 390, height: 844, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 },
      { model: 'iPhone 14', screen: { width: 390, height: 844, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 },
      { model: 'iPhone 15', screen: { width: 393, height: 852, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 },
      { model: 'iPhone 15 Pro Max', screen: { width: 430, height: 932, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 },
      { model: 'iPhone 16', screen: { width: 393, height: 852, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 },
      { model: 'iPhone 16 Pro', screen: { width: 402, height: 874, dpr: 3 }, gl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' }, cores: 6 }
    ],
    get screens() { return this.devices.map((d) => d.screen); },
    get webgl() { return this.devices.map((d) => d.gl); },
    arch: ''
  },
  // هاتف أندرويد: Chrome للهاتف (لمس، شاشة صغيرة، Client Hints للموبايل)
  android: {
    mobile: true,
    platform: 'Linux armv81',
    chPlatform: 'Android',
    platformVersions: ['13.0.0', '14.0.0', '15.0.0'],
    uaToken: 'Linux; Android 10; K',
    devices: [
      { model: 'Pixel 7', screen: { width: 412, height: 915, dpr: 2.625 }, gl: { vendor: 'Qualcomm', renderer: 'Adreno (TM) 662' } },
      { model: 'Pixel 8', screen: { width: 412, height: 915, dpr: 2.625 }, gl: { vendor: 'ARM', renderer: 'Mali-G715' } },
      { model: 'SM-S918B', screen: { width: 384, height: 824, dpr: 2.8125 }, gl: { vendor: 'Qualcomm', renderer: 'Adreno (TM) 740' } },
      { model: 'SM-A546B', screen: { width: 384, height: 854, dpr: 2.8125 }, gl: { vendor: 'ARM', renderer: 'Mali-G68' } },
      { model: '23078PND5G', screen: { width: 393, height: 873, dpr: 2.75 }, gl: { vendor: 'Qualcomm', renderer: 'Adreno (TM) 730' } },
      { model: 'CPH2581', screen: { width: 412, height: 919, dpr: 3.5 }, gl: { vendor: 'Qualcomm', renderer: 'Adreno (TM) 740' } }
    ],
    get screens() { return this.devices.map((d) => d.screen); },
    get webgl() { return this.devices.map((d) => d.gl); },
    arch: ''
  }
};

const LOCALES = [
  { timezone: 'America/New_York', languages: ['en-US', 'en'] },
  { timezone: 'America/Los_Angeles', languages: ['en-US', 'en'] },
  { timezone: 'Europe/London', languages: ['en-GB', 'en'] },
  { timezone: 'Europe/Paris', languages: ['fr-FR', 'fr', 'en'] },
  { timezone: 'Europe/Berlin', languages: ['de-DE', 'de', 'en'] },
  { timezone: 'Africa/Tunis', languages: ['ar-TN', 'ar', 'fr', 'en'] },
  { timezone: 'Asia/Dubai', languages: ['ar-AE', 'ar', 'en'] }
];

// browser: 'chrome' (الافتراضي) أو 'safari' (محرك WebKit؛ يفرض macOS أو iOS)
function generateFingerprint(os, { browser } = {}) {
  if (!OS_DATA[os]) os = pick(['windows', 'macos', 'linux']);
  if (os === 'ios') browser = 'safari';
  if (browser === 'safari') return generateSafari(os === 'ios' ? 'ios' : 'macos');
  const d = OS_DATA[os];
  if (d.mobile) return generateMobile(os, d);
  const gl = pick(d.webgl);
  const loc = pick(LOCALES);
  return {
    os,
    platform: d.platform,
    chPlatform: d.chPlatform,
    platformVersion: pick(d.platformVersions),
    uaToken: d.uaToken,
    arch: gl.arch || d.arch,
    screen: { ...pick(d.screens) },
    webgl: { vendor: gl.vendor, renderer: gl.renderer },
    hardwareConcurrency: pick([4, 6, 8, 12, 16]),
    deviceMemory: pick([4, 8]), // كروم لا يعرض أكثر من 8
    timezone: loc.timezone,
    languages: [...loc.languages],
    canvasSeed: crypto.randomInt(1, 2 ** 31),
    audioSeed: crypto.randomInt(1, 2 ** 31),
    ...DEFAULT_MODES(),
    mediaDevices: { audioInputs: pick([1, 1, 2]), videoInputs: pick([0, 1, 1]), audioOutputs: pick([1, 2]) }
  };
}

function generateMobile(os, d) {
  const dev = pick(d.devices);
  const loc = pick(LOCALES);
  return {
    os, mobile: true, model: dev.model,
    platform: d.platform, chPlatform: d.chPlatform, platformVersion: pick(d.platformVersions), uaToken: d.uaToken, arch: '',
    screen: { ...dev.screen }, webgl: { ...dev.gl },
    hardwareConcurrency: 8, deviceMemory: pick([4, 8]),
    timezone: loc.timezone, languages: [...loc.languages],
    canvasSeed: crypto.randomInt(1, 2 ** 31), audioSeed: crypto.randomInt(1, 2 ** 31),
    ...DEFAULT_MODES(), touchPoints: 5,
    mediaDevices: { audioInputs: 1, videoInputs: 2, audioOutputs: 1 }
  };
}

// Safari: بصمة Apple متناسقة — كرت شاشة "Apple GPU"، بدون deviceMemory (Safari لا يعرضه)
function generateSafari(os) {
  const loc = pick(LOCALES);
  const base = {
    browser: 'safari', os,
    timezone: loc.timezone, languages: [...loc.languages],
    canvasSeed: crypto.randomInt(1, 2 ** 31), audioSeed: crypto.randomInt(1, 2 ** 31),
    ...DEFAULT_MODES(), deviceMemory: null
  };
  if (os === 'ios') {
    const d = OS_DATA.ios, dev = pick(d.devices);
    return { ...base, mobile: true, model: dev.model, platform: d.platform, chPlatform: d.chPlatform, platformVersion: '18.6', uaToken: d.uaToken, arch: '',
      screen: { ...dev.screen }, webgl: { ...dev.gl }, hardwareConcurrency: dev.cores, touchPoints: 5, mediaDevices: { audioInputs: 1, videoInputs: 2, audioOutputs: 1 } };
  }
  const d = OS_DATA.macos;
  return { ...base, platform: d.platform, chPlatform: d.chPlatform, platformVersion: pick(d.platformVersions), uaToken: d.uaToken, arch: pick(['arm', 'arm', 'x86']),
    screen: { ...pick(d.screens.filter((x) => x.dpr === 2)) }, webgl: { vendor: 'Apple Inc.', renderer: 'Apple GPU' },
    hardwareConcurrency: pick([8, 8, 10, 12]), touchPoints: 0, mediaDevices: { audioInputs: 1, videoInputs: 1, audioOutputs: 1 } };
}
const isSafari = (fp) => fp && fp.browser === 'safari';

// الإعدادات القابلة للتعديل في تبويب "متقدم" — تُضاف للبروفايلات القديمة تلقائياً
const DEFAULT_MODES = () => ({
  userAgent: '',            // فارغ = يُبنى تلقائياً من النظام وإصدار المتصفح
  canvasMode: 'noise',      // noise | off
  audioMode: 'noise',       // noise | off
  webglMode: 'mask',        // mask | off
  webrtc: 'proxy',          // proxy (لا تسريب عبر UDP) | disabled | real
  timezoneMode: 'manual',   // auto (من IP البروكسي) | manual
  languageMode: 'manual',   // auto | manual
  geolocation: { mode: 'prompt', source: 'auto', latitude: null, longitude: null, accuracy: 100 }, // prompt|allow|block
  touchPoints: 0,
  localFonts: 'block',      // block (يمنع Local Font Access API) | real
  mediaDevicesMode: 'mask'  // mask | real
});

function normalizeFingerprint(fp) {
  const d = DEFAULT_MODES();
  for (const k of Object.keys(d)) if (fp[k] === undefined) fp[k] = d[k];
  if (fp.webrtc === undefined) fp.webrtc = 'proxy';
  if (!fp.mediaDevices) fp.mediaDevices = { audioInputs: 1, videoInputs: 1, audioOutputs: 1 };
  if (!fp.geolocation || typeof fp.geolocation !== 'object') fp.geolocation = d.geolocation;
  return fp;
}

// تقرير تناسق البصمة: يكشف التناقضات التي تفضح البروفايل
function consistencyReport(fp, proxyGeo) {
  const issues = [];
  const add = (level, code, detail) => issues.push({ level, code, detail });
  const glr = (fp.webgl.renderer || '').toLowerCase();
  if (fp.os === 'macos' && /direct3d|d3d11/.test(glr)) add('error', 'GPU_OS_MISMATCH', 'Direct3D renderer on macOS');
  if (fp.os === 'windows' && /metal|apple m\d/.test(glr)) add('error', 'GPU_OS_MISMATCH', 'Apple GPU on Windows');
  if (fp.os === 'linux' && /direct3d|metal/.test(glr)) add('error', 'GPU_OS_MISMATCH', 'Non-Linux GPU backend on Linux');
  if (fp.os === 'android' && !/adreno|mali|powervr|xclipse/.test(glr)) add('error', 'GPU_OS_MISMATCH', 'Desktop GPU on Android');
  if (fp.os !== 'android' && fp.os !== 'ios' && /adreno|mali-/.test(glr)) add('error', 'GPU_OS_MISMATCH', 'Mobile GPU on desktop');
  if (fp.os === 'android' && !fp.touchPoints) add('error', 'TOUCH_UNUSUAL', 'Android phone without touch');
  if (fp.os === 'android' && fp.screen.width > 600) add('warn', 'DPR_UNUSUAL', 'Phone screen wider than 600 CSS px');
  if (fp.os === 'macos' && fp.screen.dpr === 1 && fp.screen.width < 1900) add('warn', 'DPR_UNUSUAL', 'Most Mac laptops use DPR 2');
  if (!isSafari(fp) && fp.deviceMemory > 8) add('error', 'MEMORY_CAP', 'Chrome reports at most 8GB');
  if (fp.os === 'ios' && !isSafari(fp)) add('error', 'BROWSER_OS_MISMATCH', 'iPhone profiles must use the Safari engine');
  if (isSafari(fp)) {
    if (!['macos', 'ios'].includes(fp.os)) add('error', 'BROWSER_OS_MISMATCH', 'Safari only exists on macOS and iOS');
    if (!/^apple/i.test(fp.webgl.vendor || '')) add('error', 'GPU_OS_MISMATCH', 'Safari on Apple hardware reports an Apple GPU');
    if (fp.deviceMemory) add('warn', 'SAFARI_MEMORY', 'Safari does not expose navigator.deviceMemory');
    if (fp.userAgent && !/Version\/\d+[\d.]* (Mobile\/\w+ )?Safari\//.test(fp.userAgent)) add('error', 'UA_BROWSER_MISMATCH', 'User-Agent is not Safari');
  } else if (fp.userAgent && !/Chrome\//.test(fp.userAgent)) add('warn', 'UA_BROWSER_MISMATCH', 'Chromium engine with a non-Chrome User-Agent');
  if (fp.touchPoints > 0 && !['windows', 'android', 'ios'].includes(fp.os)) add('warn', 'TOUCH_UNUSUAL', 'Touch on desktop non-Windows OS is rare');
  if (fp.os === 'ios' && !fp.touchPoints) add('error', 'TOUCH_UNUSUAL', 'iPhone without touch');
  if (fp.userAgent) {
    const ua = fp.userAgent;
    if (fp.os === 'windows' && !/Windows/.test(ua)) add('error', 'UA_OS_MISMATCH', 'User-Agent is not Windows');
    if (fp.os === 'macos' && !/Mac OS X/.test(ua)) add('error', 'UA_OS_MISMATCH', 'User-Agent is not macOS');
    if (fp.os === 'linux' && !/Linux/.test(ua)) add('error', 'UA_OS_MISMATCH', 'User-Agent is not Linux');
    if (fp.os === 'android' && !/Android/.test(ua)) add('error', 'UA_OS_MISMATCH', 'User-Agent is not Android');
    if (fp.os === 'ios' && !/iPhone/.test(ua)) add('error', 'UA_OS_MISMATCH', 'User-Agent is not iPhone');
  }
  if (fp.webrtc === 'real') add('warn', 'WEBRTC_REAL', 'Real WebRTC can leak your local/public IP');
  if (fp.canvasMode === 'off') add('info', 'CANVAS_REAL', 'Canvas shows your real device hash');
  if (fp.webglMode === 'off') add('warn', 'WEBGL_REAL', 'WebGL shows your real GPU');
  if (proxyGeo) {
    if (fp.timezoneMode === 'manual' && proxyGeo.timezone && proxyGeo.timezone !== fp.timezone)
      add('error', 'TZ_IP_MISMATCH', `Timezone ${fp.timezone} ≠ proxy ${proxyGeo.timezone}`);
    if (fp.geolocation.source === 'manual' && fp.geolocation.latitude != null && proxyGeo.lat != null) {
      const km = haversine(fp.geolocation.latitude, fp.geolocation.longitude, proxyGeo.lat, proxyGeo.lon);
      if (km > 300) add('warn', 'GEO_IP_MISMATCH', `Geolocation is ${Math.round(km)} km from proxy IP`);
    }
  }
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + (i.level === 'error' ? 25 : i.level === 'warn' ? 10 : 2), 0));
  return { score, issues };
}

function haversine(a, b, c, d) {
  const r = (x) => (x * Math.PI) / 180, R = 6371;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Safari الحقيقي: نظام التشغيل مجمّد (10_15_7 على ماك، 18_6 على آيفون) ورقم الإصدار في Version/
function safariVersion(major) { return `${major || 27}.0`; }
function buildUserAgent(fp, major) {
  if (fp.userAgent) return fp.userAgent;
  if (isSafari(fp)) {
    const v = safariVersion(major);
    return fp.os === 'ios'
      ? `Mozilla/5.0 (${fp.uaToken}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`
      : `Mozilla/5.0 (${fp.uaToken}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`;
  }
  return `Mozilla/5.0 (${fp.uaToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 ${fp.mobile ? 'Mobile ' : ''}Safari/537.36`;
}

function buildUAMetadata(fp, major) {
  const brands = [
    { brand: 'Chromium', version: String(major) },
    { brand: 'Google Chrome', version: String(major) },
    { brand: 'Not?A_Brand', version: '99' }
  ];
  return {
    brands,
    fullVersionList: brands.map((b) => ({ brand: b.brand, version: b.brand === 'Not?A_Brand' ? '99.0.0.0' : `${major}.0.0.0` })),
    fullVersion: `${major}.0.0.0`,
    platform: fp.chPlatform,
    platformVersion: fp.platformVersion,
    architecture: fp.arch,
    model: fp.mobile ? fp.model || '' : '',
    mobile: !!fp.mobile,
    bitness: fp.mobile ? '' : '64',
    wow64: false
  };
}

module.exports = { isSafari, safariVersion, generateFingerprint, normalizeFingerprint, consistencyReport, buildUserAgent, buildUAMetadata, LOCALES, OS_DATA };
