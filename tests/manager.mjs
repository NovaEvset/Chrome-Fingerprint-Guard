import { readFileSync } from 'node:fs';

export const INJECT = readFileSync(new URL('../fp-guard.user.js', import.meta.url), 'utf8');

// 核心回归使用固定的测试输入，各站点及子帧可重复比较。
export function initScript(settings = {}, interactive = false) {
  return `(() => {
    if (!['http:', 'https:', 'file:'].includes(location.protocol)) return;
    const unsafeWindow = window;
    const values = { ...${JSON.stringify(settings)},
      root: { created: Date.now(), seed: Array.from({length:32}, (_, i) => i.toString(16).padStart(2, '0')).join('') } };
    const listeners = new Map();
    const interactive = ${interactive};
    const GM_getValue = (name, fallback) => interactive
      ? JSON.parse(localStorage.getItem(name) || 'null') ?? fallback : values[name] ?? fallback;
    const GM_setValue = (name, val) => {
      const prev = GM_getValue(name);
      if (interactive) localStorage.setItem(name, JSON.stringify(val));
      else values[name] = val;
      listeners.get(name)?.(name, prev, val, false);
    };
    const GM_addValueChangeListener = (name, cb) => listeners.set(name, cb);
    const GM_registerMenuCommand = (label, open) => { window.menu = {label, open}; };
    if (interactive) {
      addEventListener('storage', event => listeners.get(event.key)?.(event.key,
        JSON.parse(event.oldValue), JSON.parse(event.newValue), true));
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) {
        return attach.call(this, { ...init, mode: 'open' });
      };
      window.queryLocalFonts = async () => [{family: 'Arial'}, {family: 'DejaVu Sans'}, {family: 'ExtraFont'}];
      window.originals = () => [CanvasRenderingContext2D.prototype.getImageData,
        WebGLRenderingContext.prototype.getParameter, AudioBuffer.prototype.getChannelData,
        FontFaceSet.prototype.check, RTCPeerConnection];
      window.before = originals();
    }
    ${INJECT}
  })();`;
}
