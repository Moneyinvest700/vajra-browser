// سكربت يُحقن في كل صفحة وإطار قبل تحميلها لتطبيق البصمة
// Injected into every page/frame before any site script runs.

function buildInjection(fp) {
  return `(() => {
  const FP = ${JSON.stringify(fp)};
  if (window.__mlApplied) return;
  Object.defineProperty(window, '__mlApplied', { value: true, enumerable: false });

  // ---------- دوال تبدو أصلية عند toString ----------
  const nativeToString = Function.prototype.toString;
  const fakes = new WeakMap();
  const patchedToString = function toString() {
    if (fakes.has(this)) return fakes.get(this);
    return nativeToString.call(this);
  };
  fakes.set(patchedToString, 'function toString() { [native code] }');
  Function.prototype.toString = patchedToString;
  const markNative = (fn, name) => { fakes.set(fn, 'function ' + name + '() { [native code] }'); return fn; };
  const defGetter = (obj, prop, value) => {
    const getter = markNative(function () { return value; }, 'get ' + prop);
    try { Object.defineProperty(obj, prop, { get: getter, configurable: true, enumerable: true }); } catch (e) {}
  };

  // ---------- Navigator ----------
  const navProto = Navigator.prototype;
  defGetter(navProto, 'platform', FP.platform);
  defGetter(navProto, 'hardwareConcurrency', FP.hardwareConcurrency);
  if (FP.browser !== 'safari' && FP.deviceMemory) defGetter(navProto, 'deviceMemory', FP.deviceMemory); // Safari لا يملك deviceMemory
  defGetter(navProto, 'languages', Object.freeze([...FP.languages]));
  defGetter(navProto, 'language', FP.languages[0]);
  defGetter(navProto, 'webdriver', false);
  defGetter(navProto, 'maxTouchPoints', FP.touchPoints || 0);

  // ---------- Screen ----------
  const s = FP.screen;
  const scrProto = Screen.prototype;
  defGetter(scrProto, 'width', s.width);
  defGetter(scrProto, 'height', s.height);
  defGetter(scrProto, 'availWidth', s.width);
  defGetter(scrProto, 'availHeight', FP.mobile ? s.height : s.height - 40);
  defGetter(scrProto, 'colorDepth', 24);
  defGetter(scrProto, 'pixelDepth', 24);
  defGetter(window, 'devicePixelRatio', s.dpr);

  // ---------- مولّد عشوائي ثابت حسب البذرة ----------
  const rng = (seed) => () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ---------- Canvas: ضوضاء ثابتة وغير تراكمية ----------
  if (FP.canvasMode === 'noise') {
    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    const noiseData = (data) => {
      const r = rng(FP.canvasSeed);
      for (let i = 0; i < data.length; i += 4 * 13) {
        if (data[i + 3] === 0) continue;           // لا نلمس البكسلات الشفافة
        data[i] = data[i] ^ (r() > 0.5 ? 1 : 0);
      }
    };
    // ننسخ إلى لوحة مخفية ونضيف الضوضاء هناك: اللوحة الأصلية لا تتغير، والنتيجة نفسها في كل مرة
    const noisyCopy = (canvas) => {
      const w = canvas.width, h = canvas.height;
      if (!w || !h || w * h > 4e6) return null;
      let src;
      try { src = canvas.getContext('2d'); } catch (e) { return null; }
      if (!src) return null;
      const copy = document.createElement('canvas');
      copy.width = w; copy.height = h;
      const ctx = copy.getContext('2d');
      const img = origGetImageData.call(src, 0, 0, w, h);
      noiseData(img.data);
      ctx.putImageData(img, 0, 0);
      return copy;
    };
    HTMLCanvasElement.prototype.toDataURL = markNative(function toDataURL(...a) {
      const c = noisyCopy(this);
      return origToDataURL.apply(c || this, a);
    }, 'toDataURL');
    HTMLCanvasElement.prototype.toBlob = markNative(function toBlob(...a) {
      const c = noisyCopy(this);
      return origToBlob.apply(c || this, a);
    }, 'toBlob');
    CanvasRenderingContext2D.prototype.getImageData = markNative(function getImageData(...a) {
      const img = origGetImageData.apply(this, a);
      noiseData(img.data);
      return img;
    }, 'getImageData');
  }

  // ---------- WebGL ----------
  if (FP.webglMode === 'mask') {
    const patchGL = (proto) => {
      const orig = proto.getParameter;
      proto.getParameter = markNative(function getParameter(p) {
        if (p === 37445) return FP.webgl.vendor;
        if (p === 37446) return FP.webgl.renderer;
        return orig.call(this, p);
      }, 'getParameter');
    };
    if (window.WebGLRenderingContext) patchGL(WebGLRenderingContext.prototype);
    if (window.WebGL2RenderingContext) patchGL(WebGL2RenderingContext.prototype);
  }

  // ---------- Audio ----------
  if (FP.audioMode === 'noise' && window.AudioBuffer) {
    const origGetChannelData = AudioBuffer.prototype.getChannelData;
    const done = new WeakSet();
    AudioBuffer.prototype.getChannelData = markNative(function getChannelData(...a) {
      const data = origGetChannelData.apply(this, a);
      if (!done.has(data)) {
        done.add(data);
        const r = rng(FP.audioSeed);
        for (let i = 0; i < data.length; i += 100) data[i] = data[i] + (r() - 0.5) * 1e-7;
      }
      return data;
    }, 'getChannelData');
  }

  // ---------- Media devices ----------
  if (FP.mediaDevicesMode === 'mask' && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
    const md = FP.mediaDevices || {};
    const hex = (n, i) => { const r = rng(FP.canvasSeed + n * 31 + i); let x = ''; for (let k = 0; k < 64; k++) x += Math.floor(r() * 16).toString(16); return x; };
    const group = hex(7, 0);
    const list = [];
    for (let i = 0; i < (md.audioInputs || 0); i++) list.push({ kind: 'audioinput', i });
    for (let i = 0; i < (md.videoInputs || 0); i++) list.push({ kind: 'videoinput', i });
    for (let i = 0; i < (md.audioOutputs || 0); i++) list.push({ kind: 'audiooutput', i });
    const proto = Object.getPrototypeOf(navigator.mediaDevices);
    proto.enumerateDevices = markNative(function enumerateDevices() {
      // بدون إذن، كروم يعيد معرّفات فارغة — نحاكي نفس السلوك
      return Promise.resolve(list.map((d) => {
        const o = { deviceId: '', kind: d.kind, label: '', groupId: d.i === 0 ? group : hex(d.kind.length, d.i) };
        o.toJSON = () => ({ deviceId: o.deviceId, kind: o.kind, label: o.label, groupId: o.groupId });
        return Object.setPrototypeOf(o, (window.InputDeviceInfo && d.kind !== 'audiooutput' ? InputDeviceInfo : MediaDeviceInfo).prototype);
      }));
    }, 'enumerateDevices');
  }

  // ---------- Local fonts ----------
  if (FP.localFonts === 'block' && window.queryLocalFonts) {
    window.queryLocalFonts = markNative(function queryLocalFonts() {
      return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    }, 'queryLocalFonts');
  }

  // ---------- WebRTC ----------
  // proxy: يكفيه علم المتصفح disable_non_proxied_udp (يُضاف عند التشغيل)
  if (FP.webrtc === 'disabled') {
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) {
      try { Object.defineProperty(window, k, { value: undefined, configurable: true }); } catch (e) {}
    }
  }
})();`;
}

module.exports = { buildInjection };
