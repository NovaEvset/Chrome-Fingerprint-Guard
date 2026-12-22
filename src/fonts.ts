// FP Guard font-enumeration guard.
//
// MAIN world, document_start, all frames. The system font surface is
// standardized to the factory-default families of the detected platform:
//   - CanvasRenderingContext2D / OffscreenCanvasRenderingContext2D.measureText
//     temporarily replaces non-default families with a deterministic generic
//     fallback for the duration of the measurement. fillText/strokeText are not
//     touched, so actual rendering keeps using the real font.
//   - queryLocalFonts() is filtered to the default set and returned in
//     a seed-dependent, stable order.
//   - document.fonts.check() reports true only when the requested family list
//     contains a default (or CSS generic) family.
//
// The family->fallback mapping and the local-font order are pure functions of
// the per-site seed: stable within a site session, independent between sites,
// and rotated when the browser-session key changes. No font is installed or
// removed and no platform list is mixed with another platform's list.

import { hmacSha256, readUint32BE } from './crypto';
import type { PatchOptions, Platform } from './types';

const WINDOWS_FONTS: readonly string[] = [
  'Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Cambria Math',
  'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New',
  'Ebrima', 'Franklin Gothic Medium', 'Gabriola', 'Gadugi', 'Georgia', 'Impact',
  'Ink Free', 'Javanese Text', 'Leelawadee UI', 'Lucida Console',
  'Lucida Sans Unicode', 'Malgun Gothic', 'Marlett', 'Microsoft Himalaya',
  'Microsoft JhengHei', 'Microsoft New Tai Lue', 'Microsoft PhagsPa',
  'Microsoft Sans Serif', 'Microsoft Tai Le', 'Microsoft YaHei',
  'Microsoft Yi Baiti', 'MingLiU-ExtB', 'MingLiU_HKSCS-ExtB', 'Mongolian Baiti',
  'MS Gothic', 'MV Boli', 'Myanmar Text', 'Nirmala UI', 'Palatino Linotype',
  'Segoe MDL2 Assets', 'Segoe Print', 'Segoe Script', 'Segoe UI',
  'Segoe UI Emoji', 'Segoe UI Historic', 'Segoe UI Symbol', 'Segoe UI Variable',
  'Segoe UI Variable Display', 'Segoe UI Variable Small', 'Segoe UI Variable Text',
  'SimSun', 'Sitka',
  'Sylfaen', 'Symbol', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'Webdings', 'Wingdings', 'Yu Gothic'
];

const MACOS_FONTS: readonly string[] = [
  'American Typewriter', 'Andale Mono', 'Apple Braille', 'Apple Chancery',
  'Apple Color Emoji', 'Apple SD Gothic Neo', 'Apple Symbols', 'Arial',
  'Arial Black', 'Arial Narrow', 'Arial Rounded MT Bold', 'Avenir',
  'Avenir Next', 'Avenir Next Condensed', 'Baskerville', 'Big Caslon',
  'Bodoni 72', 'Bradley Hand', 'Brush Script MT', 'Chalkboard', 'Chalkduster',
  'Charter', 'Cochin', 'Comic Sans MS', 'Copperplate', 'Courier', 'Courier New',
  'Didot', 'DIN Alternate', 'DIN Condensed', 'Futura', 'Geneva', 'Georgia',
  'Gill Sans', 'Helvetica', 'Helvetica Neue', 'Herculanum',
  'Hiragino Mincho ProN', 'Hiragino Sans', 'Hiragino Sans GB', 'Hoefler Text',
  'Impact', 'Kaiti SC', 'Lucida Grande', 'Luminari', 'Marker Felt', 'Menlo',
  'Monaco', 'Noteworthy', 'Optima', 'Palatino', 'Papyrus', 'Phosphate',
  'PingFang HK', 'PingFang SC', 'PingFang TC', 'Rockwell', 'Savoye LET',
  'SignPainter', 'Skia', 'Snell Roundhand', 'Songti SC', 'STHeiti', 'Symbol',
  'Tahoma', 'Times', 'Times New Roman', 'Trattatello', 'Trebuchet MS',
  'Verdana', 'Wingdings', 'Zapf Dingbats', 'Zapfino',
  '-apple-system', 'BlinkMacSystemFont'
];

const LINUX_FONTS: readonly string[] = [
  'Cantarell', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif',
  'Droid Sans', 'Droid Sans Mono', 'Droid Serif', 'FreeMono', 'FreeSans',
  'FreeSerif', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif',
  'Lohit Devanagari', 'Noto Color Emoji', 'Noto Mono', 'Noto Sans',
  'Noto Sans Arabic', 'Noto Sans CJK JP', 'Noto Sans CJK KR',
  'Noto Sans CJK SC', 'Noto Sans CJK TC', 'Noto Sans Devanagari',
  'Noto Sans Hebrew', 'Noto Sans Mono', 'Noto Sans Mono CJK SC', 'Noto Serif',
  'Noto Serif CJK SC', 'Padauk', 'Ubuntu', 'Ubuntu Condensed', 'Ubuntu Mono',
  'WenQuanYi Micro Hei', 'WenQuanYi Zen Hei'
];

const PLATFORM_FONTS: Record<Platform, readonly string[]> = {
  win: WINDOWS_FONTS,
  mac: MACOS_FONTS,
  linux: LINUX_FONTS
};

// CSS generic families always resolve to a locally available face and must not
// be reported as missing. They carry no machine-specific identity.
const GENERIC_FAMILIES: readonly string[] = [
  'serif', 'sans-serif', 'cursive', 'fantasy', 'monospace', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji',
  'fangsong'
];

const FALLBACK_FAMILIES: readonly string[] = ['sans-serif', 'serif', 'monospace'];

const FONT_SHORTHAND_RE =
  /^([\s\S]*?)(-?(?:\d+|\d*\.\d+)(?:px|pt|pc|in|cm|mm|q|em|rem|ex|ch|vw|vh|vmin|vmax|%)(?:\s*\/\s*[^\s,]+)?)\s+([\s\S]+)$/i;

interface ParsedFont {
  prefix: string;
  size: string;
  families: string[];
}

interface FontState {
  seed: Uint8Array;
  platform: Platform;
  defaults: readonly string[];
  allowed: Set<string>;
  orderKey: Uint8Array;
  fallbackKey: Uint8Array;
  orderRank: Map<string, number>;
  measureCache: Map<string, string>;
  fallbackCache: Map<string, string>;
}

let state: FontState | null = null;
const installedRealms = new WeakSet<object>();

const patchedObjects = new WeakSet<object>();

function normalizeFamily(name: string): string {
  let text = String(name || '').trim();
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      text = text.slice(1, -1);
    }
  }
  text = text.replace(/\\([\s\S])/g, '$1');
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function resolvePlatform(options: PatchOptions): Platform {
  const requested = options && options.platform;
  if (requested === 'win' || requested === 'mac' || requested === 'linux') return requested;

  try {
    const nav = (globalThis as any).navigator || {};
    const platform = String(nav.platform || '');
    const ua = String(nav.userAgent || '');
    if (/^win/i.test(platform) || /windows/i.test(ua)) return 'win';
    if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(ua)) {
      return 'mac';
    }
  } catch (e) {}
  return 'linux';
}

function splitFamilies(list: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote = '';

  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < list.length) {
        current += list[++i];
      } else if (ch === quote) {
        quote = '';
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      out.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current);

  const families: string[] = [];
  for (const entry of out) {
    const trimmed = entry.trim();
    if (trimmed) families.push(trimmed);
  }
  return families;
}

function parseFontShorthand(font: string): ParsedFont | null {
  if (typeof font !== 'string' || !font) return null;
  const match = FONT_SHORTHAND_RE.exec(font.trim());
  if (!match) return null;

  const families = splitFamilies(match[3]);
  if (families.length === 0) return null;

  return { prefix: match[1], size: match[2], families };
}

function buildOrder(defaults: readonly string[], orderKey: Uint8Array): Map<string, number> {
  const ranked = defaults.map((name, index) => {
    const key = normalizeFamily(name);
    const digest = hmacSha256(orderKey, 'family|' + key);
    return { key, rank: readUint32BE(digest, 0), index };
  });

  ranked.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));

  const order = new Map<string, number>();
  for (let i = 0; i < ranked.length; i++) {
    if (!order.has(ranked[i].key)) order.set(ranked[i].key, i);
  }
  return order;
}

const CHINESE_FONT_KEYS = new Set<string>([
  'microsoft yahei', 'microsoft yahei ui', 'microsoft jhenghei', 'microsoft jhenghei ui',
  'simsun', 'nsimsun', 'simhei', 'fangsong', 'kaiti', 'dengxian',
  'mingliu', 'mingliu-extb', 'mingliu_hkscs', 'mingliu_hkscs-extb', 'pmingliu',
  'hiragino sans gb', 'pingfang hk', 'pingfang sc', 'pingfang tc',
  'songti sc', 'stheiti', 'kaiti sc', 'heiti sc', 'stfangsong', 'stkaiti', 'stsong',
  'noto sans cjk sc', 'noto sans cjk tc', 'noto serif cjk sc',
  'noto sans mono cjk sc', 'wenquanyi micro hei', 'wenquanyi zen hei'
].map(normalizeFamily));

function isChineseFont(key: string): boolean {
  return CHINESE_FONT_KEYS.has(key);
}

function buildState(options: PatchOptions): FontState {
  const platform = resolvePlatform(options);
  const seed = options && options.seed instanceof Uint8Array
    ? options.seed
    : new Uint8Array(0);
  const removeChineseFonts = !!(options && options.removeChineseFonts);

  const seen = new Set<string>();
  const defaults: string[] = [];
  for (const name of PLATFORM_FONTS[platform]) {
    const key = normalizeFamily(name);
    if (!key || seen.has(key)) continue;
    if (removeChineseFonts && isChineseFont(key)) continue;
    seen.add(key);
    defaults.push(name);
  }

  const allowed = new Set<string>(seen);
  for (const name of GENERIC_FAMILIES) {
    const key = normalizeFamily(name);
    if (removeChineseFonts && isChineseFont(key)) continue;
    allowed.add(key);
  }

  const orderKey = hmacSha256(seed, 'fp-guard/fonts/order-v1');
  const fallbackKey = hmacSha256(seed, 'fp-guard/fonts/fallback-v1');

  return {
    seed,
    platform,
    defaults,
    allowed,
    orderKey,
    fallbackKey,
    orderRank: buildOrder(defaults, orderKey),
    measureCache: new Map(),
    fallbackCache: new Map()
  };
}

function fallbackFamily(key: string, current: FontState): string {
  const cached = current.fallbackCache.get(key);
  if (cached !== undefined) return cached;

  const digest = hmacSha256(current.fallbackKey, key);
  const family = FALLBACK_FAMILIES[readUint32BE(digest, 0) % FALLBACK_FAMILIES.length];
  current.fallbackCache.set(key, family);
  return family;
}

function sanitizeFont(font: string, current: FontState): string {
  if (!font) return font;

  const cached = current.measureCache.get(font);
  if (cached !== undefined) return cached;

  let result = font;
  const parsed = parseFontShorthand(font);
  if (parsed) {
    const kept: string[] = [];
    let changed = false;

    for (const family of parsed.families) {
      if (current.allowed.has(normalizeFamily(family))) {
        kept.push(family);
      } else {
        changed = true;
      }
    }

    if (kept.length === 0) {
      kept.push(fallbackFamily(parsed.families.join(','), current));
      changed = true;
    }

    if (changed) {
      result = parsed.prefix + parsed.size + ' ' + kept.join(', ');
    }
  }

  current.measureCache.set(font, result);
  return result;
}

function nativeFontAccessors(proto: any): {
  get: Function | null;
  set: Function | null;
} {
  try {
    const desc = Object.getOwnPropertyDescriptor(proto, 'font');
    return {
      get: desc && typeof desc.get === 'function' ? desc.get : null,
      set: desc && typeof desc.set === 'function' ? desc.set : null
    };
  } catch (e) {
    return { get: null, set: null };
  }
}

function replaceMethod(owner: any, name: string, wrapper: Function): boolean {
  if (!owner) return false;
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, name);
    if (desc && !desc.configurable) return false;
    Object.defineProperty(owner, name, {
      value: wrapper,
      writable: desc ? desc.writable !== false : true,
      enumerable: desc ? desc.enumerable : false,
      configurable: desc ? desc.configurable : true
    });
    return true;
  } catch (e) {
    return false;
  }
}

function patchMeasureText(Ctx: any): void {
  const proto = Ctx && Ctx.prototype;
  if (!proto || typeof proto.measureText !== 'function') return;
  if (patchedObjects.has(proto)) return;

  const nativeMeasure = proto.measureText;
  const accessors = nativeFontAccessors(proto);

  const wrapper = new Proxy(nativeMeasure, {
    apply(target, thisArg, args) {
      const current = state;
      if (!current) return Reflect.apply(target, thisArg, args);

      let oldFont: string | null = null;
      try {
        oldFont = String(accessors.get
          ? Reflect.apply(accessors.get, thisArg, [])
          : thisArg.font);
      } catch (e) {
        return Reflect.apply(target, thisArg, args);
      }
      if (oldFont == null) return Reflect.apply(target, thisArg, args);

      let changed = false;
      try {
        const next = sanitizeFont(oldFont, current);
        if (next !== oldFont) {
          if (accessors.set) {
            Reflect.apply(accessors.set, thisArg, [next]);
          } else {
            thisArg.font = next;
          }
          changed = true;
        }
      } catch (e) {
        changed = false;
      }

      try {
        return Reflect.apply(target, thisArg, args);
      } finally {
        if (changed) {
          try {
            if (accessors.set) {
              Reflect.apply(accessors.set, thisArg, [oldFont]);
            } else {
              thisArg.font = oldFont;
            }
          } catch (e) {}
        }
      }
    }
  });

  if (replaceMethod(proto, 'measureText', wrapper)) patchedObjects.add(proto);
}

function patchFontFaceSetCheck(G: any): void {
  let proto = G.FontFaceSet && G.FontFaceSet.prototype;
  if (!proto || typeof proto.check !== 'function') {
    try {
      const fonts = G.document && G.document.fonts;
      proto = fonts ? Object.getPrototypeOf(fonts) : null;
    } catch (e) {
      proto = null;
    }
  }
  if (!proto || typeof proto.check !== 'function') return;
  if (patchedObjects.has(proto)) return;

  const nativeCheck = proto.check;
  const wrapper = new Proxy(nativeCheck, {
    apply(target, thisArg, args) {
      const current = state;
      if (!current) return Reflect.apply(target, thisArg, args);

      const font = args[0];
      if (typeof font !== 'string') return Reflect.apply(target, thisArg, args);

      const parsed = parseFontShorthand(font);
      if (!parsed) return Reflect.apply(target, thisArg, args);

      let allowed = false;
      for (const family of parsed.families) {
        if (current.allowed.has(normalizeFamily(family))) allowed = true;
      }

      // Only the platform default set (plus CSS generics) may report true.
      // Installed non-default families must look absent.
      return allowed;
    }
  });

  if (replaceMethod(proto, 'check', wrapper)) patchedObjects.add(proto);
}

function faceRank(entry: any, current: FontState): number {
  const family = normalizeFamily(entry && entry.family ? entry.family : '');
  const fullName = String((entry && entry.fullName) || '');
  const postscript = String((entry && entry.postscriptName) || '');
  const style = String((entry && entry.style) || '');
  const digest = hmacSha256(
    current.orderKey,
    'face|' + family + '|' + fullName + '|' + postscript + '|' + style
  );
  return readUint32BE(digest, 0);
}

function filterLocalFonts(list: any, current: FontState): any {
  if (!Array.isArray(list)) return list;

  const kept: any[] = [];
  for (const entry of list) {
    const family = entry && typeof entry.family === 'string' ? entry.family : '';
    if (family && current.allowed.has(normalizeFamily(family))) kept.push(entry);
  }

  const decorated = kept.map((entry) => {
    const family = normalizeFamily(entry && entry.family ? entry.family : '');
    const rank = current.orderRank.get(family);
    return {
      entry,
      familyRank: rank === undefined ? 0xffffffff : rank,
      faceRank: faceRank(entry, current)
    };
  });

  decorated.sort((a, b) => (a.familyRank - b.familyRank) || (a.faceRank - b.faceRank));
  return decorated.map((item) => item.entry);
}

function patchQueryLocalFonts(G: any): void {
  try {
    const navigatorObject = G.navigator;

    let owner: any = null;
    if (typeof G.queryLocalFonts === 'function') {
      owner = G;
    } else if (G.Navigator && G.Navigator.prototype &&
        typeof G.Navigator.prototype.queryLocalFonts === 'function') {
      owner = G.Navigator.prototype;
    } else if (navigatorObject && typeof navigatorObject.queryLocalFonts === 'function') {
      owner = navigatorObject;
    }
    if (!owner) return;
    if (patchedObjects.has(owner)) return;

    const nativeQuery = owner.queryLocalFonts;
    const wrapper = new Proxy(nativeQuery, {
      apply(target, thisArg, args) {
        const result = Reflect.apply(target, thisArg, args);
        const current = state;
        if (!current) return result;

        return Promise.resolve(result).then((list) => {
          try {
            return filterLocalFonts(list, current);
          } catch (e) {
            return list;
          }
        });
      }
    });

    if (replaceMethod(owner, 'queryLocalFonts', wrapper)) patchedObjects.add(owner);
  } catch (e) {}
}

/**
 * Install the font-enumeration guard. Synchronous; safe to call once per
 * document at document_start. Calling it again replaces the site state without
 * stacking another wrapper.
 */
export function installFontProtection(options: PatchOptions): void {
  try {
    state = buildState(options);

    const realm = (options && options.realm) || globalThis;
    if (installedRealms.has(realm)) return;
    installedRealms.add(realm);

    const G: any = realm;
    patchMeasureText(G.CanvasRenderingContext2D);
    patchMeasureText(G.OffscreenCanvasRenderingContext2D);
    patchFontFaceSetCheck(G);
    patchQueryLocalFonts(G);
  } catch (e) {}
}
