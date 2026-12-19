// FP Guard WebAudio readback protection.
//
// MAIN world, document_start. Only fingerprint readback paths are patched:
// AudioBuffer.getChannelData, AudioBuffer.copyFromChannel and the four
// AnalyserNode data methods. Rendering, sampleRate and playback graphs stay
// native; protection itself does not write noise into internal samples.
//
// getChannelData returns a writable view backed by the native channel array.
// Reads return noised values, while writes reach the AudioBuffer so playback
// and copyFromChannel observe the same samples.
//
// Noise is a pure function of the 32-byte site key, the sample/bin index and
// the channel: ~1e-6 for float arrays, +/-1 for byte arrays. No host PRNG.

import type { PatchOptions } from './types';

const DOMAIN_PHASE = 0x41504853; // "APHS"
const DOMAIN_BUFFER = 0x41424652; // "ABFR"
const DOMAIN_FLOAT_FREQ = 0x41464651; // "AFFQ"
const DOMAIN_BYTE_FREQ = 0x41424651; // "ABFQ"
const DOMAIN_FLOAT_TIME = 0x4146544d; // "AFTM"
const DOMAIN_BYTE_TIME = 0x4142544d; // "ABTM"

interface AudioKey {
  words: Uint32Array;
  phase: number;
}

const installedRealms = new WeakSet<object>();

export function installAudioProtection(options: PatchOptions): void {
  const realm = (options && options.realm) || globalThis;
  if (installedRealms.has(realm)) return;
  installedRealms.add(realm);
  try {
    install(options || ({} as PatchOptions));
  } catch (e) {
    // A single defensive failure must not affect unrelated surfaces.
  }
}

function install(options: PatchOptions): void {
  const G: any = (options && options.realm) || globalThis;
  const key = deriveKey(options);

  patchAudioBuffer(G.AudioBuffer, key);
  patchAnalyser(G.AnalyserNode, key);
}

// ---------------------------------------------------------------------------
// Key derivation and deterministic per-index noise
// ---------------------------------------------------------------------------

function fnv1a(h: number, v: number): number {
  return Math.imul(h ^ v, 0x01000193) >>> 0;
}

function mix32(x: number): number {
  x = (x + 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  return (x ^ (x >>> 15)) >>> 0;
}

function deriveKey(options: PatchOptions): AudioKey {
  const seed: any = options && options.seed;
  const site = String((options && options.siteId) || '');
  const words = new Uint32Array(8);
  let h = 0x811c9dc5;
  const seedLength = seed && typeof seed.length === 'number' ? seed.length : 0;

  for (let i = 0; i < seedLength; i++) {
    h = fnv1a(h, seed[i] & 0xff);
    words[i & 7] = (words[i & 7] ^ h) >>> 0;
  }
  for (let i = 0; i < site.length; i++) h = fnv1a(h, site.charCodeAt(i));
  h = fnv1a(h, seedLength);

  for (let i = 0; i < 8; i++) {
    h = mix32(h ^ words[i] ^ Math.imul(i + 1, 0x9e3779b9));
    words[i] = h;
  }

  return {
    words,
    phase: mix32(words[0] ^ words[2] ^ words[5] ^ words[6] ^ DOMAIN_PHASE) & 63
  };
}

function hashAt(key: AudioKey, index: number, channel: number, domain: number): number {
  const w = key.words;
  let h = (domain ^ w[0]) >>> 0;
  h = Math.imul(h ^ (index | 0), 0x9e3779b1);
  h = Math.imul(h ^ (channel | 0), 0x85ebca77);
  h = Math.imul(h ^ w[1], 0x27d4eb2f);
  h = Math.imul(h ^ w[2], 0x165667b1);
  h = Math.imul(h ^ w[3], 0x9e3779b9);
  h = Math.imul(h ^ w[4], 0x85ebca6b);
  h = Math.imul(h ^ w[5], 0xc2b2ae35);
  h = Math.imul(h ^ w[6], 0x27d4eb2f);
  h = Math.imul(h ^ w[7], 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

function forEachSparse(length: number, key: AudioKey, fn: (i: number) => void): void {
  if (length <= 0) return;
  if (length < 64) {
    fn(key.phase % length);
    return;
  }
  for (let i = key.phase; i < length; i += 64) fn(i);
}

// ---------------------------------------------------------------------------
// Float and byte arrays
// ---------------------------------------------------------------------------

// Float32 assignment rounds to the nearest representable value. Frequency
// data is in dB (e.g. -60), where one ULP is about 4e-6 and a +/-1e-6 delta
// would be lost. Step to the adjacent Float32 value as a fallback.
const FLOAT_SCRATCH = new ArrayBuffer(4);
const FLOAT_VIEW = new Float32Array(FLOAT_SCRATCH);
const FLOAT_BITS = new Uint32Array(FLOAT_SCRATCH);

function stepFloat32(v: number, up: boolean): number {
  if (v === 0) return up ? 1.401298464324817e-45 : -1.401298464324817e-45;
  FLOAT_VIEW[0] = v;
  let bits = FLOAT_BITS[0];
  if (v > 0) bits = up ? bits + 1 : bits - 1;
  else bits = up ? bits - 1 : bits + 1;
  FLOAT_BITS[0] = bits;
  return FLOAT_VIEW[0];
}

function perturbedFloat(v: number, i: number, key: AudioKey, channel: number, domain: number, base: number): number {
  if (!Number.isFinite(v)) return v;
  const frac = hashAt(key, base + i, channel, domain) / 4294967296;
  const next = v + (frac - 0.5) * 2e-6;
  if (next !== v) return next;
  const alt = stepFloat32(v, frac >= 0.5);
  return Number.isFinite(alt) && alt !== v ? alt : v;
}

function perturbFloat(data: any, i: number, key: AudioKey, channel: number, domain: number, base: number): boolean {
  const v = data[i];
  const next = perturbedFloat(v, i, key, channel, domain, base);
  if (next === v) return false;
  data[i] = next;
  return true;
}

function perturbByte(data: any, i: number, key: AudioKey, channel: number, domain: number, base: number): boolean {
  const v = data[i];
  if (!Number.isFinite(v)) return false;
  const h = hashAt(key, base + i, channel, domain);
  let nv: number;
  if (v <= 0) nv = 1;
  else if (v >= 255) nv = 254;
  else nv = v + ((h & 1) === 0 ? -1 : 1);
  if (nv === v) return false;
  data[i] = nv;
  return true;
}

function noiseFloat(
  data: any,
  count: number,
  channel: number,
  domain: number,
  key: AudioKey,
  base: number
): void {
  if (!data || typeof data.length !== 'number') return;
  const limit = Math.min(count, data.length);
  if (limit <= 0) return;

  let changed = false;
  forEachSparse(limit, key, (i) => {
    if (perturbFloat(data, i, key, channel, domain, base)) changed = true;
  });

  // A pure-tone spectrum can leave the sparse positions at -Infinity. Touch
  // the first finite value so the readback still differs from native.
  if (!changed) {
    for (let i = 0; i < limit; i++) {
      if (Number.isFinite(data[i]) && perturbFloat(data, i, key, channel, domain, base)) break;
    }
  }
}

function noiseByte(
  data: any,
  count: number,
  channel: number,
  domain: number,
  key: AudioKey,
  base: number
): void {
  if (!data || typeof data.length !== 'number') return;
  const limit = Math.min(count, data.length);
  if (limit <= 0) return;

  let changed = false;
  forEachSparse(limit, key, (i) => {
    if (perturbByte(data, i, key, channel, domain, base)) changed = true;
  });

  if (!changed) {
    for (let i = 0; i < limit; i++) {
      if (Number.isFinite(data[i]) && perturbByte(data, i, key, channel, domain, base)) break;
    }
  }
}

// ---------------------------------------------------------------------------
// AudioBuffer
// ---------------------------------------------------------------------------

function patchAudioBuffer(Ctor: any, key: AudioKey): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto) return;

    if (typeof proto.getChannelData === 'function') {
      const orig = proto.getChannelData;
      proto.getChannelData = new Proxy(orig, {
        apply(t, th, a) {
          const source: any = Reflect.apply(t, th, a);
          try {
            if (source && typeof source.length === 'number' && source.length > 0) {
              const length = source.length;
              const channel = toInt(a[0]);
              const shadow = new Float32Array(length);
              const indexed = /^(0|[1-9]\d*)$/;
              const mutators = new Set(['fill', 'set', 'copyWithin', 'reverse', 'sort']);
              let isNoised = (i: number): boolean => false;
              function buildLookup(): (i: number) => boolean {
                let sparseFinite = false;
                forEachSparse(length, key, (i) => {
                  if (Number.isFinite(source[i])) sparseFinite = true;
                });
                if (sparseFinite) {
                  if (length < 64) {
                    const only = key.phase % length;
                    return (i: number) => i === only;
                  }
                  return (i: number) => i >= key.phase && (i - key.phase) % 64 === 0;
                }
                let firstFinite = -1;
                for (let i = 0; i < length; i++) {
                  if (Number.isFinite(source[i])) {
                    firstFinite = i;
                    break;
                  }
                }
                return (i: number) => i === firstFinite;
              }
              function refreshShadow(): void {
                shadow.set(source);
                noiseFloat(shadow, length, channel, DOMAIN_BUFFER, key, 0);
                isNoised = buildLookup();
              }
              refreshShadow();
              let proxy: any;
              proxy = new Proxy(shadow, {
                get(target: any, prop: string | symbol) {
                  if (typeof prop === 'string') {
                    if (indexed.test(prop)) {
                      const i = Number(prop);
                      if (i < length) return target[i];
                    }
                    if (mutators.has(prop)) {
                      return (...args: any[]) => {
                        const result = Reflect.apply(source[prop], source, args);
                        refreshShadow();
                        return result === source ? proxy : result;
                      };
                    }
                  }
                  const value = Reflect.get(target, prop, target);
                  return typeof value === 'function' && prop !== 'constructor'
                    ? value.bind(target) : value;
                },
                set(target: any, prop: string | symbol, value: any) {
                  if (typeof prop === 'string' && indexed.test(prop)) {
                    const i = Number(prop);
                    if (i < length) {
                      const ok = Reflect.set(source, prop, value, source);
                      const raw = source[i];
                      target[i] = isNoised(i)
                        ? perturbedFloat(raw, i, key, channel, DOMAIN_BUFFER, 0) : raw;
                      return ok;
                    }
                  }
                  return Reflect.set(target, prop, value, target);
                }
              });
              return proxy;
            }
          } catch (e) {}
          return source;
        }
      });
    }

    if (typeof proto.copyFromChannel === 'function') {
      const orig = proto.copyFromChannel;
      proto.copyFromChannel = new Proxy(orig, {
        apply(t, th, a) {
          const r = Reflect.apply(t, th, a);
          try {
            const dest = a[0];
            if (dest && typeof dest.length === 'number') {
              const offset = Math.max(0, toInt(a[2]));
              const frames = th && typeof th.length === 'number' ? th.length : 0;
              const count = Math.min(dest.length, Math.max(0, frames - offset));
              noiseFloat(dest, count, toInt(a[1]), DOMAIN_BUFFER, key, offset);
            }
          } catch (e) {}
          return r;
        }
      });
    }
  } catch (e) {}
}

function toInt(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n | 0 : 0;
}

// ---------------------------------------------------------------------------
// AnalyserNode
// ---------------------------------------------------------------------------

function patchAnalyser(Ctor: any, key: AudioKey): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto) return;

    const patch = (
      method: string,
      domain: number,
      kind: 'float' | 'byte',
      countOf: (node: any) => number
    ): void => {
      if (typeof proto[method] !== 'function') return;
      const orig = proto[method];
      proto[method] = new Proxy(orig, {
        apply(t, th, a) {
          const r = Reflect.apply(t, th, a);
          try {
            const data = a[0];
            if (!data || typeof data.length !== 'number') return r;
            let limit = data.length;
            try {
              const expected = countOf(th);
              if (Number.isFinite(expected) && expected >= 0) {
                limit = Math.min(limit, expected | 0);
              }
            } catch (e) {}
            if (kind === 'float') noiseFloat(data, limit, 0, domain, key, 0);
            else noiseByte(data, limit, 0, domain, key, 0);
          } catch (e) {}
          return r;
        }
      });
    };

    patch('getFloatFrequencyData', DOMAIN_FLOAT_FREQ, 'float', (node) => node && node.frequencyBinCount);
    patch('getByteFrequencyData', DOMAIN_BYTE_FREQ, 'byte', (node) => node && node.frequencyBinCount);
    patch('getFloatTimeDomainData', DOMAIN_FLOAT_TIME, 'float', (node) => node && node.fftSize);
    patch('getByteTimeDomainData', DOMAIN_BYTE_TIME, 'byte', (node) => node && node.fftSize);
  } catch (e) {}
}
