import { readFileSync } from 'node:fs';

export const INJECT = readFileSync(new URL('../fp-guard.user.js', import.meta.url), 'utf8');

const TOKYO_IP = {
  success: true,
  ip: '203.0.113.7',
  country_code: 'JP',
  region: 'Tokyo',
  city: 'Tokyo',
  timezone: { id: 'Asia/Tokyo' },
  latitude: 35.68,
  longitude: 139.76
};

// 核心回归使用固定的测试输入，各站点及子帧可重复比较。
export function initScript(settings = {}, interactive = false, ipReply = TOKYO_IP) {
  const seeded = {};
  for (const [key, value] of Object.entries(settings)) seeded['panel.' + key] = value;
  return `(() => {
    if (!['http:', 'https:', 'file:'].includes(location.protocol)) return;
    const unsafeWindow = window;
    const values = { ...${JSON.stringify(seeded)},
      root: { created: Date.now(), seed: Array.from({length:32}, (_, i) => i.toString(16).padStart(2, '0')).join('') } };
    const listeners = new Map();
    const interactive = ${interactive};
    const ipReply = ${JSON.stringify(ipReply)};
    const GM_getValue = (name, fallback) => {
      if (interactive) {
        const stored = localStorage.getItem(name);
        if (stored !== null) return JSON.parse(stored);
      }
      return values[name] ?? fallback;
    };
    const GM_setValue = (name, val) => {
      const prev = GM_getValue(name);
      if (interactive) localStorage.setItem(name, JSON.stringify(val));
      else values[name] = val;
      listeners.get(name)?.(name, prev, val, false);
    };
    const GM_addValueChangeListener = (name, cb) => listeners.set(name, cb);
    const GM_registerMenuCommand = (label, open) => { window.menu = {label, open}; };
    const GM_webRequest = (rules, listener) => {
      window.gmWebRequestRules = window.gmWebRequestRules || [];
      for (const rule of rules || []) window.gmWebRequestRules.push(rule);
    };
    const GM_xmlhttpRequest = (details) => {
      window.gmRequests = window.gmRequests || [];
      window.gmRequests.push(details.url);
      setTimeout(() => {
        if (window.__gmFail) {
          details.onerror?.({});
        } else {
          details.onload?.({ status: 200, responseText: JSON.stringify(window.__mockIp || ipReply) });
        }
      }, 0);
    };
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
        Object.getPrototypeOf(document.fonts).check, RTCPeerConnection];
      window.before = originals();
    }
    ${INJECT}
  })();`;
}
