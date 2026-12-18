import type { Platform } from './types';

export type UAPresetId = 'native' | 'win' | 'mac' | 'linux';

export interface UAPresetInfo {
  id: UAPresetId;
  label: string;
  platform: Platform | null;
  platformName: string;
  platformToken: string;
  platformVersion: string;
  osToken: string;
}

export const UA_PRESETS: readonly UAPresetInfo[] = [
  {
    id: 'native', label: '跟随当前浏览器', platform: null, platformName: '',
    platformToken: '', platformVersion: '', osToken: ''
  },
  {
    id: 'win', label: 'Chrome / Windows', platform: 'win', platformName: 'Windows',
    platformToken: 'Win32', platformVersion: '10.0.0', osToken: 'Windows NT 10.0; Win64; x64'
  },
  {
    id: 'mac', label: 'Chrome / macOS', platform: 'mac', platformName: 'macOS',
    platformToken: 'MacIntel', platformVersion: '15.0.0',
    osToken: 'Macintosh; Intel Mac OS X 10_15_7'
  },
  {
    id: 'linux', label: 'Chrome / Linux', platform: 'linux', platformName: 'Linux',
    platformToken: 'Linux x86_64', platformVersion: '6.8.0', osToken: 'X11; Linux x86_64'
  }
];

export function normalizeUAPreset(value: unknown): UAPresetId {
  return value === 'win' || value === 'mac' || value === 'linux' ? value : 'native';
}

export function presetPlatform(value: unknown): Platform | null {
  const id = normalizeUAPreset(value);
  const preset = UA_PRESETS.find((item) => item.id === id);
  return preset ? preset.platform : null;
}

export interface BuiltUA {
  id: Exclude<UAPresetId, 'native'>;
  userAgent: string;
  appVersion: string;
  platform: string;
  platformName: string;
  platformVersion: string;
  major: string;
}

export function browserMajor(userAgent: unknown): string | null {
  const match = /(?:HeadlessChrome|Chrome|Chromium)\/(\d+)/.exec(String(userAgent || ''));
  return match ? match[1] : null;
}

/** Build a UA from a preset and the running Chromium major version. */
export function buildUAPreset(id: unknown, nativeUA: unknown): BuiltUA | null {
  const preset = UA_PRESETS.find((item) => item.id === normalizeUAPreset(id));
  if (!preset || !preset.platform) return null;
  const major = browserMajor(nativeUA);
  if (!major) return null;
  const version = major + '.0.0.0';
  const userAgent = 'Mozilla/5.0 (' + preset.osToken +
    ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + version + ' Safari/537.36';
  return {
    id: preset.id as Exclude<UAPresetId, 'native'>,
    userAgent,
    appVersion: userAgent.replace(/^Mozilla\//, ''),
    platform: preset.platformToken,
    platformName: preset.platformName,
    platformVersion: preset.platformVersion,
    major
  };
}

function defineGetter(owner: any, prop: string, getter: () => any): void {
  if (!owner) return;
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, prop);
    if (desc && desc.configurable === false) return;
    Object.defineProperty(owner, prop, {
      configurable: true,
      enumerable: desc ? desc.enumerable : true,
      get: getter
    });
  } catch (e) {}
}

function normalizeBrands(raw: any, built: BuiltUA): { brand: string; version: string }[] {
  const list: { brand: string; version: string }[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item.brand !== 'string') continue;
      list.push({ brand: item.brand, version: String(item.version || '') });
    }
  }
  for (const name of ['Chromium', 'Google Chrome']) {
    const found = list.find((item) => item.brand === name);
    if (found) found.version = built.major;
    else list.push({ brand: name, version: built.major });
  }
  return list;
}

function syntheticUAData(built: BuiltUA): any {
  const brands = normalizeBrands([], built);
  return {
    brands,
    mobile: false,
    platform: built.platformName,
    getHighEntropyValues(hints: string[]) {
      const values: Record<string, any> = {
        brands,
        mobile: false,
        platform: built.platformName
      };
      const list = Array.isArray(hints) ? hints : [];
      if (list.includes('platformVersion')) values.platformVersion = built.platformVersion;
      if (list.includes('architecture')) values.architecture = 'x86';
      if (list.includes('bitness')) values.bitness = '64';
      if (list.includes('model')) values.model = '';
      if (list.includes('uaFullVersion')) values.uaFullVersion = built.major + '.0.0.0';
      if (list.includes('fullVersionList')) {
        values.fullVersionList = brands.map((item) => ({
          brand: item.brand, version: item.version + '.0.0.0'
        }));
      }
      if (list.includes('wow64')) values.wow64 = false;
      return Promise.resolve(values);
    },
    toJSON() {
      return { brands, mobile: false, platform: built.platformName };
    }
  };
}

function wrapUAData(orig: any, built: BuiltUA): any {
  if (!orig || typeof orig !== 'object') return syntheticUAData(built);
  return new Proxy(orig, {
    get(target, prop) {
      if (prop === 'platform') return built.platformName;
      if (prop === 'mobile') return false;
      if (prop === 'brands') return normalizeBrands(Reflect.get(target, 'brands', target), built);
      if (prop === 'getHighEntropyValues') {
        return function (hints: string[]) {
          let pending: Promise<any>;
          try {
            pending = typeof target.getHighEntropyValues === 'function'
              ? target.getHighEntropyValues(hints)
              : Promise.resolve({});
          } catch (e) {
            pending = Promise.resolve({});
          }
          return Promise.resolve(pending).then((values: any) => {
            const out: any = { ...(values || {}) };
            out.brands = normalizeBrands(out.brands, built);
            out.platform = built.platformName;
            if (Array.isArray(out.fullVersionList)) {
              const names = new Set(out.fullVersionList.map((item: any) => item && item.brand));
              for (const name of ['Chromium', 'Google Chrome']) {
                if (!names.has(name)) out.fullVersionList.push({ brand: name, version: built.major + '.0.0.0' });
              }
            }
            const list = Array.isArray(hints) ? hints : [];
            if (list.includes('platformVersion') || 'platformVersion' in out) {
              out.platformVersion = built.platformVersion;
            }
            if (list.includes('architecture') || 'architecture' in out) {
              out.architecture = 'x86';
            }
            if (list.includes('bitness') || 'bitness' in out) out.bitness = '64';
            if (list.includes('model') || 'model' in out) out.model = '';
            if (list.includes('wow64') || 'wow64' in out) out.wow64 = false;
            return out;
          });
        };
      }
      if (prop === 'toJSON') {
        return function () {
          return {
            brands: normalizeBrands(Reflect.get(target, 'brands', target), built),
            mobile: false,
            platform: built.platformName
          };
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

// This function is serialized with Function.prototype.toString into Blob
// workers, so it must stay self-contained.
export function applyWorkerUA(G: any, built: BuiltUA): void {
  try {
    const proto = G && G.WorkerNavigator && G.WorkerNavigator.prototype;
    if (!proto || !built) return;
    const define = (prop: string, getter: () => any) => {
      try {
        const desc = Object.getOwnPropertyDescriptor(proto, prop);
        if (desc && desc.configurable === false) return;
        Object.defineProperty(proto, prop, {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get: getter
        });
      } catch (e) {}
    };
    define('userAgent', () => built.userAgent);
    define('appVersion', () => built.appVersion);
    define('platform', () => built.platform);
  } catch (e) {}
}

export function installUA(G: any, presetId: unknown): BuiltUA | null {
  try {
    const nav = G && G.navigator;
    if (!nav) return null;
    const built = buildUAPreset(presetId, nav.userAgent);
    if (!built) return null;
    const proto = G.Navigator && G.Navigator.prototype;
    defineGetter(proto, 'userAgent', () => built.userAgent);
    defineGetter(proto, 'appVersion', () => built.appVersion);
    defineGetter(proto, 'platform', () => built.platform);
    defineGetter(proto, 'vendor', () => 'Google Inc.');

    let nativeGetter: (() => any) | null = null;
    try {
      const desc = proto && Object.getOwnPropertyDescriptor(proto, 'userAgentData');
      if (desc && typeof desc.get === 'function') nativeGetter = desc.get;
    } catch (e) {}
    const cache = new WeakMap<object, any>();
    defineGetter(proto, 'userAgentData', function () {
      let orig: any = null;
      try {
        if (nativeGetter) orig = nativeGetter.call(this);
        else if (nav.userAgentData) orig = nav.userAgentData;
      } catch (e) {}
      if (!orig || typeof orig !== 'object') return syntheticUAData(built);
      let wrapped = cache.get(orig);
      if (!wrapped) {
        wrapped = wrapUAData(orig, built);
        cache.set(orig, wrapped);
      }
      return wrapped;
    });
    return built;
  } catch (e) {
    return null;
  }
}
