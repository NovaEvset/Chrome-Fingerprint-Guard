// Timezone and language spoofing for a page realm. Each part can be enabled
// independently through the fields present in LocaleProfile.
//
// The timezone is evaluated with the realm's native Intl formatter for each
// timestamp, so DST transitions and historical non-whole-hour offsets stay
// accurate. UTC and explicitly supplied timeZone options remain native.

import type { LocaleProfile } from './types';

const installedRealms = new WeakSet<object>();

interface TzParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

export function installLocaleProtection(realm: any, profile: LocaleProfile): void {
  if (!realm || installedRealms.has(realm)) return;
  if (!profile || typeof profile !== 'object') return;
  const timeZone = typeof profile.timeZone === 'string' && profile.timeZone ? profile.timeZone : '';
  const languages = Array.isArray(profile.languages)
    ? profile.languages.filter((value: any) => typeof value === 'string' && value.length > 0)
    : [];
  if (!timeZone && languages.length === 0) return;
  const next: LocaleProfile = {};
  if (timeZone) next.timeZone = timeZone;
  if (languages.length > 0) next.languages = languages;
  try {
    applyLocale(realm, next);
    installedRealms.add(realm);
  } catch (e) {}
}

// This function is serialized with Function.prototype.toString into Blob
// workers, so it must stay self-contained.
export function applyLocale(G: any, profile: LocaleProfile): void {
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const NativeDate = G.Date;
  const NativeIntl = G.Intl;
  if (typeof NativeDate !== 'function' || !NativeIntl) return;
  const NativeDTF = NativeIntl.DateTimeFormat;
  if (typeof NativeDTF !== 'function') return;

  const source: any = profile && typeof profile === 'object' ? profile : {};
  const requestedTimeZone = typeof source.timeZone === 'string' ? source.timeZone : '';
  let timeZone = '';
  if (requestedTimeZone) {
    try {
      new NativeDTF('en-US', { timeZone: requestedTimeZone }).format(0);
      timeZone = requestedTimeZone;
    } catch (e) {}
  }
  const languages: string[] = Array.isArray(source.languages)
    ? source.languages.filter((value: any) => typeof value === 'string' && value.length > 0)
    : [];
  const spoofTimeZone = !!timeZone;
  const spoofLanguage = languages.length > 0;
  if (!spoofTimeZone && !spoofLanguage) return;
  const defaultLocale = languages[0] || 'en-US';

  let partsFormatter: any = null;
  let nameFormatter: any = null;
  if (spoofTimeZone) {
    partsFormatter = new NativeDTF('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    nameFormatter = new NativeDTF(spoofLanguage ? defaultLocale : undefined, {
      timeZone,
      timeZoneName: 'long'
    });
  }

  let cachedMs = NaN;
  let cachedParts: TzParts | null = null;
  function partsOf(ms: number): TzParts | null {
    if (!Number.isFinite(ms)) return null;
    if (ms === cachedMs && cachedParts) return cachedParts;
    const values: Record<string, string> = {};
    const date = new NativeDate(ms);
    for (const part of partsFormatter.formatToParts(date)) {
      if (part.type !== 'literal') values[part.type] = part.value;
    }
    const hour = Number(values.hour) % 24;
    const parts: TzParts = {
      year: Number(values.year),
      month: Number(values.month),
      day: Number(values.day),
      hour,
      minute: Number(values.minute),
      second: Number(values.second),
      ms: ((ms % 1000) + 1000) % 1000
    };
    if (!Number.isFinite(parts.year) || !Number.isFinite(parts.month) ||
        !Number.isFinite(parts.day) || !Number.isFinite(parts.hour)) {
      return null;
    }
    cachedMs = ms;
    cachedParts = parts;
    return parts;
  }

  function offsetMs(ms: number): number {
    const whole = Math.floor(ms / 1000) * 1000;
    const parts = partsOf(whole);
    if (!parts) return 0;
    return NativeDate.UTC(parts.year, parts.month - 1, parts.day,
      parts.hour, parts.minute, parts.second) - whole;
  }

  function localToUtcMs(parts: TzParts): number {
    const guess = NativeDate.UTC(parts.year, parts.month - 1, parts.day,
      parts.hour, parts.minute, parts.second, parts.ms);
    if (!Number.isFinite(guess)) return NaN;
    const offsets: number[] = [];
    for (const probe of [guess - 86400000, guess, guess + 86400000]) {
      const offset = offsetMs(probe);
      if (!offsets.includes(offset)) offsets.push(offset);
    }
    const valid: number[] = [];
    const fallback: number[] = [];
    for (const offset of offsets) {
      const stamp = guess - offset;
      fallback.push(stamp);
      if (offsetMs(stamp) === offset) valid.push(stamp);
    }
    if (valid.length > 0) return Math.min(...valid);
    return Math.max(...fallback);
  }

  function parseLocalString(value: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/
      .exec(value);
    if (!match) return null;
    const ms = match[7] ? Number(match[7].padEnd(3, '0')) : 0;
    return localToUtcMs({
      year: Number(match[1]), month: Number(match[2]), day: Number(match[3]),
      hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6] || 0), ms
    });
  }

  function offsetString(offset: number): string {
    const minutes = Math.round(offset / 60000);
    const sign = minutes >= 0 ? '+' : '-';
    const abs = Math.abs(minutes);
    return 'GMT' + sign + String(Math.floor(abs / 60)).padStart(2, '0') +
      String(abs % 60).padStart(2, '0');
  }

  function longTimeZoneName(ms: number): string {
    try {
      const parts = nameFormatter.formatToParts(new NativeDate(ms));
      const found = parts.find((part: any) => part.type === 'timeZoneName');
      return found ? found.value : '';
    } catch (e) {
      return '';
    }
  }

  function dateString(ms: number): string {
    const p = partsOf(ms);
    if (!p) return 'Invalid Date';
    return DAY_NAMES[weekday(p)] + ' ' + MONTH_NAMES[p.month - 1] + ' ' +
      String(p.day).padStart(2, '0') + ' ' + String(p.year).padStart(4, '0');
  }

  function timeString(ms: number): string {
    const p = partsOf(ms);
    if (!p) return 'Invalid Date';
    return String(p.hour).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0') +
      ':' + String(p.second).padStart(2, '0') + ' ' + offsetString(offsetMs(ms)) +
      ' (' + longTimeZoneName(ms) + ')';
  }

  function fullDateString(ms: number): string {
    const p = partsOf(ms);
    if (!p) return 'Invalid Date';
    return dateString(ms) + ' ' + timeString(ms);
  }

  function weekday(parts: TzParts): number {
    return new NativeDate(NativeDate.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  }

  function currentParts(ms: number): TzParts {
    if (Number.isFinite(ms)) {
      const p = partsOf(ms);
      if (p) return { ...p };
    }
    return { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, ms: 0 };
  }

  const proto = NativeDate.prototype;
  const nativeGetTime = proto.getTime;
  const nativeSetTime = proto.setTime;

  function timeOf(receiver: any): number {
    return Reflect.apply(nativeGetTime, receiver, []);
  }

  function setLocal(receiver: any, parts: TzParts): number {
    const ms = localToUtcMs(parts);
    Reflect.apply(nativeSetTime, receiver, [ms]);
    return ms;
  }

  function toNumber(value: any): number {
    return value === undefined ? NaN : Number(value);
  }

  function replaceMethod(owner: any, name: string, fn: Function): void {
    try {
      const desc = Object.getOwnPropertyDescriptor(owner, name);
      if (desc && desc.configurable === false) return;
      const original = desc && typeof desc.value === 'function' ? desc.value : null;
      if (!original) return;
      const wrapped = new Proxy(original, {
        apply(_target: any, thisArg: any, args: any[]) {
          return Reflect.apply(fn, thisArg, args);
        }
      });
      Object.defineProperty(owner, name, {
        configurable: true,
        writable: desc ? desc.writable !== false : true,
        enumerable: desc ? desc.enumerable : false,
        value: wrapped
      });
    } catch (e) {}
  }

  function replaceGetter(owner: any, name: string, fn: Function): void {
    try {
      const desc = Object.getOwnPropertyDescriptor(owner, name);
      if (desc && desc.configurable === false) return;
      const original = desc && typeof desc.get === 'function' ? desc.get : null;
      if (!original) return;
      const wrapped = new Proxy(original, {
        apply(target: any, thisArg: any, args: any[]) {
          Reflect.apply(target, thisArg, args);
          return Reflect.apply(fn, thisArg, args);
        }
      });
      Object.defineProperty(owner, name, {
        configurable: true,
        enumerable: desc ? desc.enumerable : true,
        get: wrapped
      });
    } catch (e) {}
  }

  if (spoofTimeZone) {
    const getters: Record<string, (p: TzParts, ms: number) => number> = {
      getFullYear: (p) => p.year,
      getMonth: (p) => p.month - 1,
      getDate: (p) => p.day,
      getDay: (p) => weekday(p),
      getHours: (p) => p.hour,
      getMinutes: (p) => p.minute,
      getSeconds: (p) => p.second,
      getMilliseconds: (p) => p.ms
    };
    for (const [name, reader] of Object.entries(getters)) {
      replaceMethod(proto, name, function (this: any) {
        const ms = timeOf(this);
        const p = partsOf(ms);
        return p ? reader(p, ms) : NaN;
      });
    }
    replaceMethod(proto, 'getYear', function (this: any) {
      const ms = timeOf(this);
      const p = partsOf(ms);
      return p ? p.year - 1900 : NaN;
    });
    replaceMethod(proto, 'getTimezoneOffset', function (this: any) {
      const ms = timeOf(this);
      if (!Number.isFinite(ms)) return NaN;
      return -Math.round(offsetMs(ms) / 60000);
    });

    replaceMethod(proto, 'setFullYear', function (this: any, year: any, month?: any, day?: any) {
      const p = currentParts(timeOf(this));
      p.year = toNumber(year);
      if (month !== undefined) p.month = toNumber(month) + 1;
      if (day !== undefined) p.day = toNumber(day);
      if (!Number.isFinite(p.year) || !Number.isFinite(p.month) || !Number.isFinite(p.day)) {
        Reflect.apply(nativeSetTime, this, [NaN]);
        return NaN;
      }
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setYear', function (this: any, year: any) {
      let value = Number(year);
      if (Number.isFinite(value)) {
        if (0 <= value && value <= 99) value += 1900;
        else if (1900 <= value && value <= 1999) value -= 1900;
      }
      return (proto.setFullYear as Function).call(this, value);
    });
    replaceMethod(proto, 'setMonth', function (this: any, month: any, day?: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.month = toNumber(month) + 1;
      if (day !== undefined) p.day = toNumber(day);
      if (!Number.isFinite(p.month) || !Number.isFinite(p.day)) return Reflect.apply(nativeSetTime, this, [NaN]);
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setDate', function (this: any, day: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.day = toNumber(day);
      if (!Number.isFinite(p.day)) return Reflect.apply(nativeSetTime, this, [NaN]);
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setHours', function (this: any, hour: any, minute?: any, second?: any, ms?: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.hour = toNumber(hour);
      if (minute !== undefined) p.minute = toNumber(minute);
      if (second !== undefined) p.second = toNumber(second);
      if (ms !== undefined) p.ms = toNumber(ms);
      if (![p.hour, p.minute, p.second, p.ms].every(Number.isFinite)) {
        return Reflect.apply(nativeSetTime, this, [NaN]);
      }
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setMinutes', function (this: any, minute: any, second?: any, ms?: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.minute = toNumber(minute);
      if (second !== undefined) p.second = toNumber(second);
      if (ms !== undefined) p.ms = toNumber(ms);
      if (![p.minute, p.second, p.ms].every(Number.isFinite)) {
        return Reflect.apply(nativeSetTime, this, [NaN]);
      }
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setSeconds', function (this: any, second: any, ms?: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.second = toNumber(second);
      if (ms !== undefined) p.ms = toNumber(ms);
      if (![p.second, p.ms].every(Number.isFinite)) return Reflect.apply(nativeSetTime, this, [NaN]);
      return setLocal(this, p);
    });
    replaceMethod(proto, 'setMilliseconds', function (this: any, ms: any) {
      if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
      const p = currentParts(timeOf(this));
      p.ms = toNumber(ms);
      if (!Number.isFinite(p.ms)) return Reflect.apply(nativeSetTime, this, [NaN]);
      return setLocal(this, p);
    });

    replaceMethod(proto, 'toString', function (this: any) {
      return fullDateString(timeOf(this));
    });
    replaceMethod(proto, 'toDateString', function (this: any) {
      return dateString(timeOf(this));
    });
    replaceMethod(proto, 'toTimeString', function (this: any) {
      return timeString(timeOf(this));
    });

    const nativeParse = NativeDate.parse;
    replaceMethod(NativeDate, 'parse', function (value: any) {
      const text = String(value);
      const local = parseLocalString(text);
      return local === null ? Reflect.apply(nativeParse, NativeDate, [text]) : local;
    });

    function buildDate(args: any[]): any {
      if (args.length === 0) return new NativeDate();
      if (args.length === 1) {
        const value = args[0];
        if (typeof value === 'string') {
          const parsed = parseLocalString(value);
          return new NativeDate(parsed === null ? value : parsed);
        }
        return new NativeDate(value);
      }
      const values = args.map((value) => Number(value));
      if (values.length < 3) values[2] = 1;
      while (values.length < 7) values.push(0);
      if (values.slice(0, 7).some((value) => !Number.isFinite(value))) return new NativeDate(NaN);
      return new NativeDate(localToUtcMs({
        year: values[0], month: values[1] + 1, day: values[2],
        hour: values[3], minute: values[4], second: values[5], ms: values[6]
      }));
    }

    const DateProxy = new Proxy(NativeDate, {
      construct(target, args, newTarget) {
        const value = buildDate(args);
        if (newTarget && newTarget !== DateProxy && newTarget !== target) {
          return Reflect.construct(target, [value.getTime()], newTarget);
        }
        return value;
      },
      apply() {
        return fullDateString(NativeDate.now());
      }
    });
    try {
      Object.defineProperty(NativeDate.prototype, 'constructor', {
        configurable: true, writable: true, value: DateProxy
      });
    } catch (e) {}
    try {
      Object.defineProperty(G, 'Date', {
        configurable: true, writable: true, value: DateProxy
      });
    } catch (e) {}
  }

  if (spoofTimeZone || spoofLanguage) {
    const nativeToLocaleString = proto.toLocaleString;
    const nativeToLocaleDateString = proto.toLocaleDateString;
    const nativeToLocaleTimeString = proto.toLocaleTimeString;
    function localeArgs(args: IArguments | any[], kind: 'datetime' | 'date' | 'time'): any[] {
      const next = Array.prototype.slice.call(args);
      if (spoofLanguage && next[0] === undefined) next[0] = defaultLocale;
      const options = next[1];
      if (options === undefined) {
        if (spoofTimeZone) {
          next[1] = kind === 'date'
            ? { year: 'numeric', month: 'numeric', day: 'numeric', timeZone }
            : kind === 'time'
              ? { hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone }
              : { year: 'numeric', month: 'numeric', day: 'numeric',
                  hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone };
        }
      } else if (spoofTimeZone && options !== null) {
        const bag = Object(options);
        if (bag.timeZone === undefined) next[1] = { ...bag, timeZone };
      }
      return next;
    }
    replaceMethod(proto, 'toLocaleString', function (this: any, ...args: any[]) {
      return Reflect.apply(nativeToLocaleString, this, localeArgs(args, 'datetime'));
    });
    replaceMethod(proto, 'toLocaleDateString', function (this: any, ...args: any[]) {
      return Reflect.apply(nativeToLocaleDateString, this, localeArgs(args, 'date'));
    });
    replaceMethod(proto, 'toLocaleTimeString', function (this: any, ...args: any[]) {
      return Reflect.apply(nativeToLocaleTimeString, this, localeArgs(args, 'time'));
    });
  }

  if (spoofTimeZone || spoofLanguage) {
    function patchDTFArgs(args: any[]): any[] {
      const locales = args[0];
      let options = args[1];
      if (options === undefined || options === null || typeof options !== 'object') options = {};
      else options = { ...options };
      if (spoofTimeZone && options.timeZone === undefined) options.timeZone = timeZone;
      return [
        (spoofLanguage && (locales === undefined || locales === null)) ? defaultLocale : locales,
        options
      ];
    }

    const DTFProxy = new Proxy(NativeDTF, {
      construct(target, args, newTarget) {
        return Reflect.construct(target, patchDTFArgs(args), newTarget === DTFProxy ? target : newTarget);
      },
      apply(target, thisArg, args) {
        return Reflect.apply(target, thisArg, patchDTFArgs(args));
      }
    });
    try {
      Object.defineProperty(NativeIntl, 'DateTimeFormat', {
        configurable: true, writable: true, value: DTFProxy
      });
      Object.defineProperty(NativeDTF.prototype, 'constructor', {
        configurable: true, writable: true, value: DTFProxy
      });
    } catch (e) {}
  }

  if (spoofLanguage) {
    const localeConstructors = [
      'NumberFormat', 'Collator', 'PluralRules', 'RelativeTimeFormat',
      'ListFormat', 'DisplayNames', 'Segmenter'
    ];
    for (const name of localeConstructors) {
      const Native = NativeIntl[name];
      if (typeof Native !== 'function') continue;
      let Wrapped: any;
      const argsWithLocale = (args: any[]) => {
        const copy = [...args];
        if (copy[0] === undefined || copy[0] === null) copy[0] = defaultLocale;
        return copy;
      };
      Wrapped = new Proxy(Native, {
        construct(target, args, newTarget) {
          return Reflect.construct(target, argsWithLocale(args),
            newTarget === Wrapped ? target : newTarget);
        },
        apply(target, thisArg, args) {
          return Reflect.apply(target, thisArg, argsWithLocale(args));
        }
      });
      try {
        Object.defineProperty(NativeIntl, name, {
          configurable: true, writable: true, value: Wrapped
        });
        Object.defineProperty(Native.prototype, 'constructor', {
          configurable: true, writable: true, value: Wrapped
        });
      } catch (e) {}
    }

    function patchProtoMethod(owner: any, name: string): void {
      if (!owner || typeof owner[name] !== 'function') return;
      const native = owner[name];
      replaceMethod(owner, name, function (this: any, ...args: any[]) {
        if (args[0] === undefined || args[0] === null) args[0] = defaultLocale;
        return Reflect.apply(native, this, args);
      });
    }
    patchProtoMethod(G.Number && G.Number.prototype, 'toLocaleString');
    patchProtoMethod(G.BigInt && G.BigInt.prototype, 'toLocaleString');
    patchProtoMethod(G.String && G.String.prototype, 'localeCompare');

    const NavigatorCtor = G.Navigator || G.WorkerNavigator;
    const navProto = NavigatorCtor && NavigatorCtor.prototype;
    if (navProto) {
      const frozenLanguages = Object.freeze(languages.slice());
      replaceGetter(navProto, 'language', () => languages[0]);
      replaceGetter(navProto, 'languages', () => frozenLanguages);
    }
  }
}
