// Coherent window/screen geometry for the top-level document.
//
// Layout keeps the real inner viewport. When native geometry contains an
// impossible relation (for example outer == inner in a headless harness, a
// viewport larger than screen, or an outer window outside the available
// screen), reported outer/screen values are synthesized from the real viewport
// plus platform-like chrome, taskbar and a common display size.

import type { Platform } from './types';

export interface GeometryOptions {
  realm?: any;
  platform?: Platform;
  force?: boolean;
}

interface NativeGeometry {
  innerWidth: number;
  innerHeight: number;
  outerWidth: number;
  outerHeight: number;
  screenX: number;
  screenY: number;
  screenWidth: number;
  screenHeight: number;
  availWidth: number;
  availHeight: number;
  availLeft: number;
  availTop: number;
  devicePixelRatio: number;
  fullscreen: boolean;
}

interface ReportedGeometry extends NativeGeometry {
  platform: Platform;
  corrected: boolean;
}

interface Insets {
  chromeWidth: number;
  chromeHeight: number;
  taskbar: number;
  availTop: number;
}

const INSETS: Record<Platform, Insets> = {
  win: { chromeWidth: 16, chromeHeight: 87, taskbar: 48, availTop: 0 },
  mac: { chromeWidth: 0, chromeHeight: 87, taskbar: 70, availTop: 25 },
  linux: { chromeWidth: 16, chromeHeight: 87, taskbar: 32, availTop: 0 }
};

const SCREEN_CATALOG: readonly [number, number][] = [
  [1280, 720], [1366, 768], [1440, 900], [1536, 864], [1600, 900],
  [1920, 1080], [1920, 1200], [2048, 1152], [2560, 1440], [2560, 1600],
  [3440, 1440], [3840, 2160], [3840, 2400], [5120, 2880]
];

const installed = new WeakSet<object>();
const states = new WeakMap<object, { options: GeometryOptions }>();

function findDescriptor(obj: any, prop: string): { owner: any; desc: PropertyDescriptor } | null {
  let current = obj;
  while (current) {
    const desc = Object.getOwnPropertyDescriptor(current, prop);
    if (desc) return { owner: current, desc };
    current = Object.getPrototypeOf(current);
  }
  return null;
}

function readerFor(owner: any, prop: string, thisArg: any): () => any {
  const found = findDescriptor(owner, prop);
  if (found) {
    if (typeof found.desc.get === 'function') {
      const getter = found.desc.get;
      return () => getter.call(thisArg);
    }
    if ('value' in found.desc) {
      const value = found.desc.value;
      return () => value;
    }
  }
  return () => thisArg[prop];
}

function num(value: any, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function installGeometryProtection(options: GeometryOptions): void {
  const G: any = (options && options.realm) || globalThis;
  if (!G || installed.has(G)) return;
  try {
    if (G.top !== G) return;
  } catch (e) {
    return;
  }
  try {
    install(G, options || {});
    installed.add(G);
  } catch (e) {}
}

function install(G: any, options: GeometryOptions): void {
  const platform: Platform = options.platform === 'win' || options.platform === 'mac' ||
    options.platform === 'linux' ? options.platform : 'linux';
  const opts = { ...options, platform };
  states.set(G, { options: opts });

  const doc = G.document;
  const screenObj = G.screen;
  const winReaders: Record<string, () => any> = {};
  for (const prop of ['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight',
    'screenX', 'screenY', 'devicePixelRatio']) {
    winReaders[prop] = readerFor(G, prop, G);
  }
  const screenProto = G.Screen && G.Screen.prototype;
  const screenReaders: Record<string, () => any> = {};
  for (const prop of ['width', 'height', 'availWidth', 'availHeight', 'availLeft', 'availTop']) {
    screenReaders[prop] = screenProto ? readerFor(screenProto, prop, screenObj) : () => screenObj[prop];
  }

  function readNative(): NativeGeometry {
    let fullscreen = false;
    try { fullscreen = !!(doc && doc.fullscreenElement); } catch (e) {}
    return {
      innerWidth: Math.round(num(winReaders.innerWidth(), 0)),
      innerHeight: Math.round(num(winReaders.innerHeight(), 0)),
      outerWidth: Math.round(num(winReaders.outerWidth(), 0)),
      outerHeight: Math.round(num(winReaders.outerHeight(), 0)),
      screenX: Math.round(num(winReaders.screenX(), 0)),
      screenY: Math.round(num(winReaders.screenY(), 0)),
      screenWidth: Math.round(num(screenReaders.width(), 0)),
      screenHeight: Math.round(num(screenReaders.height(), 0)),
      availWidth: Math.round(num(screenReaders.availWidth(), 0)),
      availHeight: Math.round(num(screenReaders.availHeight(), 0)),
      availLeft: Math.round(num(screenReaders.availLeft(), 0)),
      availTop: Math.round(num(screenReaders.availTop(), 0)),
      devicePixelRatio: num(winReaders.devicePixelRatio(), 1) || 1,
      fullscreen
    };
  }

  function validate(n: NativeGeometry): string[] {
    const reasons: string[] = [];
    if (!(n.screenWidth > 0) || !(n.screenHeight > 0)) reasons.push('screen-invalid');
    if (!(n.innerWidth > 0) || !(n.innerHeight > 0)) reasons.push('viewport-invalid');
    if (!(n.outerWidth > 0) || !(n.outerHeight > 0)) reasons.push('outer-invalid');
    if (n.availWidth > n.screenWidth || n.availHeight > n.screenHeight) {
      reasons.push('avail-exceeds-screen');
    }
    if (n.availLeft < 0 || n.availTop < 0) reasons.push('avail-origin-invalid');
    if (n.innerWidth > n.screenWidth || n.innerHeight > n.screenHeight) {
      reasons.push('viewport-exceeds-screen');
    }
    if (!n.fullscreen) {
      if (platform === 'mac') {
        if (n.outerHeight <= n.innerHeight) reasons.push('outer-not-taller');
      } else if (n.outerWidth <= n.innerWidth || n.outerHeight <= n.innerHeight) {
        reasons.push('outer-not-larger');
      }
      if (n.outerWidth === n.innerWidth && n.outerHeight === n.innerHeight) {
        reasons.push('inner-equals-outer');
      }
    }
    if (n.outerWidth > n.availWidth || n.outerHeight > n.availHeight) {
      reasons.push('window-exceeds-avail');
    }
    if (n.screenX < 0 || n.screenY < 0 ||
        n.screenX + n.outerWidth > n.screenWidth ||
        n.screenY + n.outerHeight > n.screenHeight) {
      reasons.push('position-out-of-screen');
    }
    if (n.availWidth === n.screenWidth && n.availHeight === n.screenHeight) {
      reasons.push('avail-equals-screen');
    }
    return reasons;
  }

  function derive(n: NativeGeometry): ReportedGeometry {
    if (!(n.innerWidth > 0) || !(n.innerHeight > 0)) {
      return { ...n, platform, corrected: false };
    }
    const insets = INSETS[platform];
    const force = !!opts.force;
    let outerWidth = n.innerWidth;
    let outerHeight = n.innerHeight;
    if (!n.fullscreen) {
      const nativeCw = n.outerWidth - n.innerWidth;
      const nativeCh = n.outerHeight - n.innerHeight;
      const nativeInsetsOk = nativeCw >= 0 && nativeCw <= 64 && nativeCh >= 40 && nativeCh <= 200;
      let cw = force ? insets.chromeWidth : nativeInsetsOk ? nativeCw : insets.chromeWidth;
      let ch = force ? insets.chromeHeight : nativeInsetsOk ? nativeCh : insets.chromeHeight;
      if (platform !== 'mac' && cw < 2) cw = insets.chromeWidth;
      if (ch < 40) ch = insets.chromeHeight;
      outerWidth = Math.max(1, n.innerWidth + cw);
      outerHeight = Math.max(1, n.innerHeight + ch);
    }
    let sw = n.screenWidth;
    let sh = n.screenHeight;
    const needH = outerHeight + insets.availTop + insets.taskbar;
    const screenFits = sw > 0 && sh > 0 && sw <= 20000 && sh <= 20000 &&
      sw >= outerWidth && sh >= needH;
    if (!screenFits || !n.fullscreen && (sw <= 0 || sh <= 0)) {
      const found = SCREEN_CATALOG.find(([candidateW, candidateH]) =>
        candidateW >= outerWidth && candidateH >= needH);
      if (found) {
        sw = found[0];
        sh = found[1];
      } else {
        sw = Math.ceil((outerWidth + 160) / 160) * 160;
        sh = Math.ceil((needH + 120) / 90) * 90;
      }
    }
    const availLeft = 0;
    const availTop = insets.availTop;
    let availWidth = Math.max(sw, outerWidth);
    let availHeight = Math.max(insets.availTop + outerHeight, sh - insets.taskbar);
    if (availWidth > sw) sw = availWidth;
    if (availHeight > sh) sh = availHeight;
    if (availWidth === sw && availHeight === sh && sh - insets.taskbar >= outerHeight) {
      availHeight = sh - insets.taskbar;
    }
    const screenX = Math.max(availLeft, availLeft + Math.floor((availWidth - outerWidth) / 2));
    const screenY = Math.max(availTop, availTop + Math.floor((availHeight - outerHeight) / 2));
    return {
      ...n,
      platform,
      outerWidth,
      outerHeight,
      screenWidth: sw,
      screenHeight: sh,
      availWidth,
      availHeight,
      availLeft,
      availTop,
      screenX,
      screenY,
      corrected: true
    };
  }

  interface Snapshot {
    native: NativeGeometry;
    reported: ReportedGeometry;
    reasons: string[];
    forced: boolean;
  }
  function snapshot(): Snapshot {
    const native = readNative();
    const reasons = validate(native);
    const forced = !!opts.force;
    const corrected = reasons.length > 0 || forced;
    const reported: ReportedGeometry = corrected
      ? derive(native)
      : { ...native, platform, corrected: false };
    if (corrected) reported.corrected = true;
    return { native, reported, reasons: forced ? [...reasons, 'platform-preset'] : reasons, forced };
  }

  function reported(): ReportedGeometry {
    return snapshot().reported;
  }

  function patchWindowGetter(name: string, getter: (state: ReportedGeometry) => number): void {
    try {
      const own = Object.getOwnPropertyDescriptor(G, name);
      if (!own || own.configurable) {
        Object.defineProperty(G, name, {
          configurable: true,
          enumerable: own ? own.enumerable : true,
          get() { return getter(reported()); }
        });
        return;
      }
    } catch (e) {}
    try {
      const proto = G.Window && G.Window.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, name);
      if (proto && (!desc || desc.configurable !== false)) {
        Object.defineProperty(proto, name, {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get() { return getter(reported()); }
        });
      }
    } catch (e) {}
  }

  patchWindowGetter('outerWidth', (s) => s.outerWidth);
  patchWindowGetter('outerHeight', (s) => s.outerHeight);
  patchWindowGetter('screenX', (s) => s.screenX);
  patchWindowGetter('screenY', (s) => s.screenY);

  if (screenProto) {
    const patchScreen = (name: string, getter: (s: ReportedGeometry) => number) => {
      try {
        const desc = Object.getOwnPropertyDescriptor(screenProto, name);
        if (desc && desc.configurable === false) return;
        Object.defineProperty(screenProto, name, {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get() { return getter(reported()); }
        });
      } catch (e) {}
    };
    patchScreen('width', (s) => s.screenWidth);
    patchScreen('height', (s) => s.screenHeight);
    patchScreen('availWidth', (s) => s.availWidth);
    patchScreen('availHeight', (s) => s.availHeight);
    patchScreen('availLeft', (s) => s.availLeft);
    patchScreen('availTop', (s) => s.availTop);
  }

  function evaluateDeviceQuery(query: string, s: ReportedGeometry): boolean | null {
    const text = String(query || '').trim();
    if (!text || /,|\bnot\b|\bonly\b/i.test(text)) return null;
    const parts = text.split(/\s+and\s+/i);
    let matchedAny = false;
    for (const raw of parts) {
      const match = /^\(\s*(min-|max-)?device-(width|height)\s*:\s*([\d.]+)px\s*\)$/i.exec(raw.trim());
      if (!match) return null;
      matchedAny = true;
      const actual = match[2].toLowerCase() === 'width' ? s.screenWidth : s.screenHeight;
      const expected = Number(match[3]);
      if (!Number.isFinite(expected)) return null;
      const mode = (match[1] || '').toLowerCase();
      if (mode === 'min-' && actual < expected) return false;
      if (mode === 'max-' && actual > expected) return false;
      if (!mode && actual !== expected) return false;
    }
    return matchedAny ? true : null;
  }

  function fakeMediaQuery(query: string, matches: boolean): any {
    return {
      matches,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; }
    };
  }

  const nativeMatchMedia = G.matchMedia;
  if (typeof nativeMatchMedia === 'function') {
    try {
      Object.defineProperty(G, 'matchMedia', {
        configurable: true,
        writable: true,
        value: function (query: string) {
          try {
            if (typeof query === 'string' && /device-(?:width|height)/i.test(query)) {
              const s = reported();
              const outcome = evaluateDeviceQuery(query, s);
              if (outcome !== null) return fakeMediaQuery(query, outcome);
            }
          } catch (e) {}
          return Reflect.apply(nativeMatchMedia, G, [query]);
        }
      });
    } catch (e) {}
  }

  try {
    Object.defineProperty(G, '__FP_GEOMETRY__', {
      configurable: true,
      enumerable: false,
      get() {
        const snap = snapshot();
        return {
          platform: snap.reported.platform,
          corrected: snap.reported.corrected,
          forced: snap.forced,
          reasons: snap.reasons,
          native: { ...snap.native },
          reported: { ...snap.reported }
        };
      }
    });
  } catch (e) {}
}
