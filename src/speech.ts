// Speech synthesis voice spoofing for a page realm.
//
// When language spoofing is enabled, Web Speech API exposes voices for the
// spoofed locale and the selected platform. Voice metadata is stable within a
// site session; non-default voices are ordered from the site seed. Synthetic
// voice objects use the native SpeechSynthesisVoice prototype and
// WeakMap-backed getters, so instanceof, toStringTag, property descriptors and
// native brand checks match the original API.

import { defineNativeMethod } from './native';
import type { Platform } from './types';

export interface SpeechSynthesisOptions {
  realm?: any;
  languages?: string[];
  platform?: Platform;
  seed?: Uint8Array;
}

interface VoiceSpec {
  name: string;
  lang: string;
  localService: boolean;
}

interface VoiceData {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

interface GoogleVoiceSpec {
  name: string;
  lang?: string;
}

const installedRealms = new WeakSet<object>();

interface LocalVoiceTable {
  lang: string;
  names: string[];
}

const WINDOWS_VOICES: Record<string, LocalVoiceTable> = {
  en: { lang: 'en-US', names: ['Zira', 'David', 'Mark'] },
  'en-gb': { lang: 'en-GB', names: ['Hazel', 'George'] },
  ja: { lang: 'ja-JP', names: ['Haruka', 'Ayumi', 'Ichiro', 'Sayaka'] },
  'zh-cn': { lang: 'zh-CN', names: ['Huihui', 'Yaoyao', 'Kangkang'] },
  'zh-tw': { lang: 'zh-TW', names: ['Hanhan', 'Yating', 'Zhiwei'] },
  'zh-hk': { lang: 'zh-HK', names: ['Tracy', 'Danny'] },
  zh: { lang: 'zh-CN', names: ['Huihui', 'Yaoyao', 'Kangkang'] },
  ko: { lang: 'ko-KR', names: ['Heami'] },
  de: { lang: 'de-DE', names: ['Hedda', 'Katja', 'Stefan'] },
  fr: { lang: 'fr-FR', names: ['Hortense', 'Julie', 'Paul'] },
  'fr-ca': { lang: 'fr-CA', names: ['Nathalie'] },
  es: { lang: 'es-ES', names: ['Helena', 'Laura', 'Pablo'] },
  it: { lang: 'it-IT', names: ['Elsa', 'Cosimo'] },
  pt: { lang: 'pt-BR', names: ['Maria', 'Daniel'] },
  'pt-pt': { lang: 'pt-PT', names: ['Maria', 'Daniel'] },
  ru: { lang: 'ru-RU', names: ['Irina', 'Pavel'] },
  ar: { lang: 'ar-SA', names: ['Hoda', 'Naayf'] },
  hi: { lang: 'hi-IN', names: ['Hemant', 'Kalpana'] },
  nl: { lang: 'nl-NL', names: ['Frank', 'Lotte'] },
  pl: { lang: 'pl-PL', names: ['Paulina', 'Marek'] },
  tr: { lang: 'tr-TR', names: ['Tolga'] },
  sv: { lang: 'sv-SE', names: ['Hedvig'] },
  da: { lang: 'da-DK', names: ['Helle'] },
  nb: { lang: 'nb-NO', names: ['Hulda'] },
  no: { lang: 'nb-NO', names: ['Hulda'] },
  fi: { lang: 'fi-FI', names: ['Heidi'] },
  cs: { lang: 'cs-CZ', names: ['Vlasta'] },
  el: { lang: 'el-GR', names: ['Stefanos'] },
  he: { lang: 'he-IL', names: ['Asaf'] },
  hu: { lang: 'hu-HU', names: ['Szabolcs'] },
  id: { lang: 'id-ID', names: ['Andika'] },
  th: { lang: 'th-TH', names: ['Pattara'] },
  vi: { lang: 'vi-VN', names: ['An'] },
  uk: { lang: 'uk-UA', names: ['Polina'] },
  ro: { lang: 'ro-RO', names: ['Andrei'] },
  bg: { lang: 'bg-BG', names: ['Ivan'] },
  ca: { lang: 'ca-ES', names: ['Herena'] },
  fa: { lang: 'fa-IR', names: ['Dilara'] },
  ms: { lang: 'ms-MY', names: ['Yasmin'] },
  sk: { lang: 'sk-SK', names: ['Filip'] },
  sl: { lang: 'sl-SI', names: ['Lado'] },
  hr: { lang: 'hr-HR', names: ['Matej'] },
  sr: { lang: 'sr-RS', names: ['Nikola'] },
  lt: { lang: 'lt-LT', names: ['Ona'] },
  lv: { lang: 'lv-LV', names: ['Liene'] },
  et: { lang: 'et-EE', names: ['Kale'] },
  is: { lang: 'is-IS', names: ['Gudrun'] }
};

const MACOS_VOICES: Record<string, LocalVoiceTable> = {
  en: { lang: 'en-US', names: ['Samantha', 'Alex', 'Ava'] },
  'en-gb': { lang: 'en-GB', names: ['Daniel', 'Kate'] },
  'en-au': { lang: 'en-AU', names: ['Karen', 'Lee'] },
  'en-ie': { lang: 'en-IE', names: ['Moira'] },
  'en-in': { lang: 'en-IN', names: ['Veena', 'Rishi'] },
  'en-za': { lang: 'en-ZA', names: ['Tessa'] },
  ja: { lang: 'ja-JP', names: ['Kyoko', 'Otoya'] },
  'zh-cn': { lang: 'zh-CN', names: ['Ting-Ting'] },
  'zh-tw': { lang: 'zh-TW', names: ['Mei-Jia'] },
  'zh-hk': { lang: 'zh-HK', names: ['Sin-ji'] },
  zh: { lang: 'zh-CN', names: ['Ting-Ting'] },
  ko: { lang: 'ko-KR', names: ['Yuna'] },
  de: { lang: 'de-DE', names: ['Anna', 'Markus'] },
  fr: { lang: 'fr-FR', names: ['Thomas', 'Amelie'] },
  'fr-ca': { lang: 'fr-CA', names: ['Amelie'] },
  es: { lang: 'es-ES', names: ['Monica', 'Jorge'] },
  'es-mx': { lang: 'es-MX', names: ['Paulina'] },
  it: { lang: 'it-IT', names: ['Alice', 'Luca'] },
  pt: { lang: 'pt-BR', names: ['Luciana', 'Felipe'] },
  'pt-pt': { lang: 'pt-PT', names: ['Joana'] },
  ru: { lang: 'ru-RU', names: ['Milena', 'Yuri'] },
  ar: { lang: 'ar-SA', names: ['Majed'] },
  hi: { lang: 'hi-IN', names: ['Lekha'] },
  nl: { lang: 'nl-NL', names: ['Xander'] },
  pl: { lang: 'pl-PL', names: ['Zosia'] },
  tr: { lang: 'tr-TR', names: ['Yelda'] },
  sv: { lang: 'sv-SE', names: ['Alva'] },
  da: { lang: 'da-DK', names: ['Sara'] },
  nb: { lang: 'nb-NO', names: ['Nora'] },
  no: { lang: 'nb-NO', names: ['Nora'] },
  fi: { lang: 'fi-FI', names: ['Satu'] },
  cs: { lang: 'cs-CZ', names: ['Iveta'] },
  el: { lang: 'el-GR', names: ['Melina'] },
  he: { lang: 'he-IL', names: ['Carmit'] },
  hu: { lang: 'hu-HU', names: ['Mariska'] },
  id: { lang: 'id-ID', names: ['Damayanti'] },
  th: { lang: 'th-TH', names: ['Kanya'] },
  vi: { lang: 'vi-VN', names: ['Linh'] },
  uk: { lang: 'uk-UA', names: ['Lesya'] },
  ro: { lang: 'ro-RO', names: ['Ioana'] },
  bg: { lang: 'bg-BG', names: ['Daria'] },
  ca: { lang: 'ca-ES', names: ['Montse'] },
  sk: { lang: 'sk-SK', names: ['Laura'] },
  hr: { lang: 'hr-HR', names: ['Lana'] }
};

const GOOGLE_VOICES: Record<string, GoogleVoiceSpec[]> = {
  'en-us': [{ name: 'Google US English', lang: 'en-US' }],
  'en-gb': [
    { name: 'Google UK English Female', lang: 'en-GB' },
    { name: 'Google UK English Male', lang: 'en-GB' }
  ],
  'en-au': [{ name: 'Google Australian English', lang: 'en-AU' }],
  'en-in': [{ name: 'Google Indian English', lang: 'en-IN' }],
  en: [{ name: 'Google US English', lang: 'en-US' }],
  ja: [{ name: 'Google 日本語', lang: 'ja-JP' }],
  'zh-cn': [{ name: 'Google 中文（普通话）', lang: 'zh-CN' }],
  'zh-tw': [{ name: 'Google 中文（繁體）', lang: 'zh-TW' }],
  'zh-hk': [{ name: 'Google 粵語（香港）', lang: 'zh-HK' }],
  zh: [{ name: 'Google 中文（普通话）', lang: 'zh-CN' }],
  ko: [{ name: 'Google 한국의', lang: 'ko-KR' }],
  de: [{ name: 'Google Deutsch', lang: 'de-DE' }],
  fr: [{ name: 'Google français', lang: 'fr-FR' }],
  'es-es': [{ name: 'Google español', lang: 'es-ES' }],
  'es-us': [{ name: 'Google español de Estados Unidos', lang: 'es-US' }],
  es: [{ name: 'Google español', lang: 'es-ES' }],
  it: [{ name: 'Google italiano', lang: 'it-IT' }],
  'pt-br': [{ name: 'Google português do Brasil', lang: 'pt-BR' }],
  pt: [{ name: 'Google português do Brasil', lang: 'pt-BR' }],
  ru: [{ name: 'Google русский', lang: 'ru-RU' }],
  ar: [{ name: 'Google العربية', lang: 'ar-SA' }],
  hi: [{ name: 'Google हिन्दी', lang: 'hi-IN' }],
  nl: [{ name: 'Google Nederlands', lang: 'nl-NL' }],
  pl: [{ name: 'Google polski', lang: 'pl-PL' }],
  tr: [{ name: 'Google Türkçe', lang: 'tr-TR' }],
  sv: [{ name: 'Google svenska', lang: 'sv-SE' }],
  da: [{ name: 'Google dansk', lang: 'da-DK' }],
  nb: [{ name: 'Google norsk', lang: 'nb-NO' }],
  no: [{ name: 'Google norsk', lang: 'nb-NO' }],
  fi: [{ name: 'Google suomi', lang: 'fi-FI' }],
  cs: [{ name: 'Google čeština', lang: 'cs-CZ' }],
  el: [{ name: 'Google Ελληνικά', lang: 'el-GR' }],
  he: [{ name: 'Google עברית', lang: 'he-IL' }],
  hu: [{ name: 'Google magyar', lang: 'hu-HU' }],
  id: [{ name: 'Google Bahasa Indonesia', lang: 'id-ID' }],
  th: [{ name: 'Google ไทย', lang: 'th-TH' }],
  vi: [{ name: 'Google Tiếng Việt', lang: 'vi-VN' }],
  uk: [{ name: 'Google українська', lang: 'uk-UA' }],
  ro: [{ name: 'Google română', lang: 'ro-RO' }],
  bg: [{ name: 'Google български', lang: 'bg-BG' }],
  ca: [{ name: 'Google català', lang: 'ca-ES' }]
};

const WINDOWS_LABELS: Record<string, string> = {
  'zh-cn': 'Chinese (Simplified)',
  'zh-tw': 'Chinese (Traditional)',
  'zh-hk': 'Chinese (Traditional, Hong Kong S.A.R.)'
};

function normalizeLocales(value: any): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (!text || text.length > 24) continue;
    let canonical = text;
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.getCanonicalLocales === 'function') {
        const list = Intl.getCanonicalLocales(text);
        canonical = list && list[0] ? list[0] : '';
      }
    } catch (e) {
      continue;
    }
    if (!canonical) continue;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(canonical);
  }
  return out;
}

function splitLocale(locale: string): { base: string; key: string; region: string } {
  const parts = locale.replace(/_/g, '-').split('-').filter(Boolean);
  const base = (parts[0] || 'en').toLowerCase();
  let region = '';
  for (let i = 1; i < parts.length; i++) {
    if (/^[A-Za-z]{2}$/.test(parts[i]) || /^\d{3}$/.test(parts[i])) {
      region = parts[i].toUpperCase();
    }
  }
  return { base, key: region ? base + '-' + region.toLowerCase() : base, region };
}

function displayName(locales: string[], type: 'language' | 'region', code: string): string {
  try {
    const names = new Intl.DisplayNames(locales, { type });
    const value = names.of(code);
    return typeof value === 'string' ? value : '';
  } catch (e) {
    return '';
  }
}

function windowsLabel(language: string): string {
  const { base, key, region } = splitLocale(language);
  if (Object.prototype.hasOwnProperty.call(WINDOWS_LABELS, key)) return WINDOWS_LABELS[key];
  const name = displayName(['en'], 'language', base) || base;
  const place = region ? (displayName(['en'], 'region', region) || region) : '';
  return place ? name + ' (' + place + ')' : name;
}

function endonym(locale: string, base: string): string {
  const name = displayName([locale], 'language', base);
  return name && name !== base ? name : base;
}

function tableVoices<T>(table: Record<string, T>, key: string, base: string): T | null {
  if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
  if (Object.prototype.hasOwnProperty.call(table, base)) return table[base];
  return null;
}

function googleVoices(locale: string, key: string, base: string): VoiceSpec[] {
  let specs: GoogleVoiceSpec[];
  if (Object.prototype.hasOwnProperty.call(GOOGLE_VOICES, key)) {
    specs = GOOGLE_VOICES[key];
  } else if (Object.prototype.hasOwnProperty.call(GOOGLE_VOICES, base)) {
    specs = GOOGLE_VOICES[base];
  } else {
    specs = [{ name: 'Google ' + endonym(locale, base), lang: locale }];
  }
  return specs.map((item) => ({
    name: item.name,
    lang: item.lang || locale,
    localService: false
  }));
}

function buildVoiceSpecs(platform: Platform, locale: string): VoiceSpec[] {
  const { base, key } = splitLocale(locale);
  const specs: VoiceSpec[] = [];

  if (platform === 'win') {
    const local = tableVoices(WINDOWS_VOICES, key, base);
    if (local) {
      const label = windowsLabel(local.lang);
      for (const persona of local.names) {
        specs.push({
          name: 'Microsoft ' + persona + ' - ' + label,
          lang: local.lang,
          localService: true
        });
      }
    }
    specs.push(...googleVoices(locale, key, base));
  } else if (platform === 'mac') {
    const local = tableVoices(MACOS_VOICES, key, base);
    if (local) {
      for (const name of local.names) {
        specs.push({ name, lang: local.lang, localService: true });
      }
    } else {
      specs.push(...googleVoices(locale, key, base));
    }
  } else {
    specs.push(...googleVoices(locale, key, base));
  }

  const unique: VoiceSpec[] = [];
  const seen = new Set<string>();
  for (const spec of specs) {
    const id = spec.name + '|' + spec.lang;
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(spec);
  }
  return unique;
}

function hashVoice(seed: Uint8Array | null, name: string, index: number): number {
  let h = 0x811c9dc5;
  if (seed) {
    for (let i = 0; i < seed.length; i++) {
      h = Math.imul(h ^ seed[i], 0x01000193);
    }
  }
  for (let i = 0; i < name.length; i++) {
    h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  }
  h = Math.imul(h ^ index, 0x01000193);
  return h >>> 0;
}

function orderSpecs(specs: VoiceSpec[], seed: Uint8Array | null): VoiceSpec[] {
  if (specs.length <= 2) return specs.slice();
  const rest = specs.slice(1).map((spec, index) => ({
    spec,
    rank: hashVoice(seed, spec.name, index),
    index
  }));
  rest.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));
  return [specs[0], ...rest.map((item) => item.spec)];
}

function resolvePlatform(G: any, requested: Platform | undefined): Platform {
  if (requested === 'win' || requested === 'mac' || requested === 'linux') return requested;
  try {
    const nav = G && G.navigator ? G.navigator : {};
    const platform = String(nav.platform || '');
    const ua = String(nav.userAgent || '');
    if (/^win/i.test(platform) || /windows/i.test(ua)) return 'win';
    if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(ua)) {
      return 'mac';
    }
  } catch (e) {}
  return 'linux';
}

function replaceVoiceGetter(proto: any, prop: string,
  lookup: (voice: any) => VoiceData | undefined): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || typeof desc.get !== 'function' || desc.configurable === false) return false;
    const nativeGet = desc.get;
    const wrapped = new Proxy(nativeGet, {
      apply(target, thisArg, args) {
        if (thisArg && typeof thisArg === 'object') {
          const data = lookup(thisArg);
          if (data) return (data as any)[prop];
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: wrapped
    });
    return true;
  } catch (e) {
    return false;
  }
}

function replaceAccessor(proto: any, prop: string, handlers: {
  get: (target: Function, thisArg: any, args: any[]) => any;
  set: (target: Function, thisArg: any, args: any[]) => any;
}): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || typeof desc.get !== 'function' || typeof desc.set !== 'function' ||
        desc.configurable === false) {
      return false;
    }
    const nativeGet = desc.get;
    const nativeSet = desc.set;
    const wrappedGet = new Proxy(nativeGet, {
      apply(target, thisArg, args) {
        return handlers.get(target, thisArg, args);
      }
    });
    const wrappedSet = new Proxy(nativeSet, {
      apply(target, thisArg, args) {
        return handlers.set(target, thisArg, args);
      }
    });
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: wrappedGet,
      set: wrappedSet
    });
    return true;
  } catch (e) {
    return false;
  }
}

function install(G: any, locale: string, platform: Platform, seed: Uint8Array | null): void {
  const SynthCtor = G.SpeechSynthesis;
  const VoiceProto = G.SpeechSynthesisVoice && G.SpeechSynthesisVoice.prototype;
  const UtteranceCtor = G.SpeechSynthesisUtterance;
  const UtteranceProto = UtteranceCtor && UtteranceCtor.prototype;
  const synth = G.speechSynthesis;
  if (!SynthCtor || !SynthCtor.prototype || !VoiceProto || !UtteranceCtor || !UtteranceProto || !synth) {
    return;
  }
  const SynthProto = SynthCtor.prototype;

  const synthDesc = Object.getOwnPropertyDescriptor(SynthProto, 'getVoices');
  const speakDesc = Object.getOwnPropertyDescriptor(SynthProto, 'speak');
  const voiceDesc = Object.getOwnPropertyDescriptor(UtteranceProto, 'voice');
  const langDesc = Object.getOwnPropertyDescriptor(UtteranceProto, 'lang');
  if (!synthDesc || typeof synthDesc.value !== 'function' || synthDesc.configurable === false ||
      !speakDesc || typeof speakDesc.value !== 'function' || speakDesc.configurable === false ||
      !voiceDesc || typeof voiceDesc.get !== 'function' || typeof voiceDesc.set !== 'function' ||
      voiceDesc.configurable === false ||
      !langDesc || typeof langDesc.get !== 'function' || typeof langDesc.set !== 'function' ||
      langDesc.configurable === false) {
    return;
  }

  for (const prop of ['voiceURI', 'name', 'lang', 'localService', 'default']) {
    const desc = Object.getOwnPropertyDescriptor(VoiceProto, prop);
    if (!desc || typeof desc.get !== 'function' || desc.configurable === false) return;
  }

  const nativeGetVoices = synthDesc.value;
  const nativeVoiceSet = voiceDesc.set;
  const nativeLangGet = langDesc.get;
  const nativeArraySlice = G.Array.prototype.slice;
  const getOwnPropertyDescriptor = G.Object.getOwnPropertyDescriptor;
  const getPrototypeOf = G.Object.getPrototypeOf;

  const specs = orderSpecs(buildVoiceSpecs(platform, locale), seed);
  if (specs.length === 0) return;

  const syntheticVoices = new WeakMap<object, VoiceData>();
  const appVoices = new WeakMap<object, any>();
  const syntheticLang = new WeakMap<object, string>();
  const voiceList: any[] = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const voice = Object.create(VoiceProto);
    const data: VoiceData = {
      voiceURI: spec.name,
      name: spec.name,
      lang: spec.lang,
      localService: spec.localService,
      default: i === 0
    };
    syntheticVoices.set(voice, data);
    voiceList.push(voice);
  }

  function readNativeVoices(): any[] {
    try {
      const list: any = Reflect.apply(nativeGetVoices, synth, []);
      if (Array.isArray(list)) return list;
      const out: any[] = [];
      const length = Number(list && list.length) || 0;
      for (let i = 0; i < length; i++) out[i] = list[i];
      return out;
    } catch (e) {
      return [];
    }
  }

  function normalizeLang(value: any): string {
    return String(value || '').replace(/_/g, '-').toLowerCase();
  }

  function baseLang(value: string): string {
    return value.split('-')[0] || '';
  }

  function nativeVoiceFor(voice: any): any {
    const data = syntheticVoices.get(voice);
    if (!data) return null;
    const nativeVoices = readNativeVoices();
    if (nativeVoices.length === 0) return null;
    const target = normalizeLang(data.lang);
    const targetBase = baseLang(target);
    const exact: any[] = [];
    const related: any[] = [];
    for (let i = 0; i < nativeVoices.length; i++) {
      const item = nativeVoices[i];
      let lang = '';
      try { lang = normalizeLang(item.lang); } catch (e) {}
      if (lang === target) exact[exact.length] = item;
      if (lang && baseLang(lang) === targetBase) related[related.length] = item;
    }
    const pool = exact.length > 0 ? exact : related;
    if (pool.length === 0) return null;
    let defaultIndex = -1;
    for (let i = 0; i < pool.length; i++) {
      let isDefault = false;
      try { isDefault = !!pool[i].default; } catch (e) {}
      if (isDefault) { defaultIndex = i; break; }
    }
    if (defaultIndex > 0) {
      const first = pool[0];
      for (let i = defaultIndex; i > 0; i--) pool[i] = pool[i - 1];
      pool[0] = first;
    }
    let index = -1;
    for (let i = 0; i < voiceList.length; i++) {
      if (voiceList[i] === voice) { index = i; break; }
    }
    return pool[(index < 0 ? 0 : index) % pool.length] || pool[0] || null;
  }

  function findAccessor(target: any, prop: string): any {
    let current = target;
    for (let i = 0; i < 16 && current; i++) {
      const desc = getOwnPropertyDescriptor(current, prop);
      if (desc && (typeof desc.get === 'function' || typeof desc.set === 'function')) return desc;
      current = getPrototypeOf(current);
    }
    return null;
  }

  for (const prop of ['voiceURI', 'name', 'lang', 'localService', 'default']) {
    if (!replaceVoiceGetter(VoiceProto, prop, (voice) => syntheticVoices.get(voice))) return;
  }

  if (!replaceAccessor(UtteranceProto, 'voice', {
    get(target, thisArg, args) {
      if (thisArg && typeof thisArg === 'object' && appVoices.has(thisArg)) {
        return appVoices.get(thisArg);
      }
      return Reflect.apply(target, thisArg, args);
    },
    set(target, thisArg, args) {
      const value = args[0];
      if (value && typeof value === 'object' && syntheticVoices.has(value)) {
        const mapped = nativeVoiceFor(value);
        const result = Reflect.apply(target, thisArg, [mapped]);
        appVoices.set(thisArg, value);
        return result;
      }
      const result = Reflect.apply(target, thisArg, args);
      appVoices.delete(thisArg);
      return result;
    }
  })) return;

  if (!replaceAccessor(UtteranceProto, 'lang', {
    get(target, thisArg, args) {
      if (thisArg && typeof thisArg === 'object' && syntheticLang.has(thisArg)) {
        const nativeValue = Reflect.apply(target, thisArg, args);
        if (nativeValue === syntheticLang.get(thisArg)) return '';
        syntheticLang.delete(thisArg);
        return nativeValue;
      }
      return Reflect.apply(target, thisArg, args);
    },
    set(target, thisArg, args) {
      const result = Reflect.apply(target, thisArg, args);
      let value = '';
      try { value = Reflect.apply(nativeLangGet, thisArg, []); } catch (e) {}
      if (value === '') {
        try {
          Reflect.apply(target, thisArg, [locale]);
          syntheticLang.set(thisArg, locale);
        } catch (e) {
          syntheticLang.delete(thisArg);
        }
      } else {
        syntheticLang.delete(thisArg);
      }
      return result;
    }
  })) return;

  if (!defineNativeMethod(SynthProto, 'speak', (target, thisArg, args) => {
    try {
      Reflect.apply(nativeGetVoices, thisArg, []);
    } catch (e) {
      return Reflect.apply(target, thisArg, args);
    }
    const utterance = args[0];
    let validUtterance = false;
    if (utterance && typeof utterance === 'object') {
      try {
        Reflect.apply(nativeLangGet, utterance, []);
        validUtterance = true;
      } catch (e) {}
    }
    if (validUtterance) {
      const langAccessor = findAccessor(utterance, 'lang');
      if (langAccessor && langAccessor.get && langAccessor.set) {
        try {
          const visible = Reflect.apply(langAccessor.get, utterance, []);
          if (visible === '') Reflect.apply(langAccessor.set, utterance, ['']);
        } catch (e) {}
      }
      const virtual = appVoices.get(utterance);
      if (virtual) {
        try {
          const mapped = nativeVoiceFor(virtual);
          Reflect.apply(nativeVoiceSet, utterance, [mapped]);
        } catch (e) {}
      } else {
        const voiceAccessor = findAccessor(utterance, 'voice');
        if (voiceAccessor && voiceAccessor.get && voiceAccessor.set) {
          try {
            const visible = Reflect.apply(voiceAccessor.get, utterance, []);
            if (visible) Reflect.apply(voiceAccessor.set, utterance, [visible]);
          } catch (e) {}
        }
      }
    }
    return Reflect.apply(target, thisArg, args);
  })) return;

  if (!defineNativeMethod(SynthProto, 'getVoices', (target, thisArg, args) => {
    Reflect.apply(target, thisArg, args);
    return Reflect.apply(nativeArraySlice, voiceList, []);
  })) return;
}

export function installSpeechSynthesisProtection(options: SpeechSynthesisOptions): void {
  const realm = options && options.realm ? options.realm : (globalThis as any);
  if (!realm || installedRealms.has(realm)) return;
  const languages = normalizeLocales(options && options.languages);
  if (languages.length === 0) return;
  const locale = languages[0];
  const platform = resolvePlatform(realm, options ? options.platform : undefined);
  const seed = options && options.seed instanceof Uint8Array ? options.seed : null;
  try {
    install(realm, locale, platform, seed);
    installedRealms.add(realm);
  } catch (e) {}
}
