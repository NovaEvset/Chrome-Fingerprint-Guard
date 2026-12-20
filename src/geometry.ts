// Coherent window/screen geometry for the top-level document.
//
// Layout keeps the real inner viewport. When native geometry contains an
// impossible relation (for example outer == inner in a headless WebView, a
// viewport larger than screen, or an outer window outside the available
// screen), reported outer/screen values are synthesized from the real viewport
// plus platform-like chrome, taskbar and a common display size.

import type { Platform } from './types';

export type GeometryPlatform = Platform | 'android';

export interface GeometryOptions {
  realm?: any;
  platform?: GeometryPlatform;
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
  platform: GeometryPlatform;
  corrected: boolean;
}

interface Insets {
  chromeWidth: number;
  chromeHeight: number;
  taskbar: number;
  availTop: number;
}

const INSETS: Record<GeometryPlatform, Insets> = {
  win: { chromeWidth: 16, chromeHeight: 87, taskbar: 48, availTop: 0 },
  mac: { chromeWidth: 0, chromeHeight: 87, taskbar: 70, availTop: 25 },
  linux: { chromeWidth: 16, chromeHeight: 87, taskbar: 32, availTop: 0 },
  android: { chromeWidth: 8, chromeHeight: 84, taskbar: 24, availTop: 0 }
};

const SCREEN_CATALOG: readonly [number, number][] = [
  [360, 640], [360, 740], [360, 800], [375, 667], [375, 812],
  [390, 844], [393, 852], [412, 915], [430, 932], [480, 800],
  [480, 854], [540, 960], [720, 1280], [768, 1024], [800, 1280],
  [1080, 1920], [1280, 720], [1366, 768], [1440, 900], [1536, 864],
  [1600, 900], [1920, 1080], [1920, 1200], [2048, 1152], [2560, 1440],
  [2560, 1600], [3440, 1440], [3840, 2160], [3840, 2400], [5120, 2880]
];

const installed = new WeakSet<object>();
const states = new WeakMap<object, { options: GeometryOptions }>();

interface Reader {
  owner: any;
  prop: string;
  desc: PropertyDescriptor;
  read: () => any;
}

function findDescriptor(obj: any, prop: string): { owner: any; desc: PropertyDescriptor } | null {
  let current = obj;
  while (current) {
    const desc = Object.getOwnPropertyDescriptor(current, prop);
    if (desc) return { owner: current, desc };
    current = Object.getPrototypeOf(current);
  }
  return null;
}

function readerFor(obj: any, prop: string, thisArg: any): Reader | null {
  const found = findDescriptor(obj, prop);
  if (!found) return null;
  const { owner, desc } = found;
  if (typeof desc.get === 'function') {
    const getter = desc.get;
    return { owner, prop, desc, read: () => getter.call(thisArg) };
  }
  if ('value' in desc) {
    const value = desc.value;
    return { owner, prop, desc, read: () => value };
  }
  return null;
}

function num(value: any, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isGeometryPlatform(value: unknown): value is GeometryPlatform {
  return value === 'win' || value === 'mac' || value === 'linux' || value === 'android';
}

export function installGeometryProtection(options: GeometryOptions): void {
  const G: any = (options && options.realm) || globalThis;
  if (!G || installed.has(G)) return;
  try {
    install(G, options || {});
    installed.add(G);
  } catch (e) {}
}

function install(G: any, options: GeometryOptions): void {
  const platform: GeometryPlatform = isGeometryPlatform(options.platform)
    ? options.platform
    : 'linux';
  const opts = { ...options, platform };
  states.set(G, { options: opts });
  let frameTop: any = null;
  try {
    if (G.top && G.top !== G) frameTop = G.top;
  } catch (e) {}

  const doc = G.document;
  const screenObj = G.screen;
  const winReaders: Record<string, Reader | null> = {};
  for (const prop of ['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight',
    'screenX', 'screenY', 'devicePixelRatio']) {
    winReaders[prop] = readerFor(G, prop, G);
  }
  const screenProto = G.Screen && G.Screen.prototype;
  const screenOwners: Record<string, Reader | null> = {};
  for (const prop of ['width', 'height', 'availWidth', 'availHeight', 'availLeft', 'availTop']) {
    screenOwners[prop] = readerFor(screenProto || screenObj, prop, screenObj);
  }

  function read(reader: Reader | null, fallback: number): number {
    try {
      return reader ? num(reader.read(), fallback) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function readNative(): NativeGeometry {
    let fullscreen = false;
    try { fullscreen = !!(doc && doc.fullscreenElement); } catch (e) {}
    return {
      innerWidth: Math.round(read(winReaders.innerWidth, 0)),
      innerHeight: Math.round(read(winReaders.innerHeight, 0)),
      outerWidth: Math.round(read(winReaders.outerWidth, 0)),
      outerHeight: Math.round(read(winReaders.outerHeight, 0)),
      screenX: Math.round(read(winReaders.screenX, 0)),
      screenY: Math.round(read(winReaders.screenY, 0)),
      screenWidth: Math.round(read(screenOwners.width, 0)),
      screenHeight: Math.round(read(screenOwners.height, 0)),
      availWidth: Math.round(read(screenOwners.availWidth, 0)),
      availHeight: Math.round(read(screenOwners.availHeight, 0)),
      availLeft: Math.round(read(screenOwners.availLeft, 0)),
      availTop: Math.round(read(screenOwners.availTop, 0)),
      devicePixelRatio: read(winReaders.devicePixelRatio, 1) || 1,
      fullscreen
    };
  }

  function validate(n: NativeGeometry): string[] {
    const reasons: string[] = [];
    if (!(n.screenWidth > 0) || !(n.screenHeight > 0)) reasons.push('screen-invalid');
    if (!(n.innerWidth > 0) || !(n.innerHeight > 0)) reasons.push('viewport-invalid');
    if (!(n.outerWidth > 0) || !(n.outerHeight > 0)) reasons.push('outer-invalid');
    if (!(n.availWidth > 0) || !(n.availHeight > 0)) reasons.push('avail-invalid');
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
    if (!n.fullscreen && (n.outerWidth > n.availWidth || n.outerHeight > n.availHeight)) {
      reasons.push('window-exceeds-avail');
    }
    if (n.screenX < 0 || n.screenY < 0 ||
        n.screenX + n.outerWidth > n.screenWidth ||
        n.screenY + n.outerHeight > n.screenHeight) {
      reasons.push('position-out-of-screen');
    }
    if (!n.fullscreen && n.availWidth === n.screenWidth && n.availHeight === n.screenHeight) {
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
    const needH = n.fullscreen ? outerHeight : outerHeight + insets.availTop + insets.taskbar;
    const screenFits = sw > 0 && sh > 0 && sw <= 20000 && sh <= 20000 &&
      sw >= outerWidth && sh >= needH;
    if (!screenFits || (!n.fullscreen && (sw <= 0 || sh <= 0))) {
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
    const availTop = n.fullscreen ? 0 : insets.availTop;
    let availWidth = n.fullscreen ? sw : Math.max(sw, outerWidth);
    let availHeight = n.fullscreen ? sh : Math.max(insets.availTop + outerHeight, sh - insets.taskbar);
    if (!n.fullscreen) {
      if (availWidth > sw) sw = availWidth;
      if (availHeight > sh) sh = availHeight;
      if (availWidth === sw && availHeight === sh && sh - insets.taskbar >= outerHeight) {
        availHeight = sh - insets.taskbar;
      }
    }
    const screenX = n.fullscreen ? 0
      : Math.max(availLeft, availLeft + Math.floor((availWidth - outerWidth) / 2));
    const screenY = n.fullscreen ? 0
      : Math.max(availTop, availTop + Math.floor((availHeight - outerHeight) / 2));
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

  function topReported(): ReportedGeometry | null {
    if (!frameTop) return null;
    try {
      const geo = frameTop.__FP_GEOMETRY__;
      if (geo && geo.reported && typeof geo.reported.outerWidth === 'number') {
        return { ...geo.reported };
      }
    } catch (e) {}
    return null;
  }

  function reported(): ReportedGeometry {
    return topReported() || snapshot().reported;
  }

  function patchReader(reader: Reader | null, getter: (state: ReportedGeometry) => number): void {
    if (!reader) return;
    const { owner, prop, desc } = reader;
    try {
      if (desc.configurable === false) return;
      if (typeof desc.get === 'function') {
        const original = desc.get;
        const wrapped = new Proxy(original, {
          apply(target, thisArg, args) {
            const nativeValue = Reflect.apply(target, thisArg, args);
            if (typeof nativeValue !== 'number' || !Number.isFinite(nativeValue)) return nativeValue;
            return getter(reported());
          }
        });
        Object.defineProperty(owner, prop, { ...desc, get: wrapped });
        return;
      }
      if ('value' in desc) {
        Object.defineProperty(owner, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get() { return getter(reported()); }
        });
      }
    } catch (e) {}
  }

  patchReader(winReaders.outerWidth, (s) => s.outerWidth);
  patchReader(winReaders.outerHeight, (s) => s.outerHeight);
  patchReader(winReaders.screenX, (s) => s.screenX);
  patchReader(winReaders.screenY, (s) => s.screenY);

  if (screenProto) {
    patchReader(screenOwners.width, (s) => s.screenWidth);
    patchReader(screenOwners.height, (s) => s.screenHeight);
    patchReader(screenOwners.availWidth, (s) => s.availWidth);
    patchReader(screenOwners.availHeight, (s) => s.availHeight);
    patchReader(screenOwners.availLeft, (s) => s.availLeft);
    patchReader(screenOwners.availTop, (s) => s.availTop);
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
      G.matchMedia = new Proxy(nativeMatchMedia, {
        apply(target, thisArg, args) {
          try {
            const query = args[0];
            if (typeof query === 'string' && /device-(?:width|height)/i.test(query)) {
              const outcome = evaluateDeviceQuery(query, reported());
              if (outcome !== null) return fakeMediaQuery(query, outcome);
            }
          } catch (e) {}
          return Reflect.apply(target, thisArg, args);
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
        const shared = topReported();
        const next = shared ? {
          platform: shared.platform,
          corrected: shared.corrected,
          forced: snap.forced,
          reasons: ['top-frame'],
          native: { ...snap.native },
          reported: { ...shared }
        } : {
          platform: snap.reported.platform,
          corrected: snap.reported.corrected,
          forced: snap.forced,
          reasons: snap.reasons,
          native: { ...snap.native },
          reported: { ...snap.reported }
        };
        return next;
      }
    });
  } catch (e) {}
}
