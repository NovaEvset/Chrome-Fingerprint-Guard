// ==UserScript==
// @name         FP Guard
// @namespace    urn:fp-guard:userscript
// @version      0.7.7
// @description  按顶级站点与出口 IP 保护 Canvas、Audio、GPU、字体、时区、语言、定位和网络环境。
// @match        http://*/*
// @match        https://*/*
// @match        file:///*
// @run-at       document-start
// @sandbox      raw
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      ipwho.is
// ==/UserScript==
/* tldts / tldts-core (MIT)
Copyright (c) 2017 Thomas Parisot, 2018 Rémi Berson

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
 WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
(() => {
  // src/audio.ts
  var DOMAIN_PHASE = 1095780435;
  var DOMAIN_BUFFER = 1094862418;
  var DOMAIN_FLOAT_FREQ = 1095124561;
  var DOMAIN_BYTE_FREQ = 1094862417;
  var DOMAIN_FLOAT_TIME = 1095128141;
  var DOMAIN_BYTE_TIME = 1094865997;
  var installedRealms = /* @__PURE__ */ new WeakSet();
  function installAudioProtection(options2) {
    const realm = options2 && options2.realm || globalThis;
    if (installedRealms.has(realm)) return;
    installedRealms.add(realm);
    try {
      install(options2 || {});
    } catch (e) {
    }
  }
  function install(options2) {
    const G = options2 && options2.realm || globalThis;
    const key = deriveKey(options2);
    patchAudioBuffer(G.AudioBuffer, key);
    patchAnalyser(G.AnalyserNode, key);
  }
  function fnv1a(h, v) {
    return Math.imul(h ^ v, 16777619) >>> 0;
  }
  function mix32(x) {
    x = x + 2654435769 >>> 0;
    x = Math.imul(x ^ x >>> 16, 569420461);
    x = Math.imul(x ^ x >>> 15, 1935289751);
    return (x ^ x >>> 15) >>> 0;
  }
  function deriveKey(options2) {
    const seed = options2 && options2.seed;
    const site = String(options2 && options2.siteId || "");
    const words = new Uint32Array(8);
    let h = 2166136261;
    const seedLength = seed && typeof seed.length === "number" ? seed.length : 0;
    for (let i = 0; i < seedLength; i++) {
      h = fnv1a(h, seed[i] & 255);
      words[i & 7] = (words[i & 7] ^ h) >>> 0;
    }
    for (let i = 0; i < site.length; i++) h = fnv1a(h, site.charCodeAt(i));
    h = fnv1a(h, seedLength);
    for (let i = 0; i < 8; i++) {
      h = mix32(h ^ words[i] ^ Math.imul(i + 1, 2654435769));
      words[i] = h;
    }
    return {
      words,
      phase: mix32(words[0] ^ words[2] ^ words[5] ^ words[6] ^ DOMAIN_PHASE) & 63
    };
  }
  function hashAt(key, index, channel, domain) {
    const w = key.words;
    let h = (domain ^ w[0]) >>> 0;
    h = Math.imul(h ^ (index | 0), 2654435761);
    h = Math.imul(h ^ (channel | 0), 2246822519);
    h = Math.imul(h ^ w[1], 668265263);
    h = Math.imul(h ^ w[2], 374761393);
    h = Math.imul(h ^ w[3], 2654435769);
    h = Math.imul(h ^ w[4], 2246822507);
    h = Math.imul(h ^ w[5], 3266489909);
    h = Math.imul(h ^ w[6], 668265263);
    h = Math.imul(h ^ w[7], 374761393);
    h ^= h >>> 15;
    h = Math.imul(h, 739982445);
    h ^= h >>> 12;
    h = Math.imul(h, 695872825);
    h ^= h >>> 15;
    return h >>> 0;
  }
  function forEachSparse(length, key, fn) {
    if (length <= 0) return;
    if (length < 64) {
      fn(key.phase % length);
      return;
    }
    for (let i = key.phase; i < length; i += 64) fn(i);
  }
  var FLOAT_SCRATCH = new ArrayBuffer(4);
  var FLOAT_VIEW = new Float32Array(FLOAT_SCRATCH);
  var FLOAT_BITS = new Uint32Array(FLOAT_SCRATCH);
  function stepFloat32(v, up) {
    if (v === 0) return up ? 1401298464324817e-60 : -1401298464324817e-60;
    FLOAT_VIEW[0] = v;
    let bits = FLOAT_BITS[0];
    if (v > 0) bits = up ? bits + 1 : bits - 1;
    else bits = up ? bits - 1 : bits + 1;
    FLOAT_BITS[0] = bits;
    return FLOAT_VIEW[0];
  }
  function perturbedFloat(v, i, key, channel, domain, base) {
    if (!Number.isFinite(v)) return v;
    const frac = hashAt(key, base + i, channel, domain) / 4294967296;
    const next = v + (frac - 0.5) * 2e-6;
    if (next !== v) return next;
    const alt = stepFloat32(v, frac >= 0.5);
    return Number.isFinite(alt) && alt !== v ? alt : v;
  }
  function perturbFloat(data, i, key, channel, domain, base) {
    const v = data[i];
    const next = perturbedFloat(v, i, key, channel, domain, base);
    if (next === v) return false;
    data[i] = next;
    return true;
  }
  function perturbByte(data, i, key, channel, domain, base) {
    const v = data[i];
    if (!Number.isFinite(v)) return false;
    const h = hashAt(key, base + i, channel, domain);
    let nv;
    if (v <= 0) nv = 1;
    else if (v >= 255) nv = 254;
    else nv = v + ((h & 1) === 0 ? -1 : 1);
    if (nv === v) return false;
    data[i] = nv;
    return true;
  }
  function noiseFloat(data, count, channel, domain, key, base) {
    if (!data || typeof data.length !== "number") return;
    const limit = Math.min(count, data.length);
    if (limit <= 0) return;
    let changed = false;
    forEachSparse(limit, key, (i) => {
      if (perturbFloat(data, i, key, channel, domain, base)) changed = true;
    });
    if (!changed) {
      for (let i = 0; i < limit; i++) {
        if (Number.isFinite(data[i]) && perturbFloat(data, i, key, channel, domain, base)) break;
      }
    }
  }
  function noiseByte(data, count, channel, domain, key, base) {
    if (!data || typeof data.length !== "number") return;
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
  function patchAudioBuffer(Ctor, key) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto) return;
      if (typeof proto.getChannelData === "function") {
        const orig = proto.getChannelData;
        proto.getChannelData = new Proxy(orig, {
          apply(t, th, a) {
            const source = Reflect.apply(t, th, a);
            try {
              if (source && typeof source.length === "number" && source.length > 0) {
                let buildLookup = function() {
                  let sparseFinite = false;
                  forEachSparse(length, key, (i) => {
                    if (Number.isFinite(source[i])) sparseFinite = true;
                  });
                  if (sparseFinite) {
                    if (length < 64) {
                      const only = key.phase % length;
                      return (i) => i === only;
                    }
                    return (i) => i >= key.phase && (i - key.phase) % 64 === 0;
                  }
                  let firstFinite = -1;
                  for (let i = 0; i < length; i++) {
                    if (Number.isFinite(source[i])) {
                      firstFinite = i;
                      break;
                    }
                  }
                  return (i) => i === firstFinite;
                }, refreshShadow = function() {
                  shadow.set(source);
                  noiseFloat(shadow, length, channel, DOMAIN_BUFFER, key, 0);
                  isNoised = buildLookup();
                };
                const length = source.length;
                const channel = toInt(a[0]);
                const shadow = new Float32Array(length);
                const indexed = /^(0|[1-9]\d*)$/;
                const mutators = /* @__PURE__ */ new Set(["fill", "set", "copyWithin", "reverse", "sort"]);
                let isNoised = (i) => false;
                refreshShadow();
                let proxy;
                proxy = new Proxy(shadow, {
                  get(target, prop) {
                    if (typeof prop === "string") {
                      if (indexed.test(prop)) {
                        const i = Number(prop);
                        if (i < length) return target[i];
                      }
                      if (mutators.has(prop)) {
                        return (...args) => {
                          const result = Reflect.apply(source[prop], source, args);
                          refreshShadow();
                          return result === source ? proxy : result;
                        };
                      }
                    }
                    const value = Reflect.get(target, prop, target);
                    return typeof value === "function" && prop !== "constructor" ? value.bind(target) : value;
                  },
                  set(target, prop, value) {
                    if (typeof prop === "string" && indexed.test(prop)) {
                      const i = Number(prop);
                      if (i < length) {
                        const ok = Reflect.set(source, prop, value, source);
                        const raw = source[i];
                        target[i] = isNoised(i) ? perturbedFloat(raw, i, key, channel, DOMAIN_BUFFER, 0) : raw;
                        return ok;
                      }
                    }
                    return Reflect.set(target, prop, value, target);
                  }
                });
                return proxy;
              }
            } catch (e) {
            }
            return source;
          }
        });
      }
      if (typeof proto.copyFromChannel === "function") {
        const orig = proto.copyFromChannel;
        proto.copyFromChannel = new Proxy(orig, {
          apply(t, th, a) {
            const r = Reflect.apply(t, th, a);
            try {
              const dest = a[0];
              if (dest && typeof dest.length === "number") {
                const offset = Math.max(0, toInt(a[2]));
                const frames = th && typeof th.length === "number" ? th.length : 0;
                const count = Math.min(dest.length, Math.max(0, frames - offset));
                noiseFloat(dest, count, toInt(a[1]), DOMAIN_BUFFER, key, offset);
              }
            } catch (e) {
            }
            return r;
          }
        });
      }
    } catch (e) {
    }
  }
  function toInt(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n | 0 : 0;
  }
  function patchAnalyser(Ctor, key) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto) return;
      const patch = (method, domain, kind, countOf) => {
        if (typeof proto[method] !== "function") return;
        const orig = proto[method];
        proto[method] = new Proxy(orig, {
          apply(t, th, a) {
            const r = Reflect.apply(t, th, a);
            try {
              const data = a[0];
              if (!data || typeof data.length !== "number") return r;
              let limit = data.length;
              try {
                const expected = countOf(th);
                if (Number.isFinite(expected) && expected >= 0) {
                  limit = Math.min(limit, expected | 0);
                }
              } catch (e) {
              }
              if (kind === "float") noiseFloat(data, limit, 0, domain, key, 0);
              else noiseByte(data, limit, 0, domain, key, 0);
            } catch (e) {
            }
            return r;
          }
        });
      };
      patch("getFloatFrequencyData", DOMAIN_FLOAT_FREQ, "float", (node) => node && node.frequencyBinCount);
      patch("getByteFrequencyData", DOMAIN_BYTE_FREQ, "byte", (node) => node && node.frequencyBinCount);
      patch("getFloatTimeDomainData", DOMAIN_FLOAT_TIME, "float", (node) => node && node.fftSize);
      patch("getByteTimeDomainData", DOMAIN_BYTE_TIME, "byte", (node) => node && node.fftSize);
    } catch (e) {
    }
  }

  // src/diag.ts
  var API_NAMES = [
    "getImageData",
    "toDataURL",
    "toBlob",
    "convertToBlob",
    "transferToImageBitmap"
  ];
  function emptyApi() {
    return { calls: 0, protected: 0, unprotected: 0, canvas: 0, offscreen: 0 };
  }
  function createDiagState(siteId) {
    const apis = {};
    for (const name of API_NAMES) apis[name] = emptyApi();
    return {
      siteId,
      record(api, kind, wasProtected) {
        const counter = apis[api];
        if (!counter) return;
        counter.calls++;
        if (wasProtected) counter.protected++;
        else counter.unprotected++;
        if (kind === "offscreen") counter.offscreen++;
        else counter.canvas++;
      },
      snapshot() {
        const out = {};
        for (const name of API_NAMES) out[name] = { ...apis[name] };
        return { siteId, frames: 1, apis: out };
      }
    };
  }
  function mergeInto(base, child) {
    if (!child || !child.apis) return;
    base.frames += child.frames || 1;
    for (const name of API_NAMES) {
      const dst = base.apis[name];
      const src = child.apis[name];
      if (!dst || !src) continue;
      dst.calls += src.calls || 0;
      dst.protected += src.protected || 0;
      dst.unprotected += src.unprotected || 0;
      dst.canvas += src.canvas || 0;
      dst.offscreen += src.offscreen || 0;
    }
  }
  function installDiagSnapshot(realm, diag, children) {
    try {
      Object.defineProperty(realm, "__FP_DIAG__", {
        configurable: true,
        enumerable: false,
        get() {
          const snap = diag.snapshot();
          if (children) {
            try {
              for (const child of children()) mergeInto(snap, child);
            } catch (e) {
            }
          }
          return snap;
        }
      });
    } catch (e) {
    }
  }

  // src/canvas.ts
  var DOMAIN_NOISE = 1129207379;
  var DOMAIN_MASK = 1296126795;
  var installedRealms2 = /* @__PURE__ */ new WeakSet();
  var internalReads = 0;
  function installCanvasProtection(options2) {
    const realm = options2 && options2.realm || globalThis;
    if (installedRealms2.has(realm)) return;
    installedRealms2.add(realm);
    try {
      install2(options2 || {});
    } catch (e) {
    }
  }
  function install2(options2) {
    const G = options2 && options2.realm || globalThis;
    const fallback = deriveKey2(options2);
    const keyFor = () => fallback;
    const diag = options2 && options2.diag || null;
    const contexts = /* @__PURE__ */ new WeakMap();
    const kindOf = (value) => {
      try {
        return G.OffscreenCanvas && value instanceof G.OffscreenCanvas ? "offscreen" : "canvas";
      } catch (e) {
        return "canvas";
      }
    };
    const count = (api, context, wasProtected) => {
      if (!diag) return;
      try {
        diag.record(api, kindOf(context), wasProtected);
      } catch (e) {
      }
    };
    const recordContext = (proto) => {
      if (!proto || typeof proto.getContext !== "function") return;
      const orig = proto.getContext;
      proto.getContext = new Proxy(orig, {
        apply(t, th, a) {
          const ctx = Reflect.apply(t, th, a);
          try {
            if (ctx && String(a[0]).toLowerCase() === "2d") contexts.set(th, ctx);
          } catch (e) {
          }
          return ctx;
        }
      });
    };
    try {
      recordContext(G.HTMLCanvasElement && G.HTMLCanvasElement.prototype);
    } catch (e) {
    }
    try {
      recordContext(G.OffscreenCanvas && G.OffscreenCanvas.prototype);
    } catch (e) {
    }
    patchGetImageData(G.CanvasRenderingContext2D, keyFor, count);
    patchGetImageData(G.OffscreenCanvasRenderingContext2D, keyFor, count);
    const prepare = (canvas, offscreen) => {
      const ctx = contexts.get(canvas);
      if (!ctx) return null;
      return prepareExport(canvas, ctx, offscreen, G);
    };
    const htmlToBlob = G.HTMLCanvasElement && typeof G.HTMLCanvasElement.prototype.toBlob === "function" ? G.HTMLCanvasElement.prototype.toBlob : null;
    patchToDataURL(G.HTMLCanvasElement, prepare, count);
    patchToBlob(G.HTMLCanvasElement, prepare, count);
    if (G.OffscreenCanvas) {
      patchConvertToBlob(G.OffscreenCanvas, prepare, htmlToBlob, G, count);
      patchTransferToImageBitmap(G.OffscreenCanvas, count);
    }
    if (G.HTMLCanvasElement) {
      patchTransferToImageBitmap(G.HTMLCanvasElement, count);
    }
  }
  function fnv1a2(h, v) {
    return Math.imul(h ^ v, 16777619) >>> 0;
  }
  function mix322(x) {
    x = x + 2654435769 >>> 0;
    x = Math.imul(x ^ x >>> 16, 569420461);
    x = Math.imul(x ^ x >>> 15, 1935289751);
    return (x ^ x >>> 15) >>> 0;
  }
  function deriveKey2(options2) {
    const seed = options2 && options2.seed;
    const site = String(options2 && options2.siteId || "");
    const words = new Uint32Array(8);
    let h = 2166136261;
    const seedLength = seed && typeof seed.length === "number" ? seed.length : 0;
    for (let i = 0; i < seedLength; i++) {
      h = fnv1a2(h, seed[i] & 255);
      words[i & 7] = (words[i & 7] ^ h) >>> 0;
    }
    for (let i = 0; i < site.length; i++) h = fnv1a2(h, site.charCodeAt(i));
    h = fnv1a2(h, seedLength);
    for (let i = 0; i < 8; i++) {
      h = mix322(h ^ words[i] ^ Math.imul(i + 1, 2654435769));
      words[i] = h;
    }
    return { words, phase: mix322(words[0] ^ words[3] ^ words[5] ^ words[7]) & 63 };
  }
  function hashAt2(key, x, y, c, domain) {
    const w = key.words;
    let h = (domain ^ w[0]) >>> 0;
    h = Math.imul(h ^ (x | 0), 2654435761);
    h = Math.imul(h ^ (y | 0), 2246822519);
    h = Math.imul(h ^ (c | 0), 3266489917);
    h = Math.imul(h ^ w[1], 668265263);
    h = Math.imul(h ^ w[2], 374761393);
    h = Math.imul(h ^ w[3], 2654435769);
    h = Math.imul(h ^ w[4], 2246822507);
    h = Math.imul(h ^ w[5], 3266489909);
    h = Math.imul(h ^ w[6], 668265263);
    h = Math.imul(h ^ w[7], 374761393);
    h ^= h >>> 15;
    h = Math.imul(h, 739982445);
    h ^= h >>> 12;
    h = Math.imul(h, 695872825);
    h ^= h >>> 15;
    return h >>> 0;
  }
  function patchGetImageData(Ctx, keyFor, count) {
    try {
      const proto = Ctx && Ctx.prototype;
      if (!proto || typeof proto.getImageData !== "function") return;
      const orig = proto.getImageData;
      proto.getImageData = new Proxy(orig, {
        apply(t, th, a) {
          const internal = internalReads > 0;
          let img;
          try {
            img = Reflect.apply(t, th, a);
          } catch (e) {
            if (!internal) count("getImageData", th && th.canvas, false);
            throw e;
          }
          let wasProtected = false;
          try {
            const canvas = th && th.canvas;
            const cw = canvas && typeof canvas.width === "number" ? canvas.width | 0 : 0;
            const ch = canvas && typeof canvas.height === "number" ? canvas.height | 0 : 0;
            const rw = toInt2(a[2]) || img && img.width | 0 || 0;
            const rh = toInt2(a[3]) || img && img.height | 0 || 0;
            wasProtected = noiseImage(
              img,
              toInt2(a[0]),
              toInt2(a[1]),
              rw,
              rh,
              cw || rw,
              ch || rh,
              keyFor(canvas)
            );
          } catch (e) {
          }
          if (!internal) count("getImageData", th && th.canvas, wasProtected);
          return img;
        }
      });
    } catch (e) {
    }
  }
  function toInt2(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n | 0 : 0;
  }
  function dataKind(d) {
    if (!d) return null;
    try {
      const tag = Object.prototype.toString.call(d);
      if (tag === "[object Float16Array]") return "f16";
      if (tag === "[object Uint8ClampedArray]" || tag === "[object Uint8Array]") return "u8";
      if (tag === "[object Float32Array]") return "f32";
      if (tag === "[object Uint16Array]") return "u16";
    } catch (e) {
    }
    return null;
  }
  function noiseImage(img, sx, sy, rw, rh, canvasWidth, canvasHeight, key) {
    const d = img && img.data;
    if (!d || typeof d.length !== "number" || rw <= 0 || rh <= 0) return false;
    const kind = dataKind(d);
    if (!kind) return false;
    const total = Math.min(d.length >> 2, rw * rh);
    if (total <= 0) return false;
    const cw = canvasWidth > 0 ? canvasWidth : rw;
    const ch = canvasHeight > 0 ? canvasHeight : rh;
    const canvasTotal = cw > 0 && ch > 0 ? cw * ch : total;
    const apply = (px, ax, ay) => {
      noisePixel(d, kind, px, ax, ay, key);
    };
    if (canvasTotal < 64) {
      const target = key.phase % canvasTotal;
      let touchedTiny = false;
      for (let py = 0; py < rh; py++) {
        const ay = sy + py;
        const ax = target - ay * cw;
        if (ax >= sx && ax < sx + rw) {
          apply(py * rw + (ax - sx), ax, ay);
          touchedTiny = true;
        }
      }
      return touchedTiny;
    }
    let touched = false;
    for (let py = 0; py < rh; py++) {
      const ay = sy + py;
      const base = ay * cw;
      const rem = ((key.phase - base) % 64 + 64) % 64;
      let ax = sx + ((rem - sx) % 64 + 64) % 64;
      for (; ax < sx + rw; ax += 64) {
        apply(py * rw + (ax - sx), ax, ay);
        touched = true;
      }
    }
    if (!touched) {
      const px = key.phase % total;
      const x = px % rw;
      const y = px / rw | 0;
      apply(px, sx + x, sy + y);
      touched = true;
    }
    return touched;
  }
  function noisePixel(d, kind, px, ax, ay, key) {
    const base = px << 2;
    if (base < 0 || base + 3 >= d.length) return;
    if (kind === "u8") {
      const alpha = d[base + 3];
      if (!(alpha > 0)) return;
      if (alpha === 255 && (d[base] === 0 || d[base] === 255) && (d[base + 1] === 0 || d[base + 1] === 255) && (d[base + 2] === 0 || d[base + 2] === 255)) {
        const mask = 1 + hashAt2(key, ax, ay, 0, DOMAIN_MASK) % 7;
        for (let c = 0; c < 3; c++) {
          if (mask & 1 << c) d[base + c] = d[base + c] === 0 ? 1 : 254;
        }
        return;
      }
      for (let c = 0; c < 3; c++) {
        const i = base + c;
        const v = d[i];
        if (!Number.isFinite(v)) continue;
        const h = hashAt2(key, ax, ay, c, DOMAIN_NOISE);
        if (alpha >= 255) {
          let delta = (h & 1) === 0 ? -1 : 1;
          if (v <= 0) delta = 1;
          else if (v >= 255) delta = -1;
          d[i] = v + delta;
        } else {
          const q = premultipliedStep(v, alpha, h);
          if (q !== v && Math.abs(q - v) <= 8) d[i] = q;
        }
      }
      return;
    }
    if (kind === "f16") {
      const scale = 2e-3;
      for (let c = 0; c < 3; c++) {
        const i = base + c;
        const v = d[i];
        if (!Number.isFinite(v)) continue;
        const frac = hashAt2(key, ax, ay, c, DOMAIN_NOISE) / 4294967296;
        let nv = v + (frac - 0.5) * scale;
        if (v >= 0 && v <= 1) {
          if (nv < 0) nv = 0;
          else if (nv > 1) nv = 1;
        }
        d[i] = nv;
        if (d[i] === v) {
          let alt = v + (v < 0.5 ? 9765625e-10 : -9765625e-10);
          if (v >= 0 && v <= 1) {
            if (alt < 0) alt = 0;
            else if (alt > 1) alt = 1;
          }
          d[i] = alt;
        }
      }
      return;
    }
    if (kind === "f32") {
      for (let c = 0; c < 3; c++) {
        const i = base + c;
        const v = d[i];
        if (!Number.isFinite(v)) continue;
        const frac = hashAt2(key, ax, ay, c, DOMAIN_NOISE) / 4294967296;
        let nv = v + (frac - 0.5) * 2e-6;
        if (v >= 0 && v <= 1) {
          if (nv < 0) nv = 0;
          else if (nv > 1) nv = 1;
        }
        if (nv !== v) d[i] = nv;
      }
      return;
    }
    if (kind === "u16") {
      for (let c = 0; c < 3; c++) {
        const i = base + c;
        const v = d[i];
        if (!Number.isFinite(v)) continue;
        const h = hashAt2(key, ax, ay, c, DOMAIN_NOISE);
        let delta = (h & 1) === 0 ? -1 : 1;
        if (v <= 0) delta = 1;
        else if (v >= 65535) delta = -1;
        d[i] = v + delta;
      }
    }
  }
  function premultipliedStep(v, alpha, h) {
    const dir = (h & 1) === 0 ? -1 : 1;
    for (let r = 1; r <= 8; r++) {
      const a = v + dir * r;
      if (a >= 0 && a <= 255 && a * alpha % 255 === 0) return a;
      const b = v - dir * r;
      if (b >= 0 && b <= 255 && b * alpha % 255 === 0) return b;
    }
    return v;
  }
  function patchToDataURL(Ctor, prepare, count) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto || typeof proto.toDataURL !== "function") return;
      const orig = proto.toDataURL;
      proto.toDataURL = new Proxy(orig, {
        apply(t, th, a) {
          let plan = null;
          try {
            plan = prepare(th, false);
          } catch (e) {
          }
          if (plan) {
            try {
              const out = Reflect.apply(t, plan.copy, a);
              count("toDataURL", th, true);
              return out;
            } catch (e) {
            }
          }
          count("toDataURL", th, false);
          return Reflect.apply(t, th, a);
        }
      });
    } catch (e) {
    }
  }
  function patchToBlob(Ctor, prepare, count) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto || typeof proto.toBlob !== "function") return;
      const orig = proto.toBlob;
      proto.toBlob = new Proxy(orig, {
        apply(t, th, a) {
          const cb = a[0];
          if (typeof cb !== "function") {
            count("toBlob", th, false);
            return Reflect.apply(t, th, a);
          }
          let plan = null;
          try {
            plan = prepare(th, false);
          } catch (e) {
          }
          if (plan) {
            try {
              const out = Reflect.apply(t, plan.copy, a);
              count("toBlob", th, true);
              return out;
            } catch (e) {
            }
          }
          count("toBlob", th, false);
          return Reflect.apply(t, th, a);
        }
      });
    } catch (e) {
    }
  }
  function patchConvertToBlob(Ctor, prepare, htmlToBlob, G, count) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto || typeof proto.convertToBlob !== "function") return;
      const orig = proto.convertToBlob;
      proto.convertToBlob = new Proxy(orig, {
        apply(t, th, a) {
          let plan = null;
          let offscreenCopy = false;
          try {
            const opts = a[0];
            if (opts == null || typeof opts === "object") {
              offscreenCopy = typeof G.document === "undefined";
              plan = prepare(th, offscreenCopy);
              if (plan) {
                if (!offscreenCopy) {
                  if (htmlToBlob && isHtmlCanvas(plan.copy, G)) {
                    const out = convertWithHtmlBlob(plan.copy, opts, htmlToBlob, G);
                    count("convertToBlob", th, true);
                    return out;
                  }
                } else {
                  const out = Reflect.apply(t, plan.copy, a);
                  count("convertToBlob", th, true);
                  return out;
                }
              }
            }
          } catch (e) {
          }
          count("convertToBlob", th, false);
          return Reflect.apply(t, th, a);
        }
      });
    } catch (e) {
    }
  }
  function patchTransferToImageBitmap(Ctor, count) {
    try {
      const proto = Ctor && Ctor.prototype;
      if (!proto || typeof proto.transferToImageBitmap !== "function") return;
      const orig = proto.transferToImageBitmap;
      proto.transferToImageBitmap = new Proxy(orig, {
        apply(t, th, a) {
          count("transferToImageBitmap", th, false);
          return Reflect.apply(t, th, a);
        }
      });
    } catch (e) {
    }
  }
  function isHtmlCanvas(value, G) {
    try {
      return typeof G.HTMLCanvasElement === "function" && value instanceof G.HTMLCanvasElement;
    } catch (e) {
      return false;
    }
  }
  function convertWithHtmlBlob(canvas, opts, htmlToBlob, G) {
    return new Promise((resolve, reject) => {
      const type = opts && opts.type != null ? String(opts.type) : "image/png";
      const quality = opts ? opts.quality : void 0;
      const done = (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        try {
          const Err = typeof G.DOMException === "function" ? G.DOMException : G.Error;
          reject(new Err("The source image could not be encoded.", "NotSupportedError"));
        } catch (e) {
          reject(new Error("The source image could not be encoded."));
        }
      };
      try {
        if (quality === void 0) Reflect.apply(htmlToBlob, canvas, [done, type]);
        else Reflect.apply(htmlToBlob, canvas, [done, type, quality]);
      } catch (e) {
        reject(e);
      }
    });
  }
  function prepareExport(canvas, ctx, offscreenCopy, G) {
    const w = canvas.width | 0;
    const h = canvas.height | 0;
    if (w <= 0 || h <= 0) return null;
    let attrs = null;
    try {
      attrs = typeof ctx.getContextAttributes === "function" ? ctx.getContextAttributes() : null;
    } catch (e) {
    }
    const copy = makeCopy(canvas, attrs, offscreenCopy, G);
    if (!copy) return null;
    if (!paintNoisedCopy(copy.ctx, canvas, w, h, attrs)) return null;
    return { copy: copy.canvas };
  }
  function paintNoisedCopy(copyCtx, source, w, h, attrs) {
    internalReads++;
    try {
      try {
        copyCtx.drawImage(source, 0, 0);
      } catch (e) {
        return false;
      }
      let img = null;
      if (attrs && attrs.colorSpace && attrs.colorSpace !== "srgb") {
        try {
          img = copyCtx.getImageData(0, 0, w, h, { colorSpace: attrs.colorSpace });
        } catch (e) {
        }
      }
      if (!img) {
        try {
          img = copyCtx.getImageData(0, 0, w, h);
        } catch (e) {
          return false;
        }
      }
      try {
        copyCtx.putImageData(img, 0, 0);
        return true;
      } catch (e) {
      }
      try {
        const local = copyCtx.getImageData(0, 0, w, h);
        copyCtx.putImageData(local, 0, 0);
        return true;
      } catch (e) {
        return false;
      }
    } finally {
      internalReads--;
    }
  }
  function makeCopy(source, attrs, offscreenCopy, G) {
    const w = source.width | 0;
    const h = source.height | 0;
    if (w <= 0 || h <= 0) return null;
    let copy = null;
    try {
      if (offscreenCopy && typeof G.OffscreenCanvas === "function") {
        copy = new G.OffscreenCanvas(w, h);
      } else if (typeof G.document !== "undefined" && typeof G.document.createElement === "function") {
        copy = G.document.createElement("canvas");
        copy.width = w;
        copy.height = h;
      } else if (typeof G.OffscreenCanvas === "function") {
        copy = new G.OffscreenCanvas(w, h);
      }
    } catch (e) {
      return null;
    }
    if (!copy) return null;
    const opts = {
      alpha: !attrs || attrs.alpha !== false,
      willReadFrequently: true
    };
    if (attrs && typeof attrs.colorSpace === "string" && attrs.colorSpace !== "srgb") {
      opts.colorSpace = attrs.colorSpace;
    }
    let ctx = null;
    try {
      ctx = copy.getContext("2d", opts);
    } catch (e) {
    }
    if (!ctx) {
      try {
        ctx = copy.getContext("2d");
      } catch (e) {
      }
    }
    if (!ctx) return null;
    return { canvas: copy, ctx };
  }

  // src/crypto.ts
  var SHA256_IV = new Uint32Array([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  var SHA256_K = new Uint32Array([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);
  var SHA256_LEN = 32;
  var HMAC_BLOCK = 64;
  var NativeTextEncoderCtor = typeof TextEncoder === "function" ? TextEncoder : null;
  var nativeTextEncoder = NativeTextEncoderCtor ? new NativeTextEncoderCtor() : null;
  function encodeUtf8Fallback(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let code = str.charCodeAt(i);
      if (code >= 55296 && code <= 56319) {
        const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
        if (next >= 56320 && next <= 57343) {
          code = 65536 + (code - 55296 << 10) + (next - 56320);
          i++;
        } else {
          code = 65533;
        }
      } else if (code >= 56320 && code <= 57343) {
        code = 65533;
      }
      if (code < 128) {
        out.push(code);
      } else if (code < 2048) {
        out.push(192 | code >> 6, 128 | code & 63);
      } else if (code < 65536) {
        out.push(224 | code >> 12, 128 | code >> 6 & 63, 128 | code & 63);
      } else {
        out.push(
          240 | code >> 18,
          128 | code >> 12 & 63,
          128 | code >> 6 & 63,
          128 | code & 63
        );
      }
    }
    return Uint8Array.from(out);
  }
  function toBytes(value) {
    if (typeof value === "string") {
      return nativeTextEncoder ? nativeTextEncoder.encode(value) : encodeUtf8Fallback(value);
    }
    if (value instanceof Uint8Array) return value;
    return new Uint8Array(value);
  }
  function rotr(x, n) {
    return x >>> n | x << 32 - n;
  }
  function sha256(data) {
    const input = toBytes(data);
    const len = input.length;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(input);
    padded[len] = 128;
    const bitsHi = Math.floor(len / 536870912);
    const bitsLo = len << 3 >>> 0;
    padded[paddedLen - 8] = bitsHi >>> 24 & 255;
    padded[paddedLen - 7] = bitsHi >>> 16 & 255;
    padded[paddedLen - 6] = bitsHi >>> 8 & 255;
    padded[paddedLen - 5] = bitsHi & 255;
    padded[paddedLen - 4] = bitsLo >>> 24 & 255;
    padded[paddedLen - 3] = bitsLo >>> 16 & 255;
    padded[paddedLen - 2] = bitsLo >>> 8 & 255;
    padded[paddedLen - 1] = bitsLo & 255;
    const H = new Uint32Array(SHA256_IV);
    const W = new Uint32Array(64);
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) {
        const p = off + i * 4;
        W[i] = (padded[p] << 24 | padded[p + 1] << 16 | padded[p + 2] << 8 | padded[p + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const w15 = W[i - 15];
        const w2 = W[i - 2];
        const s0 = (rotr(w15, 7) ^ rotr(w15, 18) ^ w15 >>> 3) >>> 0;
        const s1 = (rotr(w2, 17) ^ rotr(w2, 19) ^ w2 >>> 10) >>> 0;
        W[i] = W[i - 16] + s0 + W[i - 7] + s1 >>> 0;
      }
      let a = H[0];
      let b = H[1];
      let c = H[2];
      let d = H[3];
      let e = H[4];
      let f = H[5];
      let g = H[6];
      let h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        const ch = (e & f ^ ~e & g) >>> 0;
        const t1 = h + S1 + ch + SHA256_K[i] + W[i] >>> 0;
        const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        const maj = (a & b ^ a & c ^ b & c) >>> 0;
        const t2 = S0 + maj >>> 0;
        h = g;
        g = f;
        f = e;
        e = d + t1 >>> 0;
        d = c;
        c = b;
        b = a;
        a = t1 + t2 >>> 0;
      }
      H[0] = H[0] + a >>> 0;
      H[1] = H[1] + b >>> 0;
      H[2] = H[2] + c >>> 0;
      H[3] = H[3] + d >>> 0;
      H[4] = H[4] + e >>> 0;
      H[5] = H[5] + f >>> 0;
      H[6] = H[6] + g >>> 0;
      H[7] = H[7] + h >>> 0;
    }
    const out = new Uint8Array(SHA256_LEN);
    for (let i = 0; i < 8; i++) {
      out[i * 4] = H[i] >>> 24 & 255;
      out[i * 4 + 1] = H[i] >>> 16 & 255;
      out[i * 4 + 2] = H[i] >>> 8 & 255;
      out[i * 4 + 3] = H[i] & 255;
    }
    return out;
  }
  function hmacSha256(key, data) {
    let k = toBytes(key);
    if (k.length > HMAC_BLOCK) k = sha256(k);
    const ipad = new Uint8Array(HMAC_BLOCK);
    const opad = new Uint8Array(HMAC_BLOCK);
    ipad.fill(54);
    opad.fill(92);
    for (let i = 0; i < k.length; i++) {
      ipad[i] ^= k[i];
      opad[i] ^= k[i];
    }
    const inner = sha256(concatBytes(ipad, toBytes(data)));
    return sha256(concatBytes(opad, inner));
  }
  function hkdfSha256(ikm, salt, info, length = SHA256_LEN) {
    if (!Number.isFinite(length) || length < 0) {
      throw new RangeError("HKDF length must be a non-negative finite number");
    }
    const outLen = Math.floor(length);
    const maxLen = 255 * SHA256_LEN;
    if (outLen > maxLen) {
      throw new RangeError("HKDF length exceeds 255 * HashLen");
    }
    const ikmBytes = toBytes(ikm);
    const saltBytes = salt == null ? new Uint8Array(0) : toBytes(salt);
    const infoBytes = info == null ? new Uint8Array(0) : toBytes(info);
    const prk = hmacSha256(saltBytes, ikmBytes);
    const out = new Uint8Array(outLen);
    let previous = new Uint8Array(0);
    let written = 0;
    for (let counter = 1; written < outLen; counter++) {
      const block = hmacSha256(
        prk,
        concatBytes(previous, infoBytes, new Uint8Array([counter]))
      );
      const take = Math.min(SHA256_LEN, outLen - written);
      out.set(block.subarray(0, take), written);
      written += take;
      previous = block;
    }
    return out;
  }
  function hexToBytes(hex) {
    let clean = hex;
    if (clean.startsWith("0x") || clean.startsWith("0X")) clean = clean.slice(2);
    clean = clean.replace(/\s+/g, "");
    if (clean.length % 2 !== 0) {
      throw new Error("Invalid hex string: odd number of digits");
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      const hi = hexNibble(clean.charCodeAt(i * 2));
      const lo = hexNibble(clean.charCodeAt(i * 2 + 1));
      if (hi < 0 || lo < 0) {
        throw new Error("Invalid hex string");
      }
      out[i] = hi << 4 | lo;
    }
    return out;
  }
  function hexNibble(code) {
    if (code >= 48 && code <= 57) return code - 48;
    if (code >= 65 && code <= 70) return code - 55;
    if (code >= 97 && code <= 102) return code - 87;
    return -1;
  }
  function bytesToHex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      out += (b < 16 ? "0" : "") + b.toString(16);
    }
    return out;
  }
  function concatBytes(...parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      total += part instanceof Uint8Array ? part.length : new Uint8Array(part).length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const bytes = part instanceof Uint8Array ? part : new Uint8Array(part);
      out.set(bytes, offset);
      offset += bytes.length;
    }
    return out;
  }
  function readUint32BE(bytes, offset = 0) {
    const start = Math.trunc(offset);
    if (!(start >= 0) || start + 4 > bytes.length) return 0;
    return (bytes[start] << 24 | bytes[start + 1] << 16 | bytes[start + 2] << 8 | bytes[start + 3]) >>> 0;
  }

  // src/fonts.ts
  var WINDOWS_FONTS = [
    "Arial",
    "Arial Black",
    "Bahnschrift",
    "Calibri",
    "Cambria",
    "Cambria Math",
    "Candara",
    "Comic Sans MS",
    "Consolas",
    "Constantia",
    "Corbel",
    "Courier New",
    "Ebrima",
    "Franklin Gothic Medium",
    "Gabriola",
    "Gadugi",
    "Georgia",
    "Impact",
    "Ink Free",
    "Javanese Text",
    "Leelawadee UI",
    "Lucida Console",
    "Lucida Sans Unicode",
    "Malgun Gothic",
    "Marlett",
    "Microsoft Himalaya",
    "Microsoft JhengHei",
    "Microsoft New Tai Lue",
    "Microsoft PhagsPa",
    "Microsoft Sans Serif",
    "Microsoft Tai Le",
    "Microsoft YaHei",
    "Microsoft Yi Baiti",
    "MingLiU-ExtB",
    "MingLiU_HKSCS-ExtB",
    "Mongolian Baiti",
    "MS Gothic",
    "MV Boli",
    "Myanmar Text",
    "Nirmala UI",
    "Palatino Linotype",
    "Segoe MDL2 Assets",
    "Segoe Print",
    "Segoe Script",
    "Segoe UI",
    "Segoe UI Emoji",
    "Segoe UI Historic",
    "Segoe UI Symbol",
    "Segoe UI Variable",
    "Segoe UI Variable Display",
    "Segoe UI Variable Small",
    "Segoe UI Variable Text",
    "SimSun",
    "Sitka",
    "Sylfaen",
    "Symbol",
    "Tahoma",
    "Times New Roman",
    "Trebuchet MS",
    "Verdana",
    "Webdings",
    "Wingdings",
    "Yu Gothic"
  ];
  var MACOS_FONTS = [
    "American Typewriter",
    "Andale Mono",
    "Apple Braille",
    "Apple Chancery",
    "Apple Color Emoji",
    "Apple SD Gothic Neo",
    "Apple Symbols",
    "Arial",
    "Arial Black",
    "Arial Narrow",
    "Arial Rounded MT Bold",
    "Avenir",
    "Avenir Next",
    "Avenir Next Condensed",
    "Baskerville",
    "Big Caslon",
    "Bodoni 72",
    "Bradley Hand",
    "Brush Script MT",
    "Chalkboard",
    "Chalkduster",
    "Charter",
    "Cochin",
    "Comic Sans MS",
    "Copperplate",
    "Courier",
    "Courier New",
    "Didot",
    "DIN Alternate",
    "DIN Condensed",
    "Futura",
    "Geneva",
    "Georgia",
    "Gill Sans",
    "Helvetica",
    "Helvetica Neue",
    "Herculanum",
    "Hiragino Mincho ProN",
    "Hiragino Sans",
    "Hiragino Sans GB",
    "Hoefler Text",
    "Impact",
    "Kaiti SC",
    "Lucida Grande",
    "Luminari",
    "Marker Felt",
    "Menlo",
    "Monaco",
    "Noteworthy",
    "Optima",
    "Palatino",
    "Papyrus",
    "Phosphate",
    "PingFang HK",
    "PingFang SC",
    "PingFang TC",
    "Rockwell",
    "Savoye LET",
    "SignPainter",
    "Skia",
    "Snell Roundhand",
    "Songti SC",
    "STHeiti",
    "Symbol",
    "Tahoma",
    "Times",
    "Times New Roman",
    "Trattatello",
    "Trebuchet MS",
    "Verdana",
    "Wingdings",
    "Zapf Dingbats",
    "Zapfino",
    "-apple-system",
    "BlinkMacSystemFont"
  ];
  var LINUX_FONTS = [
    "Cantarell",
    "DejaVu Sans",
    "DejaVu Sans Mono",
    "DejaVu Serif",
    "Droid Sans",
    "Droid Sans Mono",
    "Droid Serif",
    "FreeMono",
    "FreeSans",
    "FreeSerif",
    "Liberation Mono",
    "Liberation Sans",
    "Liberation Serif",
    "Lohit Devanagari",
    "Noto Color Emoji",
    "Noto Mono",
    "Noto Sans",
    "Noto Sans Arabic",
    "Noto Sans CJK JP",
    "Noto Sans CJK KR",
    "Noto Sans CJK SC",
    "Noto Sans CJK TC",
    "Noto Sans Devanagari",
    "Noto Sans Hebrew",
    "Noto Sans Mono",
    "Noto Sans Mono CJK SC",
    "Noto Serif",
    "Noto Serif CJK SC",
    "Padauk",
    "Ubuntu",
    "Ubuntu Condensed",
    "Ubuntu Mono",
    "WenQuanYi Micro Hei",
    "WenQuanYi Zen Hei"
  ];
  var PLATFORM_FONTS = {
    win: WINDOWS_FONTS,
    mac: MACOS_FONTS,
    linux: LINUX_FONTS
  };
  var GENERIC_FAMILIES = [
    "serif",
    "sans-serif",
    "cursive",
    "fantasy",
    "monospace",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong"
  ];
  var FALLBACK_FAMILIES = ["sans-serif", "serif", "monospace"];
  var FONT_SHORTHAND_RE = /^([\s\S]*?)(-?(?:\d+|\d*\.\d+)(?:px|pt|pc|in|cm|mm|q|em|rem|ex|ch|vw|vh|vmin|vmax|%)(?:\s*\/\s*[^\s,]+)?)\s+([\s\S]+)$/i;
  var state = null;
  var installedRealms3 = /* @__PURE__ */ new WeakSet();
  var patchedObjects = /* @__PURE__ */ new WeakSet();
  function normalizeFamily(name) {
    let text = String(name || "").trim();
    if (text.length >= 2) {
      const first = text[0];
      const last = text[text.length - 1];
      if (first === '"' && last === '"' || first === "'" && last === "'") {
        text = text.slice(1, -1);
      }
    }
    text = text.replace(/\\([\s\S])/g, "$1");
    return text.replace(/\s+/g, " ").trim().toLowerCase();
  }
  function resolvePlatform(options2) {
    const requested = options2 && options2.platform;
    if (requested === "win" || requested === "mac" || requested === "linux") return requested;
    try {
      const nav = globalThis.navigator || {};
      const platform = String(nav.platform || "");
      const ua = String(nav.userAgent || "");
      if (/^win/i.test(platform) || /windows/i.test(ua)) return "win";
      if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(ua)) {
        return "mac";
      }
    } catch (e) {
    }
    return "linux";
  }
  function splitFamilies(list) {
    const out = [];
    let current = "";
    let quote = "";
    for (let i = 0; i < list.length; i++) {
      const ch = list[i];
      if (quote) {
        current += ch;
        if (ch === "\\" && i + 1 < list.length) {
          current += list[++i];
        } else if (ch === quote) {
          quote = "";
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (ch === ",") {
        out.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    out.push(current);
    const families = [];
    for (const entry of out) {
      const trimmed = entry.trim();
      if (trimmed) families.push(trimmed);
    }
    return families;
  }
  function parseFontShorthand(font) {
    if (typeof font !== "string" || !font) return null;
    const match = FONT_SHORTHAND_RE.exec(font.trim());
    if (!match) return null;
    const families = splitFamilies(match[3]);
    if (families.length === 0) return null;
    return { prefix: match[1], size: match[2], families };
  }
  function buildOrder(defaults2, orderKey) {
    const ranked = defaults2.map((name, index) => {
      const key = normalizeFamily(name);
      const digest = hmacSha256(orderKey, "family|" + key);
      return { key, rank: readUint32BE(digest, 0), index };
    });
    ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
    const order = /* @__PURE__ */ new Map();
    for (let i = 0; i < ranked.length; i++) {
      if (!order.has(ranked[i].key)) order.set(ranked[i].key, i);
    }
    return order;
  }
  function buildState(options2) {
    const platform = resolvePlatform(options2);
    const seed = options2 && options2.seed instanceof Uint8Array ? options2.seed : new Uint8Array(0);
    const seen = /* @__PURE__ */ new Set();
    const defaults2 = [];
    for (const name of PLATFORM_FONTS[platform]) {
      const key = normalizeFamily(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      defaults2.push(name);
    }
    const allowed = new Set(seen);
    for (const name of GENERIC_FAMILIES) allowed.add(normalizeFamily(name));
    const orderKey = hmacSha256(seed, "fp-guard/fonts/order-v1");
    const fallbackKey = hmacSha256(seed, "fp-guard/fonts/fallback-v1");
    return {
      seed,
      platform,
      defaults: defaults2,
      allowed,
      orderKey,
      fallbackKey,
      orderRank: buildOrder(defaults2, orderKey),
      measureCache: /* @__PURE__ */ new Map(),
      fallbackCache: /* @__PURE__ */ new Map()
    };
  }
  function fallbackFamily(key, current) {
    const cached = current.fallbackCache.get(key);
    if (cached !== void 0) return cached;
    const digest = hmacSha256(current.fallbackKey, key);
    const family = FALLBACK_FAMILIES[readUint32BE(digest, 0) % FALLBACK_FAMILIES.length];
    current.fallbackCache.set(key, family);
    return family;
  }
  function sanitizeFont(font, current) {
    if (!font) return font;
    const cached = current.measureCache.get(font);
    if (cached !== void 0) return cached;
    let result = font;
    const parsed = parseFontShorthand(font);
    if (parsed) {
      const kept = [];
      let changed = false;
      for (const family of parsed.families) {
        if (current.allowed.has(normalizeFamily(family))) {
          kept.push(family);
        } else {
          changed = true;
        }
      }
      if (kept.length === 0) {
        kept.push(fallbackFamily(parsed.families.join(","), current));
        changed = true;
      }
      if (changed) {
        result = parsed.prefix + parsed.size + " " + kept.join(", ");
      }
    }
    current.measureCache.set(font, result);
    return result;
  }
  function nativeFontAccessors(proto) {
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, "font");
      return {
        get: desc && typeof desc.get === "function" ? desc.get : null,
        set: desc && typeof desc.set === "function" ? desc.set : null
      };
    } catch (e) {
      return { get: null, set: null };
    }
  }
  function replaceMethod(owner, name, wrapper) {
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
  function patchMeasureText(Ctx) {
    const proto = Ctx && Ctx.prototype;
    if (!proto || typeof proto.measureText !== "function") return;
    if (patchedObjects.has(proto)) return;
    const nativeMeasure = proto.measureText;
    const accessors = nativeFontAccessors(proto);
    const wrapper = new Proxy(nativeMeasure, {
      apply(target, thisArg, args) {
        const current = state;
        if (!current) return Reflect.apply(target, thisArg, args);
        let oldFont = null;
        try {
          oldFont = String(accessors.get ? Reflect.apply(accessors.get, thisArg, []) : thisArg.font);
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
            } catch (e) {
            }
          }
        }
      }
    });
    if (replaceMethod(proto, "measureText", wrapper)) patchedObjects.add(proto);
  }
  function patchFontFaceSetCheck(G) {
    let proto = G.FontFaceSet && G.FontFaceSet.prototype;
    if (!proto || typeof proto.check !== "function") {
      try {
        const fonts = G.document && G.document.fonts;
        proto = fonts ? Object.getPrototypeOf(fonts) : null;
      } catch (e) {
        proto = null;
      }
    }
    if (!proto || typeof proto.check !== "function") return;
    if (patchedObjects.has(proto)) return;
    const nativeCheck = proto.check;
    const wrapper = new Proxy(nativeCheck, {
      apply(target, thisArg, args) {
        const current = state;
        if (!current) return Reflect.apply(target, thisArg, args);
        const font = args[0];
        if (typeof font !== "string") return Reflect.apply(target, thisArg, args);
        const parsed = parseFontShorthand(font);
        if (!parsed) return Reflect.apply(target, thisArg, args);
        let allowed = false;
        for (const family of parsed.families) {
          if (current.allowed.has(normalizeFamily(family))) allowed = true;
        }
        return allowed;
      }
    });
    if (replaceMethod(proto, "check", wrapper)) patchedObjects.add(proto);
  }
  function faceRank(entry, current) {
    const family = normalizeFamily(entry && entry.family ? entry.family : "");
    const fullName = String(entry && entry.fullName || "");
    const postscript = String(entry && entry.postscriptName || "");
    const style = String(entry && entry.style || "");
    const digest = hmacSha256(
      current.orderKey,
      "face|" + family + "|" + fullName + "|" + postscript + "|" + style
    );
    return readUint32BE(digest, 0);
  }
  function filterLocalFonts(list, current) {
    if (!Array.isArray(list)) return list;
    const kept = [];
    for (const entry of list) {
      const family = entry && typeof entry.family === "string" ? entry.family : "";
      if (family && current.allowed.has(normalizeFamily(family))) kept.push(entry);
    }
    const decorated = kept.map((entry) => {
      const family = normalizeFamily(entry && entry.family ? entry.family : "");
      const rank = current.orderRank.get(family);
      return {
        entry,
        familyRank: rank === void 0 ? 4294967295 : rank,
        faceRank: faceRank(entry, current)
      };
    });
    decorated.sort((a, b) => a.familyRank - b.familyRank || a.faceRank - b.faceRank);
    return decorated.map((item) => item.entry);
  }
  function patchQueryLocalFonts(G) {
    try {
      const navigatorObject = G.navigator;
      let owner = null;
      if (typeof G.queryLocalFonts === "function") {
        owner = G;
      } else if (G.Navigator && G.Navigator.prototype && typeof G.Navigator.prototype.queryLocalFonts === "function") {
        owner = G.Navigator.prototype;
      } else if (navigatorObject && typeof navigatorObject.queryLocalFonts === "function") {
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
      if (replaceMethod(owner, "queryLocalFonts", wrapper)) patchedObjects.add(owner);
    } catch (e) {
    }
  }
  function installFontProtection(options2) {
    try {
      state = buildState(options2);
      const realm = options2 && options2.realm || globalThis;
      if (installedRealms3.has(realm)) return;
      installedRealms3.add(realm);
      const G = realm;
      patchMeasureText(G.CanvasRenderingContext2D);
      patchMeasureText(G.OffscreenCanvasRenderingContext2D);
      patchFontFaceSetCheck(G);
      patchQueryLocalFonts(G);
    } catch (e) {
    }
  }

  // src/native.ts
  function wrapNativeGetter(originalGetter, getter) {
    return new Proxy(originalGetter, {
      apply(target, thisArg, args) {
        const nativeValue = Reflect.apply(target, thisArg, args);
        return getter.call(thisArg, nativeValue);
      }
    });
  }
  function wrapNativeMethod(originalMethod, impl) {
    return new Proxy(originalMethod, {
      apply(target, thisArg, args) {
        return impl(target, thisArg, args);
      }
    });
  }
  function defineNativeGetter(owner, prop, getter) {
    if (!owner) return false;
    try {
      const desc = Object.getOwnPropertyDescriptor(owner, prop);
      if (desc && desc.configurable === false) return false;
      const originalGetter = desc && desc.get;
      if (typeof originalGetter !== "function") return false;
      Object.defineProperty(owner, prop, {
        configurable: true,
        enumerable: desc ? desc.enumerable : true,
        get: wrapNativeGetter(originalGetter, getter)
      });
      return true;
    } catch (e) {
      return false;
    }
  }
  function defineNativeMethod(owner, prop, impl) {
    if (!owner) return false;
    try {
      const desc = Object.getOwnPropertyDescriptor(owner, prop);
      if (desc && desc.configurable === false) return false;
      const originalMethod = desc && desc.value;
      if (typeof originalMethod !== "function") return false;
      Object.defineProperty(owner, prop, {
        configurable: true,
        writable: desc ? desc.writable !== false : true,
        enumerable: desc ? desc.enumerable : false,
        value: wrapNativeMethod(originalMethod, impl)
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  // src/geolocation.ts
  var installedRealms4 = /* @__PURE__ */ new WeakSet();
  function installGeolocationProtection(realm, profile) {
    if (!realm || installedRealms4.has(realm)) return;
    if (!profile || !Number.isFinite(profile.latitude) || !Number.isFinite(profile.longitude)) return;
    try {
      install3(realm, profile);
      installedRealms4.add(realm);
    } catch (e) {
    }
  }
  function install3(G, profile) {
    const nav = G.navigator;
    const Proto = G.Geolocation && G.Geolocation.prototype;
    const nativeGet = Proto && Proto.getCurrentPosition;
    const nativeWatch = Proto && Proto.watchPosition;
    const nativeClear = Proto && Proto.clearWatch;
    if (!nav || !nav.geolocation || typeof nativeGet !== "function") return;
    const seed = profile.seed instanceof Uint8Array ? profile.seed : new Uint8Array(0);
    let lat = profile.latitude;
    let lon = profile.longitude;
    if (seed.length) {
      const digest = hmacSha256(seed, "fp-guard/geo/jitter-v1");
      const a = readUint32BE(digest, 0);
      const b = readUint32BE(digest, 4);
      lat += (a % 4001 - 2e3) / 1e5;
      lon += (b % 4001 - 2e3) / 1e5;
      lat = Math.max(-90, Math.min(90, Math.round(lat * 1e6) / 1e6));
      lon = Math.max(-180, Math.min(180, Math.round(lon * 1e6) / 1e6));
    }
    const accuracy = Number.isFinite(profile.accuracy) && profile.accuracy > 0 ? profile.accuracy : 5e3;
    const setTimeoutNative = G.setTimeout ? G.setTimeout.bind(G) : setTimeout;
    const DateCtor = G.Date;
    const now = () => typeof DateCtor.now === "function" ? DateCtor.now() : Date.now();
    function makeCoords() {
      const coordsProto = G.GeolocationCoordinates && G.GeolocationCoordinates.prototype;
      const coords = coordsProto ? Object.create(coordsProto) : {};
      const values = {
        latitude: lat,
        longitude: lon,
        accuracy,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null
      };
      for (const key of Object.keys(values)) {
        try {
          Object.defineProperty(coords, key, {
            configurable: true,
            enumerable: true,
            get() {
              return values[key];
            }
          });
        } catch (e) {
        }
      }
      try {
        Object.defineProperty(coords, "toJSON", {
          configurable: true,
          writable: true,
          value() {
            return {
              latitude: lat,
              longitude: lon,
              accuracy,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null
            };
          }
        });
      } catch (e) {
      }
      return coords;
    }
    function makePosition() {
      const posProto = G.GeolocationPosition && G.GeolocationPosition.prototype;
      const position = posProto ? Object.create(posProto) : {};
      const coords = makeCoords();
      const timestamp = now();
      try {
        Object.defineProperty(position, "coords", {
          configurable: true,
          enumerable: true,
          get() {
            return coords;
          }
        });
        Object.defineProperty(position, "timestamp", {
          configurable: true,
          enumerable: true,
          get() {
            return timestamp;
          }
        });
        Object.defineProperty(position, "toJSON", {
          configurable: true,
          writable: true,
          value() {
            return { coords, timestamp };
          }
        });
      } catch (e) {
      }
      return position;
    }
    function getCurrentPosition(success, error, options2) {
      if (typeof success !== "function") throw new TypeError("success callback is required");
      void error;
      void options2;
      setTimeoutNative(() => {
        success.call(nav, makePosition());
      }, 0);
    }
    let nextId = 1;
    const watches = /* @__PURE__ */ new Map();
    function watchPosition(success, error, options2) {
      if (typeof success !== "function") throw new TypeError("success callback is required");
      const id = nextId++;
      void error;
      void options2;
      const timer = setTimeoutNative(() => {
        watches.delete(id);
        success.call(nav, makePosition());
      }, 0);
      watches.set(id, timer);
      return id;
    }
    function clearWatch(id) {
      const timer = watches.get(id);
      if (timer !== void 0) {
        try {
          G.clearTimeout(timer);
        } catch (e) {
        }
        watches.delete(id);
      }
    }
    defineNativeMethod(Proto, "getCurrentPosition", (_target, _thisArg, args) => {
      getCurrentPosition(args[0], args[1], args[2]);
    });
    defineNativeMethod(Proto, "watchPosition", (_target, _thisArg, args) => {
      return watchPosition(args[0], args[1], args[2]);
    });
    defineNativeMethod(Proto, "clearWatch", (_target, _thisArg, args) => {
      clearWatch(args[0]);
    });
    const Permissions = G.Permissions && G.Permissions.prototype;
    if (Permissions && typeof Permissions.query === "function") {
      defineNativeMethod(Permissions, "query", (target, thisArg, args) => {
        const descriptor = args[0];
        const result = Reflect.apply(target, thisArg, [descriptor]);
        if (!descriptor || descriptor.name !== "geolocation") return result;
        return Promise.resolve(result).then((status) => new Proxy(status, {
          get(targetStatus, prop) {
            if (prop === "state") return "granted";
            const value = Reflect.get(targetStatus, prop, targetStatus);
            return typeof value === "function" ? value.bind(targetStatus) : value;
          }
        }));
      });
    }
  }

  // src/gpu.ts
  var VENDOR_LABEL = {
    nvidia: "NVIDIA",
    amd: "AMD",
    intel: "Intel",
    apple: "Apple",
    google: "Google",
    microsoft: "Microsoft",
    unknown: ""
  };
  var VENDOR_PLAIN = {
    nvidia: "NVIDIA Corporation",
    amd: "AMD",
    intel: "Intel Inc.",
    apple: "Apple Inc.",
    google: "Google Inc.",
    microsoft: "Microsoft Corporation",
    unknown: ""
  };
  function gpu(model, renderer, maxTexture) {
    return { model, renderer, maxTexture };
  }
  var SWIFTSHADER_SUBZERO = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM8 = "ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 8.0.0) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM9 = "ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 9.0.0) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM10 = "ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM10_VK13 = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM12 = "ANGLE (Google, Vulkan 1.2.0 (SwiftShader Device (LLVM 12.0.0) (0x0000C0DE)), SwiftShader driver)";
  var SWIFTSHADER_LLVM12_VK13 = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 12.0.0) (0x0000C0DE)), SwiftShader driver)";
  function swiftshaderModels(maxTexture) {
    return [
      gpu("SwiftShader Device (Subzero)", SWIFTSHADER_SUBZERO, maxTexture),
      gpu("SwiftShader Device (LLVM 8.0.0)", SWIFTSHADER_LLVM8, maxTexture),
      gpu("SwiftShader Device (LLVM 9.0.0)", SWIFTSHADER_LLVM9, maxTexture),
      gpu("SwiftShader Device (LLVM 10.0.0)", SWIFTSHADER_LLVM10, maxTexture),
      gpu("SwiftShader Device (LLVM 10.0.0)", SWIFTSHADER_LLVM10_VK13, maxTexture),
      gpu("SwiftShader Device (LLVM 12.0.0)", SWIFTSHADER_LLVM12, maxTexture),
      gpu("SwiftShader Device (LLVM 12.0.0)", SWIFTSHADER_LLVM12_VK13, maxTexture)
    ];
  }
  var SWIFTSHADER_PROFILES = [
    ...swiftshaderModels(8192),
    ...swiftshaderModels(16384)
  ];
  var GPU_LIBRARY = {
    win: {
      nvidia: [
        gpu("NVIDIA GeForce RTX 4090", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 4080", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 4070 Ti", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 3090", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 3080", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 3070", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 3060", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce RTX 2060", "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce GTX 1660 SUPER", "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce GTX 1080 Ti", "ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce GTX 1060 6GB", "ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce GTX 1650", "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("NVIDIA GeForce GTX 760", "ANGLE (NVIDIA, NVIDIA GeForce GTX 760 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("NVIDIA GeForce GTX 670", "ANGLE (NVIDIA, NVIDIA GeForce GTX 670 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("NVIDIA GeForce GTX 660", "ANGLE (NVIDIA, NVIDIA GeForce GTX 660 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192)
      ],
      amd: [
        gpu("AMD Radeon RX 7900 XTX", "ANGLE (AMD, AMD Radeon RX 7900 XTX Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 7800 XT", "ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 7600", "ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 6900 XT", "ANGLE (AMD, AMD Radeon RX 6900 XT Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 6800 XT", "ANGLE (AMD, AMD Radeon RX 6800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 6700 XT", "ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 6600", "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 5700 XT", "ANGLE (AMD, AMD Radeon RX 5700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 580", "ANGLE (AMD, AMD Radeon RX 580 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon RX 480", "ANGLE (AMD, AMD Radeon RX 480 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("AMD Radeon HD 7850", "ANGLE (AMD, AMD Radeon HD 7850 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("AMD Radeon HD 7770", "ANGLE (AMD, AMD Radeon HD 7770 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("AMD Radeon R7 360", "ANGLE (AMD, AMD Radeon R7 360 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192)
      ],
      intel: [
        gpu("Intel(R) UHD Graphics 630", "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("Intel(R) UHD Graphics 620", "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("Intel(R) Iris(R) Xe Graphics", "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("Intel(R) Arc(TM) A770 Graphics", "ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("Intel(R) HD Graphics 530", "ANGLE (Intel, Intel(R) HD Graphics 530 Direct3D11 vs_5_0 ps_5_0, D3D11)", 16384),
        gpu("Intel(R) HD Graphics 4000", "ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("Intel(R) HD Graphics 3000", "ANGLE (Intel, Intel(R) HD Graphics 3000 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192),
        gpu("Intel(R) HD Graphics 2500", "ANGLE (Intel, Intel(R) HD Graphics 2500 Direct3D11 vs_5_0 ps_5_0, D3D11)", 8192)
      ],
      google: SWIFTSHADER_PROFILES,
      microsoft: [
        gpu(
          "Microsoft Basic Render Driver",
          "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
          16384
        )
      ]
    },
    mac: {
      apple: [
        gpu("Apple M1", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)", 16384),
        gpu("Apple M1 Pro", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)", 16384),
        gpu("Apple M1 Max", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)", 16384),
        gpu("Apple M1 Ultra", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Ultra, Unspecified Version)", 16384),
        gpu("Apple M2", "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)", 16384),
        gpu("Apple M2 Pro", "ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)", 16384),
        gpu("Apple M2 Max", "ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max, Unspecified Version)", 16384),
        gpu("Apple M2 Ultra", "ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Ultra, Unspecified Version)", 16384),
        gpu("Apple M3", "ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)", 16384),
        gpu("Apple M3 Pro", "ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)", 16384),
        gpu("Apple M3 Max", "ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)", 16384),
        gpu("Apple M4", "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)", 16384),
        gpu("Apple M4 Pro", "ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)", 16384),
        gpu("Apple M4 Max", "ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)", 16384)
      ],
      intel: [
        gpu("Intel(R) Iris(TM) Plus Graphics 640", "ANGLE (Intel, Intel(R) Iris(TM) Plus Graphics 640, OpenGL 4.1)", 16384),
        gpu("Intel(R) Iris(TM) Plus Graphics 655", "ANGLE (Intel, Intel(R) Iris(TM) Plus Graphics 655, OpenGL 4.1)", 16384),
        gpu("Intel(R) Iris(TM) Pro Graphics 580", "ANGLE (Intel, Intel(R) Iris(TM) Pro Graphics 580, OpenGL 4.1)", 16384),
        gpu("Intel(R) HD Graphics 4000", "ANGLE (Intel, Intel(R) HD Graphics 4000, OpenGL 4.1)", 8192),
        gpu("Intel(R) HD Graphics 5000", "ANGLE (Intel, Intel(R) HD Graphics 5000, OpenGL 4.1)", 8192),
        gpu("Intel(R) Iris(TM) Graphics 5100", "ANGLE (Intel, Intel(R) Iris(TM) Graphics 5100, OpenGL 4.1)", 8192)
      ],
      amd: [
        gpu("AMD Radeon Pro 5500M", "ANGLE (AMD, AMD Radeon Pro 5500M, OpenGL 4.1)", 16384),
        gpu("AMD Radeon Pro 5600M", "ANGLE (AMD, AMD Radeon Pro 5600M, OpenGL 4.1)", 16384),
        gpu("AMD Radeon Pro 5700 XT", "ANGLE (AMD, AMD Radeon Pro 5700 XT, OpenGL 4.1)", 16384),
        gpu("AMD Radeon Pro Vega 20", "ANGLE (AMD, AMD Radeon Pro Vega 20, OpenGL 4.1)", 16384),
        gpu("AMD Radeon Pro 450", "ANGLE (AMD, AMD Radeon Pro 450, OpenGL 4.1)", 8192),
        gpu("AMD Radeon Pro 455", "ANGLE (AMD, AMD Radeon Pro 455, OpenGL 4.1)", 8192),
        gpu("AMD Radeon Pro 460", "ANGLE (AMD, AMD Radeon Pro 460, OpenGL 4.1)", 8192)
      ],
      google: SWIFTSHADER_PROFILES
    },
    linux: {
      intel: [
        gpu(
          "Intel(R) UHD Graphics 620",
          "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
          16384
        ),
        gpu(
          "Intel(R) UHD Graphics 630",
          "ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL 4.6)",
          16384
        ),
        gpu(
          "Intel(R) Iris(R) Xe Graphics",
          "ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL 4.6)",
          16384
        ),
        gpu(
          "Intel(R) Graphics",
          "ANGLE (Intel, Mesa Intel(R) Graphics (ADL GT2), OpenGL 4.6)",
          16384
        ),
        gpu(
          "Intel(R) HD Graphics 4000",
          "ANGLE (Intel, Mesa Intel(R) HD Graphics 4000 (IVB GT2), OpenGL 4.6)",
          8192
        ),
        gpu(
          "Intel(R) HD Graphics 530",
          "ANGLE (Intel, Mesa Intel(R) HD Graphics 530 (SKL GT2), OpenGL 4.6)",
          8192
        ),
        gpu(
          "Intel(R) HD Graphics 5500",
          "ANGLE (Intel, Mesa Intel(R) HD Graphics 5500 (BDW GT2), OpenGL 4.6)",
          8192
        )
      ],
      amd: [
        gpu(
          "AMD Radeon RX 6600",
          "ANGLE (AMD, Mesa AMD Radeon RX 6600 (radeonsi, navi23, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          16384
        ),
        gpu(
          "AMD Radeon RX 6700 XT",
          "ANGLE (AMD, Mesa AMD Radeon RX 6700 XT (radeonsi, navi22, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          16384
        ),
        gpu(
          "AMD Radeon RX 6800 XT",
          "ANGLE (AMD, Mesa AMD Radeon RX 6800 XT (radeonsi, navi21, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          16384
        ),
        gpu(
          "AMD Radeon RX 5700 XT",
          "ANGLE (AMD, Mesa AMD Radeon RX 5700 XT (radeonsi, navi10, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          16384
        ),
        gpu(
          "AMD Radeon RX 580",
          "ANGLE (AMD, Mesa AMD Radeon RX 580 (radeonsi, polaris10, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          16384
        ),
        gpu(
          "AMD Radeon R7 360",
          "ANGLE (AMD, Mesa AMD Radeon R7 360 (radeonsi, bonaire, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          8192
        ),
        gpu(
          "AMD Radeon HD 7750",
          "ANGLE (AMD, Mesa AMD Radeon HD 7750 (radeonsi, verde, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          8192
        ),
        gpu(
          "AMD Radeon R9 270",
          "ANGLE (AMD, Mesa AMD Radeon R9 270 (radeonsi, pitcairn, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)",
          8192
        )
      ],
      nvidia: [
        gpu(
          "NVIDIA GeForce RTX 3060",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (nvidia-0x2504), OpenGL 4.6)",
          16384
        ),
        gpu(
          "NVIDIA GeForce RTX 3070",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (nvidia-0x2484), OpenGL 4.6)",
          16384
        ),
        gpu(
          "NVIDIA GeForce RTX 3080",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (nvidia-0x2206), OpenGL 4.6)",
          16384
        ),
        gpu(
          "NVIDIA GeForce RTX 2060",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (nvidia-0x1f08), OpenGL 4.6)",
          16384
        ),
        gpu(
          "NVIDIA GeForce GTX 1660 SUPER",
          "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER (nvidia-0x21c4), OpenGL 4.6)",
          16384
        ),
        gpu(
          "NVIDIA GeForce GTX 1050 Ti",
          "ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti (nvidia-0x1c82), OpenGL 4.6)",
          8192
        ),
        gpu(
          "NVIDIA GeForce GTX 960",
          "ANGLE (NVIDIA, NVIDIA GeForce GTX 960 (nvidia-0x1401), OpenGL 4.6)",
          8192
        ),
        gpu(
          "NVIDIA GeForce GTX 750 Ti",
          "ANGLE (NVIDIA, NVIDIA GeForce GTX 750 Ti (nvidia-0x1380), OpenGL 4.6)",
          8192
        ),
        gpu(
          "NVIDIA GeForce RTX 4090",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 (nvidia-0x2684), OpenGL 4.6)",
          32768
        ),
        gpu(
          "NVIDIA GeForce RTX 3090",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 (nvidia-0x2204), OpenGL 4.6)",
          32768
        ),
        gpu(
          "NVIDIA GeForce RTX 3060",
          "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (nvidia-0x2504), OpenGL 4.6)",
          32768
        )
      ],
      google: SWIFTSHADER_PROFILES
    }
  };
  function detectBrand(vendor, renderer) {
    const text = (vendor + " " + renderer).toLowerCase();
    if (/swiftshader|llvmpipe|softpipe/.test(text)) return "google";
    if (/google inc\.\s*\(google(?: inc\.?)?\)/.test(text)) return "google";
    if (/^\s*google\s*$/.test(String(vendor || "").toLowerCase())) return "google";
    if (/^\s*apple\s*$/.test(String(vendor || "").toLowerCase())) return "apple";
    if (/nvidia/.test(text)) return "nvidia";
    if (/advanced micro devices|\bamd\b|radeon|\bati\b/.test(text)) return "amd";
    if (/\bintel\b/.test(text)) return "intel";
    if (/\bapple\b/.test(text)) return "apple";
    if (/\bmicrosoft\b|basic render driver|\bwarp\b/.test(text)) return "microsoft";
    return "unknown";
  }
  function makeVendor(nativeVendor, brand) {
    const label = VENDOR_LABEL[brand];
    if (!label) return nativeVendor;
    const nativeText = String(nativeVendor || "");
    const parenthetical = /\(([^()]*)\)\s*$/.exec(nativeText);
    const brandText = parenthetical ? parenthetical[1] : nativeText;
    if (brandText.toLowerCase().indexOf(label.toLowerCase()) !== -1) {
      return nativeVendor;
    }
    const angle = /^(\s*[^(]+?)\s*\([^()]*\)\s*$/.exec(nativeVendor || "");
    if (angle && /google/i.test(angle[1])) {
      return angle[1].trim() + " (" + label + ")";
    }
    const plain = VENDOR_PLAIN[brand];
    return plain || nativeVendor;
  }
  function normalizeModel(value) {
    let text = String(value || "").trim();
    const angle = /^ANGLE\s*\(\s*[^,]+,\s*([\s\S]+?)\s*,\s*[^,]+\)\s*$/i.exec(text);
    if (angle) text = angle[1];
    text = text.replace(/^ANGLE\s+Metal\s+Renderer:\s*/i, "");
    text = text.replace(/\s+Direct3D(?:8|9|10|11|12)\b[\s\S]*$/i, "");
    text = text.replace(/\s*\((?:radeonsi|nvidia-0x[0-9a-f]+)[^)]*\)\s*$/i, "");
    text = text.replace(
      /\s*\((?:KBL|CFL|SKL|IVB|TGL|ADL|RKL|JSL|EHL|HSW|BDW|ICL|DG1|MTL|ARL)\s+GT\d\)\s*$/i,
      ""
    );
    text = text.replace(/^Mesa\s+/i, "");
    const swiftshader = /SwiftShader Device \(([^)]+)\)/i.exec(text);
    if (swiftshader) text = "SwiftShader Device " + swiftshader[1];
    return text.replace(/\s+/g, " ").trim().toLowerCase();
  }
  function selectIndex(key, label, count) {
    if (count <= 0) return -1;
    const digest = hmacSha256(key, label);
    return readUint32BE(digest, 0) % count;
  }
  var probeFactories = /* @__PURE__ */ new WeakMap();
  var probedRealms = /* @__PURE__ */ new WeakMap();
  var state2 = null;
  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function configureGpuState(options2) {
    const seed = options2 && options2.seed instanceof Uint8Array ? options2.seed : new Uint8Array(0);
    const platform = options2 && (options2.platform === "win" || options2.platform === "mac" || options2.platform === "linux") ? options2.platform : "linux";
    const key = hmacSha256(seed, "fp-guard/gpu/selection-v1");
    if (state2 && state2.platform === platform && sameBytes(state2.key, key)) return;
    state2 = { key, platform, resolved: false, profile: null };
  }
  function gpuProfileFor(native) {
    const current = state2;
    if (!current) return null;
    if (current.resolved) return current.profile;
    if (!native || !Number.isFinite(native.maxTexture) || native.maxTexture <= 0) return null;
    const text = [native.vendor, native.renderer, native.model || ""].join(" ");
    const brand = detectBrand(native.vendor, text);
    if (brand === "unknown") return null;
    const models = (GPU_LIBRARY[current.platform] || {})[brand];
    if (!models || !models.length) return null;
    const nativeModel = normalizeModel(native.model || native.renderer);
    const candidates = models.filter((entry) => entry.maxTexture === native.maxTexture && (!native.renderer || entry.renderer !== native.renderer) && normalizeModel(entry.model) !== nativeModel);
    if (!candidates.length) return null;
    const label = "gpu|" + current.platform + "|" + brand + "|" + native.maxTexture;
    const index = selectIndex(current.key, label, candidates.length);
    if (index < 0) return null;
    const selected = candidates[index];
    let vendor;
    if (native.source === "webgpu" || !/[()]/.test(String(native.vendor || ""))) {
      vendor = "Google Inc. (" + VENDOR_LABEL[brand] + ")";
    } else {
      vendor = makeVendor(native.vendor, brand);
    }
    const profile = {
      brand,
      vendor,
      renderer: selected.renderer,
      model: selected.model,
      maxTexture: selected.maxTexture,
      webgpu: webgpuIdentity(selected, brand)
    };
    current.profile = profile;
    current.resolved = true;
    return profile;
  }
  function currentGpuProfile() {
    return state2 && state2.resolved ? state2.profile : null;
  }
  function architectureOf(model, brand) {
    const name = model.toLowerCase();
    if (brand === "nvidia") {
      if (/rtx 40/.test(name)) return "ada";
      if (/rtx 30/.test(name)) return "ampere";
      if (/rtx 20|gtx 16/.test(name)) return "turing";
      if (/gtx 10/.test(name)) return "pascal";
      if (/gtx 9/.test(name)) return "maxwell";
      if (/gtx 7/.test(name)) return "kepler";
    } else if (brand === "amd") {
      if (/rx 7|7\d{3}/.test(name)) return "rdna-3";
      if (/rx 6/.test(name)) return "rdna-2";
      if (/rx 5/.test(name)) return "rdna";
      if (/rx 4|rx 580/.test(name)) return "gcn-4";
      if (/hd 7|hd 7750|r7 360|r9 270/.test(name)) return "gcn-1";
      if (/radeon pro/.test(name)) return "gcn-4";
    } else if (brand === "intel") {
      if (/arc/.test(name)) return "xe-hpg";
      if (/iris.*xe|\(tm\) graphics|adl/.test(name)) return "gen-12lp";
      if (/uhd|hd graphics 5/.test(name)) return "gen-9";
      if (/hd graphics 4000|5000/.test(name)) return "gen-7";
      if (/hd graphics 3000|2500/.test(name)) return "gen-6";
    } else if (brand === "apple") {
      const match = /m([1-4])/.exec(name);
      if (match) return "apple-m" + match[1];
    } else if (brand === "google") {
      return "swiftshader";
    }
    return "";
  }
  function deviceOf(renderer) {
    const match = /(0x[0-9a-f]{4,8})/i.exec(renderer);
    return match ? match[1].toLowerCase() : "";
  }
  function webgpuIdentity(entry, brand) {
    const vendorMap = {
      nvidia: "nvidia",
      amd: "amd",
      intel: "intel",
      apple: "apple",
      google: "google",
      microsoft: "microsoft",
      unknown: ""
    };
    return {
      vendor: vendorMap[brand],
      architecture: architectureOf(entry.model, brand),
      device: deviceOf(entry.renderer),
      description: entry.model
    };
  }
  function prepareGpuProbe(G) {
    if (!G || probeFactories.has(G)) return;
    try {
      const proto = G.WebGL2RenderingContext && G.WebGL2RenderingContext.prototype || G.WebGLRenderingContext && G.WebGLRenderingContext.prototype;
      if (!proto || typeof proto.getParameter !== "function" || typeof proto.getExtension !== "function") return;
      probeFactories.set(G, {
        create: G.document && typeof G.document.createElement === "function" ? G.document.createElement.bind(G.document) : void 0,
        Offscreen: G.OffscreenCanvas,
        getParameter: proto.getParameter,
        getExtension: proto.getExtension
      });
    } catch (e) {
    }
  }
  function probeNativeGpu(G) {
    if (probedRealms.has(G)) return probedRealms.get(G) || null;
    let result = null;
    try {
      const factory = probeFactories.get(G);
      if (factory) {
        let canvas = null;
        try {
          if (factory.Offscreen) canvas = new factory.Offscreen(1, 1);
          else if (factory.create) canvas = factory.create("canvas");
        } catch (e) {
        }
        if (canvas) {
          canvas.width = 1;
          canvas.height = 1;
          let gl = null;
          try {
            gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
          } catch (e) {
          }
          if (gl) {
            try {
              const ext = Reflect.apply(factory.getExtension, gl, ["WEBGL_debug_renderer_info"]);
              if (ext) {
                const vendor = Reflect.apply(factory.getParameter, gl, [37445]);
                const renderer = Reflect.apply(factory.getParameter, gl, [37446]);
                const maxTexture = Reflect.apply(factory.getParameter, gl, [3379]);
                if (typeof vendor === "string" && vendor && typeof renderer === "string" && renderer && typeof maxTexture === "number" && maxTexture > 0) {
                  result = { vendor, renderer, maxTexture, source: "webgl" };
                }
              }
            } catch (e) {
            }
            try {
              const lose = Reflect.apply(factory.getExtension, gl, ["WEBGL_lose_context"]);
              if (lose) lose.loseContext();
            } catch (e) {
            }
          }
        }
      }
    } catch (e) {
    }
    probedRealms.set(G, result);
    return result;
  }
  function gpuInfoFromWebGPU(adapterInfo, limits) {
    try {
      const vendor = String(adapterInfo && adapterInfo.vendor || "");
      const description = String(adapterInfo && adapterInfo.description || "");
      const architecture = String(adapterInfo && adapterInfo.architecture || "");
      const device = String(adapterInfo && adapterInfo.device || "");
      const renderer = [description, architecture, device].filter(Boolean).join(" ");
      if (!vendor && !renderer) return null;
      let maxTexture = Number(limits && limits.maxTextureDimension2D);
      if (!Number.isFinite(maxTexture) || maxTexture <= 0) maxTexture = 16384;
      if (maxTexture > 16384) maxTexture = 32768;
      else if (maxTexture > 8192 && maxTexture < 16384) maxTexture = 8192;
      else if (maxTexture <= 8192) maxTexture = 8192;
      return { vendor, renderer, model: renderer, maxTexture, source: "webgpu" };
    } catch (e) {
      return null;
    }
  }

  // src/locale.ts
  var installedRealms5 = /* @__PURE__ */ new WeakSet();
  function installLocaleProtection(realm, profile) {
    if (!realm || installedRealms5.has(realm)) return;
    if (!profile || typeof profile !== "object") return;
    const timeZone = typeof profile.timeZone === "string" && profile.timeZone ? profile.timeZone : "";
    const languages = Array.isArray(profile.languages) ? profile.languages.filter((value) => typeof value === "string" && value.length > 0) : [];
    if (!timeZone && languages.length === 0) return;
    const next = {};
    if (timeZone) next.timeZone = timeZone;
    if (languages.length > 0) next.languages = languages;
    try {
      applyLocale(realm, next);
      installedRealms5.add(realm);
    } catch (e) {
    }
  }
  function applyLocale(G, profile) {
    const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MONTH_NAMES = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec"
    ];
    const NativeDate = G.Date;
    const NativeIntl = G.Intl;
    if (typeof NativeDate !== "function" || !NativeIntl) return;
    const NativeDTF = NativeIntl.DateTimeFormat;
    if (typeof NativeDTF !== "function") return;
    const source = profile && typeof profile === "object" ? profile : {};
    const requestedTimeZone = typeof source.timeZone === "string" ? source.timeZone : "";
    let timeZone = "";
    if (requestedTimeZone) {
      try {
        new NativeDTF("en-US", { timeZone: requestedTimeZone }).format(0);
        timeZone = requestedTimeZone;
      } catch (e) {
      }
    }
    const languages = Array.isArray(source.languages) ? source.languages.filter((value) => typeof value === "string" && value.length > 0) : [];
    const spoofTimeZone = !!timeZone;
    const spoofLanguage = languages.length > 0;
    if (!spoofTimeZone && !spoofLanguage) return;
    const defaultLocale = languages[0] || "en-US";
    let partsFormatter = null;
    let nameFormatter = null;
    if (spoofTimeZone) {
      partsFormatter = new NativeDTF("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
      nameFormatter = new NativeDTF(spoofLanguage ? defaultLocale : void 0, {
        timeZone,
        timeZoneName: "long"
      });
    }
    let cachedMs = NaN;
    let cachedParts = null;
    function partsOf(ms) {
      if (!Number.isFinite(ms)) return null;
      if (ms === cachedMs && cachedParts) return cachedParts;
      const values = {};
      const date = new NativeDate(ms);
      for (const part of partsFormatter.formatToParts(date)) {
        if (part.type !== "literal") values[part.type] = part.value;
      }
      const hour = Number(values.hour) % 24;
      const parts = {
        year: Number(values.year),
        month: Number(values.month),
        day: Number(values.day),
        hour,
        minute: Number(values.minute),
        second: Number(values.second),
        ms: (ms % 1e3 + 1e3) % 1e3
      };
      if (!Number.isFinite(parts.year) || !Number.isFinite(parts.month) || !Number.isFinite(parts.day) || !Number.isFinite(parts.hour)) {
        return null;
      }
      cachedMs = ms;
      cachedParts = parts;
      return parts;
    }
    function offsetMs(ms) {
      const whole = Math.floor(ms / 1e3) * 1e3;
      const parts = partsOf(whole);
      if (!parts) return 0;
      return NativeDate.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second
      ) - whole;
    }
    function localToUtcMs(parts) {
      const guess = NativeDate.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second,
        parts.ms
      );
      if (!Number.isFinite(guess)) return NaN;
      const offsets = [];
      for (const probe of [guess - 864e5, guess, guess + 864e5]) {
        const offset = offsetMs(probe);
        if (!offsets.includes(offset)) offsets.push(offset);
      }
      const valid = [];
      const fallback = [];
      for (const offset of offsets) {
        const stamp = guess - offset;
        fallback.push(stamp);
        if (offsetMs(stamp) === offset) valid.push(stamp);
      }
      if (valid.length > 0) return Math.min(...valid);
      return Math.max(...fallback);
    }
    function parseLocalString(value) {
      const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
      if (!match) return null;
      const ms = match[7] ? Number(match[7].padEnd(3, "0")) : 0;
      return localToUtcMs({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
        second: Number(match[6] || 0),
        ms
      });
    }
    function offsetString(offset) {
      const minutes = Math.round(offset / 6e4);
      const sign = minutes >= 0 ? "+" : "-";
      const abs = Math.abs(minutes);
      return "GMT" + sign + String(Math.floor(abs / 60)).padStart(2, "0") + String(abs % 60).padStart(2, "0");
    }
    function longTimeZoneName(ms) {
      try {
        const parts = nameFormatter.formatToParts(new NativeDate(ms));
        const found = parts.find((part) => part.type === "timeZoneName");
        return found ? found.value : "";
      } catch (e) {
        return "";
      }
    }
    function dateString(ms) {
      const p = partsOf(ms);
      if (!p) return "Invalid Date";
      return DAY_NAMES[weekday(p)] + " " + MONTH_NAMES[p.month - 1] + " " + String(p.day).padStart(2, "0") + " " + String(p.year).padStart(4, "0");
    }
    function timeString(ms) {
      const p = partsOf(ms);
      if (!p) return "Invalid Date";
      return String(p.hour).padStart(2, "0") + ":" + String(p.minute).padStart(2, "0") + ":" + String(p.second).padStart(2, "0") + " " + offsetString(offsetMs(ms)) + " (" + longTimeZoneName(ms) + ")";
    }
    function fullDateString(ms) {
      const p = partsOf(ms);
      if (!p) return "Invalid Date";
      return dateString(ms) + " " + timeString(ms);
    }
    function weekday(parts) {
      return new NativeDate(NativeDate.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    }
    function currentParts(ms) {
      if (Number.isFinite(ms)) {
        const p = partsOf(ms);
        if (p) return { ...p };
      }
      return { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, ms: 0 };
    }
    const proto = NativeDate.prototype;
    const nativeGetTime = proto.getTime;
    const nativeSetTime = proto.setTime;
    function timeOf(receiver) {
      return Reflect.apply(nativeGetTime, receiver, []);
    }
    function setLocal(receiver, parts) {
      const ms = localToUtcMs(parts);
      Reflect.apply(nativeSetTime, receiver, [ms]);
      return ms;
    }
    function toNumber(value) {
      return value === void 0 ? NaN : Number(value);
    }
    function replaceMethod2(owner, name, fn) {
      try {
        const desc = Object.getOwnPropertyDescriptor(owner, name);
        if (desc && desc.configurable === false) return;
        const original = desc && typeof desc.value === "function" ? desc.value : null;
        if (!original) return;
        const wrapped = new Proxy(original, {
          apply(_target, thisArg, args) {
            return Reflect.apply(fn, thisArg, args);
          }
        });
        Object.defineProperty(owner, name, {
          configurable: true,
          writable: desc ? desc.writable !== false : true,
          enumerable: desc ? desc.enumerable : false,
          value: wrapped
        });
      } catch (e) {
      }
    }
    function replaceGetter(owner, name, fn) {
      try {
        const desc = Object.getOwnPropertyDescriptor(owner, name);
        if (desc && desc.configurable === false) return;
        const original = desc && typeof desc.get === "function" ? desc.get : null;
        if (!original) return;
        const wrapped = new Proxy(original, {
          apply(target, thisArg, args) {
            Reflect.apply(target, thisArg, args);
            return Reflect.apply(fn, thisArg, args);
          }
        });
        Object.defineProperty(owner, name, {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get: wrapped
        });
      } catch (e) {
      }
    }
    if (spoofTimeZone) {
      let buildDate = function(args) {
        if (args.length === 0) return new NativeDate();
        if (args.length === 1) {
          const value = args[0];
          if (typeof value === "string") {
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
          year: values[0],
          month: values[1] + 1,
          day: values[2],
          hour: values[3],
          minute: values[4],
          second: values[5],
          ms: values[6]
        }));
      };
      const getters = {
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
        replaceMethod2(proto, name, function() {
          const ms = timeOf(this);
          const p = partsOf(ms);
          return p ? reader(p, ms) : NaN;
        });
      }
      replaceMethod2(proto, "getYear", function() {
        const ms = timeOf(this);
        const p = partsOf(ms);
        return p ? p.year - 1900 : NaN;
      });
      replaceMethod2(proto, "getTimezoneOffset", function() {
        const ms = timeOf(this);
        if (!Number.isFinite(ms)) return NaN;
        return -Math.round(offsetMs(ms) / 6e4);
      });
      replaceMethod2(proto, "setFullYear", function(year, month, day) {
        const p = currentParts(timeOf(this));
        p.year = toNumber(year);
        if (month !== void 0) p.month = toNumber(month) + 1;
        if (day !== void 0) p.day = toNumber(day);
        if (!Number.isFinite(p.year) || !Number.isFinite(p.month) || !Number.isFinite(p.day)) {
          Reflect.apply(nativeSetTime, this, [NaN]);
          return NaN;
        }
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setYear", function(year) {
        let value = Number(year);
        if (Number.isFinite(value)) {
          if (0 <= value && value <= 99) value += 1900;
          else if (1900 <= value && value <= 1999) value -= 1900;
        }
        return proto.setFullYear.call(this, value);
      });
      replaceMethod2(proto, "setMonth", function(month, day) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.month = toNumber(month) + 1;
        if (day !== void 0) p.day = toNumber(day);
        if (!Number.isFinite(p.month) || !Number.isFinite(p.day)) return Reflect.apply(nativeSetTime, this, [NaN]);
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setDate", function(day) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.day = toNumber(day);
        if (!Number.isFinite(p.day)) return Reflect.apply(nativeSetTime, this, [NaN]);
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setHours", function(hour, minute, second, ms) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.hour = toNumber(hour);
        if (minute !== void 0) p.minute = toNumber(minute);
        if (second !== void 0) p.second = toNumber(second);
        if (ms !== void 0) p.ms = toNumber(ms);
        if (![p.hour, p.minute, p.second, p.ms].every(Number.isFinite)) {
          return Reflect.apply(nativeSetTime, this, [NaN]);
        }
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setMinutes", function(minute, second, ms) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.minute = toNumber(minute);
        if (second !== void 0) p.second = toNumber(second);
        if (ms !== void 0) p.ms = toNumber(ms);
        if (![p.minute, p.second, p.ms].every(Number.isFinite)) {
          return Reflect.apply(nativeSetTime, this, [NaN]);
        }
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setSeconds", function(second, ms) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.second = toNumber(second);
        if (ms !== void 0) p.ms = toNumber(ms);
        if (![p.second, p.ms].every(Number.isFinite)) return Reflect.apply(nativeSetTime, this, [NaN]);
        return setLocal(this, p);
      });
      replaceMethod2(proto, "setMilliseconds", function(ms) {
        if (!Number.isFinite(timeOf(this))) return Reflect.apply(nativeSetTime, this, [NaN]);
        const p = currentParts(timeOf(this));
        p.ms = toNumber(ms);
        if (!Number.isFinite(p.ms)) return Reflect.apply(nativeSetTime, this, [NaN]);
        return setLocal(this, p);
      });
      replaceMethod2(proto, "toString", function() {
        return fullDateString(timeOf(this));
      });
      replaceMethod2(proto, "toDateString", function() {
        return dateString(timeOf(this));
      });
      replaceMethod2(proto, "toTimeString", function() {
        return timeString(timeOf(this));
      });
      const nativeParse = NativeDate.parse;
      replaceMethod2(NativeDate, "parse", function(value) {
        const text = String(value);
        const local = parseLocalString(text);
        return local === null ? Reflect.apply(nativeParse, NativeDate, [text]) : local;
      });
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
        Object.defineProperty(NativeDate.prototype, "constructor", {
          configurable: true,
          writable: true,
          value: DateProxy
        });
      } catch (e) {
      }
      try {
        Object.defineProperty(G, "Date", {
          configurable: true,
          writable: true,
          value: DateProxy
        });
      } catch (e) {
      }
    }
    if (spoofTimeZone || spoofLanguage) {
      let localeArgs = function(args, kind) {
        const next = Array.prototype.slice.call(args);
        if (spoofLanguage && next[0] === void 0) next[0] = defaultLocale;
        const options2 = next[1];
        if (options2 === void 0) {
          if (spoofTimeZone) {
            next[1] = kind === "date" ? { year: "numeric", month: "numeric", day: "numeric", timeZone } : kind === "time" ? { hour: "numeric", minute: "numeric", second: "numeric", timeZone } : {
              year: "numeric",
              month: "numeric",
              day: "numeric",
              hour: "numeric",
              minute: "numeric",
              second: "numeric",
              timeZone
            };
          }
        } else if (spoofTimeZone && options2 !== null) {
          const bag = Object(options2);
          if (bag.timeZone === void 0) next[1] = { ...bag, timeZone };
        }
        return next;
      };
      const nativeToLocaleString = proto.toLocaleString;
      const nativeToLocaleDateString = proto.toLocaleDateString;
      const nativeToLocaleTimeString = proto.toLocaleTimeString;
      replaceMethod2(proto, "toLocaleString", function(...args) {
        return Reflect.apply(nativeToLocaleString, this, localeArgs(args, "datetime"));
      });
      replaceMethod2(proto, "toLocaleDateString", function(...args) {
        return Reflect.apply(nativeToLocaleDateString, this, localeArgs(args, "date"));
      });
      replaceMethod2(proto, "toLocaleTimeString", function(...args) {
        return Reflect.apply(nativeToLocaleTimeString, this, localeArgs(args, "time"));
      });
    }
    if (spoofTimeZone || spoofLanguage) {
      let patchDTFArgs = function(args) {
        const locales = args[0];
        let options2 = args[1];
        if (options2 === void 0 || options2 === null || typeof options2 !== "object") options2 = {};
        else options2 = { ...options2 };
        if (spoofTimeZone && options2.timeZone === void 0) options2.timeZone = timeZone;
        return [
          spoofLanguage && (locales === void 0 || locales === null) ? defaultLocale : locales,
          options2
        ];
      };
      const DTFProxy = new Proxy(NativeDTF, {
        construct(target, args, newTarget) {
          return Reflect.construct(target, patchDTFArgs(args), newTarget === DTFProxy ? target : newTarget);
        },
        apply(target, thisArg, args) {
          return Reflect.apply(target, thisArg, patchDTFArgs(args));
        }
      });
      try {
        Object.defineProperty(NativeIntl, "DateTimeFormat", {
          configurable: true,
          writable: true,
          value: DTFProxy
        });
        Object.defineProperty(NativeDTF.prototype, "constructor", {
          configurable: true,
          writable: true,
          value: DTFProxy
        });
      } catch (e) {
      }
    }
    if (spoofLanguage) {
      let patchProtoMethod = function(owner, name) {
        if (!owner || typeof owner[name] !== "function") return;
        const native = owner[name];
        replaceMethod2(owner, name, function(...args) {
          if (args[0] === void 0 || args[0] === null) args[0] = defaultLocale;
          return Reflect.apply(native, this, args);
        });
      };
      const localeConstructors = [
        "NumberFormat",
        "Collator",
        "PluralRules",
        "RelativeTimeFormat",
        "ListFormat",
        "DisplayNames",
        "Segmenter"
      ];
      for (const name of localeConstructors) {
        const Native = NativeIntl[name];
        if (typeof Native !== "function") continue;
        let Wrapped;
        const argsWithLocale = (args) => {
          const copy = [...args];
          if (copy[0] === void 0 || copy[0] === null) copy[0] = defaultLocale;
          return copy;
        };
        Wrapped = new Proxy(Native, {
          construct(target, args, newTarget) {
            return Reflect.construct(
              target,
              argsWithLocale(args),
              newTarget === Wrapped ? target : newTarget
            );
          },
          apply(target, thisArg, args) {
            return Reflect.apply(target, thisArg, argsWithLocale(args));
          }
        });
        try {
          Object.defineProperty(NativeIntl, name, {
            configurable: true,
            writable: true,
            value: Wrapped
          });
          Object.defineProperty(Native.prototype, "constructor", {
            configurable: true,
            writable: true,
            value: Wrapped
          });
        } catch (e) {
        }
      }
      patchProtoMethod(G.Number && G.Number.prototype, "toLocaleString");
      patchProtoMethod(G.BigInt && G.BigInt.prototype, "toLocaleString");
      patchProtoMethod(G.String && G.String.prototype, "localeCompare");
      const NavigatorCtor = G.Navigator || G.WorkerNavigator;
      const navProto = NavigatorCtor && NavigatorCtor.prototype;
      if (navProto) {
        const frozenLanguages = Object.freeze(languages.slice());
        replaceGetter(navProto, "language", () => languages[0]);
        replaceGetter(navProto, "languages", () => frozenLanguages);
      }
    }
  }

  // src/speech.ts
  var installedRealms6 = /* @__PURE__ */ new WeakSet();
  var WINDOWS_VOICES = {
    en: { lang: "en-US", names: ["Zira", "David", "Mark"] },
    "en-gb": { lang: "en-GB", names: ["Hazel", "George"] },
    ja: { lang: "ja-JP", names: ["Haruka", "Ayumi", "Ichiro", "Sayaka"] },
    "zh-cn": { lang: "zh-CN", names: ["Huihui", "Yaoyao", "Kangkang"] },
    "zh-tw": { lang: "zh-TW", names: ["Hanhan", "Yating", "Zhiwei"] },
    "zh-hk": { lang: "zh-HK", names: ["Tracy", "Danny"] },
    zh: { lang: "zh-CN", names: ["Huihui", "Yaoyao", "Kangkang"] },
    ko: { lang: "ko-KR", names: ["Heami"] },
    de: { lang: "de-DE", names: ["Hedda", "Katja", "Stefan"] },
    fr: { lang: "fr-FR", names: ["Hortense", "Julie", "Paul"] },
    "fr-ca": { lang: "fr-CA", names: ["Nathalie"] },
    es: { lang: "es-ES", names: ["Helena", "Laura", "Pablo"] },
    it: { lang: "it-IT", names: ["Elsa", "Cosimo"] },
    pt: { lang: "pt-BR", names: ["Maria", "Daniel"] },
    "pt-pt": { lang: "pt-PT", names: ["Maria", "Daniel"] },
    ru: { lang: "ru-RU", names: ["Irina", "Pavel"] },
    ar: { lang: "ar-SA", names: ["Hoda", "Naayf"] },
    hi: { lang: "hi-IN", names: ["Hemant", "Kalpana"] },
    nl: { lang: "nl-NL", names: ["Frank", "Lotte"] },
    pl: { lang: "pl-PL", names: ["Paulina", "Marek"] },
    tr: { lang: "tr-TR", names: ["Tolga"] },
    sv: { lang: "sv-SE", names: ["Hedvig"] },
    da: { lang: "da-DK", names: ["Helle"] },
    nb: { lang: "nb-NO", names: ["Hulda"] },
    no: { lang: "nb-NO", names: ["Hulda"] },
    fi: { lang: "fi-FI", names: ["Heidi"] },
    cs: { lang: "cs-CZ", names: ["Vlasta"] },
    el: { lang: "el-GR", names: ["Stefanos"] },
    he: { lang: "he-IL", names: ["Asaf"] },
    hu: { lang: "hu-HU", names: ["Szabolcs"] },
    id: { lang: "id-ID", names: ["Andika"] },
    th: { lang: "th-TH", names: ["Pattara"] },
    vi: { lang: "vi-VN", names: ["An"] },
    uk: { lang: "uk-UA", names: ["Polina"] },
    ro: { lang: "ro-RO", names: ["Andrei"] },
    bg: { lang: "bg-BG", names: ["Ivan"] },
    ca: { lang: "ca-ES", names: ["Herena"] },
    fa: { lang: "fa-IR", names: ["Dilara"] },
    ms: { lang: "ms-MY", names: ["Yasmin"] },
    sk: { lang: "sk-SK", names: ["Filip"] },
    sl: { lang: "sl-SI", names: ["Lado"] },
    hr: { lang: "hr-HR", names: ["Matej"] },
    sr: { lang: "sr-RS", names: ["Nikola"] },
    lt: { lang: "lt-LT", names: ["Ona"] },
    lv: { lang: "lv-LV", names: ["Liene"] },
    et: { lang: "et-EE", names: ["Kale"] },
    is: { lang: "is-IS", names: ["Gudrun"] }
  };
  var MACOS_VOICES = {
    en: { lang: "en-US", names: ["Samantha", "Alex", "Ava"] },
    "en-gb": { lang: "en-GB", names: ["Daniel", "Kate"] },
    "en-au": { lang: "en-AU", names: ["Karen", "Lee"] },
    "en-ie": { lang: "en-IE", names: ["Moira"] },
    "en-in": { lang: "en-IN", names: ["Veena", "Rishi"] },
    "en-za": { lang: "en-ZA", names: ["Tessa"] },
    ja: { lang: "ja-JP", names: ["Kyoko", "Otoya"] },
    "zh-cn": { lang: "zh-CN", names: ["Ting-Ting"] },
    "zh-tw": { lang: "zh-TW", names: ["Mei-Jia"] },
    "zh-hk": { lang: "zh-HK", names: ["Sin-ji"] },
    zh: { lang: "zh-CN", names: ["Ting-Ting"] },
    ko: { lang: "ko-KR", names: ["Yuna"] },
    de: { lang: "de-DE", names: ["Anna", "Markus"] },
    fr: { lang: "fr-FR", names: ["Thomas", "Amelie"] },
    "fr-ca": { lang: "fr-CA", names: ["Amelie"] },
    es: { lang: "es-ES", names: ["Monica", "Jorge"] },
    "es-mx": { lang: "es-MX", names: ["Paulina"] },
    it: { lang: "it-IT", names: ["Alice", "Luca"] },
    pt: { lang: "pt-BR", names: ["Luciana", "Felipe"] },
    "pt-pt": { lang: "pt-PT", names: ["Joana"] },
    ru: { lang: "ru-RU", names: ["Milena", "Yuri"] },
    ar: { lang: "ar-SA", names: ["Majed"] },
    hi: { lang: "hi-IN", names: ["Lekha"] },
    nl: { lang: "nl-NL", names: ["Xander"] },
    pl: { lang: "pl-PL", names: ["Zosia"] },
    tr: { lang: "tr-TR", names: ["Yelda"] },
    sv: { lang: "sv-SE", names: ["Alva"] },
    da: { lang: "da-DK", names: ["Sara"] },
    nb: { lang: "nb-NO", names: ["Nora"] },
    no: { lang: "nb-NO", names: ["Nora"] },
    fi: { lang: "fi-FI", names: ["Satu"] },
    cs: { lang: "cs-CZ", names: ["Iveta"] },
    el: { lang: "el-GR", names: ["Melina"] },
    he: { lang: "he-IL", names: ["Carmit"] },
    hu: { lang: "hu-HU", names: ["Mariska"] },
    id: { lang: "id-ID", names: ["Damayanti"] },
    th: { lang: "th-TH", names: ["Kanya"] },
    vi: { lang: "vi-VN", names: ["Linh"] },
    uk: { lang: "uk-UA", names: ["Lesya"] },
    ro: { lang: "ro-RO", names: ["Ioana"] },
    bg: { lang: "bg-BG", names: ["Daria"] },
    ca: { lang: "ca-ES", names: ["Montse"] },
    sk: { lang: "sk-SK", names: ["Laura"] },
    hr: { lang: "hr-HR", names: ["Lana"] }
  };
  var GOOGLE_VOICES = {
    "en-us": [{ name: "Google US English", lang: "en-US" }],
    "en-gb": [
      { name: "Google UK English Female", lang: "en-GB" },
      { name: "Google UK English Male", lang: "en-GB" }
    ],
    "en-au": [{ name: "Google Australian English", lang: "en-AU" }],
    "en-in": [{ name: "Google Indian English", lang: "en-IN" }],
    en: [{ name: "Google US English", lang: "en-US" }],
    ja: [{ name: "Google \u65E5\u672C\u8A9E", lang: "ja-JP" }],
    "zh-cn": [{ name: "Google \u4E2D\u6587\uFF08\u666E\u901A\u8BDD\uFF09", lang: "zh-CN" }],
    "zh-tw": [{ name: "Google \u4E2D\u6587\uFF08\u7E41\u9AD4\uFF09", lang: "zh-TW" }],
    "zh-hk": [{ name: "Google \u7CB5\u8A9E\uFF08\u9999\u6E2F\uFF09", lang: "zh-HK" }],
    zh: [{ name: "Google \u4E2D\u6587\uFF08\u666E\u901A\u8BDD\uFF09", lang: "zh-CN" }],
    ko: [{ name: "Google \uD55C\uAD6D\uC758", lang: "ko-KR" }],
    de: [{ name: "Google Deutsch", lang: "de-DE" }],
    fr: [{ name: "Google fran\xE7ais", lang: "fr-FR" }],
    "es-es": [{ name: "Google espa\xF1ol", lang: "es-ES" }],
    "es-us": [{ name: "Google espa\xF1ol de Estados Unidos", lang: "es-US" }],
    es: [{ name: "Google espa\xF1ol", lang: "es-ES" }],
    it: [{ name: "Google italiano", lang: "it-IT" }],
    "pt-br": [{ name: "Google portugu\xEAs do Brasil", lang: "pt-BR" }],
    pt: [{ name: "Google portugu\xEAs do Brasil", lang: "pt-BR" }],
    ru: [{ name: "Google \u0440\u0443\u0441\u0441\u043A\u0438\u0439", lang: "ru-RU" }],
    ar: [{ name: "Google \u0627\u0644\u0639\u0631\u0628\u064A\u0629", lang: "ar-SA" }],
    hi: [{ name: "Google \u0939\u093F\u0928\u094D\u0926\u0940", lang: "hi-IN" }],
    nl: [{ name: "Google Nederlands", lang: "nl-NL" }],
    pl: [{ name: "Google polski", lang: "pl-PL" }],
    tr: [{ name: "Google T\xFCrk\xE7e", lang: "tr-TR" }],
    sv: [{ name: "Google svenska", lang: "sv-SE" }],
    da: [{ name: "Google dansk", lang: "da-DK" }],
    nb: [{ name: "Google norsk", lang: "nb-NO" }],
    no: [{ name: "Google norsk", lang: "nb-NO" }],
    fi: [{ name: "Google suomi", lang: "fi-FI" }],
    cs: [{ name: "Google \u010De\u0161tina", lang: "cs-CZ" }],
    el: [{ name: "Google \u0395\u03BB\u03BB\u03B7\u03BD\u03B9\u03BA\u03AC", lang: "el-GR" }],
    he: [{ name: "Google \u05E2\u05D1\u05E8\u05D9\u05EA", lang: "he-IL" }],
    hu: [{ name: "Google magyar", lang: "hu-HU" }],
    id: [{ name: "Google Bahasa Indonesia", lang: "id-ID" }],
    th: [{ name: "Google \u0E44\u0E17\u0E22", lang: "th-TH" }],
    vi: [{ name: "Google Ti\u1EBFng Vi\u1EC7t", lang: "vi-VN" }],
    uk: [{ name: "Google \u0443\u043A\u0440\u0430\u0457\u043D\u0441\u044C\u043A\u0430", lang: "uk-UA" }],
    ro: [{ name: "Google rom\xE2n\u0103", lang: "ro-RO" }],
    bg: [{ name: "Google \u0431\u044A\u043B\u0433\u0430\u0440\u0441\u043A\u0438", lang: "bg-BG" }],
    ca: [{ name: "Google catal\xE0", lang: "ca-ES" }]
  };
  var WINDOWS_LABELS = {
    "zh-cn": "Chinese (Simplified)",
    "zh-tw": "Chinese (Traditional)",
    "zh-hk": "Chinese (Traditional, Hong Kong S.A.R.)"
  };
  function normalizeLocales(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of value) {
      if (typeof item !== "string") continue;
      const text = item.trim();
      if (!text || text.length > 24) continue;
      let canonical = text;
      try {
        if (typeof Intl !== "undefined" && typeof Intl.getCanonicalLocales === "function") {
          const list = Intl.getCanonicalLocales(text);
          canonical = list && list[0] ? list[0] : "";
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
  function splitLocale(locale) {
    const parts = locale.replace(/_/g, "-").split("-").filter(Boolean);
    const base = (parts[0] || "en").toLowerCase();
    let region = "";
    for (let i = 1; i < parts.length; i++) {
      if (/^[A-Za-z]{2}$/.test(parts[i]) || /^\d{3}$/.test(parts[i])) {
        region = parts[i].toUpperCase();
      }
    }
    return { base, key: region ? base + "-" + region.toLowerCase() : base, region };
  }
  function displayName(locales, type, code) {
    try {
      const names = new Intl.DisplayNames(locales, { type });
      const value = names.of(code);
      return typeof value === "string" ? value : "";
    } catch (e) {
      return "";
    }
  }
  function windowsLabel(language) {
    const { base, key, region } = splitLocale(language);
    if (Object.prototype.hasOwnProperty.call(WINDOWS_LABELS, key)) return WINDOWS_LABELS[key];
    const name = displayName(["en"], "language", base) || base;
    const place = region ? displayName(["en"], "region", region) || region : "";
    return place ? name + " (" + place + ")" : name;
  }
  function endonym(locale, base) {
    const name = displayName([locale], "language", base);
    return name && name !== base ? name : base;
  }
  function tableVoices(table, key, base) {
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
    if (Object.prototype.hasOwnProperty.call(table, base)) return table[base];
    return null;
  }
  function googleVoices(locale, key, base) {
    let specs;
    if (Object.prototype.hasOwnProperty.call(GOOGLE_VOICES, key)) {
      specs = GOOGLE_VOICES[key];
    } else if (Object.prototype.hasOwnProperty.call(GOOGLE_VOICES, base)) {
      specs = GOOGLE_VOICES[base];
    } else {
      specs = [{ name: "Google " + endonym(locale, base), lang: locale }];
    }
    return specs.map((item) => ({
      name: item.name,
      lang: item.lang || locale,
      localService: false
    }));
  }
  function buildVoiceSpecs(platform, locale) {
    const { base, key } = splitLocale(locale);
    const specs = [];
    if (platform === "win") {
      const local = tableVoices(WINDOWS_VOICES, key, base);
      if (local) {
        const label = windowsLabel(local.lang);
        for (const persona of local.names) {
          specs.push({
            name: "Microsoft " + persona + " - " + label,
            lang: local.lang,
            localService: true
          });
        }
      }
      specs.push(...googleVoices(locale, key, base));
    } else if (platform === "mac") {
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
    const unique = [];
    const seen = /* @__PURE__ */ new Set();
    for (const spec of specs) {
      const id = spec.name + "|" + spec.lang;
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(spec);
    }
    return unique;
  }
  function hashVoice(seed, name, index) {
    let h = 2166136261;
    if (seed) {
      for (let i = 0; i < seed.length; i++) {
        h = Math.imul(h ^ seed[i], 16777619);
      }
    }
    for (let i = 0; i < name.length; i++) {
      h = Math.imul(h ^ name.charCodeAt(i), 16777619);
    }
    h = Math.imul(h ^ index, 16777619);
    return h >>> 0;
  }
  function orderSpecs(specs, seed) {
    if (specs.length <= 2) return specs.slice();
    const rest = specs.slice(1).map((spec, index) => ({
      spec,
      rank: hashVoice(seed, spec.name, index),
      index
    }));
    rest.sort((a, b) => a.rank - b.rank || a.index - b.index);
    return [specs[0], ...rest.map((item) => item.spec)];
  }
  function resolvePlatform2(G, requested) {
    if (requested === "win" || requested === "mac" || requested === "linux") return requested;
    try {
      const nav = G && G.navigator ? G.navigator : {};
      const platform = String(nav.platform || "");
      const ua = String(nav.userAgent || "");
      if (/^win/i.test(platform) || /windows/i.test(ua)) return "win";
      if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(ua)) {
        return "mac";
      }
    } catch (e) {
    }
    return "linux";
  }
  function replaceVoiceGetter(proto, prop, lookup) {
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || typeof desc.get !== "function" || desc.configurable === false) return false;
      const nativeGet = desc.get;
      const wrapped = new Proxy(nativeGet, {
        apply(target, thisArg, args) {
          if (thisArg && typeof thisArg === "object") {
            const data = lookup(thisArg);
            if (data) return data[prop];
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
  function replaceAccessor(proto, prop, handlers) {
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || typeof desc.get !== "function" || typeof desc.set !== "function" || desc.configurable === false) {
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
  function install4(G, locale, platform, seed) {
    const SynthCtor = G.SpeechSynthesis;
    const VoiceProto = G.SpeechSynthesisVoice && G.SpeechSynthesisVoice.prototype;
    const UtteranceCtor = G.SpeechSynthesisUtterance;
    const UtteranceProto = UtteranceCtor && UtteranceCtor.prototype;
    const synth = G.speechSynthesis;
    if (!SynthCtor || !SynthCtor.prototype || !VoiceProto || !UtteranceCtor || !UtteranceProto || !synth) {
      return;
    }
    const SynthProto = SynthCtor.prototype;
    const synthDesc = Object.getOwnPropertyDescriptor(SynthProto, "getVoices");
    const speakDesc = Object.getOwnPropertyDescriptor(SynthProto, "speak");
    const voiceDesc = Object.getOwnPropertyDescriptor(UtteranceProto, "voice");
    const langDesc = Object.getOwnPropertyDescriptor(UtteranceProto, "lang");
    if (!synthDesc || typeof synthDesc.value !== "function" || synthDesc.configurable === false || !speakDesc || typeof speakDesc.value !== "function" || speakDesc.configurable === false || !voiceDesc || typeof voiceDesc.get !== "function" || typeof voiceDesc.set !== "function" || voiceDesc.configurable === false || !langDesc || typeof langDesc.get !== "function" || typeof langDesc.set !== "function" || langDesc.configurable === false) {
      return;
    }
    for (const prop of ["voiceURI", "name", "lang", "localService", "default"]) {
      const desc = Object.getOwnPropertyDescriptor(VoiceProto, prop);
      if (!desc || typeof desc.get !== "function" || desc.configurable === false) return;
    }
    const nativeGetVoices = synthDesc.value;
    const nativeVoiceSet = voiceDesc.set;
    const nativeLangGet = langDesc.get;
    const nativeArraySlice = G.Array.prototype.slice;
    const getOwnPropertyDescriptor = G.Object.getOwnPropertyDescriptor;
    const getPrototypeOf = G.Object.getPrototypeOf;
    const specs = orderSpecs(buildVoiceSpecs(platform, locale), seed);
    if (specs.length === 0) return;
    const syntheticVoices = /* @__PURE__ */ new WeakMap();
    const appVoices = /* @__PURE__ */ new WeakMap();
    const syntheticLang = /* @__PURE__ */ new WeakMap();
    const voiceList = [];
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const voice = Object.create(VoiceProto);
      const data = {
        voiceURI: spec.name,
        name: spec.name,
        lang: spec.lang,
        localService: spec.localService,
        default: i === 0
      };
      syntheticVoices.set(voice, data);
      voiceList.push(voice);
    }
    function readNativeVoices() {
      try {
        const list = Reflect.apply(nativeGetVoices, synth, []);
        if (Array.isArray(list)) return list;
        const out = [];
        const length = Number(list && list.length) || 0;
        for (let i = 0; i < length; i++) out[i] = list[i];
        return out;
      } catch (e) {
        return [];
      }
    }
    function normalizeLang(value) {
      return String(value || "").replace(/_/g, "-").toLowerCase();
    }
    function baseLang(value) {
      return value.split("-")[0] || "";
    }
    function nativeVoiceFor(voice) {
      const data = syntheticVoices.get(voice);
      if (!data) return null;
      const nativeVoices = readNativeVoices();
      if (nativeVoices.length === 0) return null;
      const target = normalizeLang(data.lang);
      const targetBase = baseLang(target);
      const exact = [];
      const related = [];
      for (let i = 0; i < nativeVoices.length; i++) {
        const item = nativeVoices[i];
        let lang = "";
        try {
          lang = normalizeLang(item.lang);
        } catch (e) {
        }
        if (lang === target) exact[exact.length] = item;
        if (lang && baseLang(lang) === targetBase) related[related.length] = item;
      }
      const pool = exact.length > 0 ? exact : related;
      if (pool.length === 0) return null;
      let defaultIndex = -1;
      for (let i = 0; i < pool.length; i++) {
        let isDefault = false;
        try {
          isDefault = !!pool[i].default;
        } catch (e) {
        }
        if (isDefault) {
          defaultIndex = i;
          break;
        }
      }
      if (defaultIndex > 0) {
        const first = pool[0];
        for (let i = defaultIndex; i > 0; i--) pool[i] = pool[i - 1];
        pool[0] = first;
      }
      let index = -1;
      for (let i = 0; i < voiceList.length; i++) {
        if (voiceList[i] === voice) {
          index = i;
          break;
        }
      }
      return pool[(index < 0 ? 0 : index) % pool.length] || pool[0] || null;
    }
    function findAccessor(target, prop) {
      let current = target;
      for (let i = 0; i < 16 && current; i++) {
        const desc = getOwnPropertyDescriptor(current, prop);
        if (desc && (typeof desc.get === "function" || typeof desc.set === "function")) return desc;
        current = getPrototypeOf(current);
      }
      return null;
    }
    for (const prop of ["voiceURI", "name", "lang", "localService", "default"]) {
      if (!replaceVoiceGetter(VoiceProto, prop, (voice) => syntheticVoices.get(voice))) return;
    }
    if (!replaceAccessor(UtteranceProto, "voice", {
      get(target, thisArg, args) {
        if (thisArg && typeof thisArg === "object" && appVoices.has(thisArg)) {
          return appVoices.get(thisArg);
        }
        return Reflect.apply(target, thisArg, args);
      },
      set(target, thisArg, args) {
        const value = args[0];
        if (value && typeof value === "object" && syntheticVoices.has(value)) {
          const mapped = nativeVoiceFor(value);
          const result2 = Reflect.apply(target, thisArg, [mapped]);
          appVoices.set(thisArg, value);
          return result2;
        }
        const result = Reflect.apply(target, thisArg, args);
        appVoices.delete(thisArg);
        return result;
      }
    })) return;
    if (!replaceAccessor(UtteranceProto, "lang", {
      get(target, thisArg, args) {
        if (thisArg && typeof thisArg === "object" && syntheticLang.has(thisArg)) {
          const nativeValue = Reflect.apply(target, thisArg, args);
          if (nativeValue === syntheticLang.get(thisArg)) return "";
          syntheticLang.delete(thisArg);
          return nativeValue;
        }
        return Reflect.apply(target, thisArg, args);
      },
      set(target, thisArg, args) {
        const result = Reflect.apply(target, thisArg, args);
        let value = "";
        try {
          value = Reflect.apply(nativeLangGet, thisArg, []);
        } catch (e) {
        }
        if (value === "") {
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
    if (!defineNativeMethod(SynthProto, "speak", (target, thisArg, args) => {
      try {
        Reflect.apply(nativeGetVoices, thisArg, []);
      } catch (e) {
        return Reflect.apply(target, thisArg, args);
      }
      const utterance = args[0];
      let validUtterance = false;
      if (utterance && typeof utterance === "object") {
        try {
          Reflect.apply(nativeLangGet, utterance, []);
          validUtterance = true;
        } catch (e) {
        }
      }
      if (validUtterance) {
        const langAccessor = findAccessor(utterance, "lang");
        if (langAccessor && langAccessor.get && langAccessor.set) {
          try {
            const visible = Reflect.apply(langAccessor.get, utterance, []);
            if (visible === "") Reflect.apply(langAccessor.set, utterance, [""]);
          } catch (e) {
          }
        }
        const virtual = appVoices.get(utterance);
        if (virtual) {
          try {
            const mapped = nativeVoiceFor(virtual);
            Reflect.apply(nativeVoiceSet, utterance, [mapped]);
          } catch (e) {
          }
        } else {
          const voiceAccessor = findAccessor(utterance, "voice");
          if (voiceAccessor && voiceAccessor.get && voiceAccessor.set) {
            try {
              const visible = Reflect.apply(voiceAccessor.get, utterance, []);
              if (visible) Reflect.apply(voiceAccessor.set, utterance, [visible]);
            } catch (e) {
            }
          }
        }
      }
      return Reflect.apply(target, thisArg, args);
    })) return;
    if (!defineNativeMethod(SynthProto, "getVoices", (target, thisArg, args) => {
      Reflect.apply(target, thisArg, args);
      return Reflect.apply(nativeArraySlice, voiceList, []);
    })) return;
  }
  function installSpeechSynthesisProtection(options2) {
    const realm = options2 && options2.realm ? options2.realm : globalThis;
    if (!realm || installedRealms6.has(realm)) return;
    const languages = normalizeLocales(options2 && options2.languages);
    if (languages.length === 0) return;
    const locale = languages[0];
    const platform = resolvePlatform2(realm, options2 ? options2.platform : void 0);
    const seed = options2 && options2.seed instanceof Uint8Array ? options2.seed : null;
    try {
      install4(realm, locale, platform, seed);
      installedRealms6.add(realm);
    } catch (e) {
    }
  }

  // src/session.ts
  var SESSION_KEY_LEN = 32;
  var SITE_HKDF_SALT = "fpguard-site-v1";
  var DAY = 864e5;
  function rotateRoot() {
    const seed = bytesToHex(crypto.getRandomValues(new Uint8Array(SESSION_KEY_LEN)));
    const root = { created: Date.now(), seed };
    GM_setValue("root", root);
    return root;
  }
  function loadSession() {
    let root = GM_getValue("root", null);
    if (!Number.isSafeInteger(root?.created) || root.created <= 0 || root.created > Date.now() || typeof root.seed !== "string" || !/^[a-f0-9]{64}$/.test(root.seed)) {
      root = rotateRoot();
    }
    const period = Math.floor((Date.now() - root.created) / DAY);
    const key = hmacSha256(hexToBytes(root.seed), `fpguard-session-v1:${period}`);
    return { key, id: bytesToHex(sha256(key)).slice(0, 8) };
  }
  function deriveSiteKeys(sessionKey, siteId) {
    const siteKey = hkdfSha256(sessionKey, SITE_HKDF_SALT, siteId, SESSION_KEY_LEN);
    return {
      siteKey,
      canvas: hmacSha256(siteKey, "canvas"),
      audio: hmacSha256(siteKey, "audio"),
      webgl: hmacSha256(siteKey, "webgl"),
      fonts: hmacSha256(siteKey, "fonts"),
      speech: hmacSha256(siteKey, "speech")
    };
  }
  function detectPlatform(win) {
    let platform = "";
    let userAgent = "";
    try {
      const nav = win && win.navigator ? win.navigator : typeof navigator !== "undefined" ? navigator : null;
      if (nav) {
        platform = String(nav.platform || "");
        userAgent = String(nav.userAgent || "");
      }
    } catch (e) {
    }
    if (/^win/i.test(platform) || /windows/i.test(userAgent)) return "win";
    if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(userAgent)) {
      return "mac";
    }
    return "linux";
  }

  // node_modules/tldts-core/dist/es6/src/domain.js
  function shareSameDomainSuffix(hostname, vhost) {
    if (hostname.endsWith(vhost)) {
      return hostname.length === vhost.length || hostname[hostname.length - vhost.length - 1] === ".";
    }
    return false;
  }
  function extractDomainWithSuffix(hostname, publicSuffix) {
    const publicSuffixIndex = hostname.length - publicSuffix.length - 2;
    const lastDotBeforeSuffixIndex = hostname.lastIndexOf(".", publicSuffixIndex);
    if (lastDotBeforeSuffixIndex === -1) {
      return hostname;
    }
    return hostname.slice(lastDotBeforeSuffixIndex + 1);
  }
  function getDomain(suffix, hostname, options2) {
    if (options2.validHosts !== null) {
      const validHosts = options2.validHosts;
      for (const vhost of validHosts) {
        if (
          /*@__INLINE__*/
          shareSameDomainSuffix(hostname, vhost)
        ) {
          return vhost;
        }
      }
    }
    let numberOfLeadingDots = 0;
    if (hostname.startsWith(".")) {
      while (numberOfLeadingDots < hostname.length && hostname[numberOfLeadingDots] === ".") {
        numberOfLeadingDots += 1;
      }
    }
    if (suffix.length === hostname.length - numberOfLeadingDots) {
      return null;
    }
    return (
      /*@__INLINE__*/
      extractDomainWithSuffix(hostname, suffix)
    );
  }

  // node_modules/tldts-core/dist/es6/src/domain-without-suffix.js
  function getDomainWithoutSuffix(domain, suffix) {
    return domain.slice(0, -suffix.length - 1);
  }

  // node_modules/tldts-core/dist/es6/src/extract-hostname.js
  function extractHostname(url, urlIsValidHostname) {
    let start = 0;
    let end = url.length;
    let hasUpper = false;
    if (!urlIsValidHostname) {
      if (url.startsWith("data:")) {
        return null;
      }
      while (start < url.length && url.charCodeAt(start) <= 32) {
        start += 1;
      }
      while (end > start + 1 && url.charCodeAt(end - 1) <= 32) {
        end -= 1;
      }
      if (url.charCodeAt(start) === 47 && url.charCodeAt(start + 1) === 47) {
        start += 2;
      } else {
        const indexOfProtocol = url.indexOf(":/", start);
        if (indexOfProtocol !== -1) {
          const protocolSize = indexOfProtocol - start;
          const c0 = url.charCodeAt(start);
          const c1 = url.charCodeAt(start + 1);
          const c2 = url.charCodeAt(start + 2);
          const c3 = url.charCodeAt(start + 3);
          const c4 = url.charCodeAt(start + 4);
          if (protocolSize === 5 && c0 === 104 && c1 === 116 && c2 === 116 && c3 === 112 && c4 === 115) {
          } else if (protocolSize === 4 && c0 === 104 && c1 === 116 && c2 === 116 && c3 === 112) {
          } else if (protocolSize === 3 && c0 === 119 && c1 === 115 && c2 === 115) {
          } else if (protocolSize === 2 && c0 === 119 && c1 === 115) {
          } else {
            for (let i = start; i < indexOfProtocol; i += 1) {
              const lowerCaseCode = url.charCodeAt(i) | 32;
              if (!(lowerCaseCode >= 97 && lowerCaseCode <= 122 || // [a, z]
              lowerCaseCode >= 48 && lowerCaseCode <= 57 || // [0, 9]
              lowerCaseCode === 46 || // '.'
              lowerCaseCode === 45 || // '-'
              lowerCaseCode === 43)) {
                return null;
              }
            }
          }
          start = indexOfProtocol + 2;
          while (url.charCodeAt(start) === 47) {
            start += 1;
          }
        }
      }
      let indexOfIdentifier = -1;
      let indexOfClosingBracket = -1;
      let indexOfPort = -1;
      for (let i = start; i < end; i += 1) {
        const code = url.charCodeAt(i);
        if (code === 35 || // '#'
        code === 47 || // '/'
        code === 63) {
          end = i;
          break;
        } else if (code === 64) {
          indexOfIdentifier = i;
        } else if (code === 93) {
          indexOfClosingBracket = i;
        } else if (code === 58) {
          indexOfPort = i;
        } else if (code >= 65 && code <= 90) {
          hasUpper = true;
        }
      }
      if (indexOfIdentifier !== -1 && indexOfIdentifier > start && indexOfIdentifier < end) {
        start = indexOfIdentifier + 1;
      }
      if (url.charCodeAt(start) === 91) {
        if (indexOfClosingBracket !== -1) {
          return url.slice(start + 1, indexOfClosingBracket).toLowerCase();
        }
        return null;
      } else if (indexOfPort !== -1 && indexOfPort > start && indexOfPort < end) {
        end = indexOfPort;
      }
    }
    while (end > start + 1 && url.charCodeAt(end - 1) === 46) {
      end -= 1;
    }
    const hostname = start !== 0 || end !== url.length ? url.slice(start, end) : url;
    if (hasUpper) {
      return hostname.toLowerCase();
    }
    return hostname;
  }

  // node_modules/tldts-core/dist/es6/src/is-ip.js
  function isProbablyIpv4(hostname) {
    if (hostname.length < 7) {
      return false;
    }
    if (hostname.length > 15) {
      return false;
    }
    let numberOfDots = 0;
    for (let i = 0; i < hostname.length; i += 1) {
      const code = hostname.charCodeAt(i);
      if (code === 46) {
        numberOfDots += 1;
      } else if (code < 48 || code > 57) {
        return false;
      }
    }
    return numberOfDots === 3 && hostname.charCodeAt(0) !== 46 && hostname.charCodeAt(hostname.length - 1) !== 46;
  }
  function isProbablyIpv6(hostname) {
    if (hostname.length < 3) {
      return false;
    }
    let start = hostname.startsWith("[") ? 1 : 0;
    let end = hostname.length;
    if (hostname[end - 1] === "]") {
      end -= 1;
    }
    if (end - start > 39) {
      return false;
    }
    let hasColon = false;
    for (; start < end; start += 1) {
      const code = hostname.charCodeAt(start);
      if (code === 58) {
        hasColon = true;
      } else if (!(code >= 48 && code <= 57 || // 0-9
      code >= 97 && code <= 102 || // a-f
      code >= 65 && code <= 90)) {
        return false;
      }
    }
    return hasColon;
  }
  function isIp(hostname) {
    return isProbablyIpv6(hostname) || isProbablyIpv4(hostname);
  }

  // node_modules/tldts-core/dist/es6/src/is-valid.js
  function isValidAscii(code) {
    return code >= 97 && code <= 122 || code >= 48 && code <= 57 || code > 127;
  }
  function is_valid_default(hostname) {
    if (hostname.length > 255) {
      return false;
    }
    if (hostname.length === 0) {
      return false;
    }
    if (
      /*@__INLINE__*/
      !isValidAscii(hostname.charCodeAt(0)) && hostname.charCodeAt(0) !== 46 && // '.' (dot)
      hostname.charCodeAt(0) !== 95
    ) {
      return false;
    }
    let lastDotIndex = -1;
    let lastCharCode = -1;
    const len = hostname.length;
    for (let i = 0; i < len; i += 1) {
      const code = hostname.charCodeAt(i);
      if (code === 46) {
        if (
          // Check that previous label is < 63 bytes long (64 = 63 + '.')
          i - lastDotIndex > 64 || // Check that previous character was not already a '.'
          lastCharCode === 46 || // Check that the previous label does not end with a '-' (dash)
          lastCharCode === 45 || // Check that the previous label does not end with a '_' (underscore)
          lastCharCode === 95
        ) {
          return false;
        }
        lastDotIndex = i;
      } else if (!/*@__INLINE__*/
      (isValidAscii(code) || code === 45 || code === 95)) {
        return false;
      }
      lastCharCode = code;
    }
    return (
      // Check that last label is shorter than 63 chars
      len - lastDotIndex - 1 <= 63 && // Check that the last character is an allowed trailing label character.
      // Since we already checked that the char is a valid hostname character,
      // we only need to check that it's different from '-'.
      lastCharCode !== 45
    );
  }

  // node_modules/tldts-core/dist/es6/src/options.js
  function setDefaultsImpl({ allowIcannDomains = true, allowPrivateDomains = false, detectIp = true, extractHostname: extractHostname2 = true, mixedInputs = true, validHosts = null, validateHostname = true }) {
    return {
      allowIcannDomains,
      allowPrivateDomains,
      detectIp,
      extractHostname: extractHostname2,
      mixedInputs,
      validHosts,
      validateHostname
    };
  }
  var DEFAULT_OPTIONS = (
    /*@__INLINE__*/
    setDefaultsImpl({})
  );
  function setDefaults(options2) {
    if (options2 === void 0) {
      return DEFAULT_OPTIONS;
    }
    return (
      /*@__INLINE__*/
      setDefaultsImpl(options2)
    );
  }

  // node_modules/tldts-core/dist/es6/src/subdomain.js
  function getSubdomain(hostname, domain) {
    if (domain.length === hostname.length) {
      return "";
    }
    return hostname.slice(0, -domain.length - 1);
  }

  // node_modules/tldts-core/dist/es6/src/factory.js
  function getEmptyResult() {
    return {
      domain: null,
      domainWithoutSuffix: null,
      hostname: null,
      isIcann: null,
      isIp: null,
      isPrivate: null,
      publicSuffix: null,
      subdomain: null
    };
  }
  function resetResult(result) {
    result.domain = null;
    result.domainWithoutSuffix = null;
    result.hostname = null;
    result.isIcann = null;
    result.isIp = null;
    result.isPrivate = null;
    result.publicSuffix = null;
    result.subdomain = null;
  }
  function parseImpl(url, step, suffixLookup2, partialOptions, result) {
    const options2 = (
      /*@__INLINE__*/
      setDefaults(partialOptions)
    );
    if (typeof url !== "string") {
      return result;
    }
    if (!options2.extractHostname) {
      result.hostname = url;
    } else if (options2.mixedInputs) {
      result.hostname = extractHostname(url, is_valid_default(url));
    } else {
      result.hostname = extractHostname(url, false);
    }
    if (step === 0 || result.hostname === null) {
      return result;
    }
    if (options2.detectIp) {
      result.isIp = isIp(result.hostname);
      if (result.isIp) {
        return result;
      }
    }
    if (options2.validateHostname && options2.extractHostname && !is_valid_default(result.hostname)) {
      result.hostname = null;
      return result;
    }
    suffixLookup2(result.hostname, options2, result);
    if (step === 2 || result.publicSuffix === null) {
      return result;
    }
    result.domain = getDomain(result.publicSuffix, result.hostname, options2);
    if (step === 3 || result.domain === null) {
      return result;
    }
    result.subdomain = getSubdomain(result.hostname, result.domain);
    if (step === 4) {
      return result;
    }
    result.domainWithoutSuffix = getDomainWithoutSuffix(result.domain, result.publicSuffix);
    return result;
  }

  // node_modules/tldts-core/dist/es6/src/lookup/fast-path.js
  function fast_path_default(hostname, options2, out) {
    if (!options2.allowPrivateDomains && hostname.length > 3) {
      const last = hostname.length - 1;
      const c3 = hostname.charCodeAt(last);
      const c2 = hostname.charCodeAt(last - 1);
      const c1 = hostname.charCodeAt(last - 2);
      const c0 = hostname.charCodeAt(last - 3);
      if (c3 === 109 && c2 === 111 && c1 === 99 && c0 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "com";
        return true;
      } else if (c3 === 103 && c2 === 114 && c1 === 111 && c0 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "org";
        return true;
      } else if (c3 === 117 && c2 === 100 && c1 === 101 && c0 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "edu";
        return true;
      } else if (c3 === 118 && c2 === 111 && c1 === 103 && c0 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "gov";
        return true;
      } else if (c3 === 116 && c2 === 101 && c1 === 110 && c0 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "net";
        return true;
      } else if (c3 === 101 && c2 === 100 && c1 === 46) {
        out.isIcann = true;
        out.isPrivate = false;
        out.publicSuffix = "de";
        return true;
      }
    }
    return false;
  }

  // node_modules/tldts/dist/es6/src/data/trie.js
  var exceptions = /* @__PURE__ */ (function() {
    const _0 = [1, {}], _1 = [2, {}], _2 = [0, { "city": _0 }];
    const exceptions2 = [0, { "ck": [0, { "www": _0 }], "jp": [0, { "kawasaki": _2, "kitakyushu": _2, "kobe": _2, "nagoya": _2, "sapporo": _2, "sendai": _2, "yokohama": _2 }], "dev": [0, { "hrsn": [0, { "psl": [0, { "wc": [0, { "ignored": _1, "sub": [0, { "ignored": _1 }] }] }] }] }] }];
    return exceptions2;
  })();
  var rules = /* @__PURE__ */ (function() {
    const _3 = [1, {}], _4 = [2, {}], _5 = [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3 }], _6 = [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3 }], _7 = [0, { "*": _4 }], _8 = [2, { "s": _7 }], _9 = [0, { "relay": _4 }], _10 = [2, { "id": _4 }], _11 = [1, { "gov": _3 }], _12 = [0, { "transfer-webapp": _4 }], _13 = [0, { "notebook": _4, "studio": _4 }], _14 = [0, { "labeling": _4, "notebook": _4, "studio": _4 }], _15 = [0, { "notebook": _4 }], _16 = [0, { "labeling": _4, "notebook": _4, "notebook-fips": _4, "studio": _4 }], _17 = [0, { "notebook": _4, "notebook-fips": _4, "studio": _4, "studio-fips": _4 }], _18 = [0, { "*": _3 }], _19 = [1, { "co": _4 }], _20 = [0, { "objects": _4 }], _21 = [2, { "nodes": _4 }], _22 = [0, { "my": _7 }], _23 = [0, { "s3": _4, "s3-accesspoint": _4, "s3-website": _4 }], _24 = [0, { "s3": _4, "s3-accesspoint": _4 }], _25 = [0, { "direct": _4 }], _26 = [0, { "webview-assets": _4 }], _27 = [0, { "vfs": _4, "webview-assets": _4 }], _28 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4, "aws-cloud9": _26, "cloud9": _27 }], _29 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _24, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4, "aws-cloud9": _26, "cloud9": _27 }], _30 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4, "analytics-gateway": _4, "aws-cloud9": _26, "cloud9": _27 }], _31 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4 }], _32 = [0, { "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-fips": _4, "s3-website": _4 }], _33 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _32, "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-fips": _4, "s3-object-lambda": _4, "s3-website": _4, "aws-cloud9": _26, "cloud9": _27 }], _34 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _32, "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-deprecated": _4, "s3-fips": _4, "s3-object-lambda": _4, "s3-website": _4, "analytics-gateway": _4, "aws-cloud9": _26, "cloud9": _27 }], _35 = [0, { "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-fips": _4 }], _36 = [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _35, "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-fips": _4, "s3-object-lambda": _4, "s3-website": _4 }], _37 = [0, { "auth": _4 }], _38 = [0, { "auth": _4, "auth-fips": _4 }], _39 = [0, { "auth-fips": _4 }], _40 = [0, { "apps": _4 }], _41 = [0, { "paas": _4 }], _42 = [2, { "eu": _4 }], _43 = [0, { "app": _4 }], _44 = [0, { "site": _4 }], _45 = [1, { "com": _3, "edu": _3, "net": _3, "org": _3 }], _46 = [0, { "j": _4 }], _47 = [0, { "dyn": _4 }], _48 = [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3 }], _49 = [0, { "p": _4 }], _50 = [0, { "user": _4 }], _51 = [0, { "shop": _4 }], _52 = [0, { "cdn": _4 }], _53 = [0, { "cust": _4, "reservd": _4 }], _54 = [0, { "cust": _4 }], _55 = [0, { "s3": _4 }], _56 = [1, { "biz": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "net": _3, "org": _3 }], _57 = [0, { "ipfs": _4 }], _58 = [1, { "framer": _4 }], _59 = [0, { "forgot": _4 }], _60 = [1, { "gs": _3 }], _61 = [0, { "nes": _3 }], _62 = [1, { "k12": _3, "cc": _3, "lib": _3 }], _63 = [1, { "cc": _3, "lib": _3 }];
    const rules2 = [0, { "ac": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "drr": _4, "feedback": _4, "forms": _4 }], "ad": _3, "ae": [1, { "ac": _3, "co": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "sch": _3 }], "aero": [1, { "airline": _3, "airport": _3, "accident-investigation": _3, "accident-prevention": _3, "aerobatic": _3, "aeroclub": _3, "aerodrome": _3, "agents": _3, "air-surveillance": _3, "air-traffic-control": _3, "aircraft": _3, "airtraffic": _3, "ambulance": _3, "association": _3, "author": _3, "ballooning": _3, "broker": _3, "caa": _3, "cargo": _3, "catering": _3, "certification": _3, "championship": _3, "charter": _3, "civilaviation": _3, "club": _3, "conference": _3, "consultant": _3, "consulting": _3, "control": _3, "council": _3, "crew": _3, "design": _3, "dgca": _3, "educator": _3, "emergency": _3, "engine": _3, "engineer": _3, "entertainment": _3, "equipment": _3, "exchange": _3, "express": _3, "federation": _3, "flight": _3, "freight": _3, "fuel": _3, "gliding": _3, "government": _3, "groundhandling": _3, "group": _3, "hanggliding": _3, "homebuilt": _3, "insurance": _3, "journal": _3, "journalist": _3, "leasing": _3, "logistics": _3, "magazine": _3, "maintenance": _3, "marketplace": _3, "media": _3, "microlight": _3, "modelling": _3, "navigation": _3, "parachuting": _3, "paragliding": _3, "passenger-association": _3, "pilot": _3, "press": _3, "production": _3, "recreation": _3, "repbody": _3, "res": _3, "research": _3, "rotorcraft": _3, "safety": _3, "scientist": _3, "services": _3, "show": _3, "skydiving": _3, "software": _3, "student": _3, "taxi": _3, "trader": _3, "trading": _3, "trainer": _3, "union": _3, "workinggroup": _3, "works": _3 }], "af": _5, "ag": [1, { "co": _3, "com": _3, "net": _3, "nom": _3, "org": _3, "obj": _4 }], "ai": [1, { "com": _3, "net": _3, "off": _3, "org": _3, "uwu": _4, "framer": _4 }], "al": _6, "am": [1, { "co": _3, "com": _3, "commune": _3, "net": _3, "org": _3, "radio": _4 }], "ao": [1, { "co": _3, "ed": _3, "edu": _3, "gov": _3, "gv": _3, "it": _3, "og": _3, "org": _3, "pb": _3 }], "aq": _3, "ar": [1, { "bet": _3, "com": _3, "coop": _3, "edu": _3, "gob": _3, "gov": _3, "int": _3, "mil": _3, "musica": _3, "mutual": _3, "net": _3, "org": _3, "seg": _3, "senasa": _3, "tur": _3 }], "arpa": [1, { "e164": _3, "home": _3, "in-addr": _3, "ip6": _3, "iris": _3, "uri": _3, "urn": _3 }], "as": _11, "asia": [1, { "cloudns": _4, "daemon": _4, "dix": _4 }], "at": [1, { "ac": [1, { "sth": _3 }], "co": _3, "gv": _3, "or": _3, "funkfeuer": [0, { "wien": _4 }], "futurecms": [0, { "*": _4, "ex": _7, "in": _7 }], "futurehosting": _4, "futuremailing": _4, "ortsinfo": [0, { "ex": _7, "kunden": _7 }], "biz": _4, "info": _4, "123webseite": _4, "priv": _4, "myspreadshop": _4, "12hp": _4, "2ix": _4, "4lima": _4, "lima-city": _4 }], "au": [1, { "asn": _3, "com": [1, { "cloudlets": [0, { "mel": _4 }], "myspreadshop": _4 }], "edu": [1, { "act": _3, "catholic": _3, "nsw": [1, { "schools": _3 }], "nt": _3, "qld": _3, "sa": _3, "tas": _3, "vic": _3, "wa": _3 }], "gov": [1, { "qld": _3, "sa": _3, "tas": _3, "vic": _3, "wa": _3 }], "id": _3, "net": _3, "org": _3, "conf": _3, "oz": _3, "act": _3, "nsw": _3, "nt": _3, "qld": _3, "sa": _3, "tas": _3, "vic": _3, "wa": _3 }], "aw": [1, { "com": _3 }], "ax": _3, "az": [1, { "biz": _3, "co": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "int": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "pp": _3, "pro": _3 }], "ba": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "rs": _4 }], "bb": [1, { "biz": _3, "co": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "net": _3, "org": _3, "store": _3, "tv": _3 }], "bd": _18, "be": [1, { "ac": _3, "cloudns": _4, "webhosting": _4, "interhostsolutions": [0, { "cloud": _4 }], "kuleuven": [0, { "ezproxy": _4 }], "123website": _4, "myspreadshop": _4, "transurl": _7 }], "bf": _11, "bg": [1, { "0": _3, "1": _3, "2": _3, "3": _3, "4": _3, "5": _3, "6": _3, "7": _3, "8": _3, "9": _3, "a": _3, "b": _3, "c": _3, "d": _3, "e": _3, "f": _3, "g": _3, "h": _3, "i": _3, "j": _3, "k": _3, "l": _3, "m": _3, "n": _3, "o": _3, "p": _3, "q": _3, "r": _3, "s": _3, "t": _3, "u": _3, "v": _3, "w": _3, "x": _3, "y": _3, "z": _3, "barsy": _4 }], "bh": _5, "bi": [1, { "co": _3, "com": _3, "edu": _3, "or": _3, "org": _3 }], "biz": [1, { "activetrail": _4, "cloud-ip": _4, "cloudns": _4, "jozi": _4, "dyndns": _4, "for-better": _4, "for-more": _4, "for-some": _4, "for-the": _4, "selfip": _4, "webhop": _4, "orx": _4, "mmafan": _4, "myftp": _4, "no-ip": _4, "dscloud": _4 }], "bj": [1, { "africa": _3, "agro": _3, "architectes": _3, "assur": _3, "avocats": _3, "co": _3, "com": _3, "eco": _3, "econo": _3, "edu": _3, "info": _3, "loisirs": _3, "money": _3, "net": _3, "org": _3, "ote": _3, "restaurant": _3, "resto": _3, "tourism": _3, "univ": _3 }], "bm": _5, "bn": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "co": _4 }], "bo": [1, { "com": _3, "edu": _3, "gob": _3, "int": _3, "mil": _3, "net": _3, "org": _3, "tv": _3, "web": _3, "academia": _3, "agro": _3, "arte": _3, "blog": _3, "bolivia": _3, "ciencia": _3, "cooperativa": _3, "democracia": _3, "deporte": _3, "ecologia": _3, "economia": _3, "empresa": _3, "indigena": _3, "industria": _3, "info": _3, "medicina": _3, "movimiento": _3, "musica": _3, "natural": _3, "nombre": _3, "noticias": _3, "patria": _3, "plurinacional": _3, "politica": _3, "profesional": _3, "pueblo": _3, "revista": _3, "salud": _3, "tecnologia": _3, "tksat": _3, "transporte": _3, "wiki": _3 }], "br": [1, { "9guacu": _3, "abc": _3, "adm": _3, "adv": _3, "agr": _3, "aju": _3, "am": _3, "anani": _3, "aparecida": _3, "app": _3, "arq": _3, "art": _3, "ato": _3, "b": _3, "barueri": _3, "belem": _3, "bet": _3, "bhz": _3, "bib": _3, "bio": _3, "blog": _3, "bmd": _3, "boavista": _3, "bsb": _3, "campinagrande": _3, "campinas": _3, "caxias": _3, "cim": _3, "cng": _3, "cnt": _3, "com": [1, { "simplesite": _4 }], "contagem": _3, "coop": _3, "coz": _3, "cri": _3, "cuiaba": _3, "curitiba": _3, "def": _3, "des": _3, "det": _3, "dev": _3, "ecn": _3, "eco": _3, "edu": _3, "emp": _3, "enf": _3, "eng": _3, "esp": _3, "etc": _3, "eti": _3, "far": _3, "feira": _3, "flog": _3, "floripa": _3, "fm": _3, "fnd": _3, "fortal": _3, "fot": _3, "foz": _3, "fst": _3, "g12": _3, "geo": _3, "ggf": _3, "goiania": _3, "gov": [1, { "ac": _3, "al": _3, "am": _3, "ap": _3, "ba": _3, "ce": _3, "df": _3, "es": _3, "go": _3, "ma": _3, "mg": _3, "ms": _3, "mt": _3, "pa": _3, "pb": _3, "pe": _3, "pi": _3, "pr": _3, "rj": _3, "rn": _3, "ro": _3, "rr": _3, "rs": _3, "sc": _3, "se": _3, "sp": _3, "to": _3 }], "gru": _3, "imb": _3, "ind": _3, "inf": _3, "jab": _3, "jampa": _3, "jdf": _3, "joinville": _3, "jor": _3, "jus": _3, "leg": [1, { "ac": _4, "al": _4, "am": _4, "ap": _4, "ba": _4, "ce": _4, "df": _4, "es": _4, "go": _4, "ma": _4, "mg": _4, "ms": _4, "mt": _4, "pa": _4, "pb": _4, "pe": _4, "pi": _4, "pr": _4, "rj": _4, "rn": _4, "ro": _4, "rr": _4, "rs": _4, "sc": _4, "se": _4, "sp": _4, "to": _4 }], "leilao": _3, "lel": _3, "log": _3, "londrina": _3, "macapa": _3, "maceio": _3, "manaus": _3, "maringa": _3, "mat": _3, "med": _3, "mil": _3, "morena": _3, "mp": _3, "mus": _3, "natal": _3, "net": _3, "niteroi": _3, "nom": _18, "not": _3, "ntr": _3, "odo": _3, "ong": _3, "org": _3, "osasco": _3, "palmas": _3, "poa": _3, "ppg": _3, "pro": _3, "psc": _3, "psi": _3, "pvh": _3, "qsl": _3, "radio": _3, "rec": _3, "recife": _3, "rep": _3, "ribeirao": _3, "rio": _3, "riobranco": _3, "riopreto": _3, "salvador": _3, "sampa": _3, "santamaria": _3, "santoandre": _3, "saobernardo": _3, "saogonca": _3, "seg": _3, "sjc": _3, "slg": _3, "slz": _3, "sorocaba": _3, "srv": _3, "taxi": _3, "tc": _3, "tec": _3, "teo": _3, "the": _3, "tmp": _3, "trd": _3, "tur": _3, "tv": _3, "udi": _3, "vet": _3, "vix": _3, "vlog": _3, "wiki": _3, "zlg": _3 }], "bs": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "we": _4 }], "bt": _5, "bv": _3, "bw": [1, { "ac": _3, "co": _3, "gov": _3, "net": _3, "org": _3 }], "by": [1, { "gov": _3, "mil": _3, "com": _3, "of": _3, "mediatech": _4 }], "bz": [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "za": _4, "mydns": _4, "gsj": _4 }], "ca": [1, { "ab": _3, "bc": _3, "mb": _3, "nb": _3, "nf": _3, "nl": _3, "ns": _3, "nt": _3, "nu": _3, "on": _3, "pe": _3, "qc": _3, "sk": _3, "yk": _3, "gc": _3, "barsy": _4, "awdev": _7, "co": _4, "no-ip": _4, "myspreadshop": _4, "box": _4 }], "cat": _3, "cc": [1, { "cleverapps": _4, "cloudns": _4, "ftpaccess": _4, "game-server": _4, "myphotos": _4, "scrapping": _4, "twmail": _4, "csx": _4, "fantasyleague": _4, "spawn": [0, { "instances": _4 }] }], "cd": _11, "cf": _3, "cg": _3, "ch": [1, { "square7": _4, "cloudns": _4, "cloudscale": [0, { "cust": _4, "lpg": _20, "rma": _20 }], "flow": [0, { "ae": [0, { "alp1": _4 }], "appengine": _4 }], "linkyard-cloud": _4, "gotdns": _4, "dnsking": _4, "123website": _4, "myspreadshop": _4, "firenet": [0, { "*": _4, "svc": _7 }], "12hp": _4, "2ix": _4, "4lima": _4, "lima-city": _4 }], "ci": [1, { "ac": _3, "xn--aroport-bya": _3, "a\xE9roport": _3, "asso": _3, "co": _3, "com": _3, "ed": _3, "edu": _3, "go": _3, "gouv": _3, "int": _3, "net": _3, "or": _3, "org": _3 }], "ck": _18, "cl": [1, { "co": _3, "gob": _3, "gov": _3, "mil": _3, "cloudns": _4 }], "cm": [1, { "co": _3, "com": _3, "gov": _3, "net": _3 }], "cn": [1, { "ac": _3, "com": [1, { "amazonaws": [0, { "cn-north-1": [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-deprecated": _4, "s3-object-lambda": _4, "s3-website": _4 }], "cn-northwest-1": [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _24, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4 }], "compute": _7, "airflow": [0, { "cn-north-1": _7, "cn-northwest-1": _7 }], "eb": [0, { "cn-north-1": _4, "cn-northwest-1": _4 }], "elb": _7 }], "sagemaker": [0, { "cn-north-1": _13, "cn-northwest-1": _13 }] }], "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "xn--55qx5d": _3, "\u516C\u53F8": _3, "xn--od0alg": _3, "\u7DB2\u7D61": _3, "xn--io0a7i": _3, "\u7F51\u7EDC": _3, "ah": _3, "bj": _3, "cq": _3, "fj": _3, "gd": _3, "gs": _3, "gx": _3, "gz": _3, "ha": _3, "hb": _3, "he": _3, "hi": _3, "hk": _3, "hl": _3, "hn": _3, "jl": _3, "js": _3, "jx": _3, "ln": _3, "mo": _3, "nm": _3, "nx": _3, "qh": _3, "sc": _3, "sd": _3, "sh": [1, { "as": _4 }], "sn": _3, "sx": _3, "tj": _3, "tw": _3, "xj": _3, "xz": _3, "yn": _3, "zj": _3, "canva-apps": _4, "canvasite": _22, "myqnapcloud": _4, "quickconnect": _25 }], "co": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "nom": _3, "org": _3, "carrd": _4, "crd": _4, "otap": _7, "leadpages": _4, "lpages": _4, "mypi": _4, "xmit": _7, "firewalledreplit": _10, "repl": _10, "supabase": _4 }], "com": [1, { "a2hosted": _4, "cpserver": _4, "adobeaemcloud": [2, { "dev": _7 }], "africa": _4, "airkitapps": _4, "airkitapps-au": _4, "aivencloud": _4, "alibabacloudcs": _4, "kasserver": _4, "amazonaws": [0, { "af-south-1": _28, "ap-east-1": _29, "ap-northeast-1": _30, "ap-northeast-2": _30, "ap-northeast-3": _28, "ap-south-1": _30, "ap-south-2": _31, "ap-southeast-1": _30, "ap-southeast-2": _30, "ap-southeast-3": _31, "ap-southeast-4": _31, "ap-southeast-5": [0, { "execute-api": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-deprecated": _4, "s3-object-lambda": _4, "s3-website": _4 }], "ca-central-1": _33, "ca-west-1": [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _32, "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-fips": _4, "s3-object-lambda": _4, "s3-website": _4 }], "eu-central-1": _30, "eu-central-2": _31, "eu-north-1": _29, "eu-south-1": _28, "eu-south-2": _31, "eu-west-1": [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-deprecated": _4, "s3-object-lambda": _4, "s3-website": _4, "analytics-gateway": _4, "aws-cloud9": _26, "cloud9": _27 }], "eu-west-2": _29, "eu-west-3": _28, "il-central-1": [0, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _23, "s3": _4, "s3-accesspoint": _4, "s3-object-lambda": _4, "s3-website": _4, "aws-cloud9": _26, "cloud9": [0, { "vfs": _4 }] }], "me-central-1": _31, "me-south-1": _29, "sa-east-1": _28, "us-east-1": [2, { "execute-api": _4, "emrappui-prod": _4, "emrnotebooks-prod": _4, "emrstudio-prod": _4, "dualstack": _32, "s3": _4, "s3-accesspoint": _4, "s3-accesspoint-fips": _4, "s3-deprecated": _4, "s3-fips": _4, "s3-object-lambda": _4, "s3-website": _4, "analytics-gateway": _4, "aws-cloud9": _26, "cloud9": _27 }], "us-east-2": _34, "us-gov-east-1": _36, "us-gov-west-1": _36, "us-west-1": _33, "us-west-2": _34, "compute": _7, "compute-1": _7, "airflow": [0, { "af-south-1": _7, "ap-east-1": _7, "ap-northeast-1": _7, "ap-northeast-2": _7, "ap-northeast-3": _7, "ap-south-1": _7, "ap-south-2": _7, "ap-southeast-1": _7, "ap-southeast-2": _7, "ap-southeast-3": _7, "ap-southeast-4": _7, "ca-central-1": _7, "ca-west-1": _7, "eu-central-1": _7, "eu-central-2": _7, "eu-north-1": _7, "eu-south-1": _7, "eu-south-2": _7, "eu-west-1": _7, "eu-west-2": _7, "eu-west-3": _7, "il-central-1": _7, "me-central-1": _7, "me-south-1": _7, "sa-east-1": _7, "us-east-1": _7, "us-east-2": _7, "us-west-1": _7, "us-west-2": _7 }], "s3": _4, "s3-1": _4, "s3-ap-east-1": _4, "s3-ap-northeast-1": _4, "s3-ap-northeast-2": _4, "s3-ap-northeast-3": _4, "s3-ap-south-1": _4, "s3-ap-southeast-1": _4, "s3-ap-southeast-2": _4, "s3-ca-central-1": _4, "s3-eu-central-1": _4, "s3-eu-north-1": _4, "s3-eu-west-1": _4, "s3-eu-west-2": _4, "s3-eu-west-3": _4, "s3-external-1": _4, "s3-fips-us-gov-east-1": _4, "s3-fips-us-gov-west-1": _4, "s3-global": [0, { "accesspoint": [0, { "mrap": _4 }] }], "s3-me-south-1": _4, "s3-sa-east-1": _4, "s3-us-east-2": _4, "s3-us-gov-east-1": _4, "s3-us-gov-west-1": _4, "s3-us-west-1": _4, "s3-us-west-2": _4, "s3-website-ap-northeast-1": _4, "s3-website-ap-southeast-1": _4, "s3-website-ap-southeast-2": _4, "s3-website-eu-west-1": _4, "s3-website-sa-east-1": _4, "s3-website-us-east-1": _4, "s3-website-us-gov-west-1": _4, "s3-website-us-west-1": _4, "s3-website-us-west-2": _4, "elb": _7 }], "amazoncognito": [0, { "af-south-1": _37, "ap-east-1": _37, "ap-northeast-1": _37, "ap-northeast-2": _37, "ap-northeast-3": _37, "ap-south-1": _37, "ap-south-2": _37, "ap-southeast-1": _37, "ap-southeast-2": _37, "ap-southeast-3": _37, "ap-southeast-4": _37, "ap-southeast-5": _37, "ca-central-1": _37, "ca-west-1": _37, "eu-central-1": _37, "eu-central-2": _37, "eu-north-1": _37, "eu-south-1": _37, "eu-south-2": _37, "eu-west-1": _37, "eu-west-2": _37, "eu-west-3": _37, "il-central-1": _37, "me-central-1": _37, "me-south-1": _37, "sa-east-1": _37, "us-east-1": _38, "us-east-2": _38, "us-gov-east-1": _39, "us-gov-west-1": _39, "us-west-1": _38, "us-west-2": _38 }], "amplifyapp": _4, "awsapprunner": _7, "awsapps": _4, "elasticbeanstalk": [2, { "af-south-1": _4, "ap-east-1": _4, "ap-northeast-1": _4, "ap-northeast-2": _4, "ap-northeast-3": _4, "ap-south-1": _4, "ap-southeast-1": _4, "ap-southeast-2": _4, "ap-southeast-3": _4, "ca-central-1": _4, "eu-central-1": _4, "eu-north-1": _4, "eu-south-1": _4, "eu-west-1": _4, "eu-west-2": _4, "eu-west-3": _4, "il-central-1": _4, "me-south-1": _4, "sa-east-1": _4, "us-east-1": _4, "us-east-2": _4, "us-gov-east-1": _4, "us-gov-west-1": _4, "us-west-1": _4, "us-west-2": _4 }], "awsglobalaccelerator": _4, "siiites": _4, "appspacehosted": _4, "appspaceusercontent": _4, "on-aptible": _4, "myasustor": _4, "balena-devices": _4, "boutir": _4, "bplaced": _4, "cafjs": _4, "canva-apps": _4, "cdn77-storage": _4, "br": _4, "cn": _4, "de": _4, "eu": _4, "jpn": _4, "mex": _4, "ru": _4, "sa": _4, "uk": _4, "us": _4, "za": _4, "clever-cloud": [0, { "services": _7 }], "dnsabr": _4, "ip-ddns": _4, "jdevcloud": _4, "wpdevcloud": _4, "cf-ipfs": _4, "cloudflare-ipfs": _4, "trycloudflare": _4, "co": _4, "devinapps": _7, "builtwithdark": _4, "datadetect": [0, { "demo": _4, "instance": _4 }], "dattolocal": _4, "dattorelay": _4, "dattoweb": _4, "mydatto": _4, "digitaloceanspaces": _7, "discordsays": _4, "discordsez": _4, "drayddns": _4, "dreamhosters": _4, "durumis": _4, "mydrobo": _4, "blogdns": _4, "cechire": _4, "dnsalias": _4, "dnsdojo": _4, "doesntexist": _4, "dontexist": _4, "doomdns": _4, "dyn-o-saur": _4, "dynalias": _4, "dyndns-at-home": _4, "dyndns-at-work": _4, "dyndns-blog": _4, "dyndns-free": _4, "dyndns-home": _4, "dyndns-ip": _4, "dyndns-mail": _4, "dyndns-office": _4, "dyndns-pics": _4, "dyndns-remote": _4, "dyndns-server": _4, "dyndns-web": _4, "dyndns-wiki": _4, "dyndns-work": _4, "est-a-la-maison": _4, "est-a-la-masion": _4, "est-le-patron": _4, "est-mon-blogueur": _4, "from-ak": _4, "from-al": _4, "from-ar": _4, "from-ca": _4, "from-ct": _4, "from-dc": _4, "from-de": _4, "from-fl": _4, "from-ga": _4, "from-hi": _4, "from-ia": _4, "from-id": _4, "from-il": _4, "from-in": _4, "from-ks": _4, "from-ky": _4, "from-ma": _4, "from-md": _4, "from-mi": _4, "from-mn": _4, "from-mo": _4, "from-ms": _4, "from-mt": _4, "from-nc": _4, "from-nd": _4, "from-ne": _4, "from-nh": _4, "from-nj": _4, "from-nm": _4, "from-nv": _4, "from-oh": _4, "from-ok": _4, "from-or": _4, "from-pa": _4, "from-pr": _4, "from-ri": _4, "from-sc": _4, "from-sd": _4, "from-tn": _4, "from-tx": _4, "from-ut": _4, "from-va": _4, "from-vt": _4, "from-wa": _4, "from-wi": _4, "from-wv": _4, "from-wy": _4, "getmyip": _4, "gotdns": _4, "hobby-site": _4, "homelinux": _4, "homeunix": _4, "iamallama": _4, "is-a-anarchist": _4, "is-a-blogger": _4, "is-a-bookkeeper": _4, "is-a-bulls-fan": _4, "is-a-caterer": _4, "is-a-chef": _4, "is-a-conservative": _4, "is-a-cpa": _4, "is-a-cubicle-slave": _4, "is-a-democrat": _4, "is-a-designer": _4, "is-a-doctor": _4, "is-a-financialadvisor": _4, "is-a-geek": _4, "is-a-green": _4, "is-a-guru": _4, "is-a-hard-worker": _4, "is-a-hunter": _4, "is-a-landscaper": _4, "is-a-lawyer": _4, "is-a-liberal": _4, "is-a-libertarian": _4, "is-a-llama": _4, "is-a-musician": _4, "is-a-nascarfan": _4, "is-a-nurse": _4, "is-a-painter": _4, "is-a-personaltrainer": _4, "is-a-photographer": _4, "is-a-player": _4, "is-a-republican": _4, "is-a-rockstar": _4, "is-a-socialist": _4, "is-a-student": _4, "is-a-teacher": _4, "is-a-techie": _4, "is-a-therapist": _4, "is-an-accountant": _4, "is-an-actor": _4, "is-an-actress": _4, "is-an-anarchist": _4, "is-an-artist": _4, "is-an-engineer": _4, "is-an-entertainer": _4, "is-certified": _4, "is-gone": _4, "is-into-anime": _4, "is-into-cars": _4, "is-into-cartoons": _4, "is-into-games": _4, "is-leet": _4, "is-not-certified": _4, "is-slick": _4, "is-uberleet": _4, "is-with-theband": _4, "isa-geek": _4, "isa-hockeynut": _4, "issmarterthanyou": _4, "likes-pie": _4, "likescandy": _4, "neat-url": _4, "saves-the-whales": _4, "selfip": _4, "sells-for-less": _4, "sells-for-u": _4, "servebbs": _4, "simple-url": _4, "space-to-rent": _4, "teaches-yoga": _4, "writesthisblog": _4, "ddnsfree": _4, "ddnsgeek": _4, "giize": _4, "gleeze": _4, "kozow": _4, "loseyourip": _4, "ooguy": _4, "theworkpc": _4, "mytuleap": _4, "tuleap-partners": _4, "encoreapi": _4, "evennode": [0, { "eu-1": _4, "eu-2": _4, "eu-3": _4, "eu-4": _4, "us-1": _4, "us-2": _4, "us-3": _4, "us-4": _4 }], "onfabrica": _4, "fastly-edge": _4, "fastly-terrarium": _4, "fastvps-server": _4, "mydobiss": _4, "firebaseapp": _4, "fldrv": _4, "forgeblocks": _4, "framercanvas": _4, "freebox-os": _4, "freeboxos": _4, "freemyip": _4, "aliases121": _4, "gentapps": _4, "gentlentapis": _4, "githubusercontent": _4, "0emm": _7, "appspot": [2, { "r": _7 }], "blogspot": _4, "codespot": _4, "googleapis": _4, "googlecode": _4, "pagespeedmobilizer": _4, "withgoogle": _4, "withyoutube": _4, "grayjayleagues": _4, "hatenablog": _4, "hatenadiary": _4, "herokuapp": _4, "gr": _4, "smushcdn": _4, "wphostedmail": _4, "wpmucdn": _4, "pixolino": _4, "apps-1and1": _4, "live-website": _4, "dopaas": _4, "hosted-by-previder": _41, "hosteur": [0, { "rag-cloud": _4, "rag-cloud-ch": _4 }], "ik-server": [0, { "jcloud": _4, "jcloud-ver-jpc": _4 }], "jelastic": [0, { "demo": _4 }], "massivegrid": _41, "wafaicloud": [0, { "jed": _4, "ryd": _4 }], "webadorsite": _4, "joyent": [0, { "cns": _7 }], "lpusercontent": _4, "linode": [0, { "members": _4, "nodebalancer": _7 }], "linodeobjects": _7, "linodeusercontent": [0, { "ip": _4 }], "localtonet": _4, "lovableproject": _4, "barsycenter": _4, "barsyonline": _4, "modelscape": _4, "mwcloudnonprod": _4, "polyspace": _4, "mazeplay": _4, "miniserver": _4, "atmeta": _4, "fbsbx": _40, "meteorapp": _42, "routingthecloud": _4, "mydbserver": _4, "hostedpi": _4, "mythic-beasts": [0, { "caracal": _4, "customer": _4, "fentiger": _4, "lynx": _4, "ocelot": _4, "oncilla": _4, "onza": _4, "sphinx": _4, "vs": _4, "x": _4, "yali": _4 }], "nospamproxy": [0, { "cloud": [2, { "o365": _4 }] }], "4u": _4, "nfshost": _4, "3utilities": _4, "blogsyte": _4, "ciscofreak": _4, "damnserver": _4, "ddnsking": _4, "ditchyourip": _4, "dnsiskinky": _4, "dynns": _4, "geekgalaxy": _4, "health-carereform": _4, "homesecuritymac": _4, "homesecuritypc": _4, "myactivedirectory": _4, "mysecuritycamera": _4, "myvnc": _4, "net-freaks": _4, "onthewifi": _4, "point2this": _4, "quicksytes": _4, "securitytactics": _4, "servebeer": _4, "servecounterstrike": _4, "serveexchange": _4, "serveftp": _4, "servegame": _4, "servehalflife": _4, "servehttp": _4, "servehumour": _4, "serveirc": _4, "servemp3": _4, "servep2p": _4, "servepics": _4, "servequake": _4, "servesarcasm": _4, "stufftoread": _4, "unusualperson": _4, "workisboring": _4, "myiphost": _4, "observableusercontent": [0, { "static": _4 }], "simplesite": _4, "orsites": _4, "operaunite": _4, "customer-oci": [0, { "*": _4, "oci": _7, "ocp": _7, "ocs": _7 }], "oraclecloudapps": _7, "oraclegovcloudapps": _7, "authgear-staging": _4, "authgearapps": _4, "skygearapp": _4, "outsystemscloud": _4, "ownprovider": _4, "pgfog": _4, "pagexl": _4, "gotpantheon": _4, "paywhirl": _7, "upsunapp": _4, "postman-echo": _4, "prgmr": [0, { "xen": _4 }], "pythonanywhere": _42, "qa2": _4, "alpha-myqnapcloud": _4, "dev-myqnapcloud": _4, "mycloudnas": _4, "mynascloud": _4, "myqnapcloud": _4, "qualifioapp": _4, "ladesk": _4, "qbuser": _4, "quipelements": _7, "rackmaze": _4, "readthedocs-hosted": _4, "rhcloud": _4, "onrender": _4, "render": _43, "subsc-pay": _4, "180r": _4, "dojin": _4, "sakuratan": _4, "sakuraweb": _4, "x0": _4, "code": [0, { "builder": _7, "dev-builder": _7, "stg-builder": _7 }], "salesforce": [0, { "platform": [0, { "code-builder-stg": [0, { "test": [0, { "001": _7 }] }] }] }], "logoip": _4, "scrysec": _4, "firewall-gateway": _4, "myshopblocks": _4, "myshopify": _4, "shopitsite": _4, "1kapp": _4, "appchizi": _4, "applinzi": _4, "sinaapp": _4, "vipsinaapp": _4, "streamlitapp": _4, "try-snowplow": _4, "playstation-cloud": _4, "myspreadshop": _4, "w-corp-staticblitz": _4, "w-credentialless-staticblitz": _4, "w-staticblitz": _4, "stackhero-network": _4, "stdlib": [0, { "api": _4 }], "strapiapp": [2, { "media": _4 }], "streak-link": _4, "streaklinks": _4, "streakusercontent": _4, "temp-dns": _4, "dsmynas": _4, "familyds": _4, "mytabit": _4, "taveusercontent": _4, "tb-hosting": _44, "reservd": _4, "thingdustdata": _4, "townnews-staging": _4, "typeform": [0, { "pro": _4 }], "hk": _4, "it": _4, "deus-canvas": _4, "vultrobjects": _7, "wafflecell": _4, "hotelwithflight": _4, "reserve-online": _4, "cprapid": _4, "pleskns": _4, "remotewd": _4, "wiardweb": [0, { "pages": _4 }], "wixsite": _4, "wixstudio": _4, "messwithdns": _4, "woltlab-demo": _4, "wpenginepowered": [2, { "js": _4 }], "xnbay": [2, { "u2": _4, "u2-local": _4 }], "yolasite": _4 }], "coop": _3, "cr": [1, { "ac": _3, "co": _3, "ed": _3, "fi": _3, "go": _3, "or": _3, "sa": _3 }], "cu": [1, { "com": _3, "edu": _3, "gob": _3, "inf": _3, "nat": _3, "net": _3, "org": _3 }], "cv": [1, { "com": _3, "edu": _3, "id": _3, "int": _3, "net": _3, "nome": _3, "org": _3, "publ": _3 }], "cw": _45, "cx": [1, { "gov": _3, "cloudns": _4, "ath": _4, "info": _4, "assessments": _4, "calculators": _4, "funnels": _4, "paynow": _4, "quizzes": _4, "researched": _4, "tests": _4 }], "cy": [1, { "ac": _3, "biz": _3, "com": [1, { "scaleforce": _46 }], "ekloges": _3, "gov": _3, "ltd": _3, "mil": _3, "net": _3, "org": _3, "press": _3, "pro": _3, "tm": _3 }], "cz": [1, { "contentproxy9": [0, { "rsc": _4 }], "realm": _4, "e4": _4, "co": _4, "metacentrum": [0, { "cloud": _7, "custom": _4 }], "muni": [0, { "cloud": [0, { "flt": _4, "usr": _4 }] }] }], "de": [1, { "bplaced": _4, "square7": _4, "com": _4, "cosidns": _47, "dnsupdater": _4, "dynamisches-dns": _4, "internet-dns": _4, "l-o-g-i-n": _4, "ddnss": [2, { "dyn": _4, "dyndns": _4 }], "dyn-ip24": _4, "dyndns1": _4, "home-webserver": [2, { "dyn": _4 }], "myhome-server": _4, "dnshome": _4, "fuettertdasnetz": _4, "isteingeek": _4, "istmein": _4, "lebtimnetz": _4, "leitungsen": _4, "traeumtgerade": _4, "frusky": _7, "goip": _4, "xn--gnstigbestellen-zvb": _4, "g\xFCnstigbestellen": _4, "xn--gnstigliefern-wob": _4, "g\xFCnstigliefern": _4, "hs-heilbronn": [0, { "it": [0, { "pages": _4, "pages-research": _4 }] }], "dyn-berlin": _4, "in-berlin": _4, "in-brb": _4, "in-butter": _4, "in-dsl": _4, "in-vpn": _4, "iservschule": _4, "mein-iserv": _4, "schulplattform": _4, "schulserver": _4, "test-iserv": _4, "keymachine": _4, "git-repos": _4, "lcube-server": _4, "svn-repos": _4, "barsy": _4, "webspaceconfig": _4, "123webseite": _4, "rub": _4, "ruhr-uni-bochum": [2, { "noc": [0, { "io": _4 }] }], "logoip": _4, "firewall-gateway": _4, "my-gateway": _4, "my-router": _4, "spdns": _4, "speedpartner": [0, { "customer": _4 }], "myspreadshop": _4, "taifun-dns": _4, "12hp": _4, "2ix": _4, "4lima": _4, "lima-city": _4, "dd-dns": _4, "dray-dns": _4, "draydns": _4, "dyn-vpn": _4, "dynvpn": _4, "mein-vigor": _4, "my-vigor": _4, "my-wan": _4, "syno-ds": _4, "synology-diskstation": _4, "synology-ds": _4, "uberspace": _7, "virtual-user": _4, "virtualuser": _4, "community-pro": _4, "diskussionsbereich": _4 }], "dj": _3, "dk": [1, { "biz": _4, "co": _4, "firm": _4, "reg": _4, "store": _4, "123hjemmeside": _4, "myspreadshop": _4 }], "dm": _48, "do": [1, { "art": _3, "com": _3, "edu": _3, "gob": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "sld": _3, "web": _3 }], "dz": [1, { "art": _3, "asso": _3, "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "pol": _3, "soc": _3, "tm": _3 }], "ec": [1, { "com": _3, "edu": _3, "fin": _3, "gob": _3, "gov": _3, "info": _3, "k12": _3, "med": _3, "mil": _3, "net": _3, "org": _3, "pro": _3, "base": _4, "official": _4 }], "edu": [1, { "rit": [0, { "git-pages": _4 }] }], "ee": [1, { "aip": _3, "com": _3, "edu": _3, "fie": _3, "gov": _3, "lib": _3, "med": _3, "org": _3, "pri": _3, "riik": _3 }], "eg": [1, { "ac": _3, "com": _3, "edu": _3, "eun": _3, "gov": _3, "info": _3, "me": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "sci": _3, "sport": _3, "tv": _3 }], "er": _18, "es": [1, { "com": _3, "edu": _3, "gob": _3, "nom": _3, "org": _3, "123miweb": _4, "myspreadshop": _4 }], "et": [1, { "biz": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "name": _3, "net": _3, "org": _3 }], "eu": [1, { "airkitapps": _4, "cloudns": _4, "dogado": [0, { "jelastic": _4 }], "barsy": _4, "spdns": _4, "transurl": _7, "diskstation": _4 }], "fi": [1, { "aland": _3, "dy": _4, "xn--hkkinen-5wa": _4, "h\xE4kkinen": _4, "iki": _4, "cloudplatform": [0, { "fi": _4 }], "datacenter": [0, { "demo": _4, "paas": _4 }], "kapsi": _4, "123kotisivu": _4, "myspreadshop": _4 }], "fj": [1, { "ac": _3, "biz": _3, "com": _3, "gov": _3, "info": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "pro": _3 }], "fk": _18, "fm": [1, { "com": _3, "edu": _3, "net": _3, "org": _3, "radio": _4, "user": _7 }], "fo": _3, "fr": [1, { "asso": _3, "com": _3, "gouv": _3, "nom": _3, "prd": _3, "tm": _3, "avoues": _3, "cci": _3, "greta": _3, "huissier-justice": _3, "en-root": _4, "fbx-os": _4, "fbxos": _4, "freebox-os": _4, "freeboxos": _4, "goupile": _4, "123siteweb": _4, "on-web": _4, "chirurgiens-dentistes-en-france": _4, "dedibox": _4, "aeroport": _4, "avocat": _4, "chambagri": _4, "chirurgiens-dentistes": _4, "experts-comptables": _4, "medecin": _4, "notaires": _4, "pharmacien": _4, "port": _4, "veterinaire": _4, "myspreadshop": _4, "ynh": _4 }], "ga": _3, "gb": _3, "gd": [1, { "edu": _3, "gov": _3 }], "ge": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "pvt": _3, "school": _3 }], "gf": _3, "gg": [1, { "co": _3, "net": _3, "org": _3, "botdash": _4, "kaas": _4, "stackit": _4, "panel": [2, { "daemon": _4 }] }], "gh": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "org": _3 }], "gi": [1, { "com": _3, "edu": _3, "gov": _3, "ltd": _3, "mod": _3, "org": _3 }], "gl": [1, { "co": _3, "com": _3, "edu": _3, "net": _3, "org": _3, "biz": _4 }], "gm": _3, "gn": [1, { "ac": _3, "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3 }], "gov": _3, "gp": [1, { "asso": _3, "com": _3, "edu": _3, "mobi": _3, "net": _3, "org": _3 }], "gq": _3, "gr": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "barsy": _4, "simplesite": _4 }], "gs": _3, "gt": [1, { "com": _3, "edu": _3, "gob": _3, "ind": _3, "mil": _3, "net": _3, "org": _3 }], "gu": [1, { "com": _3, "edu": _3, "gov": _3, "guam": _3, "info": _3, "net": _3, "org": _3, "web": _3 }], "gw": _3, "gy": _48, "hk": [1, { "com": _3, "edu": _3, "gov": _3, "idv": _3, "net": _3, "org": _3, "xn--ciqpn": _3, "\u4E2A\u4EBA": _3, "xn--gmqw5a": _3, "\u500B\u4EBA": _3, "xn--55qx5d": _3, "\u516C\u53F8": _3, "xn--mxtq1m": _3, "\u653F\u5E9C": _3, "xn--lcvr32d": _3, "\u654E\u80B2": _3, "xn--wcvs22d": _3, "\u6559\u80B2": _3, "xn--gmq050i": _3, "\u7B87\u4EBA": _3, "xn--uc0atv": _3, "\u7D44\u7E54": _3, "xn--uc0ay4a": _3, "\u7D44\u7EC7": _3, "xn--od0alg": _3, "\u7DB2\u7D61": _3, "xn--zf0avx": _3, "\u7DB2\u7EDC": _3, "xn--mk0axi": _3, "\u7EC4\u7E54": _3, "xn--tn0ag": _3, "\u7EC4\u7EC7": _3, "xn--od0aq3b": _3, "\u7F51\u7D61": _3, "xn--io0a7i": _3, "\u7F51\u7EDC": _3, "inc": _4, "ltd": _4 }], "hm": _3, "hn": [1, { "com": _3, "edu": _3, "gob": _3, "mil": _3, "net": _3, "org": _3 }], "hr": [1, { "com": _3, "from": _3, "iz": _3, "name": _3, "brendly": _51 }], "ht": [1, { "adult": _3, "art": _3, "asso": _3, "com": _3, "coop": _3, "edu": _3, "firm": _3, "gouv": _3, "info": _3, "med": _3, "net": _3, "org": _3, "perso": _3, "pol": _3, "pro": _3, "rel": _3, "shop": _3, "rt": _4 }], "hu": [1, { "2000": _3, "agrar": _3, "bolt": _3, "casino": _3, "city": _3, "co": _3, "erotica": _3, "erotika": _3, "film": _3, "forum": _3, "games": _3, "hotel": _3, "info": _3, "ingatlan": _3, "jogasz": _3, "konyvelo": _3, "lakas": _3, "media": _3, "news": _3, "org": _3, "priv": _3, "reklam": _3, "sex": _3, "shop": _3, "sport": _3, "suli": _3, "szex": _3, "tm": _3, "tozsde": _3, "utazas": _3, "video": _3 }], "id": [1, { "ac": _3, "biz": _3, "co": _3, "desa": _3, "go": _3, "mil": _3, "my": _3, "net": _3, "or": _3, "ponpes": _3, "sch": _3, "web": _3, "zone": _4 }], "ie": [1, { "gov": _3, "myspreadshop": _4 }], "il": [1, { "ac": _3, "co": [1, { "ravpage": _4, "mytabit": _4, "tabitorder": _4 }], "gov": _3, "idf": _3, "k12": _3, "muni": _3, "net": _3, "org": _3 }], "xn--4dbrk0ce": [1, { "xn--4dbgdty6c": _3, "xn--5dbhl8d": _3, "xn--8dbq2a": _3, "xn--hebda8b": _3 }], "\u05D9\u05E9\u05E8\u05D0\u05DC": [1, { "\u05D0\u05E7\u05D3\u05DE\u05D9\u05D4": _3, "\u05D9\u05E9\u05D5\u05D1": _3, "\u05E6\u05D4\u05DC": _3, "\u05DE\u05DE\u05E9\u05DC": _3 }], "im": [1, { "ac": _3, "co": [1, { "ltd": _3, "plc": _3 }], "com": _3, "net": _3, "org": _3, "tt": _3, "tv": _3 }], "in": [1, { "5g": _3, "6g": _3, "ac": _3, "ai": _3, "am": _3, "bihar": _3, "biz": _3, "business": _3, "ca": _3, "cn": _3, "co": _3, "com": _3, "coop": _3, "cs": _3, "delhi": _3, "dr": _3, "edu": _3, "er": _3, "firm": _3, "gen": _3, "gov": _3, "gujarat": _3, "ind": _3, "info": _3, "int": _3, "internet": _3, "io": _3, "me": _3, "mil": _3, "net": _3, "nic": _3, "org": _3, "pg": _3, "post": _3, "pro": _3, "res": _3, "travel": _3, "tv": _3, "uk": _3, "up": _3, "us": _3, "cloudns": _4, "barsy": _4, "web": _4, "supabase": _4 }], "info": [1, { "cloudns": _4, "dynamic-dns": _4, "barrel-of-knowledge": _4, "barrell-of-knowledge": _4, "dyndns": _4, "for-our": _4, "groks-the": _4, "groks-this": _4, "here-for-more": _4, "knowsitall": _4, "selfip": _4, "webhop": _4, "barsy": _4, "mayfirst": _4, "mittwald": _4, "mittwaldserver": _4, "typo3server": _4, "dvrcam": _4, "ilovecollege": _4, "no-ip": _4, "forumz": _4, "nsupdate": _4, "dnsupdate": _4, "v-info": _4 }], "int": [1, { "eu": _3 }], "io": [1, { "2038": _4, "co": _3, "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "nom": _3, "org": _3, "on-acorn": _7, "myaddr": _4, "apigee": _4, "b-data": _4, "beagleboard": _4, "bitbucket": _4, "bluebite": _4, "boxfuse": _4, "brave": _8, "browsersafetymark": _4, "bubble": _52, "bubbleapps": _4, "bigv": [0, { "uk0": _4 }], "cleverapps": _4, "cloudbeesusercontent": _4, "dappnode": [0, { "dyndns": _4 }], "darklang": _4, "definima": _4, "dedyn": _4, "fh-muenster": _4, "shw": _4, "forgerock": [0, { "id": _4 }], "github": _4, "gitlab": _4, "lolipop": _4, "hasura-app": _4, "hostyhosting": _4, "hypernode": _4, "moonscale": _7, "beebyte": _41, "beebyteapp": [0, { "sekd1": _4 }], "jele": _4, "webthings": _4, "loginline": _4, "barsy": _4, "azurecontainer": _7, "ngrok": [2, { "ap": _4, "au": _4, "eu": _4, "in": _4, "jp": _4, "sa": _4, "us": _4 }], "nodeart": [0, { "stage": _4 }], "pantheonsite": _4, "pstmn": [2, { "mock": _4 }], "protonet": _4, "qcx": [2, { "sys": _7 }], "qoto": _4, "vaporcloud": _4, "myrdbx": _4, "rb-hosting": _44, "on-k3s": _7, "on-rio": _7, "readthedocs": _4, "resindevice": _4, "resinstaging": [0, { "devices": _4 }], "hzc": _4, "sandcats": _4, "scrypted": [0, { "client": _4 }], "mo-siemens": _4, "lair": _40, "stolos": _7, "musician": _4, "utwente": _4, "edugit": _4, "telebit": _4, "thingdust": [0, { "dev": _53, "disrec": _53, "prod": _54, "testing": _53 }], "tickets": _4, "webflow": _4, "webflowtest": _4, "editorx": _4, "wixstudio": _4, "basicserver": _4, "virtualserver": _4 }], "iq": _6, "ir": [1, { "ac": _3, "co": _3, "gov": _3, "id": _3, "net": _3, "org": _3, "sch": _3, "xn--mgba3a4f16a": _3, "\u0627\u06CC\u0631\u0627\u0646": _3, "xn--mgba3a4fra": _3, "\u0627\u064A\u0631\u0627\u0646": _3, "arvanedge": _4 }], "is": _3, "it": [1, { "edu": _3, "gov": _3, "abr": _3, "abruzzo": _3, "aosta-valley": _3, "aostavalley": _3, "bas": _3, "basilicata": _3, "cal": _3, "calabria": _3, "cam": _3, "campania": _3, "emilia-romagna": _3, "emiliaromagna": _3, "emr": _3, "friuli-v-giulia": _3, "friuli-ve-giulia": _3, "friuli-vegiulia": _3, "friuli-venezia-giulia": _3, "friuli-veneziagiulia": _3, "friuli-vgiulia": _3, "friuliv-giulia": _3, "friulive-giulia": _3, "friulivegiulia": _3, "friulivenezia-giulia": _3, "friuliveneziagiulia": _3, "friulivgiulia": _3, "fvg": _3, "laz": _3, "lazio": _3, "lig": _3, "liguria": _3, "lom": _3, "lombardia": _3, "lombardy": _3, "lucania": _3, "mar": _3, "marche": _3, "mol": _3, "molise": _3, "piedmont": _3, "piemonte": _3, "pmn": _3, "pug": _3, "puglia": _3, "sar": _3, "sardegna": _3, "sardinia": _3, "sic": _3, "sicilia": _3, "sicily": _3, "taa": _3, "tos": _3, "toscana": _3, "trentin-sud-tirol": _3, "xn--trentin-sd-tirol-rzb": _3, "trentin-s\xFCd-tirol": _3, "trentin-sudtirol": _3, "xn--trentin-sdtirol-7vb": _3, "trentin-s\xFCdtirol": _3, "trentin-sued-tirol": _3, "trentin-suedtirol": _3, "trentino": _3, "trentino-a-adige": _3, "trentino-aadige": _3, "trentino-alto-adige": _3, "trentino-altoadige": _3, "trentino-s-tirol": _3, "trentino-stirol": _3, "trentino-sud-tirol": _3, "xn--trentino-sd-tirol-c3b": _3, "trentino-s\xFCd-tirol": _3, "trentino-sudtirol": _3, "xn--trentino-sdtirol-szb": _3, "trentino-s\xFCdtirol": _3, "trentino-sued-tirol": _3, "trentino-suedtirol": _3, "trentinoa-adige": _3, "trentinoaadige": _3, "trentinoalto-adige": _3, "trentinoaltoadige": _3, "trentinos-tirol": _3, "trentinostirol": _3, "trentinosud-tirol": _3, "xn--trentinosd-tirol-rzb": _3, "trentinos\xFCd-tirol": _3, "trentinosudtirol": _3, "xn--trentinosdtirol-7vb": _3, "trentinos\xFCdtirol": _3, "trentinosued-tirol": _3, "trentinosuedtirol": _3, "trentinsud-tirol": _3, "xn--trentinsd-tirol-6vb": _3, "trentins\xFCd-tirol": _3, "trentinsudtirol": _3, "xn--trentinsdtirol-nsb": _3, "trentins\xFCdtirol": _3, "trentinsued-tirol": _3, "trentinsuedtirol": _3, "tuscany": _3, "umb": _3, "umbria": _3, "val-d-aosta": _3, "val-daosta": _3, "vald-aosta": _3, "valdaosta": _3, "valle-aosta": _3, "valle-d-aosta": _3, "valle-daosta": _3, "valleaosta": _3, "valled-aosta": _3, "valledaosta": _3, "vallee-aoste": _3, "xn--valle-aoste-ebb": _3, "vall\xE9e-aoste": _3, "vallee-d-aoste": _3, "xn--valle-d-aoste-ehb": _3, "vall\xE9e-d-aoste": _3, "valleeaoste": _3, "xn--valleaoste-e7a": _3, "vall\xE9eaoste": _3, "valleedaoste": _3, "xn--valledaoste-ebb": _3, "vall\xE9edaoste": _3, "vao": _3, "vda": _3, "ven": _3, "veneto": _3, "ag": _3, "agrigento": _3, "al": _3, "alessandria": _3, "alto-adige": _3, "altoadige": _3, "an": _3, "ancona": _3, "andria-barletta-trani": _3, "andria-trani-barletta": _3, "andriabarlettatrani": _3, "andriatranibarletta": _3, "ao": _3, "aosta": _3, "aoste": _3, "ap": _3, "aq": _3, "aquila": _3, "ar": _3, "arezzo": _3, "ascoli-piceno": _3, "ascolipiceno": _3, "asti": _3, "at": _3, "av": _3, "avellino": _3, "ba": _3, "balsan": _3, "balsan-sudtirol": _3, "xn--balsan-sdtirol-nsb": _3, "balsan-s\xFCdtirol": _3, "balsan-suedtirol": _3, "bari": _3, "barletta-trani-andria": _3, "barlettatraniandria": _3, "belluno": _3, "benevento": _3, "bergamo": _3, "bg": _3, "bi": _3, "biella": _3, "bl": _3, "bn": _3, "bo": _3, "bologna": _3, "bolzano": _3, "bolzano-altoadige": _3, "bozen": _3, "bozen-sudtirol": _3, "xn--bozen-sdtirol-2ob": _3, "bozen-s\xFCdtirol": _3, "bozen-suedtirol": _3, "br": _3, "brescia": _3, "brindisi": _3, "bs": _3, "bt": _3, "bulsan": _3, "bulsan-sudtirol": _3, "xn--bulsan-sdtirol-nsb": _3, "bulsan-s\xFCdtirol": _3, "bulsan-suedtirol": _3, "bz": _3, "ca": _3, "cagliari": _3, "caltanissetta": _3, "campidano-medio": _3, "campidanomedio": _3, "campobasso": _3, "carbonia-iglesias": _3, "carboniaiglesias": _3, "carrara-massa": _3, "carraramassa": _3, "caserta": _3, "catania": _3, "catanzaro": _3, "cb": _3, "ce": _3, "cesena-forli": _3, "xn--cesena-forl-mcb": _3, "cesena-forl\xEC": _3, "cesenaforli": _3, "xn--cesenaforl-i8a": _3, "cesenaforl\xEC": _3, "ch": _3, "chieti": _3, "ci": _3, "cl": _3, "cn": _3, "co": _3, "como": _3, "cosenza": _3, "cr": _3, "cremona": _3, "crotone": _3, "cs": _3, "ct": _3, "cuneo": _3, "cz": _3, "dell-ogliastra": _3, "dellogliastra": _3, "en": _3, "enna": _3, "fc": _3, "fe": _3, "fermo": _3, "ferrara": _3, "fg": _3, "fi": _3, "firenze": _3, "florence": _3, "fm": _3, "foggia": _3, "forli-cesena": _3, "xn--forl-cesena-fcb": _3, "forl\xEC-cesena": _3, "forlicesena": _3, "xn--forlcesena-c8a": _3, "forl\xECcesena": _3, "fr": _3, "frosinone": _3, "ge": _3, "genoa": _3, "genova": _3, "go": _3, "gorizia": _3, "gr": _3, "grosseto": _3, "iglesias-carbonia": _3, "iglesiascarbonia": _3, "im": _3, "imperia": _3, "is": _3, "isernia": _3, "kr": _3, "la-spezia": _3, "laquila": _3, "laspezia": _3, "latina": _3, "lc": _3, "le": _3, "lecce": _3, "lecco": _3, "li": _3, "livorno": _3, "lo": _3, "lodi": _3, "lt": _3, "lu": _3, "lucca": _3, "macerata": _3, "mantova": _3, "massa-carrara": _3, "massacarrara": _3, "matera": _3, "mb": _3, "mc": _3, "me": _3, "medio-campidano": _3, "mediocampidano": _3, "messina": _3, "mi": _3, "milan": _3, "milano": _3, "mn": _3, "mo": _3, "modena": _3, "monza": _3, "monza-brianza": _3, "monza-e-della-brianza": _3, "monzabrianza": _3, "monzaebrianza": _3, "monzaedellabrianza": _3, "ms": _3, "mt": _3, "na": _3, "naples": _3, "napoli": _3, "no": _3, "novara": _3, "nu": _3, "nuoro": _3, "og": _3, "ogliastra": _3, "olbia-tempio": _3, "olbiatempio": _3, "or": _3, "oristano": _3, "ot": _3, "pa": _3, "padova": _3, "padua": _3, "palermo": _3, "parma": _3, "pavia": _3, "pc": _3, "pd": _3, "pe": _3, "perugia": _3, "pesaro-urbino": _3, "pesarourbino": _3, "pescara": _3, "pg": _3, "pi": _3, "piacenza": _3, "pisa": _3, "pistoia": _3, "pn": _3, "po": _3, "pordenone": _3, "potenza": _3, "pr": _3, "prato": _3, "pt": _3, "pu": _3, "pv": _3, "pz": _3, "ra": _3, "ragusa": _3, "ravenna": _3, "rc": _3, "re": _3, "reggio-calabria": _3, "reggio-emilia": _3, "reggiocalabria": _3, "reggioemilia": _3, "rg": _3, "ri": _3, "rieti": _3, "rimini": _3, "rm": _3, "rn": _3, "ro": _3, "roma": _3, "rome": _3, "rovigo": _3, "sa": _3, "salerno": _3, "sassari": _3, "savona": _3, "si": _3, "siena": _3, "siracusa": _3, "so": _3, "sondrio": _3, "sp": _3, "sr": _3, "ss": _3, "xn--sdtirol-n2a": _3, "s\xFCdtirol": _3, "suedtirol": _3, "sv": _3, "ta": _3, "taranto": _3, "te": _3, "tempio-olbia": _3, "tempioolbia": _3, "teramo": _3, "terni": _3, "tn": _3, "to": _3, "torino": _3, "tp": _3, "tr": _3, "trani-andria-barletta": _3, "trani-barletta-andria": _3, "traniandriabarletta": _3, "tranibarlettaandria": _3, "trapani": _3, "trento": _3, "treviso": _3, "trieste": _3, "ts": _3, "turin": _3, "tv": _3, "ud": _3, "udine": _3, "urbino-pesaro": _3, "urbinopesaro": _3, "va": _3, "varese": _3, "vb": _3, "vc": _3, "ve": _3, "venezia": _3, "venice": _3, "verbania": _3, "vercelli": _3, "verona": _3, "vi": _3, "vibo-valentia": _3, "vibovalentia": _3, "vicenza": _3, "viterbo": _3, "vr": _3, "vs": _3, "vt": _3, "vv": _3, "12chars": _4, "ibxos": _4, "iliadboxos": _4, "neen": [0, { "jc": _4 }], "123homepage": _4, "16-b": _4, "32-b": _4, "64-b": _4, "myspreadshop": _4, "syncloud": _4 }], "je": [1, { "co": _3, "net": _3, "org": _3, "of": _4 }], "jm": _18, "jo": [1, { "agri": _3, "ai": _3, "com": _3, "edu": _3, "eng": _3, "fm": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "per": _3, "phd": _3, "sch": _3, "tv": _3 }], "jobs": _3, "jp": [1, { "ac": _3, "ad": _3, "co": _3, "ed": _3, "go": _3, "gr": _3, "lg": _3, "ne": [1, { "aseinet": _50, "gehirn": _4, "ivory": _4, "mail-box": _4, "mints": _4, "mokuren": _4, "opal": _4, "sakura": _4, "sumomo": _4, "topaz": _4 }], "or": _3, "aichi": [1, { "aisai": _3, "ama": _3, "anjo": _3, "asuke": _3, "chiryu": _3, "chita": _3, "fuso": _3, "gamagori": _3, "handa": _3, "hazu": _3, "hekinan": _3, "higashiura": _3, "ichinomiya": _3, "inazawa": _3, "inuyama": _3, "isshiki": _3, "iwakura": _3, "kanie": _3, "kariya": _3, "kasugai": _3, "kira": _3, "kiyosu": _3, "komaki": _3, "konan": _3, "kota": _3, "mihama": _3, "miyoshi": _3, "nishio": _3, "nisshin": _3, "obu": _3, "oguchi": _3, "oharu": _3, "okazaki": _3, "owariasahi": _3, "seto": _3, "shikatsu": _3, "shinshiro": _3, "shitara": _3, "tahara": _3, "takahama": _3, "tobishima": _3, "toei": _3, "togo": _3, "tokai": _3, "tokoname": _3, "toyoake": _3, "toyohashi": _3, "toyokawa": _3, "toyone": _3, "toyota": _3, "tsushima": _3, "yatomi": _3 }], "akita": [1, { "akita": _3, "daisen": _3, "fujisato": _3, "gojome": _3, "hachirogata": _3, "happou": _3, "higashinaruse": _3, "honjo": _3, "honjyo": _3, "ikawa": _3, "kamikoani": _3, "kamioka": _3, "katagami": _3, "kazuno": _3, "kitaakita": _3, "kosaka": _3, "kyowa": _3, "misato": _3, "mitane": _3, "moriyoshi": _3, "nikaho": _3, "noshiro": _3, "odate": _3, "oga": _3, "ogata": _3, "semboku": _3, "yokote": _3, "yurihonjo": _3 }], "aomori": [1, { "aomori": _3, "gonohe": _3, "hachinohe": _3, "hashikami": _3, "hiranai": _3, "hirosaki": _3, "itayanagi": _3, "kuroishi": _3, "misawa": _3, "mutsu": _3, "nakadomari": _3, "noheji": _3, "oirase": _3, "owani": _3, "rokunohe": _3, "sannohe": _3, "shichinohe": _3, "shingo": _3, "takko": _3, "towada": _3, "tsugaru": _3, "tsuruta": _3 }], "chiba": [1, { "abiko": _3, "asahi": _3, "chonan": _3, "chosei": _3, "choshi": _3, "chuo": _3, "funabashi": _3, "futtsu": _3, "hanamigawa": _3, "ichihara": _3, "ichikawa": _3, "ichinomiya": _3, "inzai": _3, "isumi": _3, "kamagaya": _3, "kamogawa": _3, "kashiwa": _3, "katori": _3, "katsuura": _3, "kimitsu": _3, "kisarazu": _3, "kozaki": _3, "kujukuri": _3, "kyonan": _3, "matsudo": _3, "midori": _3, "mihama": _3, "minamiboso": _3, "mobara": _3, "mutsuzawa": _3, "nagara": _3, "nagareyama": _3, "narashino": _3, "narita": _3, "noda": _3, "oamishirasato": _3, "omigawa": _3, "onjuku": _3, "otaki": _3, "sakae": _3, "sakura": _3, "shimofusa": _3, "shirako": _3, "shiroi": _3, "shisui": _3, "sodegaura": _3, "sosa": _3, "tako": _3, "tateyama": _3, "togane": _3, "tohnosho": _3, "tomisato": _3, "urayasu": _3, "yachimata": _3, "yachiyo": _3, "yokaichiba": _3, "yokoshibahikari": _3, "yotsukaido": _3 }], "ehime": [1, { "ainan": _3, "honai": _3, "ikata": _3, "imabari": _3, "iyo": _3, "kamijima": _3, "kihoku": _3, "kumakogen": _3, "masaki": _3, "matsuno": _3, "matsuyama": _3, "namikata": _3, "niihama": _3, "ozu": _3, "saijo": _3, "seiyo": _3, "shikokuchuo": _3, "tobe": _3, "toon": _3, "uchiko": _3, "uwajima": _3, "yawatahama": _3 }], "fukui": [1, { "echizen": _3, "eiheiji": _3, "fukui": _3, "ikeda": _3, "katsuyama": _3, "mihama": _3, "minamiechizen": _3, "obama": _3, "ohi": _3, "ono": _3, "sabae": _3, "sakai": _3, "takahama": _3, "tsuruga": _3, "wakasa": _3 }], "fukuoka": [1, { "ashiya": _3, "buzen": _3, "chikugo": _3, "chikuho": _3, "chikujo": _3, "chikushino": _3, "chikuzen": _3, "chuo": _3, "dazaifu": _3, "fukuchi": _3, "hakata": _3, "higashi": _3, "hirokawa": _3, "hisayama": _3, "iizuka": _3, "inatsuki": _3, "kaho": _3, "kasuga": _3, "kasuya": _3, "kawara": _3, "keisen": _3, "koga": _3, "kurate": _3, "kurogi": _3, "kurume": _3, "minami": _3, "miyako": _3, "miyama": _3, "miyawaka": _3, "mizumaki": _3, "munakata": _3, "nakagawa": _3, "nakama": _3, "nishi": _3, "nogata": _3, "ogori": _3, "okagaki": _3, "okawa": _3, "oki": _3, "omuta": _3, "onga": _3, "onojo": _3, "oto": _3, "saigawa": _3, "sasaguri": _3, "shingu": _3, "shinyoshitomi": _3, "shonai": _3, "soeda": _3, "sue": _3, "tachiarai": _3, "tagawa": _3, "takata": _3, "toho": _3, "toyotsu": _3, "tsuiki": _3, "ukiha": _3, "umi": _3, "usui": _3, "yamada": _3, "yame": _3, "yanagawa": _3, "yukuhashi": _3 }], "fukushima": [1, { "aizubange": _3, "aizumisato": _3, "aizuwakamatsu": _3, "asakawa": _3, "bandai": _3, "date": _3, "fukushima": _3, "furudono": _3, "futaba": _3, "hanawa": _3, "higashi": _3, "hirata": _3, "hirono": _3, "iitate": _3, "inawashiro": _3, "ishikawa": _3, "iwaki": _3, "izumizaki": _3, "kagamiishi": _3, "kaneyama": _3, "kawamata": _3, "kitakata": _3, "kitashiobara": _3, "koori": _3, "koriyama": _3, "kunimi": _3, "miharu": _3, "mishima": _3, "namie": _3, "nango": _3, "nishiaizu": _3, "nishigo": _3, "okuma": _3, "omotego": _3, "ono": _3, "otama": _3, "samegawa": _3, "shimogo": _3, "shirakawa": _3, "showa": _3, "soma": _3, "sukagawa": _3, "taishin": _3, "tamakawa": _3, "tanagura": _3, "tenei": _3, "yabuki": _3, "yamato": _3, "yamatsuri": _3, "yanaizu": _3, "yugawa": _3 }], "gifu": [1, { "anpachi": _3, "ena": _3, "gifu": _3, "ginan": _3, "godo": _3, "gujo": _3, "hashima": _3, "hichiso": _3, "hida": _3, "higashishirakawa": _3, "ibigawa": _3, "ikeda": _3, "kakamigahara": _3, "kani": _3, "kasahara": _3, "kasamatsu": _3, "kawaue": _3, "kitagata": _3, "mino": _3, "minokamo": _3, "mitake": _3, "mizunami": _3, "motosu": _3, "nakatsugawa": _3, "ogaki": _3, "sakahogi": _3, "seki": _3, "sekigahara": _3, "shirakawa": _3, "tajimi": _3, "takayama": _3, "tarui": _3, "toki": _3, "tomika": _3, "wanouchi": _3, "yamagata": _3, "yaotsu": _3, "yoro": _3 }], "gunma": [1, { "annaka": _3, "chiyoda": _3, "fujioka": _3, "higashiagatsuma": _3, "isesaki": _3, "itakura": _3, "kanna": _3, "kanra": _3, "katashina": _3, "kawaba": _3, "kiryu": _3, "kusatsu": _3, "maebashi": _3, "meiwa": _3, "midori": _3, "minakami": _3, "naganohara": _3, "nakanojo": _3, "nanmoku": _3, "numata": _3, "oizumi": _3, "ora": _3, "ota": _3, "shibukawa": _3, "shimonita": _3, "shinto": _3, "showa": _3, "takasaki": _3, "takayama": _3, "tamamura": _3, "tatebayashi": _3, "tomioka": _3, "tsukiyono": _3, "tsumagoi": _3, "ueno": _3, "yoshioka": _3 }], "hiroshima": [1, { "asaminami": _3, "daiwa": _3, "etajima": _3, "fuchu": _3, "fukuyama": _3, "hatsukaichi": _3, "higashihiroshima": _3, "hongo": _3, "jinsekikogen": _3, "kaita": _3, "kui": _3, "kumano": _3, "kure": _3, "mihara": _3, "miyoshi": _3, "naka": _3, "onomichi": _3, "osakikamijima": _3, "otake": _3, "saka": _3, "sera": _3, "seranishi": _3, "shinichi": _3, "shobara": _3, "takehara": _3 }], "hokkaido": [1, { "abashiri": _3, "abira": _3, "aibetsu": _3, "akabira": _3, "akkeshi": _3, "asahikawa": _3, "ashibetsu": _3, "ashoro": _3, "assabu": _3, "atsuma": _3, "bibai": _3, "biei": _3, "bifuka": _3, "bihoro": _3, "biratori": _3, "chippubetsu": _3, "chitose": _3, "date": _3, "ebetsu": _3, "embetsu": _3, "eniwa": _3, "erimo": _3, "esan": _3, "esashi": _3, "fukagawa": _3, "fukushima": _3, "furano": _3, "furubira": _3, "haboro": _3, "hakodate": _3, "hamatonbetsu": _3, "hidaka": _3, "higashikagura": _3, "higashikawa": _3, "hiroo": _3, "hokuryu": _3, "hokuto": _3, "honbetsu": _3, "horokanai": _3, "horonobe": _3, "ikeda": _3, "imakane": _3, "ishikari": _3, "iwamizawa": _3, "iwanai": _3, "kamifurano": _3, "kamikawa": _3, "kamishihoro": _3, "kamisunagawa": _3, "kamoenai": _3, "kayabe": _3, "kembuchi": _3, "kikonai": _3, "kimobetsu": _3, "kitahiroshima": _3, "kitami": _3, "kiyosato": _3, "koshimizu": _3, "kunneppu": _3, "kuriyama": _3, "kuromatsunai": _3, "kushiro": _3, "kutchan": _3, "kyowa": _3, "mashike": _3, "matsumae": _3, "mikasa": _3, "minamifurano": _3, "mombetsu": _3, "moseushi": _3, "mukawa": _3, "muroran": _3, "naie": _3, "nakagawa": _3, "nakasatsunai": _3, "nakatombetsu": _3, "nanae": _3, "nanporo": _3, "nayoro": _3, "nemuro": _3, "niikappu": _3, "niki": _3, "nishiokoppe": _3, "noboribetsu": _3, "numata": _3, "obihiro": _3, "obira": _3, "oketo": _3, "okoppe": _3, "otaru": _3, "otobe": _3, "otofuke": _3, "otoineppu": _3, "oumu": _3, "ozora": _3, "pippu": _3, "rankoshi": _3, "rebun": _3, "rikubetsu": _3, "rishiri": _3, "rishirifuji": _3, "saroma": _3, "sarufutsu": _3, "shakotan": _3, "shari": _3, "shibecha": _3, "shibetsu": _3, "shikabe": _3, "shikaoi": _3, "shimamaki": _3, "shimizu": _3, "shimokawa": _3, "shinshinotsu": _3, "shintoku": _3, "shiranuka": _3, "shiraoi": _3, "shiriuchi": _3, "sobetsu": _3, "sunagawa": _3, "taiki": _3, "takasu": _3, "takikawa": _3, "takinoue": _3, "teshikaga": _3, "tobetsu": _3, "tohma": _3, "tomakomai": _3, "tomari": _3, "toya": _3, "toyako": _3, "toyotomi": _3, "toyoura": _3, "tsubetsu": _3, "tsukigata": _3, "urakawa": _3, "urausu": _3, "uryu": _3, "utashinai": _3, "wakkanai": _3, "wassamu": _3, "yakumo": _3, "yoichi": _3 }], "hyogo": [1, { "aioi": _3, "akashi": _3, "ako": _3, "amagasaki": _3, "aogaki": _3, "asago": _3, "ashiya": _3, "awaji": _3, "fukusaki": _3, "goshiki": _3, "harima": _3, "himeji": _3, "ichikawa": _3, "inagawa": _3, "itami": _3, "kakogawa": _3, "kamigori": _3, "kamikawa": _3, "kasai": _3, "kasuga": _3, "kawanishi": _3, "miki": _3, "minamiawaji": _3, "nishinomiya": _3, "nishiwaki": _3, "ono": _3, "sanda": _3, "sannan": _3, "sasayama": _3, "sayo": _3, "shingu": _3, "shinonsen": _3, "shiso": _3, "sumoto": _3, "taishi": _3, "taka": _3, "takarazuka": _3, "takasago": _3, "takino": _3, "tamba": _3, "tatsuno": _3, "toyooka": _3, "yabu": _3, "yashiro": _3, "yoka": _3, "yokawa": _3 }], "ibaraki": [1, { "ami": _3, "asahi": _3, "bando": _3, "chikusei": _3, "daigo": _3, "fujishiro": _3, "hitachi": _3, "hitachinaka": _3, "hitachiomiya": _3, "hitachiota": _3, "ibaraki": _3, "ina": _3, "inashiki": _3, "itako": _3, "iwama": _3, "joso": _3, "kamisu": _3, "kasama": _3, "kashima": _3, "kasumigaura": _3, "koga": _3, "miho": _3, "mito": _3, "moriya": _3, "naka": _3, "namegata": _3, "oarai": _3, "ogawa": _3, "omitama": _3, "ryugasaki": _3, "sakai": _3, "sakuragawa": _3, "shimodate": _3, "shimotsuma": _3, "shirosato": _3, "sowa": _3, "suifu": _3, "takahagi": _3, "tamatsukuri": _3, "tokai": _3, "tomobe": _3, "tone": _3, "toride": _3, "tsuchiura": _3, "tsukuba": _3, "uchihara": _3, "ushiku": _3, "yachiyo": _3, "yamagata": _3, "yawara": _3, "yuki": _3 }], "ishikawa": [1, { "anamizu": _3, "hakui": _3, "hakusan": _3, "kaga": _3, "kahoku": _3, "kanazawa": _3, "kawakita": _3, "komatsu": _3, "nakanoto": _3, "nanao": _3, "nomi": _3, "nonoichi": _3, "noto": _3, "shika": _3, "suzu": _3, "tsubata": _3, "tsurugi": _3, "uchinada": _3, "wajima": _3 }], "iwate": [1, { "fudai": _3, "fujisawa": _3, "hanamaki": _3, "hiraizumi": _3, "hirono": _3, "ichinohe": _3, "ichinoseki": _3, "iwaizumi": _3, "iwate": _3, "joboji": _3, "kamaishi": _3, "kanegasaki": _3, "karumai": _3, "kawai": _3, "kitakami": _3, "kuji": _3, "kunohe": _3, "kuzumaki": _3, "miyako": _3, "mizusawa": _3, "morioka": _3, "ninohe": _3, "noda": _3, "ofunato": _3, "oshu": _3, "otsuchi": _3, "rikuzentakata": _3, "shiwa": _3, "shizukuishi": _3, "sumita": _3, "tanohata": _3, "tono": _3, "yahaba": _3, "yamada": _3 }], "kagawa": [1, { "ayagawa": _3, "higashikagawa": _3, "kanonji": _3, "kotohira": _3, "manno": _3, "marugame": _3, "mitoyo": _3, "naoshima": _3, "sanuki": _3, "tadotsu": _3, "takamatsu": _3, "tonosho": _3, "uchinomi": _3, "utazu": _3, "zentsuji": _3 }], "kagoshima": [1, { "akune": _3, "amami": _3, "hioki": _3, "isa": _3, "isen": _3, "izumi": _3, "kagoshima": _3, "kanoya": _3, "kawanabe": _3, "kinko": _3, "kouyama": _3, "makurazaki": _3, "matsumoto": _3, "minamitane": _3, "nakatane": _3, "nishinoomote": _3, "satsumasendai": _3, "soo": _3, "tarumizu": _3, "yusui": _3 }], "kanagawa": [1, { "aikawa": _3, "atsugi": _3, "ayase": _3, "chigasaki": _3, "ebina": _3, "fujisawa": _3, "hadano": _3, "hakone": _3, "hiratsuka": _3, "isehara": _3, "kaisei": _3, "kamakura": _3, "kiyokawa": _3, "matsuda": _3, "minamiashigara": _3, "miura": _3, "nakai": _3, "ninomiya": _3, "odawara": _3, "oi": _3, "oiso": _3, "sagamihara": _3, "samukawa": _3, "tsukui": _3, "yamakita": _3, "yamato": _3, "yokosuka": _3, "yugawara": _3, "zama": _3, "zushi": _3 }], "kochi": [1, { "aki": _3, "geisei": _3, "hidaka": _3, "higashitsuno": _3, "ino": _3, "kagami": _3, "kami": _3, "kitagawa": _3, "kochi": _3, "mihara": _3, "motoyama": _3, "muroto": _3, "nahari": _3, "nakamura": _3, "nankoku": _3, "nishitosa": _3, "niyodogawa": _3, "ochi": _3, "okawa": _3, "otoyo": _3, "otsuki": _3, "sakawa": _3, "sukumo": _3, "susaki": _3, "tosa": _3, "tosashimizu": _3, "toyo": _3, "tsuno": _3, "umaji": _3, "yasuda": _3, "yusuhara": _3 }], "kumamoto": [1, { "amakusa": _3, "arao": _3, "aso": _3, "choyo": _3, "gyokuto": _3, "kamiamakusa": _3, "kikuchi": _3, "kumamoto": _3, "mashiki": _3, "mifune": _3, "minamata": _3, "minamioguni": _3, "nagasu": _3, "nishihara": _3, "oguni": _3, "ozu": _3, "sumoto": _3, "takamori": _3, "uki": _3, "uto": _3, "yamaga": _3, "yamato": _3, "yatsushiro": _3 }], "kyoto": [1, { "ayabe": _3, "fukuchiyama": _3, "higashiyama": _3, "ide": _3, "ine": _3, "joyo": _3, "kameoka": _3, "kamo": _3, "kita": _3, "kizu": _3, "kumiyama": _3, "kyotamba": _3, "kyotanabe": _3, "kyotango": _3, "maizuru": _3, "minami": _3, "minamiyamashiro": _3, "miyazu": _3, "muko": _3, "nagaokakyo": _3, "nakagyo": _3, "nantan": _3, "oyamazaki": _3, "sakyo": _3, "seika": _3, "tanabe": _3, "uji": _3, "ujitawara": _3, "wazuka": _3, "yamashina": _3, "yawata": _3 }], "mie": [1, { "asahi": _3, "inabe": _3, "ise": _3, "kameyama": _3, "kawagoe": _3, "kiho": _3, "kisosaki": _3, "kiwa": _3, "komono": _3, "kumano": _3, "kuwana": _3, "matsusaka": _3, "meiwa": _3, "mihama": _3, "minamiise": _3, "misugi": _3, "miyama": _3, "nabari": _3, "shima": _3, "suzuka": _3, "tado": _3, "taiki": _3, "taki": _3, "tamaki": _3, "toba": _3, "tsu": _3, "udono": _3, "ureshino": _3, "watarai": _3, "yokkaichi": _3 }], "miyagi": [1, { "furukawa": _3, "higashimatsushima": _3, "ishinomaki": _3, "iwanuma": _3, "kakuda": _3, "kami": _3, "kawasaki": _3, "marumori": _3, "matsushima": _3, "minamisanriku": _3, "misato": _3, "murata": _3, "natori": _3, "ogawara": _3, "ohira": _3, "onagawa": _3, "osaki": _3, "rifu": _3, "semine": _3, "shibata": _3, "shichikashuku": _3, "shikama": _3, "shiogama": _3, "shiroishi": _3, "tagajo": _3, "taiwa": _3, "tome": _3, "tomiya": _3, "wakuya": _3, "watari": _3, "yamamoto": _3, "zao": _3 }], "miyazaki": [1, { "aya": _3, "ebino": _3, "gokase": _3, "hyuga": _3, "kadogawa": _3, "kawaminami": _3, "kijo": _3, "kitagawa": _3, "kitakata": _3, "kitaura": _3, "kobayashi": _3, "kunitomi": _3, "kushima": _3, "mimata": _3, "miyakonojo": _3, "miyazaki": _3, "morotsuka": _3, "nichinan": _3, "nishimera": _3, "nobeoka": _3, "saito": _3, "shiiba": _3, "shintomi": _3, "takaharu": _3, "takanabe": _3, "takazaki": _3, "tsuno": _3 }], "nagano": [1, { "achi": _3, "agematsu": _3, "anan": _3, "aoki": _3, "asahi": _3, "azumino": _3, "chikuhoku": _3, "chikuma": _3, "chino": _3, "fujimi": _3, "hakuba": _3, "hara": _3, "hiraya": _3, "iida": _3, "iijima": _3, "iiyama": _3, "iizuna": _3, "ikeda": _3, "ikusaka": _3, "ina": _3, "karuizawa": _3, "kawakami": _3, "kiso": _3, "kisofukushima": _3, "kitaaiki": _3, "komagane": _3, "komoro": _3, "matsukawa": _3, "matsumoto": _3, "miasa": _3, "minamiaiki": _3, "minamimaki": _3, "minamiminowa": _3, "minowa": _3, "miyada": _3, "miyota": _3, "mochizuki": _3, "nagano": _3, "nagawa": _3, "nagiso": _3, "nakagawa": _3, "nakano": _3, "nozawaonsen": _3, "obuse": _3, "ogawa": _3, "okaya": _3, "omachi": _3, "omi": _3, "ookuwa": _3, "ooshika": _3, "otaki": _3, "otari": _3, "sakae": _3, "sakaki": _3, "saku": _3, "sakuho": _3, "shimosuwa": _3, "shinanomachi": _3, "shiojiri": _3, "suwa": _3, "suzaka": _3, "takagi": _3, "takamori": _3, "takayama": _3, "tateshina": _3, "tatsuno": _3, "togakushi": _3, "togura": _3, "tomi": _3, "ueda": _3, "wada": _3, "yamagata": _3, "yamanouchi": _3, "yasaka": _3, "yasuoka": _3 }], "nagasaki": [1, { "chijiwa": _3, "futsu": _3, "goto": _3, "hasami": _3, "hirado": _3, "iki": _3, "isahaya": _3, "kawatana": _3, "kuchinotsu": _3, "matsuura": _3, "nagasaki": _3, "obama": _3, "omura": _3, "oseto": _3, "saikai": _3, "sasebo": _3, "seihi": _3, "shimabara": _3, "shinkamigoto": _3, "togitsu": _3, "tsushima": _3, "unzen": _3 }], "nara": [1, { "ando": _3, "gose": _3, "heguri": _3, "higashiyoshino": _3, "ikaruga": _3, "ikoma": _3, "kamikitayama": _3, "kanmaki": _3, "kashiba": _3, "kashihara": _3, "katsuragi": _3, "kawai": _3, "kawakami": _3, "kawanishi": _3, "koryo": _3, "kurotaki": _3, "mitsue": _3, "miyake": _3, "nara": _3, "nosegawa": _3, "oji": _3, "ouda": _3, "oyodo": _3, "sakurai": _3, "sango": _3, "shimoichi": _3, "shimokitayama": _3, "shinjo": _3, "soni": _3, "takatori": _3, "tawaramoto": _3, "tenkawa": _3, "tenri": _3, "uda": _3, "yamatokoriyama": _3, "yamatotakada": _3, "yamazoe": _3, "yoshino": _3 }], "niigata": [1, { "aga": _3, "agano": _3, "gosen": _3, "itoigawa": _3, "izumozaki": _3, "joetsu": _3, "kamo": _3, "kariwa": _3, "kashiwazaki": _3, "minamiuonuma": _3, "mitsuke": _3, "muika": _3, "murakami": _3, "myoko": _3, "nagaoka": _3, "niigata": _3, "ojiya": _3, "omi": _3, "sado": _3, "sanjo": _3, "seiro": _3, "seirou": _3, "sekikawa": _3, "shibata": _3, "tagami": _3, "tainai": _3, "tochio": _3, "tokamachi": _3, "tsubame": _3, "tsunan": _3, "uonuma": _3, "yahiko": _3, "yoita": _3, "yuzawa": _3 }], "oita": [1, { "beppu": _3, "bungoono": _3, "bungotakada": _3, "hasama": _3, "hiji": _3, "himeshima": _3, "hita": _3, "kamitsue": _3, "kokonoe": _3, "kuju": _3, "kunisaki": _3, "kusu": _3, "oita": _3, "saiki": _3, "taketa": _3, "tsukumi": _3, "usa": _3, "usuki": _3, "yufu": _3 }], "okayama": [1, { "akaiwa": _3, "asakuchi": _3, "bizen": _3, "hayashima": _3, "ibara": _3, "kagamino": _3, "kasaoka": _3, "kibichuo": _3, "kumenan": _3, "kurashiki": _3, "maniwa": _3, "misaki": _3, "nagi": _3, "niimi": _3, "nishiawakura": _3, "okayama": _3, "satosho": _3, "setouchi": _3, "shinjo": _3, "shoo": _3, "soja": _3, "takahashi": _3, "tamano": _3, "tsuyama": _3, "wake": _3, "yakage": _3 }], "okinawa": [1, { "aguni": _3, "ginowan": _3, "ginoza": _3, "gushikami": _3, "haebaru": _3, "higashi": _3, "hirara": _3, "iheya": _3, "ishigaki": _3, "ishikawa": _3, "itoman": _3, "izena": _3, "kadena": _3, "kin": _3, "kitadaito": _3, "kitanakagusuku": _3, "kumejima": _3, "kunigami": _3, "minamidaito": _3, "motobu": _3, "nago": _3, "naha": _3, "nakagusuku": _3, "nakijin": _3, "nanjo": _3, "nishihara": _3, "ogimi": _3, "okinawa": _3, "onna": _3, "shimoji": _3, "taketomi": _3, "tarama": _3, "tokashiki": _3, "tomigusuku": _3, "tonaki": _3, "urasoe": _3, "uruma": _3, "yaese": _3, "yomitan": _3, "yonabaru": _3, "yonaguni": _3, "zamami": _3 }], "osaka": [1, { "abeno": _3, "chihayaakasaka": _3, "chuo": _3, "daito": _3, "fujiidera": _3, "habikino": _3, "hannan": _3, "higashiosaka": _3, "higashisumiyoshi": _3, "higashiyodogawa": _3, "hirakata": _3, "ibaraki": _3, "ikeda": _3, "izumi": _3, "izumiotsu": _3, "izumisano": _3, "kadoma": _3, "kaizuka": _3, "kanan": _3, "kashiwara": _3, "katano": _3, "kawachinagano": _3, "kishiwada": _3, "kita": _3, "kumatori": _3, "matsubara": _3, "minato": _3, "minoh": _3, "misaki": _3, "moriguchi": _3, "neyagawa": _3, "nishi": _3, "nose": _3, "osakasayama": _3, "sakai": _3, "sayama": _3, "sennan": _3, "settsu": _3, "shijonawate": _3, "shimamoto": _3, "suita": _3, "tadaoka": _3, "taishi": _3, "tajiri": _3, "takaishi": _3, "takatsuki": _3, "tondabayashi": _3, "toyonaka": _3, "toyono": _3, "yao": _3 }], "saga": [1, { "ariake": _3, "arita": _3, "fukudomi": _3, "genkai": _3, "hamatama": _3, "hizen": _3, "imari": _3, "kamimine": _3, "kanzaki": _3, "karatsu": _3, "kashima": _3, "kitagata": _3, "kitahata": _3, "kiyama": _3, "kouhoku": _3, "kyuragi": _3, "nishiarita": _3, "ogi": _3, "omachi": _3, "ouchi": _3, "saga": _3, "shiroishi": _3, "taku": _3, "tara": _3, "tosu": _3, "yoshinogari": _3 }], "saitama": [1, { "arakawa": _3, "asaka": _3, "chichibu": _3, "fujimi": _3, "fujimino": _3, "fukaya": _3, "hanno": _3, "hanyu": _3, "hasuda": _3, "hatogaya": _3, "hatoyama": _3, "hidaka": _3, "higashichichibu": _3, "higashimatsuyama": _3, "honjo": _3, "ina": _3, "iruma": _3, "iwatsuki": _3, "kamiizumi": _3, "kamikawa": _3, "kamisato": _3, "kasukabe": _3, "kawagoe": _3, "kawaguchi": _3, "kawajima": _3, "kazo": _3, "kitamoto": _3, "koshigaya": _3, "kounosu": _3, "kuki": _3, "kumagaya": _3, "matsubushi": _3, "minano": _3, "misato": _3, "miyashiro": _3, "miyoshi": _3, "moroyama": _3, "nagatoro": _3, "namegawa": _3, "niiza": _3, "ogano": _3, "ogawa": _3, "ogose": _3, "okegawa": _3, "omiya": _3, "otaki": _3, "ranzan": _3, "ryokami": _3, "saitama": _3, "sakado": _3, "satte": _3, "sayama": _3, "shiki": _3, "shiraoka": _3, "soka": _3, "sugito": _3, "toda": _3, "tokigawa": _3, "tokorozawa": _3, "tsurugashima": _3, "urawa": _3, "warabi": _3, "yashio": _3, "yokoze": _3, "yono": _3, "yorii": _3, "yoshida": _3, "yoshikawa": _3, "yoshimi": _3 }], "shiga": [1, { "aisho": _3, "gamo": _3, "higashiomi": _3, "hikone": _3, "koka": _3, "konan": _3, "kosei": _3, "koto": _3, "kusatsu": _3, "maibara": _3, "moriyama": _3, "nagahama": _3, "nishiazai": _3, "notogawa": _3, "omihachiman": _3, "otsu": _3, "ritto": _3, "ryuoh": _3, "takashima": _3, "takatsuki": _3, "torahime": _3, "toyosato": _3, "yasu": _3 }], "shimane": [1, { "akagi": _3, "ama": _3, "gotsu": _3, "hamada": _3, "higashiizumo": _3, "hikawa": _3, "hikimi": _3, "izumo": _3, "kakinoki": _3, "masuda": _3, "matsue": _3, "misato": _3, "nishinoshima": _3, "ohda": _3, "okinoshima": _3, "okuizumo": _3, "shimane": _3, "tamayu": _3, "tsuwano": _3, "unnan": _3, "yakumo": _3, "yasugi": _3, "yatsuka": _3 }], "shizuoka": [1, { "arai": _3, "atami": _3, "fuji": _3, "fujieda": _3, "fujikawa": _3, "fujinomiya": _3, "fukuroi": _3, "gotemba": _3, "haibara": _3, "hamamatsu": _3, "higashiizu": _3, "ito": _3, "iwata": _3, "izu": _3, "izunokuni": _3, "kakegawa": _3, "kannami": _3, "kawanehon": _3, "kawazu": _3, "kikugawa": _3, "kosai": _3, "makinohara": _3, "matsuzaki": _3, "minamiizu": _3, "mishima": _3, "morimachi": _3, "nishiizu": _3, "numazu": _3, "omaezaki": _3, "shimada": _3, "shimizu": _3, "shimoda": _3, "shizuoka": _3, "susono": _3, "yaizu": _3, "yoshida": _3 }], "tochigi": [1, { "ashikaga": _3, "bato": _3, "haga": _3, "ichikai": _3, "iwafune": _3, "kaminokawa": _3, "kanuma": _3, "karasuyama": _3, "kuroiso": _3, "mashiko": _3, "mibu": _3, "moka": _3, "motegi": _3, "nasu": _3, "nasushiobara": _3, "nikko": _3, "nishikata": _3, "nogi": _3, "ohira": _3, "ohtawara": _3, "oyama": _3, "sakura": _3, "sano": _3, "shimotsuke": _3, "shioya": _3, "takanezawa": _3, "tochigi": _3, "tsuga": _3, "ujiie": _3, "utsunomiya": _3, "yaita": _3 }], "tokushima": [1, { "aizumi": _3, "anan": _3, "ichiba": _3, "itano": _3, "kainan": _3, "komatsushima": _3, "matsushige": _3, "mima": _3, "minami": _3, "miyoshi": _3, "mugi": _3, "nakagawa": _3, "naruto": _3, "sanagochi": _3, "shishikui": _3, "tokushima": _3, "wajiki": _3 }], "tokyo": [1, { "adachi": _3, "akiruno": _3, "akishima": _3, "aogashima": _3, "arakawa": _3, "bunkyo": _3, "chiyoda": _3, "chofu": _3, "chuo": _3, "edogawa": _3, "fuchu": _3, "fussa": _3, "hachijo": _3, "hachioji": _3, "hamura": _3, "higashikurume": _3, "higashimurayama": _3, "higashiyamato": _3, "hino": _3, "hinode": _3, "hinohara": _3, "inagi": _3, "itabashi": _3, "katsushika": _3, "kita": _3, "kiyose": _3, "kodaira": _3, "koganei": _3, "kokubunji": _3, "komae": _3, "koto": _3, "kouzushima": _3, "kunitachi": _3, "machida": _3, "meguro": _3, "minato": _3, "mitaka": _3, "mizuho": _3, "musashimurayama": _3, "musashino": _3, "nakano": _3, "nerima": _3, "ogasawara": _3, "okutama": _3, "ome": _3, "oshima": _3, "ota": _3, "setagaya": _3, "shibuya": _3, "shinagawa": _3, "shinjuku": _3, "suginami": _3, "sumida": _3, "tachikawa": _3, "taito": _3, "tama": _3, "toshima": _3 }], "tottori": [1, { "chizu": _3, "hino": _3, "kawahara": _3, "koge": _3, "kotoura": _3, "misasa": _3, "nanbu": _3, "nichinan": _3, "sakaiminato": _3, "tottori": _3, "wakasa": _3, "yazu": _3, "yonago": _3 }], "toyama": [1, { "asahi": _3, "fuchu": _3, "fukumitsu": _3, "funahashi": _3, "himi": _3, "imizu": _3, "inami": _3, "johana": _3, "kamiichi": _3, "kurobe": _3, "nakaniikawa": _3, "namerikawa": _3, "nanto": _3, "nyuzen": _3, "oyabe": _3, "taira": _3, "takaoka": _3, "tateyama": _3, "toga": _3, "tonami": _3, "toyama": _3, "unazuki": _3, "uozu": _3, "yamada": _3 }], "wakayama": [1, { "arida": _3, "aridagawa": _3, "gobo": _3, "hashimoto": _3, "hidaka": _3, "hirogawa": _3, "inami": _3, "iwade": _3, "kainan": _3, "kamitonda": _3, "katsuragi": _3, "kimino": _3, "kinokawa": _3, "kitayama": _3, "koya": _3, "koza": _3, "kozagawa": _3, "kudoyama": _3, "kushimoto": _3, "mihama": _3, "misato": _3, "nachikatsuura": _3, "shingu": _3, "shirahama": _3, "taiji": _3, "tanabe": _3, "wakayama": _3, "yuasa": _3, "yura": _3 }], "yamagata": [1, { "asahi": _3, "funagata": _3, "higashine": _3, "iide": _3, "kahoku": _3, "kaminoyama": _3, "kaneyama": _3, "kawanishi": _3, "mamurogawa": _3, "mikawa": _3, "murayama": _3, "nagai": _3, "nakayama": _3, "nanyo": _3, "nishikawa": _3, "obanazawa": _3, "oe": _3, "oguni": _3, "ohkura": _3, "oishida": _3, "sagae": _3, "sakata": _3, "sakegawa": _3, "shinjo": _3, "shirataka": _3, "shonai": _3, "takahata": _3, "tendo": _3, "tozawa": _3, "tsuruoka": _3, "yamagata": _3, "yamanobe": _3, "yonezawa": _3, "yuza": _3 }], "yamaguchi": [1, { "abu": _3, "hagi": _3, "hikari": _3, "hofu": _3, "iwakuni": _3, "kudamatsu": _3, "mitou": _3, "nagato": _3, "oshima": _3, "shimonoseki": _3, "shunan": _3, "tabuse": _3, "tokuyama": _3, "toyota": _3, "ube": _3, "yuu": _3 }], "yamanashi": [1, { "chuo": _3, "doshi": _3, "fuefuki": _3, "fujikawa": _3, "fujikawaguchiko": _3, "fujiyoshida": _3, "hayakawa": _3, "hokuto": _3, "ichikawamisato": _3, "kai": _3, "kofu": _3, "koshu": _3, "kosuge": _3, "minami-alps": _3, "minobu": _3, "nakamichi": _3, "nanbu": _3, "narusawa": _3, "nirasaki": _3, "nishikatsura": _3, "oshino": _3, "otsuki": _3, "showa": _3, "tabayama": _3, "tsuru": _3, "uenohara": _3, "yamanakako": _3, "yamanashi": _3 }], "xn--ehqz56n": _3, "\u4E09\u91CD": _3, "xn--1lqs03n": _3, "\u4EAC\u90FD": _3, "xn--qqqt11m": _3, "\u4F50\u8CC0": _3, "xn--f6qx53a": _3, "\u5175\u5EAB": _3, "xn--djrs72d6uy": _3, "\u5317\u6D77\u9053": _3, "xn--mkru45i": _3, "\u5343\u8449": _3, "xn--0trq7p7nn": _3, "\u548C\u6B4C\u5C71": _3, "xn--5js045d": _3, "\u57FC\u7389": _3, "xn--kbrq7o": _3, "\u5927\u5206": _3, "xn--pssu33l": _3, "\u5927\u962A": _3, "xn--ntsq17g": _3, "\u5948\u826F": _3, "xn--uisz3g": _3, "\u5BAE\u57CE": _3, "xn--6btw5a": _3, "\u5BAE\u5D0E": _3, "xn--1ctwo": _3, "\u5BCC\u5C71": _3, "xn--6orx2r": _3, "\u5C71\u53E3": _3, "xn--rht61e": _3, "\u5C71\u5F62": _3, "xn--rht27z": _3, "\u5C71\u68A8": _3, "xn--nit225k": _3, "\u5C90\u961C": _3, "xn--rht3d": _3, "\u5CA1\u5C71": _3, "xn--djty4k": _3, "\u5CA9\u624B": _3, "xn--klty5x": _3, "\u5CF6\u6839": _3, "xn--kltx9a": _3, "\u5E83\u5CF6": _3, "xn--kltp7d": _3, "\u5FB3\u5CF6": _3, "xn--c3s14m": _3, "\u611B\u5A9B": _3, "xn--vgu402c": _3, "\u611B\u77E5": _3, "xn--efvn9s": _3, "\u65B0\u6F5F": _3, "xn--1lqs71d": _3, "\u6771\u4EAC": _3, "xn--4pvxs": _3, "\u6803\u6728": _3, "xn--uuwu58a": _3, "\u6C96\u7E04": _3, "xn--zbx025d": _3, "\u6ECB\u8CC0": _3, "xn--8pvr4u": _3, "\u718A\u672C": _3, "xn--5rtp49c": _3, "\u77F3\u5DDD": _3, "xn--ntso0iqx3a": _3, "\u795E\u5948\u5DDD": _3, "xn--elqq16h": _3, "\u798F\u4E95": _3, "xn--4it168d": _3, "\u798F\u5CA1": _3, "xn--klt787d": _3, "\u798F\u5CF6": _3, "xn--rny31h": _3, "\u79CB\u7530": _3, "xn--7t0a264c": _3, "\u7FA4\u99AC": _3, "xn--uist22h": _3, "\u8328\u57CE": _3, "xn--8ltr62k": _3, "\u9577\u5D0E": _3, "xn--2m4a15e": _3, "\u9577\u91CE": _3, "xn--32vp30h": _3, "\u9752\u68EE": _3, "xn--4it797k": _3, "\u9759\u5CA1": _3, "xn--5rtq34k": _3, "\u9999\u5DDD": _3, "xn--k7yn95e": _3, "\u9AD8\u77E5": _3, "xn--tor131o": _3, "\u9CE5\u53D6": _3, "xn--d5qv7z876c": _3, "\u9E7F\u5150\u5CF6": _3, "kawasaki": _18, "kitakyushu": _18, "kobe": _18, "nagoya": _18, "sapporo": _18, "sendai": _18, "yokohama": _18, "buyshop": _4, "fashionstore": _4, "handcrafted": _4, "kawaiishop": _4, "supersale": _4, "theshop": _4, "0am": _4, "0g0": _4, "0j0": _4, "0t0": _4, "mydns": _4, "pgw": _4, "wjg": _4, "usercontent": _4, "angry": _4, "babyblue": _4, "babymilk": _4, "backdrop": _4, "bambina": _4, "bitter": _4, "blush": _4, "boo": _4, "boy": _4, "boyfriend": _4, "but": _4, "candypop": _4, "capoo": _4, "catfood": _4, "cheap": _4, "chicappa": _4, "chillout": _4, "chips": _4, "chowder": _4, "chu": _4, "ciao": _4, "cocotte": _4, "coolblog": _4, "cranky": _4, "cutegirl": _4, "daa": _4, "deca": _4, "deci": _4, "digick": _4, "egoism": _4, "fakefur": _4, "fem": _4, "flier": _4, "floppy": _4, "fool": _4, "frenchkiss": _4, "girlfriend": _4, "girly": _4, "gloomy": _4, "gonna": _4, "greater": _4, "hacca": _4, "heavy": _4, "her": _4, "hiho": _4, "hippy": _4, "holy": _4, "hungry": _4, "icurus": _4, "itigo": _4, "jellybean": _4, "kikirara": _4, "kill": _4, "kilo": _4, "kuron": _4, "littlestar": _4, "lolipopmc": _4, "lolitapunk": _4, "lomo": _4, "lovepop": _4, "lovesick": _4, "main": _4, "mods": _4, "mond": _4, "mongolian": _4, "moo": _4, "namaste": _4, "nikita": _4, "nobushi": _4, "noor": _4, "oops": _4, "parallel": _4, "parasite": _4, "pecori": _4, "peewee": _4, "penne": _4, "pepper": _4, "perma": _4, "pigboat": _4, "pinoko": _4, "punyu": _4, "pupu": _4, "pussycat": _4, "pya": _4, "raindrop": _4, "readymade": _4, "sadist": _4, "schoolbus": _4, "secret": _4, "staba": _4, "stripper": _4, "sub": _4, "sunnyday": _4, "thick": _4, "tonkotsu": _4, "under": _4, "upper": _4, "velvet": _4, "verse": _4, "versus": _4, "vivian": _4, "watson": _4, "weblike": _4, "whitesnow": _4, "zombie": _4, "hateblo": _4, "hatenablog": _4, "hatenadiary": _4, "2-d": _4, "bona": _4, "crap": _4, "daynight": _4, "eek": _4, "flop": _4, "halfmoon": _4, "jeez": _4, "matrix": _4, "mimoza": _4, "netgamers": _4, "nyanta": _4, "o0o0": _4, "rdy": _4, "rgr": _4, "rulez": _4, "sakurastorage": [0, { "isk01": _55, "isk02": _55 }], "saloon": _4, "sblo": _4, "skr": _4, "tank": _4, "uh-oh": _4, "undo": _4, "webaccel": [0, { "rs": _4, "user": _4 }], "websozai": _4, "xii": _4 }], "ke": [1, { "ac": _3, "co": _3, "go": _3, "info": _3, "me": _3, "mobi": _3, "ne": _3, "or": _3, "sc": _3 }], "kg": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "us": _4 }], "kh": _18, "ki": _56, "km": [1, { "ass": _3, "com": _3, "edu": _3, "gov": _3, "mil": _3, "nom": _3, "org": _3, "prd": _3, "tm": _3, "asso": _3, "coop": _3, "gouv": _3, "medecin": _3, "notaires": _3, "pharmaciens": _3, "presse": _3, "veterinaire": _3 }], "kn": [1, { "edu": _3, "gov": _3, "net": _3, "org": _3 }], "kp": [1, { "com": _3, "edu": _3, "gov": _3, "org": _3, "rep": _3, "tra": _3 }], "kr": [1, { "ac": _3, "ai": _3, "co": _3, "es": _3, "go": _3, "hs": _3, "io": _3, "it": _3, "kg": _3, "me": _3, "mil": _3, "ms": _3, "ne": _3, "or": _3, "pe": _3, "re": _3, "sc": _3, "busan": _3, "chungbuk": _3, "chungnam": _3, "daegu": _3, "daejeon": _3, "gangwon": _3, "gwangju": _3, "gyeongbuk": _3, "gyeonggi": _3, "gyeongnam": _3, "incheon": _3, "jeju": _3, "jeonbuk": _3, "jeonnam": _3, "seoul": _3, "ulsan": _3, "c01": _4, "eliv-dns": _4 }], "kw": [1, { "com": _3, "edu": _3, "emb": _3, "gov": _3, "ind": _3, "net": _3, "org": _3 }], "ky": _45, "kz": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "jcloud": _4 }], "la": [1, { "com": _3, "edu": _3, "gov": _3, "info": _3, "int": _3, "net": _3, "org": _3, "per": _3, "bnr": _4 }], "lb": _5, "lc": [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "oy": _4 }], "li": _3, "lk": [1, { "ac": _3, "assn": _3, "com": _3, "edu": _3, "gov": _3, "grp": _3, "hotel": _3, "int": _3, "ltd": _3, "net": _3, "ngo": _3, "org": _3, "sch": _3, "soc": _3, "web": _3 }], "lr": _5, "ls": [1, { "ac": _3, "biz": _3, "co": _3, "edu": _3, "gov": _3, "info": _3, "net": _3, "org": _3, "sc": _3 }], "lt": _11, "lu": [1, { "123website": _4 }], "lv": [1, { "asn": _3, "com": _3, "conf": _3, "edu": _3, "gov": _3, "id": _3, "mil": _3, "net": _3, "org": _3 }], "ly": [1, { "com": _3, "edu": _3, "gov": _3, "id": _3, "med": _3, "net": _3, "org": _3, "plc": _3, "sch": _3 }], "ma": [1, { "ac": _3, "co": _3, "gov": _3, "net": _3, "org": _3, "press": _3 }], "mc": [1, { "asso": _3, "tm": _3 }], "md": [1, { "ir": _4 }], "me": [1, { "ac": _3, "co": _3, "edu": _3, "gov": _3, "its": _3, "net": _3, "org": _3, "priv": _3, "c66": _4, "craft": _4, "edgestack": _4, "filegear": _4, "glitch": _4, "filegear-sg": _4, "lohmus": _4, "barsy": _4, "mcdir": _4, "brasilia": _4, "ddns": _4, "dnsfor": _4, "hopto": _4, "loginto": _4, "noip": _4, "webhop": _4, "soundcast": _4, "tcp4": _4, "vp4": _4, "diskstation": _4, "dscloud": _4, "i234": _4, "myds": _4, "synology": _4, "transip": _44, "nohost": _4 }], "mg": [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "mil": _3, "nom": _3, "org": _3, "prd": _3 }], "mh": _3, "mil": _3, "mk": [1, { "com": _3, "edu": _3, "gov": _3, "inf": _3, "name": _3, "net": _3, "org": _3 }], "ml": [1, { "ac": _3, "art": _3, "asso": _3, "com": _3, "edu": _3, "gouv": _3, "gov": _3, "info": _3, "inst": _3, "net": _3, "org": _3, "pr": _3, "presse": _3 }], "mm": _18, "mn": [1, { "edu": _3, "gov": _3, "org": _3, "nyc": _4 }], "mo": _5, "mobi": [1, { "barsy": _4, "dscloud": _4 }], "mp": [1, { "ju": _4 }], "mq": _3, "mr": _11, "ms": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "minisite": _4 }], "mt": _45, "mu": [1, { "ac": _3, "co": _3, "com": _3, "gov": _3, "net": _3, "or": _3, "org": _3 }], "museum": _3, "mv": [1, { "aero": _3, "biz": _3, "com": _3, "coop": _3, "edu": _3, "gov": _3, "info": _3, "int": _3, "mil": _3, "museum": _3, "name": _3, "net": _3, "org": _3, "pro": _3 }], "mw": [1, { "ac": _3, "biz": _3, "co": _3, "com": _3, "coop": _3, "edu": _3, "gov": _3, "int": _3, "net": _3, "org": _3 }], "mx": [1, { "com": _3, "edu": _3, "gob": _3, "net": _3, "org": _3 }], "my": [1, { "biz": _3, "com": _3, "edu": _3, "gov": _3, "mil": _3, "name": _3, "net": _3, "org": _3 }], "mz": [1, { "ac": _3, "adv": _3, "co": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3 }], "na": [1, { "alt": _3, "co": _3, "com": _3, "gov": _3, "net": _3, "org": _3 }], "name": [1, { "her": _59, "his": _59 }], "nc": [1, { "asso": _3, "nom": _3 }], "ne": _3, "net": [1, { "adobeaemcloud": _4, "adobeio-static": _4, "adobeioruntime": _4, "akadns": _4, "akamai": _4, "akamai-staging": _4, "akamaiedge": _4, "akamaiedge-staging": _4, "akamaihd": _4, "akamaihd-staging": _4, "akamaiorigin": _4, "akamaiorigin-staging": _4, "akamaized": _4, "akamaized-staging": _4, "edgekey": _4, "edgekey-staging": _4, "edgesuite": _4, "edgesuite-staging": _4, "alwaysdata": _4, "myamaze": _4, "cloudfront": _4, "appudo": _4, "atlassian-dev": [0, { "prod": _52 }], "myfritz": _4, "onavstack": _4, "shopselect": _4, "blackbaudcdn": _4, "boomla": _4, "bplaced": _4, "square7": _4, "cdn77": [0, { "r": _4 }], "cdn77-ssl": _4, "gb": _4, "hu": _4, "jp": _4, "se": _4, "uk": _4, "clickrising": _4, "ddns-ip": _4, "dns-cloud": _4, "dns-dynamic": _4, "cloudaccess": _4, "cloudflare": [2, { "cdn": _4 }], "cloudflareanycast": _52, "cloudflarecn": _52, "cloudflareglobal": _52, "ctfcloud": _4, "feste-ip": _4, "knx-server": _4, "static-access": _4, "cryptonomic": _7, "dattolocal": _4, "mydatto": _4, "debian": _4, "definima": _4, "deno": _4, "at-band-camp": _4, "blogdns": _4, "broke-it": _4, "buyshouses": _4, "dnsalias": _4, "dnsdojo": _4, "does-it": _4, "dontexist": _4, "dynalias": _4, "dynathome": _4, "endofinternet": _4, "from-az": _4, "from-co": _4, "from-la": _4, "from-ny": _4, "gets-it": _4, "ham-radio-op": _4, "homeftp": _4, "homeip": _4, "homelinux": _4, "homeunix": _4, "in-the-band": _4, "is-a-chef": _4, "is-a-geek": _4, "isa-geek": _4, "kicks-ass": _4, "office-on-the": _4, "podzone": _4, "scrapper-site": _4, "selfip": _4, "sells-it": _4, "servebbs": _4, "serveftp": _4, "thruhere": _4, "webhop": _4, "casacam": _4, "dynu": _4, "dynv6": _4, "twmail": _4, "ru": _4, "channelsdvr": [2, { "u": _4 }], "fastly": [0, { "freetls": _4, "map": _4, "prod": [0, { "a": _4, "global": _4 }], "ssl": [0, { "a": _4, "b": _4, "global": _4 }] }], "fastlylb": [2, { "map": _4 }], "edgeapp": _4, "keyword-on": _4, "live-on": _4, "server-on": _4, "cdn-edges": _4, "heteml": _4, "cloudfunctions": _4, "grafana-dev": _4, "iobb": _4, "moonscale": _4, "in-dsl": _4, "in-vpn": _4, "oninferno": _4, "botdash": _4, "apps-1and1": _4, "ipifony": _4, "cloudjiffy": [2, { "fra1-de": _4, "west1-us": _4 }], "elastx": [0, { "jls-sto1": _4, "jls-sto2": _4, "jls-sto3": _4 }], "massivegrid": [0, { "paas": [0, { "fr-1": _4, "lon-1": _4, "lon-2": _4, "ny-1": _4, "ny-2": _4, "sg-1": _4 }] }], "saveincloud": [0, { "jelastic": _4, "nordeste-idc": _4 }], "scaleforce": _46, "kinghost": _4, "uni5": _4, "krellian": _4, "ggff": _4, "localcert": _4, "localhostcert": _4, "localto": _7, "barsy": _4, "memset": _4, "azure-api": _4, "azure-mobile": _4, "azureedge": _4, "azurefd": _4, "azurestaticapps": [2, { "1": _4, "2": _4, "3": _4, "4": _4, "5": _4, "6": _4, "7": _4, "centralus": _4, "eastasia": _4, "eastus2": _4, "westeurope": _4, "westus2": _4 }], "azurewebsites": _4, "cloudapp": _4, "trafficmanager": _4, "windows": [0, { "core": [0, { "blob": _4 }], "servicebus": _4 }], "mynetname": [0, { "sn": _4 }], "routingthecloud": _4, "bounceme": _4, "ddns": _4, "eating-organic": _4, "mydissent": _4, "myeffect": _4, "mymediapc": _4, "mypsx": _4, "mysecuritycamera": _4, "nhlfan": _4, "no-ip": _4, "pgafan": _4, "privatizehealthinsurance": _4, "redirectme": _4, "serveblog": _4, "serveminecraft": _4, "sytes": _4, "dnsup": _4, "hicam": _4, "now-dns": _4, "ownip": _4, "vpndns": _4, "cloudycluster": _4, "ovh": [0, { "hosting": _7, "webpaas": _7 }], "rackmaze": _4, "myradweb": _4, "in": _4, "subsc-pay": _4, "squares": _4, "schokokeks": _4, "firewall-gateway": _4, "seidat": _4, "senseering": _4, "siteleaf": _4, "mafelo": _4, "myspreadshop": _4, "vps-host": [2, { "jelastic": [0, { "atl": _4, "njs": _4, "ric": _4 }] }], "srcf": [0, { "soc": _4, "user": _4 }], "supabase": _4, "dsmynas": _4, "familyds": _4, "ts": [2, { "c": _7 }], "torproject": [2, { "pages": _4 }], "vusercontent": _4, "reserve-online": _4, "community-pro": _4, "meinforum": _4, "yandexcloud": [2, { "storage": _4, "website": _4 }], "za": _4 }], "nf": [1, { "arts": _3, "com": _3, "firm": _3, "info": _3, "net": _3, "other": _3, "per": _3, "rec": _3, "store": _3, "web": _3 }], "ng": [1, { "com": _3, "edu": _3, "gov": _3, "i": _3, "mil": _3, "mobi": _3, "name": _3, "net": _3, "org": _3, "sch": _3, "biz": [2, { "co": _4, "dl": _4, "go": _4, "lg": _4, "on": _4 }], "col": _4, "firm": _4, "gen": _4, "ltd": _4, "ngo": _4, "plc": _4 }], "ni": [1, { "ac": _3, "biz": _3, "co": _3, "com": _3, "edu": _3, "gob": _3, "in": _3, "info": _3, "int": _3, "mil": _3, "net": _3, "nom": _3, "org": _3, "web": _3 }], "nl": [1, { "co": _4, "hosting-cluster": _4, "gov": _4, "khplay": _4, "123website": _4, "myspreadshop": _4, "transurl": _7, "cistron": _4, "demon": _4 }], "no": [1, { "fhs": _3, "folkebibl": _3, "fylkesbibl": _3, "idrett": _3, "museum": _3, "priv": _3, "vgs": _3, "dep": _3, "herad": _3, "kommune": _3, "mil": _3, "stat": _3, "aa": _60, "ah": _60, "bu": _60, "fm": _60, "hl": _60, "hm": _60, "jan-mayen": _60, "mr": _60, "nl": _60, "nt": _60, "of": _60, "ol": _60, "oslo": _60, "rl": _60, "sf": _60, "st": _60, "svalbard": _60, "tm": _60, "tr": _60, "va": _60, "vf": _60, "akrehamn": _3, "xn--krehamn-dxa": _3, "\xE5krehamn": _3, "algard": _3, "xn--lgrd-poac": _3, "\xE5lg\xE5rd": _3, "arna": _3, "bronnoysund": _3, "xn--brnnysund-m8ac": _3, "br\xF8nn\xF8ysund": _3, "brumunddal": _3, "bryne": _3, "drobak": _3, "xn--drbak-wua": _3, "dr\xF8bak": _3, "egersund": _3, "fetsund": _3, "floro": _3, "xn--flor-jra": _3, "flor\xF8": _3, "fredrikstad": _3, "hokksund": _3, "honefoss": _3, "xn--hnefoss-q1a": _3, "h\xF8nefoss": _3, "jessheim": _3, "jorpeland": _3, "xn--jrpeland-54a": _3, "j\xF8rpeland": _3, "kirkenes": _3, "kopervik": _3, "krokstadelva": _3, "langevag": _3, "xn--langevg-jxa": _3, "langev\xE5g": _3, "leirvik": _3, "mjondalen": _3, "xn--mjndalen-64a": _3, "mj\xF8ndalen": _3, "mo-i-rana": _3, "mosjoen": _3, "xn--mosjen-eya": _3, "mosj\xF8en": _3, "nesoddtangen": _3, "orkanger": _3, "osoyro": _3, "xn--osyro-wua": _3, "os\xF8yro": _3, "raholt": _3, "xn--rholt-mra": _3, "r\xE5holt": _3, "sandnessjoen": _3, "xn--sandnessjen-ogb": _3, "sandnessj\xF8en": _3, "skedsmokorset": _3, "slattum": _3, "spjelkavik": _3, "stathelle": _3, "stavern": _3, "stjordalshalsen": _3, "xn--stjrdalshalsen-sqb": _3, "stj\xF8rdalshalsen": _3, "tananger": _3, "tranby": _3, "vossevangen": _3, "aarborte": _3, "aejrie": _3, "afjord": _3, "xn--fjord-lra": _3, "\xE5fjord": _3, "agdenes": _3, "akershus": _61, "aknoluokta": _3, "xn--koluokta-7ya57h": _3, "\xE1k\u014Boluokta": _3, "al": _3, "xn--l-1fa": _3, "\xE5l": _3, "alaheadju": _3, "xn--laheadju-7ya": _3, "\xE1laheadju": _3, "alesund": _3, "xn--lesund-hua": _3, "\xE5lesund": _3, "alstahaug": _3, "alta": _3, "xn--lt-liac": _3, "\xE1lt\xE1": _3, "alvdal": _3, "amli": _3, "xn--mli-tla": _3, "\xE5mli": _3, "amot": _3, "xn--mot-tla": _3, "\xE5mot": _3, "andasuolo": _3, "andebu": _3, "andoy": _3, "xn--andy-ira": _3, "and\xF8y": _3, "ardal": _3, "xn--rdal-poa": _3, "\xE5rdal": _3, "aremark": _3, "arendal": _3, "xn--s-1fa": _3, "\xE5s": _3, "aseral": _3, "xn--seral-lra": _3, "\xE5seral": _3, "asker": _3, "askim": _3, "askoy": _3, "xn--asky-ira": _3, "ask\xF8y": _3, "askvoll": _3, "asnes": _3, "xn--snes-poa": _3, "\xE5snes": _3, "audnedaln": _3, "aukra": _3, "aure": _3, "aurland": _3, "aurskog-holand": _3, "xn--aurskog-hland-jnb": _3, "aurskog-h\xF8land": _3, "austevoll": _3, "austrheim": _3, "averoy": _3, "xn--avery-yua": _3, "aver\xF8y": _3, "badaddja": _3, "xn--bdddj-mrabd": _3, "b\xE5d\xE5ddj\xE5": _3, "xn--brum-voa": _3, "b\xE6rum": _3, "bahcavuotna": _3, "xn--bhcavuotna-s4a": _3, "b\xE1hcavuotna": _3, "bahccavuotna": _3, "xn--bhccavuotna-k7a": _3, "b\xE1hccavuotna": _3, "baidar": _3, "xn--bidr-5nac": _3, "b\xE1id\xE1r": _3, "bajddar": _3, "xn--bjddar-pta": _3, "b\xE1jddar": _3, "balat": _3, "xn--blt-elab": _3, "b\xE1l\xE1t": _3, "balestrand": _3, "ballangen": _3, "balsfjord": _3, "bamble": _3, "bardu": _3, "barum": _3, "batsfjord": _3, "xn--btsfjord-9za": _3, "b\xE5tsfjord": _3, "bearalvahki": _3, "xn--bearalvhki-y4a": _3, "bearalv\xE1hki": _3, "beardu": _3, "beiarn": _3, "berg": _3, "bergen": _3, "berlevag": _3, "xn--berlevg-jxa": _3, "berlev\xE5g": _3, "bievat": _3, "xn--bievt-0qa": _3, "biev\xE1t": _3, "bindal": _3, "birkenes": _3, "bjarkoy": _3, "xn--bjarky-fya": _3, "bjark\xF8y": _3, "bjerkreim": _3, "bjugn": _3, "bodo": _3, "xn--bod-2na": _3, "bod\xF8": _3, "bokn": _3, "bomlo": _3, "xn--bmlo-gra": _3, "b\xF8mlo": _3, "bremanger": _3, "bronnoy": _3, "xn--brnny-wuac": _3, "br\xF8nn\xF8y": _3, "budejju": _3, "buskerud": _61, "bygland": _3, "bykle": _3, "cahcesuolo": _3, "xn--hcesuolo-7ya35b": _3, "\u010D\xE1hcesuolo": _3, "davvenjarga": _3, "xn--davvenjrga-y4a": _3, "davvenj\xE1rga": _3, "davvesiida": _3, "deatnu": _3, "dielddanuorri": _3, "divtasvuodna": _3, "divttasvuotna": _3, "donna": _3, "xn--dnna-gra": _3, "d\xF8nna": _3, "dovre": _3, "drammen": _3, "drangedal": _3, "dyroy": _3, "xn--dyry-ira": _3, "dyr\xF8y": _3, "eid": _3, "eidfjord": _3, "eidsberg": _3, "eidskog": _3, "eidsvoll": _3, "eigersund": _3, "elverum": _3, "enebakk": _3, "engerdal": _3, "etne": _3, "etnedal": _3, "evenassi": _3, "xn--eveni-0qa01ga": _3, "even\xE1\u0161\u0161i": _3, "evenes": _3, "evje-og-hornnes": _3, "farsund": _3, "fauske": _3, "fedje": _3, "fet": _3, "finnoy": _3, "xn--finny-yua": _3, "finn\xF8y": _3, "fitjar": _3, "fjaler": _3, "fjell": _3, "fla": _3, "xn--fl-zia": _3, "fl\xE5": _3, "flakstad": _3, "flatanger": _3, "flekkefjord": _3, "flesberg": _3, "flora": _3, "folldal": _3, "forde": _3, "xn--frde-gra": _3, "f\xF8rde": _3, "forsand": _3, "fosnes": _3, "xn--frna-woa": _3, "fr\xE6na": _3, "frana": _3, "frei": _3, "frogn": _3, "froland": _3, "frosta": _3, "froya": _3, "xn--frya-hra": _3, "fr\xF8ya": _3, "fuoisku": _3, "fuossko": _3, "fusa": _3, "fyresdal": _3, "gaivuotna": _3, "xn--givuotna-8ya": _3, "g\xE1ivuotna": _3, "galsa": _3, "xn--gls-elac": _3, "g\xE1ls\xE1": _3, "gamvik": _3, "gangaviika": _3, "xn--ggaviika-8ya47h": _3, "g\xE1\u014Bgaviika": _3, "gaular": _3, "gausdal": _3, "giehtavuoatna": _3, "gildeskal": _3, "xn--gildeskl-g0a": _3, "gildesk\xE5l": _3, "giske": _3, "gjemnes": _3, "gjerdrum": _3, "gjerstad": _3, "gjesdal": _3, "gjovik": _3, "xn--gjvik-wua": _3, "gj\xF8vik": _3, "gloppen": _3, "gol": _3, "gran": _3, "grane": _3, "granvin": _3, "gratangen": _3, "grimstad": _3, "grong": _3, "grue": _3, "gulen": _3, "guovdageaidnu": _3, "ha": _3, "xn--h-2fa": _3, "h\xE5": _3, "habmer": _3, "xn--hbmer-xqa": _3, "h\xE1bmer": _3, "hadsel": _3, "xn--hgebostad-g3a": _3, "h\xE6gebostad": _3, "hagebostad": _3, "halden": _3, "halsa": _3, "hamar": _3, "hamaroy": _3, "hammarfeasta": _3, "xn--hmmrfeasta-s4ac": _3, "h\xE1mm\xE1rfeasta": _3, "hammerfest": _3, "hapmir": _3, "xn--hpmir-xqa": _3, "h\xE1pmir": _3, "haram": _3, "hareid": _3, "harstad": _3, "hasvik": _3, "hattfjelldal": _3, "haugesund": _3, "hedmark": [0, { "os": _3, "valer": _3, "xn--vler-qoa": _3, "v\xE5ler": _3 }], "hemne": _3, "hemnes": _3, "hemsedal": _3, "hitra": _3, "hjartdal": _3, "hjelmeland": _3, "hobol": _3, "xn--hobl-ira": _3, "hob\xF8l": _3, "hof": _3, "hol": _3, "hole": _3, "holmestrand": _3, "holtalen": _3, "xn--holtlen-hxa": _3, "holt\xE5len": _3, "hordaland": [0, { "os": _3 }], "hornindal": _3, "horten": _3, "hoyanger": _3, "xn--hyanger-q1a": _3, "h\xF8yanger": _3, "hoylandet": _3, "xn--hylandet-54a": _3, "h\xF8ylandet": _3, "hurdal": _3, "hurum": _3, "hvaler": _3, "hyllestad": _3, "ibestad": _3, "inderoy": _3, "xn--indery-fya": _3, "inder\xF8y": _3, "iveland": _3, "ivgu": _3, "jevnaker": _3, "jolster": _3, "xn--jlster-bya": _3, "j\xF8lster": _3, "jondal": _3, "kafjord": _3, "xn--kfjord-iua": _3, "k\xE5fjord": _3, "karasjohka": _3, "xn--krjohka-hwab49j": _3, "k\xE1r\xE1\u0161johka": _3, "karasjok": _3, "karlsoy": _3, "karmoy": _3, "xn--karmy-yua": _3, "karm\xF8y": _3, "kautokeino": _3, "klabu": _3, "xn--klbu-woa": _3, "kl\xE6bu": _3, "klepp": _3, "kongsberg": _3, "kongsvinger": _3, "kraanghke": _3, "xn--kranghke-b0a": _3, "kr\xE5anghke": _3, "kragero": _3, "xn--krager-gya": _3, "krager\xF8": _3, "kristiansand": _3, "kristiansund": _3, "krodsherad": _3, "xn--krdsherad-m8a": _3, "kr\xF8dsherad": _3, "xn--kvfjord-nxa": _3, "kv\xE6fjord": _3, "xn--kvnangen-k0a": _3, "kv\xE6nangen": _3, "kvafjord": _3, "kvalsund": _3, "kvam": _3, "kvanangen": _3, "kvinesdal": _3, "kvinnherad": _3, "kviteseid": _3, "kvitsoy": _3, "xn--kvitsy-fya": _3, "kvits\xF8y": _3, "laakesvuemie": _3, "xn--lrdal-sra": _3, "l\xE6rdal": _3, "lahppi": _3, "xn--lhppi-xqa": _3, "l\xE1hppi": _3, "lardal": _3, "larvik": _3, "lavagis": _3, "lavangen": _3, "leangaviika": _3, "xn--leagaviika-52b": _3, "lea\u014Bgaviika": _3, "lebesby": _3, "leikanger": _3, "leirfjord": _3, "leka": _3, "leksvik": _3, "lenvik": _3, "lerdal": _3, "lesja": _3, "levanger": _3, "lier": _3, "lierne": _3, "lillehammer": _3, "lillesand": _3, "lindas": _3, "xn--linds-pra": _3, "lind\xE5s": _3, "lindesnes": _3, "loabat": _3, "xn--loabt-0qa": _3, "loab\xE1t": _3, "lodingen": _3, "xn--ldingen-q1a": _3, "l\xF8dingen": _3, "lom": _3, "loppa": _3, "lorenskog": _3, "xn--lrenskog-54a": _3, "l\xF8renskog": _3, "loten": _3, "xn--lten-gra": _3, "l\xF8ten": _3, "lund": _3, "lunner": _3, "luroy": _3, "xn--lury-ira": _3, "lur\xF8y": _3, "luster": _3, "lyngdal": _3, "lyngen": _3, "malatvuopmi": _3, "xn--mlatvuopmi-s4a": _3, "m\xE1latvuopmi": _3, "malselv": _3, "xn--mlselv-iua": _3, "m\xE5lselv": _3, "malvik": _3, "mandal": _3, "marker": _3, "marnardal": _3, "masfjorden": _3, "masoy": _3, "xn--msy-ula0h": _3, "m\xE5s\xF8y": _3, "matta-varjjat": _3, "xn--mtta-vrjjat-k7af": _3, "m\xE1tta-v\xE1rjjat": _3, "meland": _3, "meldal": _3, "melhus": _3, "meloy": _3, "xn--mely-ira": _3, "mel\xF8y": _3, "meraker": _3, "xn--merker-kua": _3, "mer\xE5ker": _3, "midsund": _3, "midtre-gauldal": _3, "moareke": _3, "xn--moreke-jua": _3, "mo\xE5reke": _3, "modalen": _3, "modum": _3, "molde": _3, "more-og-romsdal": [0, { "heroy": _3, "sande": _3 }], "xn--mre-og-romsdal-qqb": [0, { "xn--hery-ira": _3, "sande": _3 }], "m\xF8re-og-romsdal": [0, { "her\xF8y": _3, "sande": _3 }], "moskenes": _3, "moss": _3, "mosvik": _3, "muosat": _3, "xn--muost-0qa": _3, "muos\xE1t": _3, "naamesjevuemie": _3, "xn--nmesjevuemie-tcba": _3, "n\xE5\xE5mesjevuemie": _3, "xn--nry-yla5g": _3, "n\xE6r\xF8y": _3, "namdalseid": _3, "namsos": _3, "namsskogan": _3, "nannestad": _3, "naroy": _3, "narviika": _3, "narvik": _3, "naustdal": _3, "navuotna": _3, "xn--nvuotna-hwa": _3, "n\xE1vuotna": _3, "nedre-eiker": _3, "nesna": _3, "nesodden": _3, "nesseby": _3, "nesset": _3, "nissedal": _3, "nittedal": _3, "nord-aurdal": _3, "nord-fron": _3, "nord-odal": _3, "norddal": _3, "nordkapp": _3, "nordland": [0, { "bo": _3, "xn--b-5ga": _3, "b\xF8": _3, "heroy": _3, "xn--hery-ira": _3, "her\xF8y": _3 }], "nordre-land": _3, "nordreisa": _3, "nore-og-uvdal": _3, "notodden": _3, "notteroy": _3, "xn--nttery-byae": _3, "n\xF8tter\xF8y": _3, "odda": _3, "oksnes": _3, "xn--ksnes-uua": _3, "\xF8ksnes": _3, "omasvuotna": _3, "oppdal": _3, "oppegard": _3, "xn--oppegrd-ixa": _3, "oppeg\xE5rd": _3, "orkdal": _3, "orland": _3, "xn--rland-uua": _3, "\xF8rland": _3, "orskog": _3, "xn--rskog-uua": _3, "\xF8rskog": _3, "orsta": _3, "xn--rsta-fra": _3, "\xF8rsta": _3, "osen": _3, "osteroy": _3, "xn--ostery-fya": _3, "oster\xF8y": _3, "ostfold": [0, { "valer": _3 }], "xn--stfold-9xa": [0, { "xn--vler-qoa": _3 }], "\xF8stfold": [0, { "v\xE5ler": _3 }], "ostre-toten": _3, "xn--stre-toten-zcb": _3, "\xF8stre-toten": _3, "overhalla": _3, "ovre-eiker": _3, "xn--vre-eiker-k8a": _3, "\xF8vre-eiker": _3, "oyer": _3, "xn--yer-zna": _3, "\xF8yer": _3, "oygarden": _3, "xn--ygarden-p1a": _3, "\xF8ygarden": _3, "oystre-slidre": _3, "xn--ystre-slidre-ujb": _3, "\xF8ystre-slidre": _3, "porsanger": _3, "porsangu": _3, "xn--porsgu-sta26f": _3, "pors\xE1\u014Bgu": _3, "porsgrunn": _3, "rade": _3, "xn--rde-ula": _3, "r\xE5de": _3, "radoy": _3, "xn--rady-ira": _3, "rad\xF8y": _3, "xn--rlingen-mxa": _3, "r\xE6lingen": _3, "rahkkeravju": _3, "xn--rhkkervju-01af": _3, "r\xE1hkker\xE1vju": _3, "raisa": _3, "xn--risa-5na": _3, "r\xE1isa": _3, "rakkestad": _3, "ralingen": _3, "rana": _3, "randaberg": _3, "rauma": _3, "rendalen": _3, "rennebu": _3, "rennesoy": _3, "xn--rennesy-v1a": _3, "rennes\xF8y": _3, "rindal": _3, "ringebu": _3, "ringerike": _3, "ringsaker": _3, "risor": _3, "xn--risr-ira": _3, "ris\xF8r": _3, "rissa": _3, "roan": _3, "rodoy": _3, "xn--rdy-0nab": _3, "r\xF8d\xF8y": _3, "rollag": _3, "romsa": _3, "romskog": _3, "xn--rmskog-bya": _3, "r\xF8mskog": _3, "roros": _3, "xn--rros-gra": _3, "r\xF8ros": _3, "rost": _3, "xn--rst-0na": _3, "r\xF8st": _3, "royken": _3, "xn--ryken-vua": _3, "r\xF8yken": _3, "royrvik": _3, "xn--ryrvik-bya": _3, "r\xF8yrvik": _3, "ruovat": _3, "rygge": _3, "salangen": _3, "salat": _3, "xn--slat-5na": _3, "s\xE1lat": _3, "xn--slt-elab": _3, "s\xE1l\xE1t": _3, "saltdal": _3, "samnanger": _3, "sandefjord": _3, "sandnes": _3, "sandoy": _3, "xn--sandy-yua": _3, "sand\xF8y": _3, "sarpsborg": _3, "sauda": _3, "sauherad": _3, "sel": _3, "selbu": _3, "selje": _3, "seljord": _3, "siellak": _3, "sigdal": _3, "siljan": _3, "sirdal": _3, "skanit": _3, "xn--sknit-yqa": _3, "sk\xE1nit": _3, "skanland": _3, "xn--sknland-fxa": _3, "sk\xE5nland": _3, "skaun": _3, "skedsmo": _3, "ski": _3, "skien": _3, "skierva": _3, "xn--skierv-uta": _3, "skierv\xE1": _3, "skiptvet": _3, "skjak": _3, "xn--skjk-soa": _3, "skj\xE5k": _3, "skjervoy": _3, "xn--skjervy-v1a": _3, "skjerv\xF8y": _3, "skodje": _3, "smola": _3, "xn--smla-hra": _3, "sm\xF8la": _3, "snaase": _3, "xn--snase-nra": _3, "sn\xE5ase": _3, "snasa": _3, "xn--snsa-roa": _3, "sn\xE5sa": _3, "snillfjord": _3, "snoasa": _3, "sogndal": _3, "sogne": _3, "xn--sgne-gra": _3, "s\xF8gne": _3, "sokndal": _3, "sola": _3, "solund": _3, "somna": _3, "xn--smna-gra": _3, "s\xF8mna": _3, "sondre-land": _3, "xn--sndre-land-0cb": _3, "s\xF8ndre-land": _3, "songdalen": _3, "sor-aurdal": _3, "xn--sr-aurdal-l8a": _3, "s\xF8r-aurdal": _3, "sor-fron": _3, "xn--sr-fron-q1a": _3, "s\xF8r-fron": _3, "sor-odal": _3, "xn--sr-odal-q1a": _3, "s\xF8r-odal": _3, "sor-varanger": _3, "xn--sr-varanger-ggb": _3, "s\xF8r-varanger": _3, "sorfold": _3, "xn--srfold-bya": _3, "s\xF8rfold": _3, "sorreisa": _3, "xn--srreisa-q1a": _3, "s\xF8rreisa": _3, "sortland": _3, "sorum": _3, "xn--srum-gra": _3, "s\xF8rum": _3, "spydeberg": _3, "stange": _3, "stavanger": _3, "steigen": _3, "steinkjer": _3, "stjordal": _3, "xn--stjrdal-s1a": _3, "stj\xF8rdal": _3, "stokke": _3, "stor-elvdal": _3, "stord": _3, "stordal": _3, "storfjord": _3, "strand": _3, "stranda": _3, "stryn": _3, "sula": _3, "suldal": _3, "sund": _3, "sunndal": _3, "surnadal": _3, "sveio": _3, "svelvik": _3, "sykkylven": _3, "tana": _3, "telemark": [0, { "bo": _3, "xn--b-5ga": _3, "b\xF8": _3 }], "time": _3, "tingvoll": _3, "tinn": _3, "tjeldsund": _3, "tjome": _3, "xn--tjme-hra": _3, "tj\xF8me": _3, "tokke": _3, "tolga": _3, "tonsberg": _3, "xn--tnsberg-q1a": _3, "t\xF8nsberg": _3, "torsken": _3, "xn--trna-woa": _3, "tr\xE6na": _3, "trana": _3, "tranoy": _3, "xn--trany-yua": _3, "tran\xF8y": _3, "troandin": _3, "trogstad": _3, "xn--trgstad-r1a": _3, "tr\xF8gstad": _3, "tromsa": _3, "tromso": _3, "xn--troms-zua": _3, "troms\xF8": _3, "trondheim": _3, "trysil": _3, "tvedestrand": _3, "tydal": _3, "tynset": _3, "tysfjord": _3, "tysnes": _3, "xn--tysvr-vra": _3, "tysv\xE6r": _3, "tysvar": _3, "ullensaker": _3, "ullensvang": _3, "ulvik": _3, "unjarga": _3, "xn--unjrga-rta": _3, "unj\xE1rga": _3, "utsira": _3, "vaapste": _3, "vadso": _3, "xn--vads-jra": _3, "vads\xF8": _3, "xn--vry-yla5g": _3, "v\xE6r\xF8y": _3, "vaga": _3, "xn--vg-yiab": _3, "v\xE5g\xE5": _3, "vagan": _3, "xn--vgan-qoa": _3, "v\xE5gan": _3, "vagsoy": _3, "xn--vgsy-qoa0j": _3, "v\xE5gs\xF8y": _3, "vaksdal": _3, "valle": _3, "vang": _3, "vanylven": _3, "vardo": _3, "xn--vard-jra": _3, "vard\xF8": _3, "varggat": _3, "xn--vrggt-xqad": _3, "v\xE1rgg\xE1t": _3, "varoy": _3, "vefsn": _3, "vega": _3, "vegarshei": _3, "xn--vegrshei-c0a": _3, "veg\xE5rshei": _3, "vennesla": _3, "verdal": _3, "verran": _3, "vestby": _3, "vestfold": [0, { "sande": _3 }], "vestnes": _3, "vestre-slidre": _3, "vestre-toten": _3, "vestvagoy": _3, "xn--vestvgy-ixa6o": _3, "vestv\xE5g\xF8y": _3, "vevelstad": _3, "vik": _3, "vikna": _3, "vindafjord": _3, "voagat": _3, "volda": _3, "voss": _3, "co": _4, "123hjemmeside": _4, "myspreadshop": _4 }], "np": _18, "nr": _56, "nu": [1, { "merseine": _4, "mine": _4, "shacknet": _4, "enterprisecloud": _4 }], "nz": [1, { "ac": _3, "co": _3, "cri": _3, "geek": _3, "gen": _3, "govt": _3, "health": _3, "iwi": _3, "kiwi": _3, "maori": _3, "xn--mori-qsa": _3, "m\u0101ori": _3, "mil": _3, "net": _3, "org": _3, "parliament": _3, "school": _3, "cloudns": _4 }], "om": [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "med": _3, "museum": _3, "net": _3, "org": _3, "pro": _3 }], "onion": _3, "org": [1, { "altervista": _4, "pimienta": _4, "poivron": _4, "potager": _4, "sweetpepper": _4, "cdn77": [0, { "c": _4, "rsc": _4 }], "cdn77-secure": [0, { "origin": [0, { "ssl": _4 }] }], "ae": _4, "cloudns": _4, "ip-dynamic": _4, "ddnss": _4, "dpdns": _4, "duckdns": _4, "tunk": _4, "blogdns": _4, "blogsite": _4, "boldlygoingnowhere": _4, "dnsalias": _4, "dnsdojo": _4, "doesntexist": _4, "dontexist": _4, "doomdns": _4, "dvrdns": _4, "dynalias": _4, "dyndns": [2, { "go": _4, "home": _4 }], "endofinternet": _4, "endoftheinternet": _4, "from-me": _4, "game-host": _4, "gotdns": _4, "hobby-site": _4, "homedns": _4, "homeftp": _4, "homelinux": _4, "homeunix": _4, "is-a-bruinsfan": _4, "is-a-candidate": _4, "is-a-celticsfan": _4, "is-a-chef": _4, "is-a-geek": _4, "is-a-knight": _4, "is-a-linux-user": _4, "is-a-patsfan": _4, "is-a-soxfan": _4, "is-found": _4, "is-lost": _4, "is-saved": _4, "is-very-bad": _4, "is-very-evil": _4, "is-very-good": _4, "is-very-nice": _4, "is-very-sweet": _4, "isa-geek": _4, "kicks-ass": _4, "misconfused": _4, "podzone": _4, "readmyblog": _4, "selfip": _4, "sellsyourhome": _4, "servebbs": _4, "serveftp": _4, "servegame": _4, "stuff-4-sale": _4, "webhop": _4, "accesscam": _4, "camdvr": _4, "freeddns": _4, "mywire": _4, "webredirect": _4, "twmail": _4, "eu": [2, { "al": _4, "asso": _4, "at": _4, "au": _4, "be": _4, "bg": _4, "ca": _4, "cd": _4, "ch": _4, "cn": _4, "cy": _4, "cz": _4, "de": _4, "dk": _4, "edu": _4, "ee": _4, "es": _4, "fi": _4, "fr": _4, "gr": _4, "hr": _4, "hu": _4, "ie": _4, "il": _4, "in": _4, "int": _4, "is": _4, "it": _4, "jp": _4, "kr": _4, "lt": _4, "lu": _4, "lv": _4, "me": _4, "mk": _4, "mt": _4, "my": _4, "net": _4, "ng": _4, "nl": _4, "no": _4, "nz": _4, "pl": _4, "pt": _4, "ro": _4, "ru": _4, "se": _4, "si": _4, "sk": _4, "tr": _4, "uk": _4, "us": _4 }], "fedorainfracloud": _4, "fedorapeople": _4, "fedoraproject": [0, { "cloud": _4, "os": _43, "stg": [0, { "os": _43 }] }], "freedesktop": _4, "hatenadiary": _4, "hepforge": _4, "in-dsl": _4, "in-vpn": _4, "js": _4, "barsy": _4, "mayfirst": _4, "routingthecloud": _4, "bmoattachments": _4, "cable-modem": _4, "collegefan": _4, "couchpotatofries": _4, "hopto": _4, "mlbfan": _4, "myftp": _4, "mysecuritycamera": _4, "nflfan": _4, "no-ip": _4, "read-books": _4, "ufcfan": _4, "zapto": _4, "dynserv": _4, "now-dns": _4, "is-local": _4, "httpbin": _4, "pubtls": _4, "jpn": _4, "my-firewall": _4, "myfirewall": _4, "spdns": _4, "small-web": _4, "dsmynas": _4, "familyds": _4, "teckids": _55, "tuxfamily": _4, "diskstation": _4, "hk": _4, "us": _4, "toolforge": _4, "wmcloud": _4, "wmflabs": _4, "za": _4 }], "pa": [1, { "abo": _3, "ac": _3, "com": _3, "edu": _3, "gob": _3, "ing": _3, "med": _3, "net": _3, "nom": _3, "org": _3, "sld": _3 }], "pe": [1, { "com": _3, "edu": _3, "gob": _3, "mil": _3, "net": _3, "nom": _3, "org": _3 }], "pf": [1, { "com": _3, "edu": _3, "org": _3 }], "pg": _18, "ph": [1, { "com": _3, "edu": _3, "gov": _3, "i": _3, "mil": _3, "net": _3, "ngo": _3, "org": _3, "cloudns": _4 }], "pk": [1, { "ac": _3, "biz": _3, "com": _3, "edu": _3, "fam": _3, "gkp": _3, "gob": _3, "gog": _3, "gok": _3, "gop": _3, "gos": _3, "gov": _3, "net": _3, "org": _3, "web": _3 }], "pl": [1, { "com": _3, "net": _3, "org": _3, "agro": _3, "aid": _3, "atm": _3, "auto": _3, "biz": _3, "edu": _3, "gmina": _3, "gsm": _3, "info": _3, "mail": _3, "media": _3, "miasta": _3, "mil": _3, "nieruchomosci": _3, "nom": _3, "pc": _3, "powiat": _3, "priv": _3, "realestate": _3, "rel": _3, "sex": _3, "shop": _3, "sklep": _3, "sos": _3, "szkola": _3, "targi": _3, "tm": _3, "tourism": _3, "travel": _3, "turystyka": _3, "gov": [1, { "ap": _3, "griw": _3, "ic": _3, "is": _3, "kmpsp": _3, "konsulat": _3, "kppsp": _3, "kwp": _3, "kwpsp": _3, "mup": _3, "mw": _3, "oia": _3, "oirm": _3, "oke": _3, "oow": _3, "oschr": _3, "oum": _3, "pa": _3, "pinb": _3, "piw": _3, "po": _3, "pr": _3, "psp": _3, "psse": _3, "pup": _3, "rzgw": _3, "sa": _3, "sdn": _3, "sko": _3, "so": _3, "sr": _3, "starostwo": _3, "ug": _3, "ugim": _3, "um": _3, "umig": _3, "upow": _3, "uppo": _3, "us": _3, "uw": _3, "uzs": _3, "wif": _3, "wiih": _3, "winb": _3, "wios": _3, "witd": _3, "wiw": _3, "wkz": _3, "wsa": _3, "wskr": _3, "wsse": _3, "wuoz": _3, "wzmiuw": _3, "zp": _3, "zpisdn": _3 }], "augustow": _3, "babia-gora": _3, "bedzin": _3, "beskidy": _3, "bialowieza": _3, "bialystok": _3, "bielawa": _3, "bieszczady": _3, "boleslawiec": _3, "bydgoszcz": _3, "bytom": _3, "cieszyn": _3, "czeladz": _3, "czest": _3, "dlugoleka": _3, "elblag": _3, "elk": _3, "glogow": _3, "gniezno": _3, "gorlice": _3, "grajewo": _3, "ilawa": _3, "jaworzno": _3, "jelenia-gora": _3, "jgora": _3, "kalisz": _3, "karpacz": _3, "kartuzy": _3, "kaszuby": _3, "katowice": _3, "kazimierz-dolny": _3, "kepno": _3, "ketrzyn": _3, "klodzko": _3, "kobierzyce": _3, "kolobrzeg": _3, "konin": _3, "konskowola": _3, "kutno": _3, "lapy": _3, "lebork": _3, "legnica": _3, "lezajsk": _3, "limanowa": _3, "lomza": _3, "lowicz": _3, "lubin": _3, "lukow": _3, "malbork": _3, "malopolska": _3, "mazowsze": _3, "mazury": _3, "mielec": _3, "mielno": _3, "mragowo": _3, "naklo": _3, "nowaruda": _3, "nysa": _3, "olawa": _3, "olecko": _3, "olkusz": _3, "olsztyn": _3, "opoczno": _3, "opole": _3, "ostroda": _3, "ostroleka": _3, "ostrowiec": _3, "ostrowwlkp": _3, "pila": _3, "pisz": _3, "podhale": _3, "podlasie": _3, "polkowice": _3, "pomorskie": _3, "pomorze": _3, "prochowice": _3, "pruszkow": _3, "przeworsk": _3, "pulawy": _3, "radom": _3, "rawa-maz": _3, "rybnik": _3, "rzeszow": _3, "sanok": _3, "sejny": _3, "skoczow": _3, "slask": _3, "slupsk": _3, "sosnowiec": _3, "stalowa-wola": _3, "starachowice": _3, "stargard": _3, "suwalki": _3, "swidnica": _3, "swiebodzin": _3, "swinoujscie": _3, "szczecin": _3, "szczytno": _3, "tarnobrzeg": _3, "tgory": _3, "turek": _3, "tychy": _3, "ustka": _3, "walbrzych": _3, "warmia": _3, "warszawa": _3, "waw": _3, "wegrow": _3, "wielun": _3, "wlocl": _3, "wloclawek": _3, "wodzislaw": _3, "wolomin": _3, "wroclaw": _3, "zachpomor": _3, "zagan": _3, "zarow": _3, "zgora": _3, "zgorzelec": _3, "art": _4, "gliwice": _4, "krakow": _4, "poznan": _4, "wroc": _4, "zakopane": _4, "beep": _4, "ecommerce-shop": _4, "cfolks": _4, "dfirma": _4, "dkonto": _4, "you2": _4, "shoparena": _4, "homesklep": _4, "sdscloud": _4, "unicloud": _4, "lodz": _4, "pabianice": _4, "plock": _4, "sieradz": _4, "skierniewice": _4, "zgierz": _4, "krasnik": _4, "leczna": _4, "lubartow": _4, "lublin": _4, "poniatowa": _4, "swidnik": _4, "co": _4, "torun": _4, "simplesite": _4, "myspreadshop": _4, "gda": _4, "gdansk": _4, "gdynia": _4, "med": _4, "sopot": _4, "bielsko": _4 }], "pm": [1, { "own": _4, "name": _4 }], "pn": [1, { "co": _3, "edu": _3, "gov": _3, "net": _3, "org": _3 }], "post": _3, "pr": [1, { "biz": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "isla": _3, "name": _3, "net": _3, "org": _3, "pro": _3, "ac": _3, "est": _3, "prof": _3 }], "pro": [1, { "aaa": _3, "aca": _3, "acct": _3, "avocat": _3, "bar": _3, "cpa": _3, "eng": _3, "jur": _3, "law": _3, "med": _3, "recht": _3, "12chars": _4, "cloudns": _4, "barsy": _4, "ngrok": _4 }], "ps": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "plo": _3, "sec": _3 }], "pt": [1, { "com": _3, "edu": _3, "gov": _3, "int": _3, "net": _3, "nome": _3, "org": _3, "publ": _3, "123paginaweb": _4 }], "pw": [1, { "gov": _3, "cloudns": _4, "x443": _4 }], "py": [1, { "com": _3, "coop": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3 }], "qa": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "sch": _3 }], "re": [1, { "asso": _3, "com": _3, "netlib": _4, "can": _4 }], "ro": [1, { "arts": _3, "com": _3, "firm": _3, "info": _3, "nom": _3, "nt": _3, "org": _3, "rec": _3, "store": _3, "tm": _3, "www": _3, "co": _4, "shop": _4, "barsy": _4 }], "rs": [1, { "ac": _3, "co": _3, "edu": _3, "gov": _3, "in": _3, "org": _3, "brendly": _51, "barsy": _4, "ox": _4 }], "ru": [1, { "ac": _4, "edu": _4, "gov": _4, "int": _4, "mil": _4, "eurodir": _4, "adygeya": _4, "bashkiria": _4, "bir": _4, "cbg": _4, "com": _4, "dagestan": _4, "grozny": _4, "kalmykia": _4, "kustanai": _4, "marine": _4, "mordovia": _4, "msk": _4, "mytis": _4, "nalchik": _4, "nov": _4, "pyatigorsk": _4, "spb": _4, "vladikavkaz": _4, "vladimir": _4, "na4u": _4, "mircloud": _4, "myjino": [2, { "hosting": _7, "landing": _7, "spectrum": _7, "vps": _7 }], "cldmail": [0, { "hb": _4 }], "mcdir": [2, { "vps": _4 }], "mcpre": _4, "net": _4, "org": _4, "pp": _4, "lk3": _4, "ras": _4 }], "rw": [1, { "ac": _3, "co": _3, "coop": _3, "gov": _3, "mil": _3, "net": _3, "org": _3 }], "sa": [1, { "com": _3, "edu": _3, "gov": _3, "med": _3, "net": _3, "org": _3, "pub": _3, "sch": _3 }], "sb": _5, "sc": _5, "sd": [1, { "com": _3, "edu": _3, "gov": _3, "info": _3, "med": _3, "net": _3, "org": _3, "tv": _3 }], "se": [1, { "a": _3, "ac": _3, "b": _3, "bd": _3, "brand": _3, "c": _3, "d": _3, "e": _3, "f": _3, "fh": _3, "fhsk": _3, "fhv": _3, "g": _3, "h": _3, "i": _3, "k": _3, "komforb": _3, "kommunalforbund": _3, "komvux": _3, "l": _3, "lanbib": _3, "m": _3, "n": _3, "naturbruksgymn": _3, "o": _3, "org": _3, "p": _3, "parti": _3, "pp": _3, "press": _3, "r": _3, "s": _3, "t": _3, "tm": _3, "u": _3, "w": _3, "x": _3, "y": _3, "z": _3, "com": _4, "iopsys": _4, "123minsida": _4, "itcouldbewor": _4, "myspreadshop": _4 }], "sg": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "enscaled": _4 }], "sh": [1, { "com": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "hashbang": _4, "botda": _4, "platform": [0, { "ent": _4, "eu": _4, "us": _4 }], "now": _4 }], "si": [1, { "f5": _4, "gitapp": _4, "gitpage": _4 }], "sj": _3, "sk": _3, "sl": _5, "sm": _3, "sn": [1, { "art": _3, "com": _3, "edu": _3, "gouv": _3, "org": _3, "perso": _3, "univ": _3 }], "so": [1, { "com": _3, "edu": _3, "gov": _3, "me": _3, "net": _3, "org": _3, "surveys": _4 }], "sr": _3, "ss": [1, { "biz": _3, "co": _3, "com": _3, "edu": _3, "gov": _3, "me": _3, "net": _3, "org": _3, "sch": _3 }], "st": [1, { "co": _3, "com": _3, "consulado": _3, "edu": _3, "embaixada": _3, "mil": _3, "net": _3, "org": _3, "principe": _3, "saotome": _3, "store": _3, "helioho": _4, "kirara": _4, "noho": _4 }], "su": [1, { "abkhazia": _4, "adygeya": _4, "aktyubinsk": _4, "arkhangelsk": _4, "armenia": _4, "ashgabad": _4, "azerbaijan": _4, "balashov": _4, "bashkiria": _4, "bryansk": _4, "bukhara": _4, "chimkent": _4, "dagestan": _4, "east-kazakhstan": _4, "exnet": _4, "georgia": _4, "grozny": _4, "ivanovo": _4, "jambyl": _4, "kalmykia": _4, "kaluga": _4, "karacol": _4, "karaganda": _4, "karelia": _4, "khakassia": _4, "krasnodar": _4, "kurgan": _4, "kustanai": _4, "lenug": _4, "mangyshlak": _4, "mordovia": _4, "msk": _4, "murmansk": _4, "nalchik": _4, "navoi": _4, "north-kazakhstan": _4, "nov": _4, "obninsk": _4, "penza": _4, "pokrovsk": _4, "sochi": _4, "spb": _4, "tashkent": _4, "termez": _4, "togliatti": _4, "troitsk": _4, "tselinograd": _4, "tula": _4, "tuva": _4, "vladikavkaz": _4, "vladimir": _4, "vologda": _4 }], "sv": [1, { "com": _3, "edu": _3, "gob": _3, "org": _3, "red": _3 }], "sx": _11, "sy": _6, "sz": [1, { "ac": _3, "co": _3, "org": _3 }], "tc": _3, "td": _3, "tel": _3, "tf": [1, { "sch": _4 }], "tg": _3, "th": [1, { "ac": _3, "co": _3, "go": _3, "in": _3, "mi": _3, "net": _3, "or": _3, "online": _4, "shop": _4 }], "tj": [1, { "ac": _3, "biz": _3, "co": _3, "com": _3, "edu": _3, "go": _3, "gov": _3, "int": _3, "mil": _3, "name": _3, "net": _3, "nic": _3, "org": _3, "test": _3, "web": _3 }], "tk": _3, "tl": _11, "tm": [1, { "co": _3, "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "nom": _3, "org": _3 }], "tn": [1, { "com": _3, "ens": _3, "fin": _3, "gov": _3, "ind": _3, "info": _3, "intl": _3, "mincom": _3, "nat": _3, "net": _3, "org": _3, "perso": _3, "tourism": _3, "orangecloud": _4 }], "to": [1, { "611": _4, "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "oya": _4, "x0": _4, "quickconnect": _25, "vpnplus": _4 }], "tr": [1, { "av": _3, "bbs": _3, "bel": _3, "biz": _3, "com": _3, "dr": _3, "edu": _3, "gen": _3, "gov": _3, "info": _3, "k12": _3, "kep": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "pol": _3, "tel": _3, "tsk": _3, "tv": _3, "web": _3, "nc": _11 }], "tt": [1, { "biz": _3, "co": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "mil": _3, "name": _3, "net": _3, "org": _3, "pro": _3 }], "tv": [1, { "better-than": _4, "dyndns": _4, "on-the-web": _4, "worse-than": _4, "from": _4, "sakura": _4 }], "tw": [1, { "club": _3, "com": [1, { "mymailer": _4 }], "ebiz": _3, "edu": _3, "game": _3, "gov": _3, "idv": _3, "mil": _3, "net": _3, "org": _3, "url": _4, "mydns": _4 }], "tz": [1, { "ac": _3, "co": _3, "go": _3, "hotel": _3, "info": _3, "me": _3, "mil": _3, "mobi": _3, "ne": _3, "or": _3, "sc": _3, "tv": _3 }], "ua": [1, { "com": _3, "edu": _3, "gov": _3, "in": _3, "net": _3, "org": _3, "cherkassy": _3, "cherkasy": _3, "chernigov": _3, "chernihiv": _3, "chernivtsi": _3, "chernovtsy": _3, "ck": _3, "cn": _3, "cr": _3, "crimea": _3, "cv": _3, "dn": _3, "dnepropetrovsk": _3, "dnipropetrovsk": _3, "donetsk": _3, "dp": _3, "if": _3, "ivano-frankivsk": _3, "kh": _3, "kharkiv": _3, "kharkov": _3, "kherson": _3, "khmelnitskiy": _3, "khmelnytskyi": _3, "kiev": _3, "kirovograd": _3, "km": _3, "kr": _3, "kropyvnytskyi": _3, "krym": _3, "ks": _3, "kv": _3, "kyiv": _3, "lg": _3, "lt": _3, "lugansk": _3, "luhansk": _3, "lutsk": _3, "lv": _3, "lviv": _3, "mk": _3, "mykolaiv": _3, "nikolaev": _3, "od": _3, "odesa": _3, "odessa": _3, "pl": _3, "poltava": _3, "rivne": _3, "rovno": _3, "rv": _3, "sb": _3, "sebastopol": _3, "sevastopol": _3, "sm": _3, "sumy": _3, "te": _3, "ternopil": _3, "uz": _3, "uzhgorod": _3, "uzhhorod": _3, "vinnica": _3, "vinnytsia": _3, "vn": _3, "volyn": _3, "yalta": _3, "zakarpattia": _3, "zaporizhzhe": _3, "zaporizhzhia": _3, "zhitomir": _3, "zhytomyr": _3, "zp": _3, "zt": _3, "cc": _4, "inf": _4, "ltd": _4, "cx": _4, "ie": _4, "biz": _4, "co": _4, "pp": _4, "v": _4 }], "ug": [1, { "ac": _3, "co": _3, "com": _3, "edu": _3, "go": _3, "gov": _3, "mil": _3, "ne": _3, "or": _3, "org": _3, "sc": _3, "us": _3 }], "uk": [1, { "ac": _3, "co": [1, { "bytemark": [0, { "dh": _4, "vm": _4 }], "layershift": _46, "barsy": _4, "barsyonline": _4, "retrosnub": _54, "nh-serv": _4, "no-ip": _4, "adimo": _4, "myspreadshop": _4 }], "gov": [1, { "api": _4, "campaign": _4, "service": _4 }], "ltd": _3, "me": _3, "net": _3, "nhs": _3, "org": [1, { "glug": _4, "lug": _4, "lugs": _4, "affinitylottery": _4, "raffleentry": _4, "weeklylottery": _4 }], "plc": _3, "police": _3, "sch": _18, "conn": _4, "copro": _4, "hosp": _4, "independent-commission": _4, "independent-inquest": _4, "independent-inquiry": _4, "independent-panel": _4, "independent-review": _4, "public-inquiry": _4, "royal-commission": _4, "pymnt": _4, "barsy": _4, "nimsite": _4, "oraclegovcloudapps": _7 }], "us": [1, { "dni": _3, "isa": _3, "nsn": _3, "ak": _62, "al": _62, "ar": _62, "as": _62, "az": _62, "ca": _62, "co": _62, "ct": _62, "dc": _62, "de": [1, { "cc": _3, "lib": _4 }], "fl": _62, "ga": _62, "gu": _62, "hi": _63, "ia": _62, "id": _62, "il": _62, "in": _62, "ks": _62, "ky": _62, "la": _62, "ma": [1, { "k12": [1, { "chtr": _3, "paroch": _3, "pvt": _3 }], "cc": _3, "lib": _3 }], "md": _62, "me": _62, "mi": [1, { "k12": _3, "cc": _3, "lib": _3, "ann-arbor": _3, "cog": _3, "dst": _3, "eaton": _3, "gen": _3, "mus": _3, "tec": _3, "washtenaw": _3 }], "mn": _62, "mo": _62, "ms": _62, "mt": _62, "nc": _62, "nd": _63, "ne": _62, "nh": _62, "nj": _62, "nm": _62, "nv": _62, "ny": _62, "oh": _62, "ok": _62, "or": _62, "pa": _62, "pr": _62, "ri": _63, "sc": _62, "sd": _63, "tn": _62, "tx": _62, "ut": _62, "va": _62, "vi": _62, "vt": _62, "wa": _62, "wi": _62, "wv": [1, { "cc": _3 }], "wy": _62, "cloudns": _4, "is-by": _4, "land-4-sale": _4, "stuff-4-sale": _4, "heliohost": _4, "enscaled": [0, { "phx": _4 }], "mircloud": _4, "ngo": _4, "golffan": _4, "noip": _4, "pointto": _4, "freeddns": _4, "srv": [2, { "gh": _4, "gl": _4 }], "platterp": _4, "servername": _4 }], "uy": [1, { "com": _3, "edu": _3, "gub": _3, "mil": _3, "net": _3, "org": _3 }], "uz": [1, { "co": _3, "com": _3, "net": _3, "org": _3 }], "va": _3, "vc": [1, { "com": _3, "edu": _3, "gov": _3, "mil": _3, "net": _3, "org": _3, "gv": [2, { "d": _4 }], "0e": _7, "mydns": _4 }], "ve": [1, { "arts": _3, "bib": _3, "co": _3, "com": _3, "e12": _3, "edu": _3, "emprende": _3, "firm": _3, "gob": _3, "gov": _3, "info": _3, "int": _3, "mil": _3, "net": _3, "nom": _3, "org": _3, "rar": _3, "rec": _3, "store": _3, "tec": _3, "web": _3 }], "vg": [1, { "edu": _3 }], "vi": [1, { "co": _3, "com": _3, "k12": _3, "net": _3, "org": _3 }], "vn": [1, { "ac": _3, "ai": _3, "biz": _3, "com": _3, "edu": _3, "gov": _3, "health": _3, "id": _3, "info": _3, "int": _3, "io": _3, "name": _3, "net": _3, "org": _3, "pro": _3, "angiang": _3, "bacgiang": _3, "backan": _3, "baclieu": _3, "bacninh": _3, "baria-vungtau": _3, "bentre": _3, "binhdinh": _3, "binhduong": _3, "binhphuoc": _3, "binhthuan": _3, "camau": _3, "cantho": _3, "caobang": _3, "daklak": _3, "daknong": _3, "danang": _3, "dienbien": _3, "dongnai": _3, "dongthap": _3, "gialai": _3, "hagiang": _3, "haiduong": _3, "haiphong": _3, "hanam": _3, "hanoi": _3, "hatinh": _3, "haugiang": _3, "hoabinh": _3, "hungyen": _3, "khanhhoa": _3, "kiengiang": _3, "kontum": _3, "laichau": _3, "lamdong": _3, "langson": _3, "laocai": _3, "longan": _3, "namdinh": _3, "nghean": _3, "ninhbinh": _3, "ninhthuan": _3, "phutho": _3, "phuyen": _3, "quangbinh": _3, "quangnam": _3, "quangngai": _3, "quangninh": _3, "quangtri": _3, "soctrang": _3, "sonla": _3, "tayninh": _3, "thaibinh": _3, "thainguyen": _3, "thanhhoa": _3, "thanhphohochiminh": _3, "thuathienhue": _3, "tiengiang": _3, "travinh": _3, "tuyenquang": _3, "vinhlong": _3, "vinhphuc": _3, "yenbai": _3 }], "vu": _45, "wf": [1, { "biz": _4, "sch": _4 }], "ws": [1, { "com": _3, "edu": _3, "gov": _3, "net": _3, "org": _3, "advisor": _7, "cloud66": _4, "dyndns": _4, "mypets": _4 }], "yt": [1, { "org": _4 }], "xn--mgbaam7a8h": _3, "\u0627\u0645\u0627\u0631\u0627\u062A": _3, "xn--y9a3aq": _3, "\u0570\u0561\u0575": _3, "xn--54b7fta0cc": _3, "\u09AC\u09BE\u0982\u09B2\u09BE": _3, "xn--90ae": _3, "\u0431\u0433": _3, "xn--mgbcpq6gpa1a": _3, "\u0627\u0644\u0628\u062D\u0631\u064A\u0646": _3, "xn--90ais": _3, "\u0431\u0435\u043B": _3, "xn--fiqs8s": _3, "\u4E2D\u56FD": _3, "xn--fiqz9s": _3, "\u4E2D\u570B": _3, "xn--lgbbat1ad8j": _3, "\u0627\u0644\u062C\u0632\u0627\u0626\u0631": _3, "xn--wgbh1c": _3, "\u0645\u0635\u0631": _3, "xn--e1a4c": _3, "\u0435\u044E": _3, "xn--qxa6a": _3, "\u03B5\u03C5": _3, "xn--mgbah1a3hjkrd": _3, "\u0645\u0648\u0631\u064A\u062A\u0627\u0646\u064A\u0627": _3, "xn--node": _3, "\u10D2\u10D4": _3, "xn--qxam": _3, "\u03B5\u03BB": _3, "xn--j6w193g": [1, { "xn--gmqw5a": _3, "xn--55qx5d": _3, "xn--mxtq1m": _3, "xn--wcvs22d": _3, "xn--uc0atv": _3, "xn--od0alg": _3 }], "\u9999\u6E2F": [1, { "\u500B\u4EBA": _3, "\u516C\u53F8": _3, "\u653F\u5E9C": _3, "\u6559\u80B2": _3, "\u7D44\u7E54": _3, "\u7DB2\u7D61": _3 }], "xn--2scrj9c": _3, "\u0CAD\u0CBE\u0CB0\u0CA4": _3, "xn--3hcrj9c": _3, "\u0B2D\u0B3E\u0B30\u0B24": _3, "xn--45br5cyl": _3, "\u09AD\u09BE\u09F0\u09A4": _3, "xn--h2breg3eve": _3, "\u092D\u093E\u0930\u0924\u092E\u094D": _3, "xn--h2brj9c8c": _3, "\u092D\u093E\u0930\u094B\u0924": _3, "xn--mgbgu82a": _3, "\u0680\u0627\u0631\u062A": _3, "xn--rvc1e0am3e": _3, "\u0D2D\u0D3E\u0D30\u0D24\u0D02": _3, "xn--h2brj9c": _3, "\u092D\u093E\u0930\u0924": _3, "xn--mgbbh1a": _3, "\u0628\u0627\u0631\u062A": _3, "xn--mgbbh1a71e": _3, "\u0628\u06BE\u0627\u0631\u062A": _3, "xn--fpcrj9c3d": _3, "\u0C2D\u0C3E\u0C30\u0C24\u0C4D": _3, "xn--gecrj9c": _3, "\u0AAD\u0ABE\u0AB0\u0AA4": _3, "xn--s9brj9c": _3, "\u0A2D\u0A3E\u0A30\u0A24": _3, "xn--45brj9c": _3, "\u09AD\u09BE\u09B0\u09A4": _3, "xn--xkc2dl3a5ee0h": _3, "\u0B87\u0BA8\u0BCD\u0BA4\u0BBF\u0BAF\u0BBE": _3, "xn--mgba3a4f16a": _3, "\u0627\u06CC\u0631\u0627\u0646": _3, "xn--mgba3a4fra": _3, "\u0627\u064A\u0631\u0627\u0646": _3, "xn--mgbtx2b": _3, "\u0639\u0631\u0627\u0642": _3, "xn--mgbayh7gpa": _3, "\u0627\u0644\u0627\u0631\u062F\u0646": _3, "xn--3e0b707e": _3, "\uD55C\uAD6D": _3, "xn--80ao21a": _3, "\u049B\u0430\u0437": _3, "xn--q7ce6a": _3, "\u0EA5\u0EB2\u0EA7": _3, "xn--fzc2c9e2c": _3, "\u0DBD\u0D82\u0D9A\u0DCF": _3, "xn--xkc2al3hye2a": _3, "\u0B87\u0BB2\u0B99\u0BCD\u0B95\u0BC8": _3, "xn--mgbc0a9azcg": _3, "\u0627\u0644\u0645\u063A\u0631\u0628": _3, "xn--d1alf": _3, "\u043C\u043A\u0434": _3, "xn--l1acc": _3, "\u043C\u043E\u043D": _3, "xn--mix891f": _3, "\u6FB3\u9580": _3, "xn--mix082f": _3, "\u6FB3\u95E8": _3, "xn--mgbx4cd0ab": _3, "\u0645\u0644\u064A\u0633\u064A\u0627": _3, "xn--mgb9awbf": _3, "\u0639\u0645\u0627\u0646": _3, "xn--mgbai9azgqp6j": _3, "\u067E\u0627\u06A9\u0633\u062A\u0627\u0646": _3, "xn--mgbai9a5eva00b": _3, "\u067E\u0627\u0643\u0633\u062A\u0627\u0646": _3, "xn--ygbi2ammx": _3, "\u0641\u0644\u0633\u0637\u064A\u0646": _3, "xn--90a3ac": [1, { "xn--80au": _3, "xn--90azh": _3, "xn--d1at": _3, "xn--c1avg": _3, "xn--o1ac": _3, "xn--o1ach": _3 }], "\u0441\u0440\u0431": [1, { "\u0430\u043A": _3, "\u043E\u0431\u0440": _3, "\u043E\u0434": _3, "\u043E\u0440\u0433": _3, "\u043F\u0440": _3, "\u0443\u043F\u0440": _3 }], "xn--p1ai": _3, "\u0440\u0444": _3, "xn--wgbl6a": _3, "\u0642\u0637\u0631": _3, "xn--mgberp4a5d4ar": _3, "\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629": _3, "xn--mgberp4a5d4a87g": _3, "\u0627\u0644\u0633\u0639\u0648\u062F\u06CC\u0629": _3, "xn--mgbqly7c0a67fbc": _3, "\u0627\u0644\u0633\u0639\u0648\u062F\u06CC\u06C3": _3, "xn--mgbqly7cvafr": _3, "\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0647": _3, "xn--mgbpl2fh": _3, "\u0633\u0648\u062F\u0627\u0646": _3, "xn--yfro4i67o": _3, "\u65B0\u52A0\u5761": _3, "xn--clchc0ea0b2g2a9gcd": _3, "\u0B9A\u0BBF\u0B99\u0BCD\u0B95\u0BAA\u0BCD\u0BAA\u0BC2\u0BB0\u0BCD": _3, "xn--ogbpf8fl": _3, "\u0633\u0648\u0631\u064A\u0629": _3, "xn--mgbtf8fl": _3, "\u0633\u0648\u0631\u064A\u0627": _3, "xn--o3cw4h": [1, { "xn--o3cyx2a": _3, "xn--12co0c3b4eva": _3, "xn--m3ch0j3a": _3, "xn--h3cuzk1di": _3, "xn--12c1fe0br": _3, "xn--12cfi8ixb8l": _3 }], "\u0E44\u0E17\u0E22": [1, { "\u0E17\u0E2B\u0E32\u0E23": _3, "\u0E18\u0E38\u0E23\u0E01\u0E34\u0E08": _3, "\u0E40\u0E19\u0E47\u0E15": _3, "\u0E23\u0E31\u0E10\u0E1A\u0E32\u0E25": _3, "\u0E28\u0E36\u0E01\u0E29\u0E32": _3, "\u0E2D\u0E07\u0E04\u0E4C\u0E01\u0E23": _3 }], "xn--pgbs0dh": _3, "\u062A\u0648\u0646\u0633": _3, "xn--kpry57d": _3, "\u53F0\u7063": _3, "xn--kprw13d": _3, "\u53F0\u6E7E": _3, "xn--nnx388a": _3, "\u81FA\u7063": _3, "xn--j1amh": _3, "\u0443\u043A\u0440": _3, "xn--mgb2ddes": _3, "\u0627\u0644\u064A\u0645\u0646": _3, "xxx": _3, "ye": _6, "za": [0, { "ac": _3, "agric": _3, "alt": _3, "co": _3, "edu": _3, "gov": _3, "grondar": _3, "law": _3, "mil": _3, "net": _3, "ngo": _3, "nic": _3, "nis": _3, "nom": _3, "org": _3, "school": _3, "tm": _3, "web": _3 }], "zm": [1, { "ac": _3, "biz": _3, "co": _3, "com": _3, "edu": _3, "gov": _3, "info": _3, "mil": _3, "net": _3, "org": _3, "sch": _3 }], "zw": [1, { "ac": _3, "co": _3, "gov": _3, "mil": _3, "org": _3 }], "aaa": _3, "aarp": _3, "abb": _3, "abbott": _3, "abbvie": _3, "abc": _3, "able": _3, "abogado": _3, "abudhabi": _3, "academy": [1, { "official": _4 }], "accenture": _3, "accountant": _3, "accountants": _3, "aco": _3, "actor": _3, "ads": _3, "adult": _3, "aeg": _3, "aetna": _3, "afl": _3, "africa": _3, "agakhan": _3, "agency": _3, "aig": _3, "airbus": _3, "airforce": _3, "airtel": _3, "akdn": _3, "alibaba": _3, "alipay": _3, "allfinanz": _3, "allstate": _3, "ally": _3, "alsace": _3, "alstom": _3, "amazon": _3, "americanexpress": _3, "americanfamily": _3, "amex": _3, "amfam": _3, "amica": _3, "amsterdam": _3, "analytics": _3, "android": _3, "anquan": _3, "anz": _3, "aol": _3, "apartments": _3, "app": [1, { "adaptable": _4, "aiven": _4, "beget": _7, "brave": _8, "clerk": _4, "clerkstage": _4, "wnext": _4, "csb": [2, { "preview": _4 }], "convex": _4, "deta": _4, "ondigitalocean": _4, "easypanel": _4, "encr": _4, "evervault": _9, "expo": [2, { "staging": _4 }], "edgecompute": _4, "on-fleek": _4, "flutterflow": _4, "e2b": _4, "framer": _4, "hosted": _7, "run": _7, "web": _4, "hasura": _4, "botdash": _4, "loginline": _4, "lovable": _4, "medusajs": _4, "messerli": _4, "netfy": _4, "netlify": _4, "ngrok": _4, "ngrok-free": _4, "developer": _7, "noop": _4, "northflank": _7, "upsun": _7, "replit": _10, "nyat": _4, "snowflake": [0, { "*": _4, "privatelink": _7 }], "streamlit": _4, "storipress": _4, "telebit": _4, "typedream": _4, "vercel": _4, "bookonline": _4, "wdh": _4, "windsurf": _4, "zeabur": _4, "zerops": _7 }], "apple": _3, "aquarelle": _3, "arab": _3, "aramco": _3, "archi": _3, "army": _3, "art": _3, "arte": _3, "asda": _3, "associates": _3, "athleta": _3, "attorney": _3, "auction": _3, "audi": _3, "audible": _3, "audio": _3, "auspost": _3, "author": _3, "auto": _3, "autos": _3, "aws": [1, { "sagemaker": [0, { "ap-northeast-1": _14, "ap-northeast-2": _14, "ap-south-1": _14, "ap-southeast-1": _14, "ap-southeast-2": _14, "ca-central-1": _16, "eu-central-1": _14, "eu-west-1": _14, "eu-west-2": _14, "us-east-1": _16, "us-east-2": _16, "us-west-2": _16, "af-south-1": _13, "ap-east-1": _13, "ap-northeast-3": _13, "ap-south-2": _15, "ap-southeast-3": _13, "ap-southeast-4": _15, "ca-west-1": [0, { "notebook": _4, "notebook-fips": _4 }], "eu-central-2": _13, "eu-north-1": _13, "eu-south-1": _13, "eu-south-2": _13, "eu-west-3": _13, "il-central-1": _13, "me-central-1": _13, "me-south-1": _13, "sa-east-1": _13, "us-gov-east-1": _17, "us-gov-west-1": _17, "us-west-1": [0, { "notebook": _4, "notebook-fips": _4, "studio": _4 }], "experiments": _7 }], "repost": [0, { "private": _7 }], "on": [0, { "ap-northeast-1": _12, "ap-southeast-1": _12, "ap-southeast-2": _12, "eu-central-1": _12, "eu-north-1": _12, "eu-west-1": _12, "us-east-1": _12, "us-east-2": _12, "us-west-2": _12 }] }], "axa": _3, "azure": _3, "baby": _3, "baidu": _3, "banamex": _3, "band": _3, "bank": _3, "bar": _3, "barcelona": _3, "barclaycard": _3, "barclays": _3, "barefoot": _3, "bargains": _3, "baseball": _3, "basketball": [1, { "aus": _4, "nz": _4 }], "bauhaus": _3, "bayern": _3, "bbc": _3, "bbt": _3, "bbva": _3, "bcg": _3, "bcn": _3, "beats": _3, "beauty": _3, "beer": _3, "bentley": _3, "berlin": _3, "best": _3, "bestbuy": _3, "bet": _3, "bharti": _3, "bible": _3, "bid": _3, "bike": _3, "bing": _3, "bingo": _3, "bio": _3, "black": _3, "blackfriday": _3, "blockbuster": _3, "blog": _3, "bloomberg": _3, "blue": _3, "bms": _3, "bmw": _3, "bnpparibas": _3, "boats": _3, "boehringer": _3, "bofa": _3, "bom": _3, "bond": _3, "boo": _3, "book": _3, "booking": _3, "bosch": _3, "bostik": _3, "boston": _3, "bot": _3, "boutique": _3, "box": _3, "bradesco": _3, "bridgestone": _3, "broadway": _3, "broker": _3, "brother": _3, "brussels": _3, "build": [1, { "v0": _4, "windsurf": _4 }], "builders": [1, { "cloudsite": _4 }], "business": _19, "buy": _3, "buzz": _3, "bzh": _3, "cab": _3, "cafe": _3, "cal": _3, "call": _3, "calvinklein": _3, "cam": _3, "camera": _3, "camp": [1, { "emf": [0, { "at": _4 }] }], "canon": _3, "capetown": _3, "capital": _3, "capitalone": _3, "car": _3, "caravan": _3, "cards": _3, "care": _3, "career": _3, "careers": _3, "cars": _3, "casa": [1, { "nabu": [0, { "ui": _4 }] }], "case": _3, "cash": _3, "casino": _3, "catering": _3, "catholic": _3, "cba": _3, "cbn": _3, "cbre": _3, "center": _3, "ceo": _3, "cern": _3, "cfa": _3, "cfd": _3, "chanel": _3, "channel": _3, "charity": _3, "chase": _3, "chat": _3, "cheap": _3, "chintai": _3, "christmas": _3, "chrome": _3, "church": _3, "cipriani": _3, "circle": _3, "cisco": _3, "citadel": _3, "citi": _3, "citic": _3, "city": _3, "claims": _3, "cleaning": _3, "click": _3, "clinic": _3, "clinique": _3, "clothing": _3, "cloud": [1, { "convex": _4, "elementor": _4, "encoway": [0, { "eu": _4 }], "statics": _7, "ravendb": _4, "axarnet": [0, { "es-1": _4 }], "diadem": _4, "jelastic": [0, { "vip": _4 }], "jele": _4, "jenv-aruba": [0, { "aruba": [0, { "eur": [0, { "it1": _4 }] }], "it1": _4 }], "keliweb": [2, { "cs": _4 }], "oxa": [2, { "tn": _4, "uk": _4 }], "primetel": [2, { "uk": _4 }], "reclaim": [0, { "ca": _4, "uk": _4, "us": _4 }], "trendhosting": [0, { "ch": _4, "de": _4 }], "jotelulu": _4, "kuleuven": _4, "laravel": _4, "linkyard": _4, "magentosite": _7, "matlab": _4, "observablehq": _4, "perspecta": _4, "vapor": _4, "on-rancher": _7, "scw": [0, { "baremetal": [0, { "fr-par-1": _4, "fr-par-2": _4, "nl-ams-1": _4 }], "fr-par": [0, { "cockpit": _4, "fnc": [2, { "functions": _4 }], "k8s": _21, "s3": _4, "s3-website": _4, "whm": _4 }], "instances": [0, { "priv": _4, "pub": _4 }], "k8s": _4, "nl-ams": [0, { "cockpit": _4, "k8s": _21, "s3": _4, "s3-website": _4, "whm": _4 }], "pl-waw": [0, { "cockpit": _4, "k8s": _21, "s3": _4, "s3-website": _4 }], "scalebook": _4, "smartlabeling": _4 }], "servebolt": _4, "onstackit": [0, { "runs": _4 }], "trafficplex": _4, "unison-services": _4, "urown": _4, "voorloper": _4, "zap": _4 }], "club": [1, { "cloudns": _4, "jele": _4, "barsy": _4 }], "clubmed": _3, "coach": _3, "codes": [1, { "owo": _7 }], "coffee": _3, "college": _3, "cologne": _3, "commbank": _3, "community": [1, { "nog": _4, "ravendb": _4, "myforum": _4 }], "company": _3, "compare": _3, "computer": _3, "comsec": _3, "condos": _3, "construction": _3, "consulting": _3, "contact": _3, "contractors": _3, "cooking": _3, "cool": [1, { "elementor": _4, "de": _4 }], "corsica": _3, "country": _3, "coupon": _3, "coupons": _3, "courses": _3, "cpa": _3, "credit": _3, "creditcard": _3, "creditunion": _3, "cricket": _3, "crown": _3, "crs": _3, "cruise": _3, "cruises": _3, "cuisinella": _3, "cymru": _3, "cyou": _3, "dad": _3, "dance": _3, "data": _3, "date": _3, "dating": _3, "datsun": _3, "day": _3, "dclk": _3, "dds": _3, "deal": _3, "dealer": _3, "deals": _3, "degree": _3, "delivery": _3, "dell": _3, "deloitte": _3, "delta": _3, "democrat": _3, "dental": _3, "dentist": _3, "desi": _3, "design": [1, { "graphic": _4, "bss": _4 }], "dev": [1, { "12chars": _4, "myaddr": _4, "panel": _4, "lcl": _7, "lclstage": _7, "stg": _7, "stgstage": _7, "pages": _4, "r2": _4, "workers": _4, "deno": _4, "deno-staging": _4, "deta": _4, "evervault": _9, "fly": _4, "githubpreview": _4, "gateway": _7, "hrsn": [2, { "psl": [0, { "sub": _4, "wc": [0, { "*": _4, "sub": _7 }] }] }], "botdash": _4, "inbrowser": _7, "is-a-good": _4, "is-a": _4, "iserv": _4, "runcontainers": _4, "localcert": [0, { "user": _7 }], "loginline": _4, "barsy": _4, "mediatech": _4, "modx": _4, "ngrok": _4, "ngrok-free": _4, "is-a-fullstack": _4, "is-cool": _4, "is-not-a": _4, "localplayer": _4, "xmit": _4, "platter-app": _4, "replit": [2, { "archer": _4, "bones": _4, "canary": _4, "global": _4, "hacker": _4, "id": _4, "janeway": _4, "kim": _4, "kira": _4, "kirk": _4, "odo": _4, "paris": _4, "picard": _4, "pike": _4, "prerelease": _4, "reed": _4, "riker": _4, "sisko": _4, "spock": _4, "staging": _4, "sulu": _4, "tarpit": _4, "teams": _4, "tucker": _4, "wesley": _4, "worf": _4 }], "crm": [0, { "d": _7, "w": _7, "wa": _7, "wb": _7, "wc": _7, "wd": _7, "we": _7, "wf": _7 }], "vercel": _4, "webhare": _7 }], "dhl": _3, "diamonds": _3, "diet": _3, "digital": [1, { "cloudapps": [2, { "london": _4 }] }], "direct": [1, { "libp2p": _4 }], "directory": _3, "discount": _3, "discover": _3, "dish": _3, "diy": _3, "dnp": _3, "docs": _3, "doctor": _3, "dog": _3, "domains": _3, "dot": _3, "download": _3, "drive": _3, "dtv": _3, "dubai": _3, "dunlop": _3, "dupont": _3, "durban": _3, "dvag": _3, "dvr": _3, "earth": _3, "eat": _3, "eco": _3, "edeka": _3, "education": _19, "email": [1, { "crisp": [0, { "on": _4 }], "tawk": _49, "tawkto": _49 }], "emerck": _3, "energy": _3, "engineer": _3, "engineering": _3, "enterprises": _3, "epson": _3, "equipment": _3, "ericsson": _3, "erni": _3, "esq": _3, "estate": [1, { "compute": _7 }], "eurovision": _3, "eus": [1, { "party": _50 }], "events": [1, { "koobin": _4, "co": _4 }], "exchange": _3, "expert": _3, "exposed": _3, "express": _3, "extraspace": _3, "fage": _3, "fail": _3, "fairwinds": _3, "faith": _3, "family": _3, "fan": _3, "fans": _3, "farm": [1, { "storj": _4 }], "farmers": _3, "fashion": _3, "fast": _3, "fedex": _3, "feedback": _3, "ferrari": _3, "ferrero": _3, "fidelity": _3, "fido": _3, "film": _3, "final": _3, "finance": _3, "financial": _19, "fire": _3, "firestone": _3, "firmdale": _3, "fish": _3, "fishing": _3, "fit": _3, "fitness": _3, "flickr": _3, "flights": _3, "flir": _3, "florist": _3, "flowers": _3, "fly": _3, "foo": _3, "food": _3, "football": _3, "ford": _3, "forex": _3, "forsale": _3, "forum": _3, "foundation": _3, "fox": _3, "free": _3, "fresenius": _3, "frl": _3, "frogans": _3, "frontier": _3, "ftr": _3, "fujitsu": _3, "fun": _3, "fund": _3, "furniture": _3, "futbol": _3, "fyi": _3, "gal": _3, "gallery": _3, "gallo": _3, "gallup": _3, "game": _3, "games": [1, { "pley": _4, "sheezy": _4 }], "gap": _3, "garden": _3, "gay": [1, { "pages": _4 }], "gbiz": _3, "gdn": [1, { "cnpy": _4 }], "gea": _3, "gent": _3, "genting": _3, "george": _3, "ggee": _3, "gift": _3, "gifts": _3, "gives": _3, "giving": _3, "glass": _3, "gle": _3, "global": [1, { "appwrite": _4 }], "globo": _3, "gmail": _3, "gmbh": _3, "gmo": _3, "gmx": _3, "godaddy": _3, "gold": _3, "goldpoint": _3, "golf": _3, "goo": _3, "goodyear": _3, "goog": [1, { "cloud": _4, "translate": _4, "usercontent": _7 }], "google": _3, "gop": _3, "got": _3, "grainger": _3, "graphics": _3, "gratis": _3, "green": _3, "gripe": _3, "grocery": _3, "group": [1, { "discourse": _4 }], "gucci": _3, "guge": _3, "guide": _3, "guitars": _3, "guru": _3, "hair": _3, "hamburg": _3, "hangout": _3, "haus": _3, "hbo": _3, "hdfc": _3, "hdfcbank": _3, "health": [1, { "hra": _4 }], "healthcare": _3, "help": _3, "helsinki": _3, "here": _3, "hermes": _3, "hiphop": _3, "hisamitsu": _3, "hitachi": _3, "hiv": _3, "hkt": _3, "hockey": _3, "holdings": _3, "holiday": _3, "homedepot": _3, "homegoods": _3, "homes": _3, "homesense": _3, "honda": _3, "horse": _3, "hospital": _3, "host": [1, { "cloudaccess": _4, "freesite": _4, "easypanel": _4, "fastvps": _4, "myfast": _4, "tempurl": _4, "wpmudev": _4, "jele": _4, "mircloud": _4, "wp2": _4, "half": _4 }], "hosting": [1, { "opencraft": _4 }], "hot": _3, "hotels": _3, "hotmail": _3, "house": _3, "how": _3, "hsbc": _3, "hughes": _3, "hyatt": _3, "hyundai": _3, "ibm": _3, "icbc": _3, "ice": _3, "icu": _3, "ieee": _3, "ifm": _3, "ikano": _3, "imamat": _3, "imdb": _3, "immo": _3, "immobilien": _3, "inc": _3, "industries": _3, "infiniti": _3, "ing": _3, "ink": _3, "institute": _3, "insurance": _3, "insure": _3, "international": _3, "intuit": _3, "investments": _3, "ipiranga": _3, "irish": _3, "ismaili": _3, "ist": _3, "istanbul": _3, "itau": _3, "itv": _3, "jaguar": _3, "java": _3, "jcb": _3, "jeep": _3, "jetzt": _3, "jewelry": _3, "jio": _3, "jll": _3, "jmp": _3, "jnj": _3, "joburg": _3, "jot": _3, "joy": _3, "jpmorgan": _3, "jprs": _3, "juegos": _3, "juniper": _3, "kaufen": _3, "kddi": _3, "kerryhotels": _3, "kerryproperties": _3, "kfh": _3, "kia": _3, "kids": _3, "kim": _3, "kindle": _3, "kitchen": _3, "kiwi": _3, "koeln": _3, "komatsu": _3, "kosher": _3, "kpmg": _3, "kpn": _3, "krd": [1, { "co": _4, "edu": _4 }], "kred": _3, "kuokgroup": _3, "kyoto": _3, "lacaixa": _3, "lamborghini": _3, "lamer": _3, "lancaster": _3, "land": _3, "landrover": _3, "lanxess": _3, "lasalle": _3, "lat": _3, "latino": _3, "latrobe": _3, "law": _3, "lawyer": _3, "lds": _3, "lease": _3, "leclerc": _3, "lefrak": _3, "legal": _3, "lego": _3, "lexus": _3, "lgbt": _3, "lidl": _3, "life": _3, "lifeinsurance": _3, "lifestyle": _3, "lighting": _3, "like": _3, "lilly": _3, "limited": _3, "limo": _3, "lincoln": _3, "link": [1, { "myfritz": _4, "cyon": _4, "dweb": _7, "inbrowser": _7, "nftstorage": _57, "mypep": _4, "storacha": _57, "w3s": _57 }], "live": [1, { "aem": _4, "hlx": _4, "ewp": _7 }], "living": _3, "llc": _3, "llp": _3, "loan": _3, "loans": _3, "locker": _3, "locus": _3, "lol": [1, { "omg": _4 }], "london": _3, "lotte": _3, "lotto": _3, "love": _3, "lpl": _3, "lplfinancial": _3, "ltd": _3, "ltda": _3, "lundbeck": _3, "luxe": _3, "luxury": _3, "madrid": _3, "maif": _3, "maison": _3, "makeup": _3, "man": _3, "management": _3, "mango": _3, "map": _3, "market": _3, "marketing": _3, "markets": _3, "marriott": _3, "marshalls": _3, "mattel": _3, "mba": _3, "mckinsey": _3, "med": _3, "media": _58, "meet": _3, "melbourne": _3, "meme": _3, "memorial": _3, "men": _3, "menu": [1, { "barsy": _4, "barsyonline": _4 }], "merck": _3, "merckmsd": _3, "miami": _3, "microsoft": _3, "mini": _3, "mint": _3, "mit": _3, "mitsubishi": _3, "mlb": _3, "mls": _3, "mma": _3, "mobile": _3, "moda": _3, "moe": _3, "moi": _3, "mom": [1, { "ind": _4 }], "monash": _3, "money": _3, "monster": _3, "mormon": _3, "mortgage": _3, "moscow": _3, "moto": _3, "motorcycles": _3, "mov": _3, "movie": _3, "msd": _3, "mtn": _3, "mtr": _3, "music": _3, "nab": _3, "nagoya": _3, "navy": _3, "nba": _3, "nec": _3, "netbank": _3, "netflix": _3, "network": [1, { "alces": _7, "co": _4, "arvo": _4, "azimuth": _4, "tlon": _4 }], "neustar": _3, "new": _3, "news": [1, { "noticeable": _4 }], "next": _3, "nextdirect": _3, "nexus": _3, "nfl": _3, "ngo": _3, "nhk": _3, "nico": _3, "nike": _3, "nikon": _3, "ninja": _3, "nissan": _3, "nissay": _3, "nokia": _3, "norton": _3, "now": _3, "nowruz": _3, "nowtv": _3, "nra": _3, "nrw": _3, "ntt": _3, "nyc": _3, "obi": _3, "observer": _3, "office": _3, "okinawa": _3, "olayan": _3, "olayangroup": _3, "ollo": _3, "omega": _3, "one": [1, { "kin": _7, "service": _4 }], "ong": [1, { "obl": _4 }], "onl": _3, "online": [1, { "eero": _4, "eero-stage": _4, "websitebuilder": _4, "barsy": _4 }], "ooo": _3, "open": _3, "oracle": _3, "orange": [1, { "tech": _4 }], "organic": _3, "origins": _3, "osaka": _3, "otsuka": _3, "ott": _3, "ovh": [1, { "nerdpol": _4 }], "page": [1, { "aem": _4, "hlx": _4, "hlx3": _4, "translated": _4, "codeberg": _4, "heyflow": _4, "prvcy": _4, "rocky": _4, "pdns": _4, "plesk": _4 }], "panasonic": _3, "paris": _3, "pars": _3, "partners": _3, "parts": _3, "party": _3, "pay": _3, "pccw": _3, "pet": _3, "pfizer": _3, "pharmacy": _3, "phd": _3, "philips": _3, "phone": _3, "photo": _3, "photography": _3, "photos": _58, "physio": _3, "pics": _3, "pictet": _3, "pictures": [1, { "1337": _4 }], "pid": _3, "pin": _3, "ping": _3, "pink": _3, "pioneer": _3, "pizza": [1, { "ngrok": _4 }], "place": _19, "play": _3, "playstation": _3, "plumbing": _3, "plus": _3, "pnc": _3, "pohl": _3, "poker": _3, "politie": _3, "porn": _3, "pramerica": _3, "praxi": _3, "press": _3, "prime": _3, "prod": _3, "productions": _3, "prof": _3, "progressive": _3, "promo": _3, "properties": _3, "property": _3, "protection": _3, "pru": _3, "prudential": _3, "pub": [1, { "id": _7, "kin": _7, "barsy": _4 }], "pwc": _3, "qpon": _3, "quebec": _3, "quest": _3, "racing": _3, "radio": _3, "read": _3, "realestate": _3, "realtor": _3, "realty": _3, "recipes": _3, "red": _3, "redstone": _3, "redumbrella": _3, "rehab": _3, "reise": _3, "reisen": _3, "reit": _3, "reliance": _3, "ren": _3, "rent": _3, "rentals": _3, "repair": _3, "report": _3, "republican": _3, "rest": _3, "restaurant": _3, "review": _3, "reviews": _3, "rexroth": _3, "rich": _3, "richardli": _3, "ricoh": _3, "ril": _3, "rio": _3, "rip": [1, { "clan": _4 }], "rocks": [1, { "myddns": _4, "stackit": _4, "lima-city": _4, "webspace": _4 }], "rodeo": _3, "rogers": _3, "room": _3, "rsvp": _3, "rugby": _3, "ruhr": _3, "run": [1, { "appwrite": _7, "development": _4, "ravendb": _4, "liara": [2, { "iran": _4 }], "servers": _4, "build": _7, "code": _7, "database": _7, "migration": _7, "onporter": _4, "repl": _4, "stackit": _4, "val": [0, { "express": _4, "web": _4 }], "wix": _4 }], "rwe": _3, "ryukyu": _3, "saarland": _3, "safe": _3, "safety": _3, "sakura": _3, "sale": _3, "salon": _3, "samsclub": _3, "samsung": _3, "sandvik": _3, "sandvikcoromant": _3, "sanofi": _3, "sap": _3, "sarl": _3, "sas": _3, "save": _3, "saxo": _3, "sbi": _3, "sbs": _3, "scb": _3, "schaeffler": _3, "schmidt": _3, "scholarships": _3, "school": _3, "schule": _3, "schwarz": _3, "science": _3, "scot": [1, { "gov": [2, { "service": _4 }] }], "search": _3, "seat": _3, "secure": _3, "security": _3, "seek": _3, "select": _3, "sener": _3, "services": [1, { "loginline": _4 }], "seven": _3, "sew": _3, "sex": _3, "sexy": _3, "sfr": _3, "shangrila": _3, "sharp": _3, "shell": _3, "shia": _3, "shiksha": _3, "shoes": _3, "shop": [1, { "base": _4, "hoplix": _4, "barsy": _4, "barsyonline": _4, "shopware": _4 }], "shopping": _3, "shouji": _3, "show": _3, "silk": _3, "sina": _3, "singles": _3, "site": [1, { "square": _4, "canva": _22, "cloudera": _7, "convex": _4, "cyon": _4, "fastvps": _4, "figma": _4, "heyflow": _4, "jele": _4, "jouwweb": _4, "loginline": _4, "barsy": _4, "notion": _4, "omniwe": _4, "opensocial": _4, "madethis": _4, "platformsh": _7, "tst": _7, "byen": _4, "srht": _4, "novecore": _4, "cpanel": _4, "wpsquared": _4 }], "ski": _3, "skin": _3, "sky": _3, "skype": _3, "sling": _3, "smart": _3, "smile": _3, "sncf": _3, "soccer": _3, "social": _3, "softbank": _3, "software": _3, "sohu": _3, "solar": _3, "solutions": _3, "song": _3, "sony": _3, "soy": _3, "spa": _3, "space": [1, { "myfast": _4, "heiyu": _4, "hf": [2, { "static": _4 }], "app-ionos": _4, "project": _4, "uber": _4, "xs4all": _4 }], "sport": _3, "spot": _3, "srl": _3, "stada": _3, "staples": _3, "star": _3, "statebank": _3, "statefarm": _3, "stc": _3, "stcgroup": _3, "stockholm": _3, "storage": _3, "store": [1, { "barsy": _4, "sellfy": _4, "shopware": _4, "storebase": _4 }], "stream": _3, "studio": _3, "study": _3, "style": _3, "sucks": _3, "supplies": _3, "supply": _3, "support": [1, { "barsy": _4 }], "surf": _3, "surgery": _3, "suzuki": _3, "swatch": _3, "swiss": _3, "sydney": _3, "systems": [1, { "knightpoint": _4 }], "tab": _3, "taipei": _3, "talk": _3, "taobao": _3, "target": _3, "tatamotors": _3, "tatar": _3, "tattoo": _3, "tax": _3, "taxi": _3, "tci": _3, "tdk": _3, "team": [1, { "discourse": _4, "jelastic": _4 }], "tech": [1, { "cleverapps": _4 }], "technology": _19, "temasek": _3, "tennis": _3, "teva": _3, "thd": _3, "theater": _3, "theatre": _3, "tiaa": _3, "tickets": _3, "tienda": _3, "tips": _3, "tires": _3, "tirol": _3, "tjmaxx": _3, "tjx": _3, "tkmaxx": _3, "tmall": _3, "today": [1, { "prequalifyme": _4 }], "tokyo": _3, "tools": [1, { "addr": _47, "myaddr": _4 }], "top": [1, { "ntdll": _4, "wadl": _7 }], "toray": _3, "toshiba": _3, "total": _3, "tours": _3, "town": _3, "toyota": _3, "toys": _3, "trade": _3, "trading": _3, "training": _3, "travel": _3, "travelers": _3, "travelersinsurance": _3, "trust": _3, "trv": _3, "tube": _3, "tui": _3, "tunes": _3, "tushu": _3, "tvs": _3, "ubank": _3, "ubs": _3, "unicom": _3, "university": _3, "uno": _3, "uol": _3, "ups": _3, "vacations": _3, "vana": _3, "vanguard": _3, "vegas": _3, "ventures": _3, "verisign": _3, "versicherung": _3, "vet": _3, "viajes": _3, "video": _3, "vig": _3, "viking": _3, "villas": _3, "vin": _3, "vip": _3, "virgin": _3, "visa": _3, "vision": _3, "viva": _3, "vivo": _3, "vlaanderen": _3, "vodka": _3, "volvo": _3, "vote": _3, "voting": _3, "voto": _3, "voyage": _3, "wales": _3, "walmart": _3, "walter": _3, "wang": _3, "wanggou": _3, "watch": _3, "watches": _3, "weather": _3, "weatherchannel": _3, "webcam": _3, "weber": _3, "website": _58, "wed": _3, "wedding": _3, "weibo": _3, "weir": _3, "whoswho": _3, "wien": _3, "wiki": _58, "williamhill": _3, "win": _3, "windows": _3, "wine": _3, "winners": _3, "wme": _3, "wolterskluwer": _3, "woodside": _3, "work": _3, "works": _3, "world": _3, "wow": _3, "wtc": _3, "wtf": _3, "xbox": _3, "xerox": _3, "xihuan": _3, "xin": _3, "xn--11b4c3d": _3, "\u0915\u0949\u092E": _3, "xn--1ck2e1b": _3, "\u30BB\u30FC\u30EB": _3, "xn--1qqw23a": _3, "\u4F5B\u5C71": _3, "xn--30rr7y": _3, "\u6148\u5584": _3, "xn--3bst00m": _3, "\u96C6\u56E2": _3, "xn--3ds443g": _3, "\u5728\u7EBF": _3, "xn--3pxu8k": _3, "\u70B9\u770B": _3, "xn--42c2d9a": _3, "\u0E04\u0E2D\u0E21": _3, "xn--45q11c": _3, "\u516B\u5366": _3, "xn--4gbrim": _3, "\u0645\u0648\u0642\u0639": _3, "xn--55qw42g": _3, "\u516C\u76CA": _3, "xn--55qx5d": _3, "\u516C\u53F8": _3, "xn--5su34j936bgsg": _3, "\u9999\u683C\u91CC\u62C9": _3, "xn--5tzm5g": _3, "\u7F51\u7AD9": _3, "xn--6frz82g": _3, "\u79FB\u52A8": _3, "xn--6qq986b3xl": _3, "\u6211\u7231\u4F60": _3, "xn--80adxhks": _3, "\u043C\u043E\u0441\u043A\u0432\u0430": _3, "xn--80aqecdr1a": _3, "\u043A\u0430\u0442\u043E\u043B\u0438\u043A": _3, "xn--80asehdb": _3, "\u043E\u043D\u043B\u0430\u0439\u043D": _3, "xn--80aswg": _3, "\u0441\u0430\u0439\u0442": _3, "xn--8y0a063a": _3, "\u8054\u901A": _3, "xn--9dbq2a": _3, "\u05E7\u05D5\u05DD": _3, "xn--9et52u": _3, "\u65F6\u5C1A": _3, "xn--9krt00a": _3, "\u5FAE\u535A": _3, "xn--b4w605ferd": _3, "\u6DE1\u9A6C\u9521": _3, "xn--bck1b9a5dre4c": _3, "\u30D5\u30A1\u30C3\u30B7\u30E7\u30F3": _3, "xn--c1avg": _3, "\u043E\u0440\u0433": _3, "xn--c2br7g": _3, "\u0928\u0947\u091F": _3, "xn--cck2b3b": _3, "\u30B9\u30C8\u30A2": _3, "xn--cckwcxetd": _3, "\u30A2\u30DE\u30BE\u30F3": _3, "xn--cg4bki": _3, "\uC0BC\uC131": _3, "xn--czr694b": _3, "\u5546\u6807": _3, "xn--czrs0t": _3, "\u5546\u5E97": _3, "xn--czru2d": _3, "\u5546\u57CE": _3, "xn--d1acj3b": _3, "\u0434\u0435\u0442\u0438": _3, "xn--eckvdtc9d": _3, "\u30DD\u30A4\u30F3\u30C8": _3, "xn--efvy88h": _3, "\u65B0\u95FB": _3, "xn--fct429k": _3, "\u5BB6\u96FB": _3, "xn--fhbei": _3, "\u0643\u0648\u0645": _3, "xn--fiq228c5hs": _3, "\u4E2D\u6587\u7F51": _3, "xn--fiq64b": _3, "\u4E2D\u4FE1": _3, "xn--fjq720a": _3, "\u5A31\u4E50": _3, "xn--flw351e": _3, "\u8C37\u6B4C": _3, "xn--fzys8d69uvgm": _3, "\u96FB\u8A0A\u76C8\u79D1": _3, "xn--g2xx48c": _3, "\u8D2D\u7269": _3, "xn--gckr3f0f": _3, "\u30AF\u30E9\u30A6\u30C9": _3, "xn--gk3at1e": _3, "\u901A\u8CA9": _3, "xn--hxt814e": _3, "\u7F51\u5E97": _3, "xn--i1b6b1a6a2e": _3, "\u0938\u0902\u0917\u0920\u0928": _3, "xn--imr513n": _3, "\u9910\u5385": _3, "xn--io0a7i": _3, "\u7F51\u7EDC": _3, "xn--j1aef": _3, "\u043A\u043E\u043C": _3, "xn--jlq480n2rg": _3, "\u4E9A\u9A6C\u900A": _3, "xn--jvr189m": _3, "\u98DF\u54C1": _3, "xn--kcrx77d1x4a": _3, "\u98DE\u5229\u6D66": _3, "xn--kput3i": _3, "\u624B\u673A": _3, "xn--mgba3a3ejt": _3, "\u0627\u0631\u0627\u0645\u0643\u0648": _3, "xn--mgba7c0bbn0a": _3, "\u0627\u0644\u0639\u0644\u064A\u0627\u0646": _3, "xn--mgbab2bd": _3, "\u0628\u0627\u0632\u0627\u0631": _3, "xn--mgbca7dzdo": _3, "\u0627\u0628\u0648\u0638\u0628\u064A": _3, "xn--mgbi4ecexp": _3, "\u0643\u0627\u062B\u0648\u0644\u064A\u0643": _3, "xn--mgbt3dhd": _3, "\u0647\u0645\u0631\u0627\u0647": _3, "xn--mk1bu44c": _3, "\uB2F7\uCEF4": _3, "xn--mxtq1m": _3, "\u653F\u5E9C": _3, "xn--ngbc5azd": _3, "\u0634\u0628\u0643\u0629": _3, "xn--ngbe9e0a": _3, "\u0628\u064A\u062A\u0643": _3, "xn--ngbrx": _3, "\u0639\u0631\u0628": _3, "xn--nqv7f": _3, "\u673A\u6784": _3, "xn--nqv7fs00ema": _3, "\u7EC4\u7EC7\u673A\u6784": _3, "xn--nyqy26a": _3, "\u5065\u5EB7": _3, "xn--otu796d": _3, "\u62DB\u8058": _3, "xn--p1acf": [1, { "xn--90amc": _4, "xn--j1aef": _4, "xn--j1ael8b": _4, "xn--h1ahn": _4, "xn--j1adp": _4, "xn--c1avg": _4, "xn--80aaa0cvac": _4, "xn--h1aliz": _4, "xn--90a1af": _4, "xn--41a": _4 }], "\u0440\u0443\u0441": [1, { "\u0431\u0438\u0437": _4, "\u043A\u043E\u043C": _4, "\u043A\u0440\u044B\u043C": _4, "\u043C\u0438\u0440": _4, "\u043C\u0441\u043A": _4, "\u043E\u0440\u0433": _4, "\u0441\u0430\u043C\u0430\u0440\u0430": _4, "\u0441\u043E\u0447\u0438": _4, "\u0441\u043F\u0431": _4, "\u044F": _4 }], "xn--pssy2u": _3, "\u5927\u62FF": _3, "xn--q9jyb4c": _3, "\u307F\u3093\u306A": _3, "xn--qcka1pmc": _3, "\u30B0\u30FC\u30B0\u30EB": _3, "xn--rhqv96g": _3, "\u4E16\u754C": _3, "xn--rovu88b": _3, "\u66F8\u7C4D": _3, "xn--ses554g": _3, "\u7F51\u5740": _3, "xn--t60b56a": _3, "\uB2F7\uB137": _3, "xn--tckwe": _3, "\u30B3\u30E0": _3, "xn--tiq49xqyj": _3, "\u5929\u4E3B\u6559": _3, "xn--unup4y": _3, "\u6E38\u620F": _3, "xn--vermgensberater-ctb": _3, "verm\xF6gensberater": _3, "xn--vermgensberatung-pwb": _3, "verm\xF6gensberatung": _3, "xn--vhquv": _3, "\u4F01\u4E1A": _3, "xn--vuq861b": _3, "\u4FE1\u606F": _3, "xn--w4r85el8fhu5dnra": _3, "\u5609\u91CC\u5927\u9152\u5E97": _3, "xn--w4rs40l": _3, "\u5609\u91CC": _3, "xn--xhq521b": _3, "\u5E7F\u4E1C": _3, "xn--zfr164b": _3, "\u653F\u52A1": _3, "xyz": [1, { "botdash": _4, "telebit": _7 }], "yachts": _3, "yahoo": _3, "yamaxun": _3, "yandex": _3, "yodobashi": _3, "yoga": _3, "yokohama": _3, "you": _3, "youtube": _3, "yun": _3, "zappos": _3, "zara": _3, "zero": _3, "zip": _3, "zone": [1, { "cloud66": _4, "triton": _7, "stackit": _4, "lima": _4 }], "zuerich": _3 }];
    return rules2;
  })();

  // node_modules/tldts/dist/es6/src/suffix-trie.js
  function lookupInTrie(parts, trie, index, allowedMask) {
    let result = null;
    let node = trie;
    while (node !== void 0) {
      if ((node[0] & allowedMask) !== 0) {
        result = {
          index: index + 1,
          isIcann: node[0] === 1,
          isPrivate: node[0] === 2
        };
      }
      if (index === -1) {
        break;
      }
      const succ = node[1];
      node = Object.prototype.hasOwnProperty.call(succ, parts[index]) ? succ[parts[index]] : succ["*"];
      index -= 1;
    }
    return result;
  }
  function suffixLookup(hostname, options2, out) {
    var _a;
    if (fast_path_default(hostname, options2, out)) {
      return;
    }
    const hostnameParts = hostname.split(".");
    const allowedMask = (options2.allowPrivateDomains ? 2 : 0) | (options2.allowIcannDomains ? 1 : 0);
    const exceptionMatch = lookupInTrie(hostnameParts, exceptions, hostnameParts.length - 1, allowedMask);
    if (exceptionMatch !== null) {
      out.isIcann = exceptionMatch.isIcann;
      out.isPrivate = exceptionMatch.isPrivate;
      out.publicSuffix = hostnameParts.slice(exceptionMatch.index + 1).join(".");
      return;
    }
    const rulesMatch = lookupInTrie(hostnameParts, rules, hostnameParts.length - 1, allowedMask);
    if (rulesMatch !== null) {
      out.isIcann = rulesMatch.isIcann;
      out.isPrivate = rulesMatch.isPrivate;
      out.publicSuffix = hostnameParts.slice(rulesMatch.index).join(".");
      return;
    }
    out.isIcann = false;
    out.isPrivate = false;
    out.publicSuffix = (_a = hostnameParts[hostnameParts.length - 1]) !== null && _a !== void 0 ? _a : null;
  }

  // node_modules/tldts/dist/es6/index.js
  var RESULT = getEmptyResult();
  function getDomain2(url, options2 = {}) {
    resetResult(RESULT);
    return parseImpl(url, 3, suffixLookup, options2, RESULT).domain;
  }

  // src/site.ts
  var FALLBACK_SITE_ID = "page";
  function normalizeHost(host) {
    let value = host.trim().toLowerCase();
    if (value.endsWith(".")) value = value.slice(0, -1);
    return value;
  }
  function hostnameFromUrl(value) {
    if (!value) return "";
    try {
      const host = new URL(value).hostname;
      return normalizeHost(host);
    } catch (e) {
      return "";
    }
  }
  function topLevelHost(win) {
    const { location: location2, document: document2 } = win;
    try {
      const ancestors = location2.ancestorOrigins;
      if (ancestors && ancestors.length > 0) {
        const host = hostnameFromUrl(ancestors[ancestors.length - 1]);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      if (win.top && win.top !== win) {
        const host = hostnameFromUrl(win.top.location.origin);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      if (win.parent && win.parent !== win) {
        const host = hostnameFromUrl(win.parent.location.origin);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      if (win.top === win) {
        const origin = location2.origin;
        if (origin && origin !== "null") {
          const host = hostnameFromUrl(origin);
          if (host) return host;
        }
      }
    } catch (e) {
    }
    try {
      const host = hostnameFromUrl(document2.referrer);
      if (host) return host;
    } catch (e) {
    }
    try {
      const origin = location2.origin;
      if (origin && origin !== "null") {
        const host = hostnameFromUrl(origin);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      return normalizeHost(location2.hostname || "");
    } catch (e) {
      return "";
    }
  }
  function frameOwnHost(win) {
    try {
      const origin = win.location && win.location.origin;
      if (origin && origin !== "null") {
        const host = hostnameFromUrl(origin);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      const host = normalizeHost(win.location && win.location.hostname || "");
      if (host) return host;
    } catch (e) {
    }
    try {
      const ancestors = win.location && win.location.ancestorOrigins;
      if (ancestors && ancestors.length > 0) {
        const host = hostnameFromUrl(ancestors[0]);
        if (host) return host;
      }
    } catch (e) {
    }
    try {
      const host = hostnameFromUrl(win.document && win.document.referrer);
      if (host) return host;
    } catch (e) {
    }
    return "";
  }
  function siteIdFromHost(host) {
    if (!host) return FALLBACK_SITE_ID;
    try {
      const domain = getDomain2(host, { allowPrivateDomains: true });
      if (domain) {
        const normalized = normalizeHost(domain);
        if (normalized) return normalized;
      }
    } catch (e) {
    }
    return host || FALLBACK_SITE_ID;
  }
  function getFingerprintContextId(win) {
    const target = win || (typeof window !== "undefined" ? window : globalThis);
    const top = topLevelHost(target) || FALLBACK_SITE_ID;
    const own = frameOwnHost(target);
    if (!own || own === top) return top;
    return top + "|" + own;
  }
  function getTopLevelSiteId(win) {
    const target = win || (typeof window !== "undefined" ? window : globalThis);
    return siteIdFromHost(topLevelHost(target));
  }
  function getOwnSiteId(win) {
    const target = win || (typeof window !== "undefined" ? window : globalThis);
    try {
      const loc = target.location;
      const host = hostnameFromUrl(loc && loc.origin) || normalizeHost(loc && loc.hostname || "");
      return siteIdFromHost(host);
    } catch (e) {
      return FALLBACK_SITE_ID;
    }
  }

  // src/third-party-cookies.ts
  var installedRealms7 = /* @__PURE__ */ new WeakSet();
  function installThirdPartyCookieGuard(realm, thirdParty) {
    if (!realm || !thirdParty || installedRealms7.has(realm)) return;
    try {
      install5(realm);
      installedRealms7.add(realm);
    } catch (e) {
    }
  }
  function install5(G) {
    const Doc = G.Document;
    if (Doc && Doc.prototype) {
      try {
        const desc = Object.getOwnPropertyDescriptor(Doc.prototype, "cookie");
        if (desc && desc.configurable !== false && typeof desc.get === "function" && typeof desc.set === "function") {
          Object.defineProperty(Doc.prototype, "cookie", {
            configurable: true,
            enumerable: desc.enumerable,
            get: wrapNativeGetter(desc.get, () => ""),
            set: wrapNativeMethod(desc.set, () => void 0)
          });
        }
      } catch (e) {
      }
    }
    const Store = G.CookieStore;
    const PromiseCtor = G.Promise;
    if (Store && Store.prototype) {
      const resolvedNull = () => PromiseCtor ? PromiseCtor.resolve(null) : Promise.resolve(null);
      const resolvedEmpty = () => PromiseCtor ? PromiseCtor.resolve([]) : Promise.resolve([]);
      const resolvedVoid = () => PromiseCtor ? PromiseCtor.resolve() : Promise.resolve();
      defineNativeMethod(Store.prototype, "get", () => resolvedNull());
      defineNativeMethod(Store.prototype, "getAll", () => resolvedEmpty());
      defineNativeMethod(Store.prototype, "set", () => resolvedVoid());
      defineNativeMethod(Store.prototype, "delete", () => resolvedVoid());
    }
  }

  // src/ua.ts
  var UA_PRESETS = [
    {
      id: "native",
      label: "\u8DDF\u968F\u5F53\u524D\u6D4F\u89C8\u5668",
      platform: null,
      platformName: "",
      platformToken: "",
      platformVersion: "",
      osToken: ""
    },
    {
      id: "win",
      label: "Chrome / Windows",
      platform: "win",
      platformName: "Windows",
      platformToken: "Win32",
      platformVersion: "10.0.0",
      osToken: "Windows NT 10.0; Win64; x64"
    },
    {
      id: "mac",
      label: "Chrome / macOS",
      platform: "mac",
      platformName: "macOS",
      platformToken: "MacIntel",
      platformVersion: "15.0.0",
      osToken: "Macintosh; Intel Mac OS X 10_15_7"
    },
    {
      id: "linux",
      label: "Chrome / Linux",
      platform: "linux",
      platformName: "Linux",
      platformToken: "Linux x86_64",
      platformVersion: "6.8.0",
      osToken: "X11; Linux x86_64"
    }
  ];
  function normalizeUAPreset(value) {
    return value === "win" || value === "mac" || value === "linux" ? value : "native";
  }
  function presetPlatform(value) {
    const id = normalizeUAPreset(value);
    const preset = UA_PRESETS.find((item) => item.id === id);
    return preset ? preset.platform : null;
  }
  function browserMajor(userAgent) {
    const match = /(?:HeadlessChrome|Chrome|Chromium)\/(\d+)/.exec(String(userAgent || ""));
    return match ? match[1] : null;
  }
  function buildUAPreset(id, nativeUA2) {
    const preset = UA_PRESETS.find((item) => item.id === normalizeUAPreset(id));
    if (!preset || !preset.platform) return null;
    const major = browserMajor(nativeUA2);
    if (!major) return null;
    const version = major + ".0.0.0";
    const userAgent = "Mozilla/5.0 (" + preset.osToken + ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + version + " Safari/537.36";
    return {
      id: preset.id,
      userAgent,
      appVersion: userAgent.replace(/^Mozilla\//, ""),
      platform: preset.platformToken,
      platformName: preset.platformName,
      platformVersion: preset.platformVersion,
      major
    };
  }
  function normalizeBrands(raw, built) {
    const list = [];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item.brand !== "string") continue;
        list.push({ brand: item.brand, version: String(item.version || "") });
      }
    }
    for (const name of ["Chromium", "Google Chrome"]) {
      const found = list.find((item) => item.brand === name);
      if (found) found.version = built.major;
      else list.push({ brand: name, version: built.major });
    }
    return list;
  }
  function syntheticUAData(built) {
    const brands = normalizeBrands([], built);
    return {
      brands,
      mobile: false,
      platform: built.platformName,
      getHighEntropyValues(hints) {
        const values = {
          brands,
          mobile: false,
          platform: built.platformName
        };
        const list = Array.isArray(hints) ? hints : [];
        if (list.includes("platformVersion")) values.platformVersion = built.platformVersion;
        if (list.includes("architecture")) values.architecture = "x86";
        if (list.includes("bitness")) values.bitness = "64";
        if (list.includes("model")) values.model = "";
        if (list.includes("uaFullVersion")) values.uaFullVersion = built.major + ".0.0.0";
        if (list.includes("fullVersionList")) {
          values.fullVersionList = brands.map((item) => ({
            brand: item.brand,
            version: item.version + ".0.0.0"
          }));
        }
        if (list.includes("wow64")) values.wow64 = false;
        if (list.includes("formFactors")) values.formFactors = ["Desktop"];
        return Promise.resolve(values);
      },
      toJSON() {
        return { brands, mobile: false, platform: built.platformName };
      }
    };
  }
  function wrapUAData(orig, built) {
    if (!orig || typeof orig !== "object") return syntheticUAData(built);
    return new Proxy(orig, {
      get(target, prop) {
        if (prop === "platform") return built.platformName;
        if (prop === "mobile") return false;
        if (prop === "brands") return normalizeBrands(Reflect.get(target, "brands", target), built);
        if (prop === "getHighEntropyValues") {
          return function(hints) {
            let pending;
            try {
              pending = typeof target.getHighEntropyValues === "function" ? target.getHighEntropyValues(hints) : Promise.resolve({});
            } catch (e) {
              pending = Promise.resolve({});
            }
            return Promise.resolve(pending).then((values) => {
              const out = { ...values || {} };
              out.brands = normalizeBrands(out.brands, built);
              out.platform = built.platformName;
              if (Array.isArray(out.fullVersionList)) {
                const names = new Set(out.fullVersionList.map((item) => item && item.brand));
                for (const name of ["Chromium", "Google Chrome"]) {
                  if (!names.has(name)) out.fullVersionList.push({ brand: name, version: built.major + ".0.0.0" });
                }
              }
              const list = Array.isArray(hints) ? hints : [];
              if (list.includes("platformVersion") || "platformVersion" in out) {
                out.platformVersion = built.platformVersion;
              }
              if (list.includes("architecture") || "architecture" in out) {
                out.architecture = "x86";
              }
              if (list.includes("bitness") || "bitness" in out) out.bitness = "64";
              if (list.includes("model") || "model" in out) out.model = "";
              if (list.includes("wow64") || "wow64" in out) out.wow64 = false;
              if (list.includes("formFactors") || "formFactors" in out) out.formFactors = ["Desktop"];
              return out;
            });
          };
        }
        if (prop === "toJSON") {
          return function() {
            return {
              brands: normalizeBrands(Reflect.get(target, "brands", target), built),
              mobile: false,
              platform: built.platformName
            };
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
  }
  function applyWorkerUA(G, built) {
    try {
      const proto = G && G.WorkerNavigator && G.WorkerNavigator.prototype;
      if (!proto || !built) return;
      const define = (prop, getter) => {
        try {
          const desc = Object.getOwnPropertyDescriptor(proto, prop);
          if (desc && desc.configurable === false) return;
          const original = desc && typeof desc.get === "function" ? desc.get : null;
          if (!original) return;
          const wrapped = new Proxy(original, {
            apply(target, thisArg, args) {
              Reflect.apply(target, thisArg, args);
              return getter();
            }
          });
          Object.defineProperty(proto, prop, {
            configurable: true,
            enumerable: desc ? desc.enumerable : true,
            get: wrapped
          });
        } catch (e) {
        }
      };
      define("userAgent", () => built.userAgent);
      define("appVersion", () => built.appVersion);
      define("platform", () => built.platform);
    } catch (e) {
    }
  }
  function installUA(G, presetId) {
    try {
      const nav = G && G.navigator;
      if (!nav) return null;
      const built = buildUAPreset(presetId, nav.userAgent);
      if (!built) return null;
      const proto = G.Navigator && G.Navigator.prototype;
      defineNativeGetter(proto, "userAgent", () => built.userAgent);
      defineNativeGetter(proto, "appVersion", () => built.appVersion);
      defineNativeGetter(proto, "platform", () => built.platform);
      defineNativeGetter(proto, "vendor", () => "Google Inc.");
      const cache = /* @__PURE__ */ new WeakMap();
      defineNativeGetter(proto, "userAgentData", (nativeValue) => {
        let orig = nativeValue;
        if (!orig || typeof orig !== "object") {
          try {
            orig = nav.userAgentData;
          } catch (e) {
          }
        }
        if (!orig || typeof orig !== "object") return syntheticUAData(built);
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

  // src/webgl.ts
  var GL_UNMASKED_VENDOR = 37445;
  var GL_UNMASKED_RENDERER = 37446;
  var GL_MAX_TEXTURE_SIZE = 3379;
  var DEBUG_EXTENSION = "WEBGL_debug_renderer_info";
  var installedRealms8 = /* @__PURE__ */ new WeakSet();
  var patchedPrototypes = /* @__PURE__ */ new WeakSet();
  function readNative(context, nativeGetParameter, nativeGetExtension) {
    let extension;
    try {
      extension = Reflect.apply(nativeGetExtension, context, [DEBUG_EXTENSION]);
    } catch (e) {
      return null;
    }
    if (!extension) return null;
    let vendor;
    let renderer;
    let maxTexture;
    try {
      vendor = Reflect.apply(nativeGetParameter, context, [GL_UNMASKED_VENDOR]);
      renderer = Reflect.apply(nativeGetParameter, context, [GL_UNMASKED_RENDERER]);
      maxTexture = Reflect.apply(nativeGetParameter, context, [GL_MAX_TEXTURE_SIZE]);
    } catch (e) {
      return null;
    }
    if (typeof vendor !== "string" || !vendor) return null;
    if (typeof renderer !== "string" || !renderer) return null;
    if (typeof maxTexture !== "number" || !Number.isFinite(maxTexture) || maxTexture <= 0) return null;
    return { vendor, renderer, maxTexture, source: "webgl" };
  }
  function choiceFor(context, nativeGetParameter, nativeGetExtension) {
    const info = readNative(context, nativeGetParameter, nativeGetExtension);
    if (!info) return null;
    const profile = gpuProfileFor(info);
    if (!profile) return null;
    return { vendor: profile.vendor, renderer: profile.renderer };
  }
  function patchPrototype(proto) {
    if (!proto || typeof proto.getParameter !== "function") return;
    if (patchedPrototypes.has(proto)) return;
    const nativeGetParameter = proto.getParameter;
    const nativeGetExtension = typeof proto.getExtension === "function" ? proto.getExtension : null;
    if (!nativeGetExtension) return;
    patchedPrototypes.add(proto);
    proto.getParameter = new Proxy(nativeGetParameter, {
      apply(target, thisArg, args) {
        try {
          const pname = args[0];
          if (pname === GL_UNMASKED_VENDOR || pname === GL_UNMASKED_RENDERER) {
            const spoof = choiceFor(thisArg, target, nativeGetExtension);
            if (spoof) return pname === GL_UNMASKED_VENDOR ? spoof.vendor : spoof.renderer;
          }
        } catch (e) {
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }
  function installWebGLProtection(options2) {
    try {
      const seed = options2 && options2.seed instanceof Uint8Array ? options2.seed : new Uint8Array(0);
      configureGpuState({ seed, platform: options2 ? options2.platform : void 0 });
      const realm = options2 && options2.realm || globalThis;
      if (installedRealms8.has(realm)) return;
      installedRealms8.add(realm);
      const G = realm;
      patchPrototype(G.WebGLRenderingContext && G.WebGLRenderingContext.prototype);
      patchPrototype(G.WebGL2RenderingContext && G.WebGL2RenderingContext.prototype);
    } catch (e) {
    }
  }

  // src/webgpu.ts
  var installedRealms9 = /* @__PURE__ */ new WeakSet();
  var infoProxies = /* @__PURE__ */ new WeakMap();
  function wrapInfo(nativeInfo, profile, G) {
    const existing = nativeInfo && typeof nativeInfo === "object" ? infoProxies.get(nativeInfo) : void 0;
    if (existing) return existing;
    const proto = nativeInfo && typeof nativeInfo === "object" ? Object.getPrototypeOf(nativeInfo) : G.GPUAdapterInfo && G.GPUAdapterInfo.prototype || Object.prototype;
    const target = Object.create(proto);
    const override = {
      vendor: profile.webgpu.vendor,
      architecture: profile.webgpu.architecture,
      device: profile.webgpu.device,
      description: profile.webgpu.description
    };
    const proxy = new Proxy(target, {
      get(_t, prop) {
        if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(override, prop)) {
          return override[prop];
        }
        if (nativeInfo && typeof nativeInfo === "object") {
          try {
            const value = Reflect.get(nativeInfo, prop, nativeInfo);
            return typeof value === "function" ? value.bind(nativeInfo) : value;
          } catch (e) {
          }
        }
        return void 0;
      },
      has(_t, prop) {
        if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(override, prop)) return true;
        return nativeInfo ? Reflect.has(nativeInfo, prop) : false;
      },
      ownKeys() {
        return Object.keys(override);
      },
      getOwnPropertyDescriptor(_t, prop) {
        if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(override, prop)) {
          return { configurable: true, enumerable: true, writable: false, value: override[prop] };
        }
        return void 0;
      }
    });
    if (nativeInfo && typeof nativeInfo === "object") infoProxies.set(nativeInfo, proxy);
    return proxy;
  }
  function ensureProfile(G, adapter, nativeInfo) {
    const current = currentGpuProfile();
    if (current) return current;
    const probed = probeNativeGpu(G);
    if (probed) {
      const fromProbe = gpuProfileFor(probed);
      if (fromProbe) return fromProbe;
    }
    const fromGpu = gpuInfoFromWebGPU(nativeInfo, (() => {
      try {
        return adapter && adapter.limits;
      } catch (e) {
        return void 0;
      }
    })());
    return fromGpu ? gpuProfileFor(fromGpu) : null;
  }
  function spoofAdapterInfo(adapter, nativeInfo, G) {
    if (!nativeInfo || typeof nativeInfo !== "object") return nativeInfo;
    const profile = ensureProfile(G, adapter, nativeInfo);
    if (!profile) return nativeInfo;
    return wrapInfo(nativeInfo, profile, G);
  }
  function installWebGPUProtection(options2) {
    try {
      const seed = options2 && options2.seed instanceof Uint8Array ? options2.seed : new Uint8Array(0);
      configureGpuState({ seed, platform: options2 ? options2.platform : void 0 });
      const realm = options2 && options2.realm || globalThis;
      if (installedRealms9.has(realm)) return;
      const G = realm;
      const gpuProto = G.GPU && G.GPU.prototype;
      const adapterProto = G.GPUAdapter && G.GPUAdapter.prototype;
      if (!gpuProto || typeof gpuProto.requestAdapter !== "function" || !adapterProto) return;
      const infoDesc = Object.getOwnPropertyDescriptor(adapterProto, "info");
      if (!infoDesc || typeof infoDesc.get !== "function" || infoDesc.configurable === false) return;
      installedRealms9.add(realm);
      const nativeGetInfo = infoDesc.get;
      Object.defineProperty(adapterProto, "info", {
        ...infoDesc,
        get: new Proxy(nativeGetInfo, {
          apply(target, thisArg, args) {
            const nativeInfo = Reflect.apply(target, thisArg, args);
            return spoofAdapterInfo(thisArg, nativeInfo, G);
          }
        })
      });
      const nativeRequestInfo = adapterProto.requestAdapterInfo;
      if (typeof nativeRequestInfo === "function") {
        adapterProto.requestAdapterInfo = new Proxy(nativeRequestInfo, {
          apply(target, thisArg, args) {
            return Promise.resolve(Reflect.apply(target, thisArg, args)).then((nativeInfo) => spoofAdapterInfo(thisArg, nativeInfo, G));
          }
        });
      }
    } catch (e) {
    }
  }

  // src/worker.ts
  var installedRealms10 = /* @__PURE__ */ new WeakSet();
  var MAX_TRACKED_BLOBS = 128;
  function installWorkerIdentityProtection(realm, localeProfile, builtUA) {
    if (!realm || installedRealms10.has(realm)) return;
    if (!localeProfile && !builtUA) return;
    try {
      install6(realm, localeProfile, builtUA);
      installedRealms10.add(realm);
    } catch (e) {
    }
  }
  function buildPrelude(profile, builtUA) {
    const parts = [";(function(){"];
    if (profile) {
      parts.push("(" + applyLocale.toString() + ")(self," + JSON.stringify({ timeZone: profile.timeZone, languages: profile.languages }) + ");");
    }
    if (builtUA) {
      parts.push("(" + applyWorkerUA.toString() + ")(self," + JSON.stringify({
        id: builtUA.id,
        userAgent: builtUA.userAgent,
        appVersion: builtUA.appVersion,
        platform: builtUA.platform,
        platformName: builtUA.platformName,
        platformVersion: builtUA.platformVersion,
        major: builtUA.major
      }) + ");");
    }
    parts.push("})();\n");
    return parts.join("");
  }
  function defineValue(owner, prop, value) {
    try {
      const desc = Object.getOwnPropertyDescriptor(owner, prop);
      if (desc && desc.configurable === false) return;
      Object.defineProperty(owner, prop, desc ? { ...desc, value } : { configurable: true, enumerable: true, writable: true, value });
    } catch (e) {
    }
  }
  function install6(G, profile, builtUA) {
    const URLObject = G.URL;
    const BlobCtor = G.Blob;
    const originalCreate = URLObject && URLObject.createObjectURL;
    const originalRevoke = URLObject && URLObject.revokeObjectURL;
    if (typeof originalCreate !== "function" || typeof BlobCtor !== "function") return;
    const prelude = buildPrelude(profile, builtUA);
    const blobUrls = /* @__PURE__ */ new Map();
    const wrappedUrls = /* @__PURE__ */ new Map();
    function isBlob(value) {
      if (!value || typeof value !== "object") return false;
      if (typeof BlobCtor === "function" && value instanceof BlobCtor) return true;
      return Object.prototype.toString.call(value) === "[object Blob]";
    }
    function createNative(blob) {
      try {
        const url = Reflect.apply(originalCreate, URLObject, [blob]);
        return typeof url === "string" ? url : null;
      } catch (e) {
        return null;
      }
    }
    function remember(url, blob) {
      blobUrls.set(url, blob);
      if (blobUrls.size > MAX_TRACKED_BLOBS) {
        const oldest = blobUrls.keys().next().value;
        if (typeof oldest === "string") blobUrls.delete(oldest);
      }
    }
    const wrappedCreate = new Proxy(originalCreate, {
      apply(target, thisArg, args) {
        const url = Reflect.apply(target, thisArg, args);
        try {
          if (typeof url === "string" && url.indexOf("blob:") === 0 && isBlob(args[0])) {
            remember(url, args[0]);
          }
        } catch (e) {
        }
        return url;
      }
    });
    defineValue(URLObject, "createObjectURL", wrappedCreate);
    if (typeof originalRevoke === "function") {
      const wrappedRevoke = new Proxy(originalRevoke, {
        apply(target, thisArg, args) {
          try {
            const url = args[0];
            if (typeof url === "string") {
              blobUrls.delete(url);
              const wrappedUrl = wrappedUrls.get(url);
              if (wrappedUrl) {
                wrappedUrls.delete(url);
                try {
                  Reflect.apply(originalRevoke, URLObject, [wrappedUrl]);
                } catch (e) {
                }
              }
            }
          } catch (e) {
          }
          return Reflect.apply(target, thisArg, args);
        }
      });
      defineValue(URLObject, "revokeObjectURL", wrappedRevoke);
    }
    function wrapBlobUrl(url, blob) {
      try {
        const cached = wrappedUrls.get(url);
        if (cached) return cached;
        const wrappedBlob = new BlobCtor([prelude, blob], { type: blob.type || "" });
        const wrappedUrl = createNative(wrappedBlob);
        if (!wrappedUrl) return null;
        wrappedUrls.set(url, wrappedUrl);
        return wrappedUrl;
      } catch (e) {
        return null;
      }
    }
    const policyProto = G.TrustedTypePolicyFactory && G.TrustedTypePolicyFactory.prototype;
    const createPolicyOwner = policyProto && typeof policyProto.createPolicy === "function" ? policyProto : G.trustedTypes;
    const nativeCreatePolicy = createPolicyOwner && createPolicyOwner.createPolicy;
    if (typeof nativeCreatePolicy === "function") {
      const wrappedCreatePolicy = new Proxy(nativeCreatePolicy, {
        apply(target, thisArg, args) {
          try {
            const rules2 = args[1];
            if (rules2 && typeof rules2 === "object" && typeof rules2.createScriptURL === "function") {
              const originalRule = rules2.createScriptURL;
              const wrappedRule = new Proxy(originalRule, {
                apply(ruleTarget, ruleThis, ruleArgs) {
                  try {
                    const value = ruleArgs[0];
                    if (typeof value === "string" && value.indexOf("blob:") === 0 && blobUrls.has(value)) {
                      const wrappedUrl = wrapBlobUrl(value, blobUrls.get(value));
                      if (wrappedUrl) {
                        const nextRuleArgs = ruleArgs.slice();
                        nextRuleArgs[0] = wrappedUrl;
                        return Reflect.apply(ruleTarget, ruleThis, nextRuleArgs);
                      }
                    }
                  } catch (e) {
                  }
                  return Reflect.apply(ruleTarget, ruleThis, ruleArgs);
                }
              });
              const nextRules = Object.create(rules2);
              Object.defineProperty(nextRules, "createScriptURL", {
                configurable: true,
                enumerable: true,
                writable: true,
                value: wrappedRule
              });
              const nextArgs = args.slice();
              nextArgs[1] = nextRules;
              return Reflect.apply(target, thisArg, nextArgs);
            }
          } catch (e) {
          }
          return Reflect.apply(target, thisArg, args);
        }
      });
      defineValue(createPolicyOwner, "createPolicy", wrappedCreatePolicy);
    }
    function wrapConstructor(ctor) {
      if (typeof ctor !== "function") return ctor;
      return new Proxy(ctor, {
        construct(target, args, newTarget) {
          try {
            const scriptArg = args[0];
            const candidate = typeof scriptArg === "string" ? scriptArg : scriptArg && typeof scriptArg === "object" && typeof scriptArg.href === "string" ? scriptArg.href : null;
            if (candidate && candidate.indexOf("blob:") === 0 && blobUrls.has(candidate)) {
              const wrappedUrl = wrapBlobUrl(candidate, blobUrls.get(candidate));
              if (wrappedUrl) {
                const nextArgs = args.slice();
                nextArgs[0] = wrappedUrl;
                return Reflect.construct(target, nextArgs, newTarget);
              }
            }
          } catch (e) {
          }
          return Reflect.construct(target, args, newTarget);
        }
      });
    }
    const wrappedWorker = wrapConstructor(G.Worker);
    if (wrappedWorker !== G.Worker) defineValue(G, "Worker", wrappedWorker);
    if (typeof G.SharedWorker === "function") {
      const wrappedShared = wrapConstructor(G.SharedWorker);
      if (wrappedShared !== G.SharedWorker) defineValue(G, "SharedWorker", wrappedShared);
    }
  }

  // src/inject.ts
  function install7(G, features, sessionKey, storedProfile) {
    const siteId = getTopLevelSiteId(G);
    const contextId = getFingerprintContextId(G);
    const uaPreset = features.uaPreset;
    const platform = presetPlatform(uaPreset) || detectPlatform(G);
    const keys = deriveSiteKeys(sessionKey, contextId);
    const profile = (features.ipSpoof || features.languageSpoof) && storedProfile ? storedProfile : null;
    let isSubframe = false;
    try {
      isSubframe = G.top !== G;
    } catch (e) {
      isSubframe = true;
    }
    if (contextId === "page" && isSubframe) return;
    const REALM_MARK = Symbol.for("__fp_guard_realm__");
    function installRealm(realm) {
      if (!realm) return;
      try {
        if (realm[REALM_MARK] === contextId) return;
      } catch (e) {
      }
      const diag = features.canvas && features.diag ? createDiagState(siteId) : null;
      const base = { siteId: contextId, platform, realm, diag };
      if (features.canvas) {
        try {
          installCanvasProtection({ ...base, seed: keys.canvas });
        } catch (e) {
        }
      }
      if (features.audio) {
        try {
          installAudioProtection({ ...base, seed: keys.audio });
        } catch (e) {
        }
      }
      if (features.webgl) {
        try {
          prepareGpuProbe(realm);
          installWebGLProtection({ ...base, seed: keys.webgl });
          installWebGPUProtection({ ...base, seed: keys.webgl });
        } catch (e) {
        }
      }
      if (features.fonts) {
        try {
          installFontProtection({ ...base, seed: keys.fonts });
        } catch (e) {
        }
      }
      let builtUA = null;
      if (uaPreset !== "native") {
        try {
          builtUA = installUA(realm, uaPreset);
        } catch (e) {
        }
      }
      const localeProfile = profile ? {
        ...features.ipSpoof ? { timeZone: profile.timeZone } : {},
        ...features.languageSpoof ? { languages: profile.languages } : {}
      } : null;
      if (localeProfile) {
        try {
          installLocaleProtection(realm, localeProfile);
        } catch (e) {
        }
      }
      if (features.languageSpoof && profile) {
        try {
          installSpeechSynthesisProtection({
            realm,
            languages: profile.languages,
            platform,
            seed: keys.speech
          });
        } catch (e) {
        }
      }
      if (features.ipSpoof && profile) {
        try {
          installGeolocationProtection(realm, {
            latitude: profile.latitude,
            longitude: profile.longitude,
            accuracy: profile.accuracy,
            seed: sessionKey
          });
        } catch (e) {
        }
      }
      if (localeProfile || builtUA) {
        try {
          installWorkerIdentityProtection(realm, localeProfile, builtUA);
        } catch (e) {
        }
      }
      if (features.blockThirdPartyCookies && realm === G) {
        try {
          installThirdPartyCookieGuard(realm, getOwnSiteId(G) !== siteId);
        } catch (e) {
        }
      }
      if (diag) {
        installDiagSnapshot(realm, diag, () => {
          const out = [];
          try {
            const frames = realm.frames;
            for (let i = 0; i < frames.length; i++) {
              try {
                const child = frames[i];
                if (child.parent !== realm) continue;
                const snap = child.__FP_DIAG__;
                if (snap) out.push(snap);
              } catch (e) {
              }
            }
          } catch (e) {
          }
          return out;
        });
      }
      try {
        Object.defineProperty(realm, REALM_MARK, {
          value: contextId,
          configurable: true
        });
      } catch (e) {
      }
    }
    installRealm(G);
    return installRealm;
  }
  function watchFrames(G, onFrame) {
    function patchFrameAccess(proto, prop, windowOf) {
      if (!proto) return;
      try {
        defineNativeGetter(proto, prop, (value) => {
          try {
            const win = windowOf(value);
            if (win) onFrame(win);
          } catch (e) {
          }
          return value;
        });
      } catch (e) {
      }
    }
    try {
      const proto = G.HTMLIFrameElement && G.HTMLIFrameElement.prototype;
      patchFrameAccess(proto, "contentWindow", (value) => value);
      patchFrameAccess(proto, "contentDocument", (value) => value && value.defaultView);
    } catch (e) {
    }
  }

  // data/regions.json
  var regions_default = [{ country: "AD", timeZone: "Europe/Andorra", latitude: 42.5, longitude: 1.5167, languages: ["ca-AD", "ca"], place: "Europe/Andorra", id: 0 }, { country: "AE", timeZone: "Asia/Dubai", latitude: 25.3, longitude: 55.3, languages: ["ar-AE", "ar"], place: "Asia/Dubai", id: 1 }, { country: "AF", timeZone: "Asia/Kabul", latitude: 34.5167, longitude: 69.2, languages: ["fa-AF", "fa"], place: "Asia/Kabul", id: 2 }, { country: "AG", timeZone: "America/Antigua", latitude: 17.05, longitude: -61.8, languages: ["en-AG", "en"], place: "America/Antigua", id: 3 }, { country: "AI", timeZone: "America/Anguilla", latitude: 18.2, longitude: -63.0667, languages: ["en-AI", "en"], place: "America/Anguilla", id: 4 }, { country: "AL", timeZone: "Europe/Tirane", latitude: 41.3333, longitude: 19.8333, languages: ["sq-AL", "sq"], place: "Europe/Tirane", id: 5 }, { country: "AM", timeZone: "Asia/Yerevan", latitude: 40.1833, longitude: 44.5, languages: ["hy-AM", "hy"], place: "Asia/Yerevan", id: 6 }, { country: "AO", timeZone: "Africa/Luanda", latitude: -8.8, longitude: 13.2333, languages: ["pt-AO", "pt"], place: "Africa/Luanda", id: 7 }, { country: "AQ", timeZone: "Antarctica/McMurdo", latitude: -77.8333, longitude: 166.6, languages: ["en-AQ", "en"], place: "New Zealand time - McMurdo, South Pole", id: 8 }, { country: "AQ", timeZone: "Antarctica/Casey", latitude: -66.2833, longitude: 110.5167, languages: ["en-AQ", "en"], place: "Casey", id: 9 }, { country: "AQ", timeZone: "Antarctica/Davis", latitude: -68.5833, longitude: 77.9667, languages: ["en-AQ", "en"], place: "Davis", id: 10 }, { country: "AQ", timeZone: "Antarctica/DumontDUrville", latitude: -66.6667, longitude: 140.0167, languages: ["en-AQ", "en"], place: "Dumont-d'Urville", id: 11 }, { country: "AQ", timeZone: "Antarctica/Mawson", latitude: -67.6, longitude: 62.8833, languages: ["en-AQ", "en"], place: "Mawson", id: 12 }, { country: "AQ", timeZone: "Antarctica/Palmer", latitude: -64.8, longitude: -64.1, languages: ["en-AQ", "en"], place: "Palmer", id: 13 }, { country: "AQ", timeZone: "Antarctica/Rothera", latitude: -67.5667, longitude: -68.1333, languages: ["en-AQ", "en"], place: "Rothera", id: 14 }, { country: "AQ", timeZone: "Antarctica/Syowa", latitude: -69.0061, longitude: 39.59, languages: ["en-AQ", "en"], place: "Syowa", id: 15 }, { country: "AQ", timeZone: "Antarctica/Troll", latitude: -72.0114, longitude: 2.535, languages: ["en-AQ", "en"], place: "Troll", id: 16 }, { country: "AQ", timeZone: "Antarctica/Vostok", latitude: -78.4, longitude: 106.9, languages: ["en-AQ", "en"], place: "Vostok", id: 17 }, { country: "AR", timeZone: "America/Argentina/Buenos_Aires", latitude: -34.6, longitude: -58.45, languages: ["es-AR", "es"], place: "Buenos Aires (BA, CF)", id: 18 }, { country: "AR", timeZone: "America/Argentina/Cordoba", latitude: -31.4, longitude: -64.1833, languages: ["es-AR", "es"], place: "Argentina (most areas: CB, CC, CN, ER, FM, MN, SE, SF)", id: 19 }, { country: "AR", timeZone: "America/Argentina/Salta", latitude: -24.7833, longitude: -65.4167, languages: ["es-AR", "es"], place: "Salta (SA, LP, NQ, RN)", id: 20 }, { country: "AR", timeZone: "America/Argentina/Jujuy", latitude: -24.1833, longitude: -65.3, languages: ["es-AR", "es"], place: "Jujuy (JY)", id: 21 }, { country: "AR", timeZone: "America/Argentina/Tucuman", latitude: -26.8167, longitude: -65.2167, languages: ["es-AR", "es"], place: "Tucuman (TM)", id: 22 }, { country: "AR", timeZone: "America/Argentina/Catamarca", latitude: -28.4667, longitude: -65.7833, languages: ["es-AR", "es"], place: "Catamarca (CT), Chubut (CH)", id: 23 }, { country: "AR", timeZone: "America/Argentina/La_Rioja", latitude: -29.4333, longitude: -66.85, languages: ["es-AR", "es"], place: "La Rioja (LR)", id: 24 }, { country: "AR", timeZone: "America/Argentina/San_Juan", latitude: -31.5333, longitude: -68.5167, languages: ["es-AR", "es"], place: "San Juan (SJ)", id: 25 }, { country: "AR", timeZone: "America/Argentina/Mendoza", latitude: -32.8833, longitude: -68.8167, languages: ["es-AR", "es"], place: "Mendoza (MZ)", id: 26 }, { country: "AR", timeZone: "America/Argentina/San_Luis", latitude: -33.3167, longitude: -66.35, languages: ["es-AR", "es"], place: "San Luis (SL)", id: 27 }, { country: "AR", timeZone: "America/Argentina/Rio_Gallegos", latitude: -51.6333, longitude: -69.2167, languages: ["es-AR", "es"], place: "Santa Cruz (SC)", id: 28 }, { country: "AR", timeZone: "America/Argentina/Ushuaia", latitude: -54.8, longitude: -68.3, languages: ["es-AR", "es"], place: "Tierra del Fuego (TF)", id: 29 }, { country: "AS", timeZone: "Pacific/Pago_Pago", latitude: -14.2667, longitude: -170.7, languages: ["sm-AS", "sm"], place: "Pacific/Pago_Pago", id: 30 }, { country: "AT", timeZone: "Europe/Vienna", latitude: 48.2167, longitude: 16.3333, languages: ["de-AT", "de"], place: "Europe/Vienna", id: 31 }, { country: "AU", timeZone: "Australia/Lord_Howe", latitude: -31.55, longitude: 159.0833, languages: ["en-AU", "en"], place: "Lord Howe Island", id: 32 }, { country: "AU", timeZone: "Antarctica/Macquarie", latitude: -54.5, longitude: 158.95, languages: ["en-AU", "en"], place: "Macquarie Island", id: 33 }, { country: "AU", timeZone: "Australia/Hobart", latitude: -42.8833, longitude: 147.3167, languages: ["en-AU", "en"], place: "Tasmania", id: 34 }, { country: "AU", timeZone: "Australia/Melbourne", latitude: -37.8167, longitude: 144.9667, languages: ["en-AU", "en"], place: "Victoria", id: 35 }, { country: "AU", timeZone: "Australia/Sydney", latitude: -33.8667, longitude: 151.2167, languages: ["en-AU", "en"], place: "New South Wales (most areas)", id: 36 }, { country: "AU", timeZone: "Australia/Broken_Hill", latitude: -31.95, longitude: 141.45, languages: ["en-AU", "en"], place: "New South Wales (Yancowinna)", id: 37 }, { country: "AU", timeZone: "Australia/Brisbane", latitude: -27.4667, longitude: 153.0333, languages: ["en-AU", "en"], place: "Queensland (most areas)", id: 38 }, { country: "AU", timeZone: "Australia/Lindeman", latitude: -20.2667, longitude: 149, languages: ["en-AU", "en"], place: "Queensland (Whitsunday Islands)", id: 39 }, { country: "AU", timeZone: "Australia/Adelaide", latitude: -34.9167, longitude: 138.5833, languages: ["en-AU", "en"], place: "South Australia", id: 40 }, { country: "AU", timeZone: "Australia/Darwin", latitude: -12.4667, longitude: 130.8333, languages: ["en-AU", "en"], place: "Northern Territory", id: 41 }, { country: "AU", timeZone: "Australia/Perth", latitude: -31.95, longitude: 115.85, languages: ["en-AU", "en"], place: "Western Australia (most areas)", id: 42 }, { country: "AU", timeZone: "Australia/Eucla", latitude: -31.7167, longitude: 128.8667, languages: ["en-AU", "en"], place: "Western Australia (Eucla)", id: 43 }, { country: "AW", timeZone: "America/Aruba", latitude: 12.5, longitude: -69.9667, languages: ["nl-AW", "nl"], place: "America/Aruba", id: 44 }, { country: "AX", timeZone: "Europe/Mariehamn", latitude: 60.1, longitude: 19.95, languages: ["sv-AX", "sv"], place: "Europe/Mariehamn", id: 45 }, { country: "AZ", timeZone: "Asia/Baku", latitude: 40.3833, longitude: 49.85, languages: ["az-AZ", "az"], place: "Asia/Baku", id: 46 }, { country: "BA", timeZone: "Europe/Sarajevo", latitude: 43.8667, longitude: 18.4167, languages: ["bs-BA", "bs"], place: "Europe/Sarajevo", id: 47 }, { country: "BB", timeZone: "America/Barbados", latitude: 13.1, longitude: -59.6167, languages: ["en-BB", "en"], place: "America/Barbados", id: 48 }, { country: "BD", timeZone: "Asia/Dhaka", latitude: 23.7167, longitude: 90.4167, languages: ["bn-BD", "bn"], place: "Asia/Dhaka", id: 49 }, { country: "BE", timeZone: "Europe/Brussels", latitude: 50.8333, longitude: 4.3333, languages: ["nl-BE", "nl"], place: "Europe/Brussels", id: 50 }, { country: "BF", timeZone: "Africa/Ouagadougou", latitude: 12.3667, longitude: -1.5167, languages: ["fr-BF", "fr"], place: "Africa/Ouagadougou", id: 51 }, { country: "BG", timeZone: "Europe/Sofia", latitude: 42.6833, longitude: 23.3167, languages: ["bg-BG", "bg"], place: "Europe/Sofia", id: 52 }, { country: "BH", timeZone: "Asia/Bahrain", latitude: 26.3833, longitude: 50.5833, languages: ["ar-BH", "ar"], place: "Asia/Bahrain", id: 53 }, { country: "BI", timeZone: "Africa/Bujumbura", latitude: -3.3833, longitude: 29.3667, languages: ["rn-BI", "rn"], place: "Africa/Bujumbura", id: 54 }, { country: "BJ", timeZone: "Africa/Porto-Novo", latitude: 6.4833, longitude: 2.6167, languages: ["fr-BJ", "fr"], place: "Africa/Porto-Novo", id: 55 }, { country: "BL", timeZone: "America/St_Barthelemy", latitude: 17.8833, longitude: -62.85, languages: ["fr-BL", "fr"], place: "America/St_Barthelemy", id: 56 }, { country: "BM", timeZone: "Atlantic/Bermuda", latitude: 32.2833, longitude: -64.7667, languages: ["en-BM", "en"], place: "Atlantic/Bermuda", id: 57 }, { country: "BN", timeZone: "Asia/Brunei", latitude: 4.9333, longitude: 114.9167, languages: ["ms-BN", "ms"], place: "Asia/Brunei", id: 58 }, { country: "BO", timeZone: "America/La_Paz", latitude: -16.5, longitude: -68.15, languages: ["es-BO", "es"], place: "America/La_Paz", id: 59 }, { country: "BQ", timeZone: "America/Kralendijk", latitude: 12.1508, longitude: -68.2767, languages: ["pap-BQ", "pap"], place: "America/Kralendijk", id: 60 }, { country: "BR", timeZone: "America/Noronha", latitude: -3.85, longitude: -32.4167, languages: ["pt-BR", "pt"], place: "Atlantic islands", id: 61 }, { country: "BR", timeZone: "America/Belem", latitude: -1.45, longitude: -48.4833, languages: ["pt-BR", "pt"], place: "Para (east), Amapa", id: 62 }, { country: "BR", timeZone: "America/Fortaleza", latitude: -3.7167, longitude: -38.5, languages: ["pt-BR", "pt"], place: "Brazil (northeast: MA, PI, CE, RN, PB)", id: 63 }, { country: "BR", timeZone: "America/Recife", latitude: -8.05, longitude: -34.9, languages: ["pt-BR", "pt"], place: "Pernambuco", id: 64 }, { country: "BR", timeZone: "America/Araguaina", latitude: -7.2, longitude: -48.2, languages: ["pt-BR", "pt"], place: "Tocantins", id: 65 }, { country: "BR", timeZone: "America/Maceio", latitude: -9.6667, longitude: -35.7167, languages: ["pt-BR", "pt"], place: "Alagoas, Sergipe", id: 66 }, { country: "BR", timeZone: "America/Bahia", latitude: -12.9833, longitude: -38.5167, languages: ["pt-BR", "pt"], place: "Bahia", id: 67 }, { country: "BR", timeZone: "America/Sao_Paulo", latitude: -23.5333, longitude: -46.6167, languages: ["pt-BR", "pt"], place: "Brazil (southeast: GO, DF, MG, ES, RJ, SP, PR, SC, RS)", id: 68 }, { country: "BR", timeZone: "America/Campo_Grande", latitude: -20.45, longitude: -54.6167, languages: ["pt-BR", "pt"], place: "Mato Grosso do Sul", id: 69 }, { country: "BR", timeZone: "America/Cuiaba", latitude: -15.5833, longitude: -56.0833, languages: ["pt-BR", "pt"], place: "Mato Grosso", id: 70 }, { country: "BR", timeZone: "America/Santarem", latitude: -2.4333, longitude: -54.8667, languages: ["pt-BR", "pt"], place: "Para (west)", id: 71 }, { country: "BR", timeZone: "America/Porto_Velho", latitude: -8.7667, longitude: -63.9, languages: ["pt-BR", "pt"], place: "Rondonia", id: 72 }, { country: "BR", timeZone: "America/Boa_Vista", latitude: 2.8167, longitude: -60.6667, languages: ["pt-BR", "pt"], place: "Roraima", id: 73 }, { country: "BR", timeZone: "America/Manaus", latitude: -3.1333, longitude: -60.0167, languages: ["pt-BR", "pt"], place: "Amazonas (east)", id: 74 }, { country: "BR", timeZone: "America/Eirunepe", latitude: -6.6667, longitude: -69.8667, languages: ["pt-BR", "pt"], place: "Amazonas (west)", id: 75 }, { country: "BR", timeZone: "America/Rio_Branco", latitude: -9.9667, longitude: -67.8, languages: ["pt-BR", "pt"], place: "Acre", id: 76 }, { country: "BS", timeZone: "America/Nassau", latitude: 25.0833, longitude: -77.35, languages: ["en-BS", "en"], place: "America/Nassau", id: 77 }, { country: "BT", timeZone: "Asia/Thimphu", latitude: 27.4667, longitude: 89.65, languages: ["dz-BT", "dz"], place: "Asia/Thimphu", id: 78 }, { country: "BW", timeZone: "Africa/Gaborone", latitude: -24.65, longitude: 25.9167, languages: ["en-BW", "en"], place: "Africa/Gaborone", id: 79 }, { country: "BY", timeZone: "Europe/Minsk", latitude: 53.9, longitude: 27.5667, languages: ["ru-BY", "ru"], place: "Europe/Minsk", id: 80 }, { country: "BZ", timeZone: "America/Belize", latitude: 17.5, longitude: -88.2, languages: ["en-BZ", "en"], place: "America/Belize", id: 81 }, { country: "CA", timeZone: "America/St_Johns", latitude: 47.5667, longitude: -52.7167, languages: ["en-CA", "en"], place: "Newfoundland, Labrador (SE)", id: 82 }, { country: "CA", timeZone: "America/Halifax", latitude: 44.65, longitude: -63.6, languages: ["en-CA", "en"], place: "Atlantic - NS (most areas), PE", id: 83 }, { country: "CA", timeZone: "America/Glace_Bay", latitude: 46.2, longitude: -59.95, languages: ["en-CA", "en"], place: "Atlantic - NS (Cape Breton)", id: 84 }, { country: "CA", timeZone: "America/Moncton", latitude: 46.1, longitude: -64.7833, languages: ["en-CA", "en"], place: "Atlantic - New Brunswick", id: 85 }, { country: "CA", timeZone: "America/Goose_Bay", latitude: 53.3333, longitude: -60.4167, languages: ["en-CA", "en"], place: "Atlantic - Labrador (most areas)", id: 86 }, { country: "CA", timeZone: "America/Blanc-Sablon", latitude: 51.4167, longitude: -57.1167, languages: ["en-CA", "en"], place: "AST - QC (Lower North Shore)", id: 87 }, { country: "CA", timeZone: "America/Toronto", latitude: 43.65, longitude: -79.3833, languages: ["en-CA", "en"], place: "Eastern - ON & QC (most areas)", id: 88 }, { country: "CA", timeZone: "America/Iqaluit", latitude: 63.7333, longitude: -68.4667, languages: ["en-CA", "en"], place: "Eastern - NU (most areas)", id: 89 }, { country: "CA", timeZone: "America/Atikokan", latitude: 48.7586, longitude: -91.6217, languages: ["en-CA", "en"], place: "EST - ON (Atikokan), NU (Coral H)", id: 90 }, { country: "CA", timeZone: "America/Winnipeg", latitude: 49.8833, longitude: -97.15, languages: ["en-CA", "en"], place: "EST - Manitoba, ON (northwest)", id: 91 }, { country: "CA", timeZone: "America/Resolute", latitude: 74.6956, longitude: -94.8292, languages: ["en-CA", "en"], place: "Central - NU (Resolute)", id: 92 }, { country: "CA", timeZone: "America/Rankin_Inlet", latitude: 62.8167, longitude: -92.0831, languages: ["en-CA", "en"], place: "Central - NU (central)", id: 93 }, { country: "CA", timeZone: "America/Regina", latitude: 50.4, longitude: -104.65, languages: ["en-CA", "en"], place: "CST - SK (most areas)", id: 94 }, { country: "CA", timeZone: "America/Swift_Current", latitude: 50.2833, longitude: -107.8333, languages: ["en-CA", "en"], place: "CST - SK (midwest)", id: 95 }, { country: "CA", timeZone: "America/Edmonton", latitude: 53.55, longitude: -113.4667, languages: ["en-CA", "en"], place: "CST - AB, BC(E), NT(E), SK(W)", id: 96 }, { country: "CA", timeZone: "America/Cambridge_Bay", latitude: 69.1139, longitude: -105.0528, languages: ["en-CA", "en"], place: "Mountain - NU (west)", id: 97 }, { country: "CA", timeZone: "America/Inuvik", latitude: 68.3497, longitude: -133.7167, languages: ["en-CA", "en"], place: "CST - NT (west)", id: 98 }, { country: "CA", timeZone: "America/Vancouver", latitude: 49.2667, longitude: -123.1167, languages: ["en-CA", "en"], place: "MST - BC (most areas)", id: 99 }, { country: "CA", timeZone: "America/Creston", latitude: 49.1, longitude: -116.5167, languages: ["en-CA", "en"], place: "MST - BC (Creston)", id: 100 }, { country: "CA", timeZone: "America/Dawson_Creek", latitude: 55.7667, longitude: -120.2333, languages: ["en-CA", "en"], place: "MST - BC (Dawson Cr, Ft St John)", id: 101 }, { country: "CA", timeZone: "America/Fort_Nelson", latitude: 58.8, longitude: -122.7, languages: ["en-CA", "en"], place: "MST - BC (Ft Nelson)", id: 102 }, { country: "CA", timeZone: "America/Whitehorse", latitude: 60.7167, longitude: -135.05, languages: ["en-CA", "en"], place: "MST - Yukon (east)", id: 103 }, { country: "CA", timeZone: "America/Dawson", latitude: 64.0667, longitude: -139.4167, languages: ["en-CA", "en"], place: "MST - Yukon (west)", id: 104 }, { country: "CC", timeZone: "Indian/Cocos", latitude: -12.1667, longitude: 96.9167, languages: ["ms-CC", "ms"], place: "Indian/Cocos", id: 105 }, { country: "CD", timeZone: "Africa/Kinshasa", latitude: -4.3, longitude: 15.3, languages: ["fr-CD", "fr"], place: "Dem. Rep. of Congo (west)", id: 106 }, { country: "CD", timeZone: "Africa/Lubumbashi", latitude: -11.6667, longitude: 27.4667, languages: ["fr-CD", "fr"], place: "Dem. Rep. of Congo (east)", id: 107 }, { country: "CF", timeZone: "Africa/Bangui", latitude: 4.3667, longitude: 18.5833, languages: ["sg-CF", "sg"], place: "Africa/Bangui", id: 108 }, { country: "CG", timeZone: "Africa/Brazzaville", latitude: -4.2667, longitude: 15.2833, languages: ["fr-CG", "fr"], place: "Africa/Brazzaville", id: 109 }, { country: "CH", timeZone: "Europe/Zurich", latitude: 47.3833, longitude: 8.5333, languages: ["de-CH", "de"], place: "Europe/Zurich", id: 110 }, { country: "CI", timeZone: "Africa/Abidjan", latitude: 5.3167, longitude: -4.0333, languages: ["fr-CI", "fr"], place: "Africa/Abidjan", id: 111 }, { country: "CK", timeZone: "Pacific/Rarotonga", latitude: -21.2333, longitude: -159.7667, languages: ["en-CK", "en"], place: "Pacific/Rarotonga", id: 112 }, { country: "CL", timeZone: "America/Santiago", latitude: -33.45, longitude: -70.6667, languages: ["es-CL", "es"], place: "most of Chile", id: 113 }, { country: "CL", timeZone: "America/Coyhaique", latitude: -45.5667, longitude: -72.0667, languages: ["es-CL", "es"], place: "Aysen Region", id: 114 }, { country: "CL", timeZone: "America/Punta_Arenas", latitude: -53.15, longitude: -70.9167, languages: ["es-CL", "es"], place: "Magallanes Region", id: 115 }, { country: "CL", timeZone: "Pacific/Easter", latitude: -27.15, longitude: -109.4333, languages: ["es-CL", "es"], place: "Easter Island", id: 116 }, { country: "CM", timeZone: "Africa/Douala", latitude: 4.05, longitude: 9.7, languages: ["fr-CM", "fr"], place: "Africa/Douala", id: 117 }, { country: "CN", timeZone: "Asia/Shanghai", latitude: 31.2333, longitude: 121.4667, languages: ["zh-CN", "zh"], place: "Beijing Time", id: 118 }, { country: "CN", timeZone: "Asia/Urumqi", latitude: 43.8, longitude: 87.5833, languages: ["zh-CN", "zh"], place: "Xinjiang Time", id: 119 }, { country: "CO", timeZone: "America/Bogota", latitude: 4.6, longitude: -74.0833, languages: ["es-CO", "es"], place: "America/Bogota", id: 120 }, { country: "CR", timeZone: "America/Costa_Rica", latitude: 9.9333, longitude: -84.0833, languages: ["es-CR", "es"], place: "America/Costa_Rica", id: 121 }, { country: "CU", timeZone: "America/Havana", latitude: 23.1333, longitude: -82.3667, languages: ["es-CU", "es"], place: "America/Havana", id: 122 }, { country: "CV", timeZone: "Atlantic/Cape_Verde", latitude: 14.9167, longitude: -23.5167, languages: ["pt-CV", "pt"], place: "Atlantic/Cape_Verde", id: 123 }, { country: "CW", timeZone: "America/Curacao", latitude: 12.1833, longitude: -69, languages: ["pap-CW", "pap"], place: "America/Curacao", id: 124 }, { country: "CX", timeZone: "Indian/Christmas", latitude: -10.4167, longitude: 105.7167, languages: ["en-CX", "en"], place: "Indian/Christmas", id: 125 }, { country: "CY", timeZone: "Asia/Nicosia", latitude: 35.1667, longitude: 33.3667, languages: ["el-CY", "el"], place: "most of Cyprus", id: 126 }, { country: "CY", timeZone: "Asia/Famagusta", latitude: 35.1167, longitude: 33.95, languages: ["el-CY", "el"], place: "Northern Cyprus", id: 127 }, { country: "CZ", timeZone: "Europe/Prague", latitude: 50.0833, longitude: 14.4333, languages: ["cs-CZ", "cs"], place: "Europe/Prague", id: 128 }, { country: "DE", timeZone: "Europe/Berlin", latitude: 52.5, longitude: 13.3667, languages: ["de-DE", "de"], place: "most of Germany", id: 129 }, { country: "DE", timeZone: "Europe/Busingen", latitude: 47.7, longitude: 8.6833, languages: ["de-DE", "de"], place: "Busingen", id: 130 }, { country: "DJ", timeZone: "Africa/Djibouti", latitude: 11.6, longitude: 43.15, languages: ["fr-DJ", "fr"], place: "Africa/Djibouti", id: 131 }, { country: "DK", timeZone: "Europe/Copenhagen", latitude: 55.6667, longitude: 12.5833, languages: ["da-DK", "da"], place: "Europe/Copenhagen", id: 132 }, { country: "DM", timeZone: "America/Dominica", latitude: 15.3, longitude: -61.4, languages: ["en-DM", "en"], place: "America/Dominica", id: 133 }, { country: "DO", timeZone: "America/Santo_Domingo", latitude: 18.4667, longitude: -69.9, languages: ["es-DO", "es"], place: "America/Santo_Domingo", id: 134 }, { country: "DZ", timeZone: "Africa/Algiers", latitude: 36.7833, longitude: 3.05, languages: ["ar-DZ", "ar"], place: "Africa/Algiers", id: 135 }, { country: "EC", timeZone: "America/Guayaquil", latitude: -2.1667, longitude: -79.8333, languages: ["es-EC", "es"], place: "Ecuador (mainland)", id: 136 }, { country: "EC", timeZone: "Pacific/Galapagos", latitude: -0.9, longitude: -89.6, languages: ["es-EC", "es"], place: "Galapagos Islands", id: 137 }, { country: "EE", timeZone: "Europe/Tallinn", latitude: 59.4167, longitude: 24.75, languages: ["et-EE", "et"], place: "Europe/Tallinn", id: 138 }, { country: "EG", timeZone: "Africa/Cairo", latitude: 30.05, longitude: 31.25, languages: ["ar-EG", "ar"], place: "Africa/Cairo", id: 139 }, { country: "EH", timeZone: "Africa/El_Aaiun", latitude: 27.15, longitude: -13.2, languages: ["ar-EH", "ar"], place: "Africa/El_Aaiun", id: 140 }, { country: "ER", timeZone: "Africa/Asmara", latitude: 15.3333, longitude: 38.8833, languages: ["ti-ER", "ti"], place: "Africa/Asmara", id: 141 }, { country: "ES", timeZone: "Europe/Madrid", latitude: 40.4, longitude: -3.6833, languages: ["es-ES", "es"], place: "Spain (mainland)", id: 142 }, { country: "ES", timeZone: "Africa/Ceuta", latitude: 35.8833, longitude: -5.3167, languages: ["es-ES", "es"], place: "Ceuta, Melilla", id: 143 }, { country: "ES", timeZone: "Atlantic/Canary", latitude: 28.1, longitude: -15.4, languages: ["es-ES", "es"], place: "Canary Islands", id: 144 }, { country: "ET", timeZone: "Africa/Addis_Ababa", latitude: 9.0333, longitude: 38.7, languages: ["am-ET", "am"], place: "Africa/Addis_Ababa", id: 145 }, { country: "FI", timeZone: "Europe/Helsinki", latitude: 60.1667, longitude: 24.9667, languages: ["fi-FI", "fi"], place: "Europe/Helsinki", id: 146 }, { country: "FJ", timeZone: "Pacific/Fiji", latitude: -18.1333, longitude: 178.4167, languages: ["en-FJ", "en"], place: "Pacific/Fiji", id: 147 }, { country: "FK", timeZone: "Atlantic/Stanley", latitude: -51.7, longitude: -57.85, languages: ["en-FK", "en"], place: "Atlantic/Stanley", id: 148 }, { country: "FM", timeZone: "Pacific/Chuuk", latitude: 7.4167, longitude: 151.7833, languages: ["en-FM", "en"], place: "Chuuk/Truk, Yap", id: 149 }, { country: "FM", timeZone: "Pacific/Pohnpei", latitude: 6.9667, longitude: 158.2167, languages: ["en-FM", "en"], place: "Pohnpei/Ponape", id: 150 }, { country: "FM", timeZone: "Pacific/Kosrae", latitude: 5.3167, longitude: 162.9833, languages: ["en-FM", "en"], place: "Kosrae", id: 151 }, { country: "FO", timeZone: "Atlantic/Faroe", latitude: 62.0167, longitude: -6.7667, languages: ["fo-FO", "fo"], place: "Atlantic/Faroe", id: 152 }, { country: "FR", timeZone: "Europe/Paris", latitude: 48.8667, longitude: 2.3333, languages: ["fr-FR", "fr"], place: "Europe/Paris", id: 153 }, { country: "GA", timeZone: "Africa/Libreville", latitude: 0.3833, longitude: 9.45, languages: ["fr-GA", "fr"], place: "Africa/Libreville", id: 154 }, { country: "GB", timeZone: "Europe/London", latitude: 51.5083, longitude: -0.1253, languages: ["en-GB", "en"], place: "Europe/London", id: 155 }, { country: "GD", timeZone: "America/Grenada", latitude: 12.05, longitude: -61.75, languages: ["en-GD", "en"], place: "America/Grenada", id: 156 }, { country: "GE", timeZone: "Asia/Tbilisi", latitude: 41.7167, longitude: 44.8167, languages: ["ka-GE", "ka"], place: "Asia/Tbilisi", id: 157 }, { country: "GF", timeZone: "America/Cayenne", latitude: 4.9333, longitude: -52.3333, languages: ["fr-GF", "fr"], place: "America/Cayenne", id: 158 }, { country: "GG", timeZone: "Europe/Guernsey", latitude: 49.4547, longitude: -2.5361, languages: ["en-GG", "en"], place: "Europe/Guernsey", id: 159 }, { country: "GH", timeZone: "Africa/Accra", latitude: 5.55, longitude: -0.2167, languages: ["ak-GH", "ak"], place: "Africa/Accra", id: 160 }, { country: "GI", timeZone: "Europe/Gibraltar", latitude: 36.1333, longitude: -5.35, languages: ["en-GI", "en"], place: "Europe/Gibraltar", id: 161 }, { country: "GL", timeZone: "America/Nuuk", latitude: 64.1833, longitude: -51.7333, languages: ["kl-GL", "kl"], place: "most of Greenland", id: 162 }, { country: "GL", timeZone: "America/Danmarkshavn", latitude: 76.7667, longitude: -18.6667, languages: ["kl-GL", "kl"], place: "National Park (east coast)", id: 163 }, { country: "GL", timeZone: "America/Scoresbysund", latitude: 70.4833, longitude: -21.9667, languages: ["kl-GL", "kl"], place: "Scoresbysund/Ittoqqortoormiit", id: 164 }, { country: "GL", timeZone: "America/Thule", latitude: 76.5667, longitude: -68.7833, languages: ["kl-GL", "kl"], place: "Thule/Pituffik", id: 165 }, { country: "GM", timeZone: "Africa/Banjul", latitude: 13.4667, longitude: -16.65, languages: ["en-GM", "en"], place: "Africa/Banjul", id: 166 }, { country: "GN", timeZone: "Africa/Conakry", latitude: 9.5167, longitude: -13.7167, languages: ["fr-GN", "fr"], place: "Africa/Conakry", id: 167 }, { country: "GP", timeZone: "America/Guadeloupe", latitude: 16.2333, longitude: -61.5333, languages: ["fr-GP", "fr"], place: "America/Guadeloupe", id: 168 }, { country: "GQ", timeZone: "Africa/Malabo", latitude: 3.75, longitude: 8.7833, languages: ["es-GQ", "es"], place: "Africa/Malabo", id: 169 }, { country: "GR", timeZone: "Europe/Athens", latitude: 37.9667, longitude: 23.7167, languages: ["el-GR", "el"], place: "Europe/Athens", id: 170 }, { country: "GS", timeZone: "Atlantic/South_Georgia", latitude: -54.2667, longitude: -36.5333, languages: ["en-GS", "en"], place: "Atlantic/South_Georgia", id: 171 }, { country: "GT", timeZone: "America/Guatemala", latitude: 14.6333, longitude: -90.5167, languages: ["es-GT", "es"], place: "America/Guatemala", id: 172 }, { country: "GU", timeZone: "Pacific/Guam", latitude: 13.4667, longitude: 144.75, languages: ["en-GU", "en"], place: "Pacific/Guam", id: 173 }, { country: "GW", timeZone: "Africa/Bissau", latitude: 11.85, longitude: -15.5833, languages: ["pt-GW", "pt"], place: "Africa/Bissau", id: 174 }, { country: "GY", timeZone: "America/Guyana", latitude: 6.8, longitude: -58.1667, languages: ["en-GY", "en"], place: "America/Guyana", id: 175 }, { country: "HK", timeZone: "Asia/Hong_Kong", latitude: 22.2833, longitude: 114.15, languages: ["zh-HK", "zh"], place: "Asia/Hong_Kong", id: 176 }, { country: "HN", timeZone: "America/Tegucigalpa", latitude: 14.1, longitude: -87.2167, languages: ["es-HN", "es"], place: "America/Tegucigalpa", id: 177 }, { country: "HR", timeZone: "Europe/Zagreb", latitude: 45.8, longitude: 15.9667, languages: ["hr-HR", "hr"], place: "Europe/Zagreb", id: 178 }, { country: "HT", timeZone: "America/Port-au-Prince", latitude: 18.5333, longitude: -72.3333, languages: ["ht-HT", "ht"], place: "America/Port-au-Prince", id: 179 }, { country: "HU", timeZone: "Europe/Budapest", latitude: 47.5, longitude: 19.0833, languages: ["hu-HU", "hu"], place: "Europe/Budapest", id: 180 }, { country: "ID", timeZone: "Asia/Jakarta", latitude: -6.1667, longitude: 106.8, languages: ["id-ID", "id"], place: "Java, Sumatra", id: 181 }, { country: "ID", timeZone: "Asia/Pontianak", latitude: -0.0333, longitude: 109.3333, languages: ["id-ID", "id"], place: "Borneo (west, central)", id: 182 }, { country: "ID", timeZone: "Asia/Makassar", latitude: -5.1167, longitude: 119.4, languages: ["id-ID", "id"], place: "Borneo (east, south), Sulawesi/Celebes, Bali, Nusa Tengarra, Timor (west)", id: 183 }, { country: "ID", timeZone: "Asia/Jayapura", latitude: -2.5333, longitude: 140.7, languages: ["id-ID", "id"], place: "New Guinea (West Papua / Irian Jaya), Malukus/Moluccas", id: 184 }, { country: "IE", timeZone: "Europe/Dublin", latitude: 53.3333, longitude: -6.25, languages: ["en-IE", "en"], place: "Europe/Dublin", id: 185 }, { country: "IL", timeZone: "Asia/Jerusalem", latitude: 31.7806, longitude: 35.2239, languages: ["he-IL", "he"], place: "Asia/Jerusalem", id: 186 }, { country: "IM", timeZone: "Europe/Isle_of_Man", latitude: 54.15, longitude: -4.4667, languages: ["en-IM", "en"], place: "Europe/Isle_of_Man", id: 187 }, { country: "IN", timeZone: "Asia/Kolkata", latitude: 22.5333, longitude: 88.3667, languages: ["hi-IN", "hi"], place: "Asia/Kolkata", id: 188 }, { country: "IO", timeZone: "Indian/Chagos", latitude: -7.3333, longitude: 72.4167, languages: ["en-IO", "en"], place: "Indian/Chagos", id: 189 }, { country: "IQ", timeZone: "Asia/Baghdad", latitude: 33.35, longitude: 44.4167, languages: ["ar-IQ", "ar"], place: "Asia/Baghdad", id: 190 }, { country: "IR", timeZone: "Asia/Tehran", latitude: 35.6667, longitude: 51.4333, languages: ["fa-IR", "fa"], place: "Asia/Tehran", id: 191 }, { country: "IS", timeZone: "Atlantic/Reykjavik", latitude: 64.15, longitude: -21.85, languages: ["is-IS", "is"], place: "Atlantic/Reykjavik", id: 192 }, { country: "IT", timeZone: "Europe/Rome", latitude: 41.9, longitude: 12.4833, languages: ["it-IT", "it"], place: "Europe/Rome", id: 193 }, { country: "JE", timeZone: "Europe/Jersey", latitude: 49.1836, longitude: -2.1067, languages: ["en-JE", "en"], place: "Europe/Jersey", id: 194 }, { country: "JM", timeZone: "America/Jamaica", latitude: 17.9681, longitude: -76.7933, languages: ["en-JM", "en"], place: "America/Jamaica", id: 195 }, { country: "JO", timeZone: "Asia/Amman", latitude: 31.95, longitude: 35.9333, languages: ["ar-JO", "ar"], place: "Asia/Amman", id: 196 }, { country: "JP", timeZone: "Asia/Tokyo", latitude: 35.6544, longitude: 139.7447, languages: ["ja-JP", "ja"], place: "Asia/Tokyo", id: 197 }, { country: "KE", timeZone: "Africa/Nairobi", latitude: -1.2833, longitude: 36.8167, languages: ["sw-KE", "sw"], place: "Africa/Nairobi", id: 198 }, { country: "KG", timeZone: "Asia/Bishkek", latitude: 42.9, longitude: 74.6, languages: ["ky-KG", "ky"], place: "Asia/Bishkek", id: 199 }, { country: "KH", timeZone: "Asia/Phnom_Penh", latitude: 11.55, longitude: 104.9167, languages: ["km-KH", "km"], place: "Asia/Phnom_Penh", id: 200 }, { country: "KI", timeZone: "Pacific/Tarawa", latitude: 1.4167, longitude: 173, languages: ["en-KI", "en"], place: "Gilbert Islands", id: 201 }, { country: "KI", timeZone: "Pacific/Kanton", latitude: -2.7833, longitude: -171.7167, languages: ["en-KI", "en"], place: "Phoenix Islands", id: 202 }, { country: "KI", timeZone: "Pacific/Kiritimati", latitude: 1.8667, longitude: -157.3333, languages: ["en-KI", "en"], place: "Line Islands", id: 203 }, { country: "KM", timeZone: "Indian/Comoro", latitude: -11.6833, longitude: 43.2667, languages: ["ar-KM", "ar"], place: "Indian/Comoro", id: 204 }, { country: "KN", timeZone: "America/St_Kitts", latitude: 17.3, longitude: -62.7167, languages: ["en-KN", "en"], place: "America/St_Kitts", id: 205 }, { country: "KP", timeZone: "Asia/Pyongyang", latitude: 39.0167, longitude: 125.75, languages: ["ko-KP", "ko"], place: "Asia/Pyongyang", id: 206 }, { country: "KR", timeZone: "Asia/Seoul", latitude: 37.55, longitude: 126.9667, languages: ["ko-KR", "ko"], place: "Asia/Seoul", id: 207 }, { country: "KW", timeZone: "Asia/Kuwait", latitude: 29.3333, longitude: 47.9833, languages: ["ar-KW", "ar"], place: "Asia/Kuwait", id: 208 }, { country: "KY", timeZone: "America/Cayman", latitude: 19.3, longitude: -81.3833, languages: ["en-KY", "en"], place: "America/Cayman", id: 209 }, { country: "KZ", timeZone: "Asia/Almaty", latitude: 43.25, longitude: 76.95, languages: ["ru-KZ", "ru"], place: "most of Kazakhstan", id: 210 }, { country: "KZ", timeZone: "Asia/Qyzylorda", latitude: 44.8, longitude: 65.4667, languages: ["ru-KZ", "ru"], place: "Qyzylorda/Kyzylorda/Kzyl-Orda", id: 211 }, { country: "KZ", timeZone: "Asia/Qostanay", latitude: 53.2, longitude: 63.6167, languages: ["ru-KZ", "ru"], place: "Qostanay/Kostanay/Kustanay", id: 212 }, { country: "KZ", timeZone: "Asia/Aqtobe", latitude: 50.2833, longitude: 57.1667, languages: ["ru-KZ", "ru"], place: "Aqtobe/Aktobe", id: 213 }, { country: "KZ", timeZone: "Asia/Aqtau", latitude: 44.5167, longitude: 50.2667, languages: ["ru-KZ", "ru"], place: "Mangghystau/Mankistau", id: 214 }, { country: "KZ", timeZone: "Asia/Atyrau", latitude: 47.1167, longitude: 51.9333, languages: ["ru-KZ", "ru"], place: "Atyrau/Atirau/Gur'yev", id: 215 }, { country: "KZ", timeZone: "Asia/Oral", latitude: 51.2167, longitude: 51.35, languages: ["ru-KZ", "ru"], place: "West Kazakhstan", id: 216 }, { country: "LA", timeZone: "Asia/Vientiane", latitude: 17.9667, longitude: 102.6, languages: ["lo-LA", "lo"], place: "Asia/Vientiane", id: 217 }, { country: "LB", timeZone: "Asia/Beirut", latitude: 33.8833, longitude: 35.5, languages: ["ar-LB", "ar"], place: "Asia/Beirut", id: 218 }, { country: "LC", timeZone: "America/St_Lucia", latitude: 14.0167, longitude: -61, languages: ["en-LC", "en"], place: "America/St_Lucia", id: 219 }, { country: "LI", timeZone: "Europe/Vaduz", latitude: 47.15, longitude: 9.5167, languages: ["de-LI", "de"], place: "Europe/Vaduz", id: 220 }, { country: "LK", timeZone: "Asia/Colombo", latitude: 6.9333, longitude: 79.85, languages: ["si-LK", "si"], place: "Asia/Colombo", id: 221 }, { country: "LR", timeZone: "Africa/Monrovia", latitude: 6.3, longitude: -10.7833, languages: ["en-LR", "en"], place: "Africa/Monrovia", id: 222 }, { country: "LS", timeZone: "Africa/Maseru", latitude: -29.4667, longitude: 27.5, languages: ["st-LS", "st"], place: "Africa/Maseru", id: 223 }, { country: "LT", timeZone: "Europe/Vilnius", latitude: 54.6833, longitude: 25.3167, languages: ["lt-LT", "lt"], place: "Europe/Vilnius", id: 224 }, { country: "LU", timeZone: "Europe/Luxembourg", latitude: 49.6, longitude: 6.15, languages: ["fr-LU", "fr"], place: "Europe/Luxembourg", id: 225 }, { country: "LV", timeZone: "Europe/Riga", latitude: 56.95, longitude: 24.1, languages: ["lv-LV", "lv"], place: "Europe/Riga", id: 226 }, { country: "LY", timeZone: "Africa/Tripoli", latitude: 32.9, longitude: 13.1833, languages: ["ar-LY", "ar"], place: "Africa/Tripoli", id: 227 }, { country: "MA", timeZone: "Africa/Casablanca", latitude: 33.65, longitude: -7.5833, languages: ["ar-MA", "ar"], place: "Africa/Casablanca", id: 228 }, { country: "MC", timeZone: "Europe/Monaco", latitude: 43.7, longitude: 7.3833, languages: ["fr-MC", "fr"], place: "Europe/Monaco", id: 229 }, { country: "MD", timeZone: "Europe/Chisinau", latitude: 47, longitude: 28.8333, languages: ["ro-MD", "ro"], place: "Europe/Chisinau", id: 230 }, { country: "ME", timeZone: "Europe/Podgorica", latitude: 42.4333, longitude: 19.2667, languages: ["sr-ME", "sr"], place: "Europe/Podgorica", id: 231 }, { country: "MF", timeZone: "America/Marigot", latitude: 18.0667, longitude: -63.0833, languages: ["fr-MF", "fr"], place: "America/Marigot", id: 232 }, { country: "MG", timeZone: "Indian/Antananarivo", latitude: -18.9167, longitude: 47.5167, languages: ["mg-MG", "mg"], place: "Indian/Antananarivo", id: 233 }, { country: "MH", timeZone: "Pacific/Majuro", latitude: 7.15, longitude: 171.2, languages: ["en-MH", "en"], place: "most of Marshall Islands", id: 234 }, { country: "MH", timeZone: "Pacific/Kwajalein", latitude: 9.0833, longitude: 167.3333, languages: ["en-MH", "en"], place: "Kwajalein", id: 235 }, { country: "MK", timeZone: "Europe/Skopje", latitude: 41.9833, longitude: 21.4333, languages: ["mk-MK", "mk"], place: "Europe/Skopje", id: 236 }, { country: "ML", timeZone: "Africa/Bamako", latitude: 12.65, longitude: -8, languages: ["bm-ML", "bm"], place: "Africa/Bamako", id: 237 }, { country: "MM", timeZone: "Asia/Yangon", latitude: 16.7833, longitude: 96.1667, languages: ["my-MM", "my"], place: "Asia/Yangon", id: 238 }, { country: "MN", timeZone: "Asia/Ulaanbaatar", latitude: 47.9167, longitude: 106.8833, languages: ["mn-MN", "mn"], place: "most of Mongolia", id: 239 }, { country: "MN", timeZone: "Asia/Hovd", latitude: 48.0167, longitude: 91.65, languages: ["mn-MN", "mn"], place: "Bayan-Olgii, Hovd, Uvs", id: 240 }, { country: "MO", timeZone: "Asia/Macau", latitude: 22.1972, longitude: 113.5417, languages: ["zh-MO", "zh"], place: "Asia/Macau", id: 241 }, { country: "MP", timeZone: "Pacific/Saipan", latitude: 15.2, longitude: 145.75, languages: ["en-MP", "en"], place: "Pacific/Saipan", id: 242 }, { country: "MQ", timeZone: "America/Martinique", latitude: 14.6, longitude: -61.0833, languages: ["fr-MQ", "fr"], place: "America/Martinique", id: 243 }, { country: "MR", timeZone: "Africa/Nouakchott", latitude: 18.1, longitude: -15.95, languages: ["ar-MR", "ar"], place: "Africa/Nouakchott", id: 244 }, { country: "MS", timeZone: "America/Montserrat", latitude: 16.7167, longitude: -62.2167, languages: ["en-MS", "en"], place: "America/Montserrat", id: 245 }, { country: "MT", timeZone: "Europe/Malta", latitude: 35.9, longitude: 14.5167, languages: ["mt-MT", "mt"], place: "Europe/Malta", id: 246 }, { country: "MU", timeZone: "Indian/Mauritius", latitude: -20.1667, longitude: 57.5, languages: ["fr-MU", "fr"], place: "Indian/Mauritius", id: 247 }, { country: "MV", timeZone: "Indian/Maldives", latitude: 4.1667, longitude: 73.5, languages: ["dv-MV", "dv"], place: "Indian/Maldives", id: 248 }, { country: "MW", timeZone: "Africa/Blantyre", latitude: -15.7833, longitude: 35, languages: ["en-MW", "en"], place: "Africa/Blantyre", id: 249 }, { country: "MX", timeZone: "America/Mexico_City", latitude: 19.4, longitude: -99.15, languages: ["es-MX", "es"], place: "Central Mexico", id: 250 }, { country: "MX", timeZone: "America/Cancun", latitude: 21.0833, longitude: -86.7667, languages: ["es-MX", "es"], place: "Quintana Roo", id: 251 }, { country: "MX", timeZone: "America/Merida", latitude: 20.9667, longitude: -89.6167, languages: ["es-MX", "es"], place: "Campeche, Yucatan", id: 252 }, { country: "MX", timeZone: "America/Monterrey", latitude: 25.6667, longitude: -100.3167, languages: ["es-MX", "es"], place: "Durango; Coahuila, Nuevo Leon, Tamaulipas (most areas)", id: 253 }, { country: "MX", timeZone: "America/Matamoros", latitude: 25.8333, longitude: -97.5, languages: ["es-MX", "es"], place: "Coahuila, Nuevo Leon, Tamaulipas (US border)", id: 254 }, { country: "MX", timeZone: "America/Chihuahua", latitude: 28.6333, longitude: -106.0833, languages: ["es-MX", "es"], place: "Chihuahua (most areas)", id: 255 }, { country: "MX", timeZone: "America/Ciudad_Juarez", latitude: 31.7333, longitude: -106.4833, languages: ["es-MX", "es"], place: "Chihuahua (US border - west)", id: 256 }, { country: "MX", timeZone: "America/Ojinaga", latitude: 29.5667, longitude: -104.4167, languages: ["es-MX", "es"], place: "Chihuahua (US border - east)", id: 257 }, { country: "MX", timeZone: "America/Mazatlan", latitude: 23.2167, longitude: -106.4167, languages: ["es-MX", "es"], place: "Baja California Sur, Nayarit (most areas), Sinaloa", id: 258 }, { country: "MX", timeZone: "America/Bahia_Banderas", latitude: 20.8, longitude: -105.25, languages: ["es-MX", "es"], place: "Bahia de Banderas", id: 259 }, { country: "MX", timeZone: "America/Hermosillo", latitude: 29.0667, longitude: -110.9667, languages: ["es-MX", "es"], place: "Sonora", id: 260 }, { country: "MX", timeZone: "America/Tijuana", latitude: 32.5333, longitude: -117.0167, languages: ["es-MX", "es"], place: "Baja California", id: 261 }, { country: "MY", timeZone: "Asia/Kuala_Lumpur", latitude: 3.1667, longitude: 101.7, languages: ["ms-MY", "ms"], place: "Malaysia (peninsula)", id: 262 }, { country: "MY", timeZone: "Asia/Kuching", latitude: 1.55, longitude: 110.3333, languages: ["ms-MY", "ms"], place: "Sabah, Sarawak", id: 263 }, { country: "MZ", timeZone: "Africa/Maputo", latitude: -25.9667, longitude: 32.5833, languages: ["pt-MZ", "pt"], place: "Africa/Maputo", id: 264 }, { country: "NA", timeZone: "Africa/Windhoek", latitude: -22.5667, longitude: 17.1, languages: ["af-NA", "af"], place: "Africa/Windhoek", id: 265 }, { country: "NC", timeZone: "Pacific/Noumea", latitude: -22.2667, longitude: 166.45, languages: ["fr-NC", "fr"], place: "Pacific/Noumea", id: 266 }, { country: "NE", timeZone: "Africa/Niamey", latitude: 13.5167, longitude: 2.1167, languages: ["ha-NE", "ha"], place: "Africa/Niamey", id: 267 }, { country: "NF", timeZone: "Pacific/Norfolk", latitude: -29.05, longitude: 167.9667, languages: ["en-NF", "en"], place: "Pacific/Norfolk", id: 268 }, { country: "NG", timeZone: "Africa/Lagos", latitude: 6.45, longitude: 3.4, languages: ["en-NG", "en"], place: "Africa/Lagos", id: 269 }, { country: "NI", timeZone: "America/Managua", latitude: 12.15, longitude: -86.2833, languages: ["es-NI", "es"], place: "America/Managua", id: 270 }, { country: "NL", timeZone: "Europe/Amsterdam", latitude: 52.3667, longitude: 4.9, languages: ["nl-NL", "nl"], place: "Europe/Amsterdam", id: 271 }, { country: "NO", timeZone: "Europe/Oslo", latitude: 59.9167, longitude: 10.75, languages: ["nb-NO", "nb"], place: "Europe/Oslo", id: 272 }, { country: "NP", timeZone: "Asia/Kathmandu", latitude: 27.7167, longitude: 85.3167, languages: ["ne-NP", "ne"], place: "Asia/Kathmandu", id: 273 }, { country: "NR", timeZone: "Pacific/Nauru", latitude: -0.5167, longitude: 166.9167, languages: ["en-NR", "en"], place: "Pacific/Nauru", id: 274 }, { country: "NU", timeZone: "Pacific/Niue", latitude: -19.0167, longitude: -169.9167, languages: ["en-NU", "en"], place: "Pacific/Niue", id: 275 }, { country: "NZ", timeZone: "Pacific/Auckland", latitude: -36.8667, longitude: 174.7667, languages: ["en-NZ", "en"], place: "most of New Zealand", id: 276 }, { country: "NZ", timeZone: "Pacific/Chatham", latitude: -43.95, longitude: -176.55, languages: ["en-NZ", "en"], place: "Chatham Islands", id: 277 }, { country: "OM", timeZone: "Asia/Muscat", latitude: 23.6, longitude: 58.5833, languages: ["ar-OM", "ar"], place: "Asia/Muscat", id: 278 }, { country: "PA", timeZone: "America/Panama", latitude: 8.9667, longitude: -79.5333, languages: ["es-PA", "es"], place: "America/Panama", id: 279 }, { country: "PE", timeZone: "America/Lima", latitude: -12.05, longitude: -77.05, languages: ["es-PE", "es"], place: "America/Lima", id: 280 }, { country: "PF", timeZone: "Pacific/Tahiti", latitude: -17.5333, longitude: -149.5667, languages: ["fr-PF", "fr"], place: "Society Islands", id: 281 }, { country: "PF", timeZone: "Pacific/Marquesas", latitude: -9, longitude: -139.5, languages: ["fr-PF", "fr"], place: "Marquesas Islands", id: 282 }, { country: "PF", timeZone: "Pacific/Gambier", latitude: -23.1333, longitude: -134.95, languages: ["fr-PF", "fr"], place: "Gambier Islands", id: 283 }, { country: "PG", timeZone: "Pacific/Port_Moresby", latitude: -9.5, longitude: 147.1667, languages: ["tpi-PG", "tpi"], place: "most of Papua New Guinea", id: 284 }, { country: "PG", timeZone: "Pacific/Bougainville", latitude: -6.2167, longitude: 155.5667, languages: ["tpi-PG", "tpi"], place: "Bougainville", id: 285 }, { country: "PH", timeZone: "Asia/Manila", latitude: 14.5867, longitude: 120.9678, languages: ["fil-PH", "fil"], place: "Asia/Manila", id: 286 }, { country: "PK", timeZone: "Asia/Karachi", latitude: 24.8667, longitude: 67.05, languages: ["ur-PK", "ur"], place: "Asia/Karachi", id: 287 }, { country: "PL", timeZone: "Europe/Warsaw", latitude: 52.25, longitude: 21, languages: ["pl-PL", "pl"], place: "Europe/Warsaw", id: 288 }, { country: "PM", timeZone: "America/Miquelon", latitude: 47.05, longitude: -56.3333, languages: ["fr-PM", "fr"], place: "America/Miquelon", id: 289 }, { country: "PN", timeZone: "Pacific/Pitcairn", latitude: -25.0667, longitude: -130.0833, languages: ["en-PN", "en"], place: "Pacific/Pitcairn", id: 290 }, { country: "PR", timeZone: "America/Puerto_Rico", latitude: 18.4683, longitude: -66.1061, languages: ["es-PR", "es"], place: "America/Puerto_Rico", id: 291 }, { country: "PS", timeZone: "Asia/Gaza", latitude: 31.5, longitude: 34.4667, languages: ["ar-PS", "ar"], place: "Gaza Strip", id: 292 }, { country: "PS", timeZone: "Asia/Hebron", latitude: 31.5333, longitude: 35.095, languages: ["ar-PS", "ar"], place: "West Bank", id: 293 }, { country: "PT", timeZone: "Europe/Lisbon", latitude: 38.7167, longitude: -9.1333, languages: ["pt-PT", "pt"], place: "Portugal (mainland)", id: 294 }, { country: "PT", timeZone: "Atlantic/Madeira", latitude: 32.6333, longitude: -16.9, languages: ["pt-PT", "pt"], place: "Madeira Islands", id: 295 }, { country: "PT", timeZone: "Atlantic/Azores", latitude: 37.7333, longitude: -25.6667, languages: ["pt-PT", "pt"], place: "Azores", id: 296 }, { country: "PW", timeZone: "Pacific/Palau", latitude: 7.3333, longitude: 134.4833, languages: ["pau-PW", "pau"], place: "Pacific/Palau", id: 297 }, { country: "PY", timeZone: "America/Asuncion", latitude: -25.2667, longitude: -57.6667, languages: ["gn-PY", "gn"], place: "America/Asuncion", id: 298 }, { country: "QA", timeZone: "Asia/Qatar", latitude: 25.2833, longitude: 51.5333, languages: ["ar-QA", "ar"], place: "Asia/Qatar", id: 299 }, { country: "RE", timeZone: "Indian/Reunion", latitude: -20.8667, longitude: 55.4667, languages: ["fr-RE", "fr"], place: "Indian/Reunion", id: 300 }, { country: "RO", timeZone: "Europe/Bucharest", latitude: 44.4333, longitude: 26.1, languages: ["ro-RO", "ro"], place: "Europe/Bucharest", id: 301 }, { country: "RS", timeZone: "Europe/Belgrade", latitude: 44.8333, longitude: 20.5, languages: ["sr-RS", "sr"], place: "Europe/Belgrade", id: 302 }, { country: "RU", timeZone: "Europe/Kaliningrad", latitude: 54.7167, longitude: 20.5, languages: ["ru-RU", "ru"], place: "MSK-01 - Kaliningrad", id: 303 }, { country: "RU", timeZone: "Europe/Moscow", latitude: 55.7558, longitude: 37.6178, languages: ["ru-RU", "ru"], place: "MSK+00 - Moscow area", id: 304 }, { country: "UA", timeZone: "Europe/Simferopol", latitude: 44.95, longitude: 34.1, languages: ["uk-UA", "uk"], place: "Crimea", id: 305 }, { country: "RU", timeZone: "Europe/Kirov", latitude: 58.6, longitude: 49.65, languages: ["ru-RU", "ru"], place: "MSK+00 - Kirov", id: 306 }, { country: "RU", timeZone: "Europe/Volgograd", latitude: 48.7333, longitude: 44.4167, languages: ["ru-RU", "ru"], place: "MSK+00 - Volgograd", id: 307 }, { country: "RU", timeZone: "Europe/Astrakhan", latitude: 46.35, longitude: 48.05, languages: ["ru-RU", "ru"], place: "MSK+01 - Astrakhan", id: 308 }, { country: "RU", timeZone: "Europe/Saratov", latitude: 51.5667, longitude: 46.0333, languages: ["ru-RU", "ru"], place: "MSK+01 - Saratov", id: 309 }, { country: "RU", timeZone: "Europe/Ulyanovsk", latitude: 54.3333, longitude: 48.4, languages: ["ru-RU", "ru"], place: "MSK+01 - Ulyanovsk", id: 310 }, { country: "RU", timeZone: "Europe/Samara", latitude: 53.2, longitude: 50.15, languages: ["ru-RU", "ru"], place: "MSK+01 - Samara, Udmurtia", id: 311 }, { country: "RU", timeZone: "Asia/Yekaterinburg", latitude: 56.85, longitude: 60.6, languages: ["ru-RU", "ru"], place: "MSK+02 - Urals", id: 312 }, { country: "RU", timeZone: "Asia/Omsk", latitude: 55, longitude: 73.4, languages: ["ru-RU", "ru"], place: "MSK+03 - Omsk", id: 313 }, { country: "RU", timeZone: "Asia/Novosibirsk", latitude: 55.0333, longitude: 82.9167, languages: ["ru-RU", "ru"], place: "MSK+04 - Novosibirsk", id: 314 }, { country: "RU", timeZone: "Asia/Barnaul", latitude: 53.3667, longitude: 83.75, languages: ["ru-RU", "ru"], place: "MSK+04 - Altai", id: 315 }, { country: "RU", timeZone: "Asia/Tomsk", latitude: 56.5, longitude: 84.9667, languages: ["ru-RU", "ru"], place: "MSK+04 - Tomsk", id: 316 }, { country: "RU", timeZone: "Asia/Novokuznetsk", latitude: 53.75, longitude: 87.1167, languages: ["ru-RU", "ru"], place: "MSK+04 - Kemerovo", id: 317 }, { country: "RU", timeZone: "Asia/Krasnoyarsk", latitude: 56.0167, longitude: 92.8333, languages: ["ru-RU", "ru"], place: "MSK+04 - Krasnoyarsk area", id: 318 }, { country: "RU", timeZone: "Asia/Irkutsk", latitude: 52.2667, longitude: 104.3333, languages: ["ru-RU", "ru"], place: "MSK+05 - Irkutsk, Buryatia", id: 319 }, { country: "RU", timeZone: "Asia/Chita", latitude: 52.05, longitude: 113.4667, languages: ["ru-RU", "ru"], place: "MSK+06 - Zabaykalsky", id: 320 }, { country: "RU", timeZone: "Asia/Yakutsk", latitude: 62, longitude: 129.6667, languages: ["ru-RU", "ru"], place: "MSK+06 - Lena River", id: 321 }, { country: "RU", timeZone: "Asia/Khandyga", latitude: 62.6564, longitude: 135.5539, languages: ["ru-RU", "ru"], place: "MSK+06 - Tomponsky, Ust-Maysky", id: 322 }, { country: "RU", timeZone: "Asia/Vladivostok", latitude: 43.1667, longitude: 131.9333, languages: ["ru-RU", "ru"], place: "MSK+07 - Amur River", id: 323 }, { country: "RU", timeZone: "Asia/Ust-Nera", latitude: 64.5603, longitude: 143.2267, languages: ["ru-RU", "ru"], place: "MSK+07 - Oymyakonsky", id: 324 }, { country: "RU", timeZone: "Asia/Magadan", latitude: 59.5667, longitude: 150.8, languages: ["ru-RU", "ru"], place: "MSK+08 - Magadan", id: 325 }, { country: "RU", timeZone: "Asia/Sakhalin", latitude: 46.9667, longitude: 142.7, languages: ["ru-RU", "ru"], place: "MSK+08 - Sakhalin Island", id: 326 }, { country: "RU", timeZone: "Asia/Srednekolymsk", latitude: 67.4667, longitude: 153.7167, languages: ["ru-RU", "ru"], place: "MSK+08 - Sakha (E), N Kuril Is", id: 327 }, { country: "RU", timeZone: "Asia/Kamchatka", latitude: 53.0167, longitude: 158.65, languages: ["ru-RU", "ru"], place: "MSK+09 - Kamchatka", id: 328 }, { country: "RU", timeZone: "Asia/Anadyr", latitude: 64.75, longitude: 177.4833, languages: ["ru-RU", "ru"], place: "MSK+09 - Bering Sea", id: 329 }, { country: "RW", timeZone: "Africa/Kigali", latitude: -1.95, longitude: 30.0667, languages: ["rw-RW", "rw"], place: "Africa/Kigali", id: 330 }, { country: "SA", timeZone: "Asia/Riyadh", latitude: 24.6333, longitude: 46.7167, languages: ["ar-SA", "ar"], place: "Asia/Riyadh", id: 331 }, { country: "SB", timeZone: "Pacific/Guadalcanal", latitude: -9.5333, longitude: 160.2, languages: ["en-SB", "en"], place: "Pacific/Guadalcanal", id: 332 }, { country: "SC", timeZone: "Indian/Mahe", latitude: -4.6667, longitude: 55.4667, languages: ["fr-SC", "fr"], place: "Indian/Mahe", id: 333 }, { country: "SD", timeZone: "Africa/Khartoum", latitude: 15.6, longitude: 32.5333, languages: ["ar-SD", "ar"], place: "Africa/Khartoum", id: 334 }, { country: "SE", timeZone: "Europe/Stockholm", latitude: 59.3333, longitude: 18.05, languages: ["sv-SE", "sv"], place: "Europe/Stockholm", id: 335 }, { country: "SG", timeZone: "Asia/Singapore", latitude: 1.2833, longitude: 103.85, languages: ["en-SG", "en"], place: "Asia/Singapore", id: 336 }, { country: "SH", timeZone: "Atlantic/St_Helena", latitude: -15.9167, longitude: -5.7, languages: ["en-SH", "en"], place: "Atlantic/St_Helena", id: 337 }, { country: "SI", timeZone: "Europe/Ljubljana", latitude: 46.05, longitude: 14.5167, languages: ["sl-SI", "sl"], place: "Europe/Ljubljana", id: 338 }, { country: "SJ", timeZone: "Arctic/Longyearbyen", latitude: 78, longitude: 16, languages: ["nb-SJ", "nb"], place: "Arctic/Longyearbyen", id: 339 }, { country: "SK", timeZone: "Europe/Bratislava", latitude: 48.15, longitude: 17.1167, languages: ["sk-SK", "sk"], place: "Europe/Bratislava", id: 340 }, { country: "SL", timeZone: "Africa/Freetown", latitude: 8.5, longitude: -13.25, languages: ["en-SL", "en"], place: "Africa/Freetown", id: 341 }, { country: "SM", timeZone: "Europe/San_Marino", latitude: 43.9167, longitude: 12.4667, languages: ["it-SM", "it"], place: "Europe/San_Marino", id: 342 }, { country: "SN", timeZone: "Africa/Dakar", latitude: 14.6667, longitude: -17.4333, languages: ["wo-SN", "wo"], place: "Africa/Dakar", id: 343 }, { country: "SO", timeZone: "Africa/Mogadishu", latitude: 2.0667, longitude: 45.3667, languages: ["so-SO", "so"], place: "Africa/Mogadishu", id: 344 }, { country: "SR", timeZone: "America/Paramaribo", latitude: 5.8333, longitude: -55.1667, languages: ["nl-SR", "nl"], place: "America/Paramaribo", id: 345 }, { country: "SS", timeZone: "Africa/Juba", latitude: 4.85, longitude: 31.6167, languages: ["ar-SS", "ar"], place: "Africa/Juba", id: 346 }, { country: "ST", timeZone: "Africa/Sao_Tome", latitude: 0.3333, longitude: 6.7333, languages: ["pt-ST", "pt"], place: "Africa/Sao_Tome", id: 347 }, { country: "SV", timeZone: "America/El_Salvador", latitude: 13.7, longitude: -89.2, languages: ["es-SV", "es"], place: "America/El_Salvador", id: 348 }, { country: "SX", timeZone: "America/Lower_Princes", latitude: 18.0514, longitude: -63.0472, languages: ["en-SX", "en"], place: "America/Lower_Princes", id: 349 }, { country: "SY", timeZone: "Asia/Damascus", latitude: 33.5, longitude: 36.3, languages: ["ar-SY", "ar"], place: "Asia/Damascus", id: 350 }, { country: "SZ", timeZone: "Africa/Mbabane", latitude: -26.3, longitude: 31.1, languages: ["en-SZ", "en"], place: "Africa/Mbabane", id: 351 }, { country: "TC", timeZone: "America/Grand_Turk", latitude: 21.4667, longitude: -71.1333, languages: ["en-TC", "en"], place: "America/Grand_Turk", id: 352 }, { country: "TD", timeZone: "Africa/Ndjamena", latitude: 12.1167, longitude: 15.05, languages: ["ar-TD", "ar"], place: "Africa/Ndjamena", id: 353 }, { country: "TF", timeZone: "Indian/Kerguelen", latitude: -49.3528, longitude: 70.2175, languages: ["fr-TF", "fr"], place: "Indian/Kerguelen", id: 354 }, { country: "TG", timeZone: "Africa/Lome", latitude: 6.1333, longitude: 1.2167, languages: ["fr-TG", "fr"], place: "Africa/Lome", id: 355 }, { country: "TH", timeZone: "Asia/Bangkok", latitude: 13.75, longitude: 100.5167, languages: ["th-TH", "th"], place: "Asia/Bangkok", id: 356 }, { country: "TJ", timeZone: "Asia/Dushanbe", latitude: 38.5833, longitude: 68.8, languages: ["tg-TJ", "tg"], place: "Asia/Dushanbe", id: 357 }, { country: "TK", timeZone: "Pacific/Fakaofo", latitude: -9.3667, longitude: -171.2333, languages: ["tkl-TK", "tkl"], place: "Pacific/Fakaofo", id: 358 }, { country: "TL", timeZone: "Asia/Dili", latitude: -8.55, longitude: 125.5833, languages: ["pt-TL", "pt"], place: "Asia/Dili", id: 359 }, { country: "TM", timeZone: "Asia/Ashgabat", latitude: 37.95, longitude: 58.3833, languages: ["tk-TM", "tk"], place: "Asia/Ashgabat", id: 360 }, { country: "TN", timeZone: "Africa/Tunis", latitude: 36.8, longitude: 10.1833, languages: ["ar-TN", "ar"], place: "Africa/Tunis", id: 361 }, { country: "TO", timeZone: "Pacific/Tongatapu", latitude: -21.1333, longitude: -175.2, languages: ["to-TO", "to"], place: "Pacific/Tongatapu", id: 362 }, { country: "TR", timeZone: "Europe/Istanbul", latitude: 41.0167, longitude: 28.9667, languages: ["tr-TR", "tr"], place: "Europe/Istanbul", id: 363 }, { country: "TT", timeZone: "America/Port_of_Spain", latitude: 10.65, longitude: -61.5167, languages: ["en-TT", "en"], place: "America/Port_of_Spain", id: 364 }, { country: "TV", timeZone: "Pacific/Funafuti", latitude: -8.5167, longitude: 179.2167, languages: ["tvl-TV", "tvl"], place: "Pacific/Funafuti", id: 365 }, { country: "TW", timeZone: "Asia/Taipei", latitude: 25.05, longitude: 121.5, languages: ["zh-TW", "zh"], place: "Asia/Taipei", id: 366 }, { country: "TZ", timeZone: "Africa/Dar_es_Salaam", latitude: -6.8, longitude: 39.2833, languages: ["sw-TZ", "sw"], place: "Africa/Dar_es_Salaam", id: 367 }, { country: "UA", timeZone: "Europe/Kyiv", latitude: 50.4333, longitude: 30.5167, languages: ["uk-UA", "uk"], place: "most of Ukraine", id: 368 }, { country: "UG", timeZone: "Africa/Kampala", latitude: 0.3167, longitude: 32.4167, languages: ["sw-UG", "sw"], place: "Africa/Kampala", id: 369 }, { country: "UM", timeZone: "Pacific/Midway", latitude: 28.2167, longitude: -177.3667, languages: ["en-UM", "en"], place: "Midway Islands", id: 370 }, { country: "UM", timeZone: "Pacific/Wake", latitude: 19.2833, longitude: 166.6167, languages: ["en-UM", "en"], place: "Wake Island", id: 371 }, { country: "US", timeZone: "America/New_York", latitude: 40.7142, longitude: -74.0064, languages: ["en-US", "en"], place: "Eastern (most areas)", id: 372 }, { country: "US", timeZone: "America/Detroit", latitude: 42.3314, longitude: -83.0458, languages: ["en-US", "en"], place: "Eastern - MI (most areas)", id: 373 }, { country: "US", timeZone: "America/Kentucky/Louisville", latitude: 38.2542, longitude: -85.7594, languages: ["en-US", "en"], place: "Eastern - KY (Louisville area)", id: 374 }, { country: "US", timeZone: "America/Kentucky/Monticello", latitude: 36.8297, longitude: -84.8492, languages: ["en-US", "en"], place: "Eastern - KY (Wayne)", id: 375 }, { country: "US", timeZone: "America/Indiana/Indianapolis", latitude: 39.7683, longitude: -86.1581, languages: ["en-US", "en"], place: "Eastern - IN (most areas)", id: 376 }, { country: "US", timeZone: "America/Indiana/Vincennes", latitude: 38.6772, longitude: -87.5286, languages: ["en-US", "en"], place: "Eastern - IN (Da, Du, K, Mn)", id: 377 }, { country: "US", timeZone: "America/Indiana/Winamac", latitude: 41.0514, longitude: -86.6031, languages: ["en-US", "en"], place: "Eastern - IN (Pulaski)", id: 378 }, { country: "US", timeZone: "America/Indiana/Marengo", latitude: 38.3756, longitude: -86.3447, languages: ["en-US", "en"], place: "Eastern - IN (Crawford)", id: 379 }, { country: "US", timeZone: "America/Indiana/Petersburg", latitude: 38.4919, longitude: -87.2786, languages: ["en-US", "en"], place: "Eastern - IN (Pike)", id: 380 }, { country: "US", timeZone: "America/Indiana/Vevay", latitude: 38.7478, longitude: -85.0672, languages: ["en-US", "en"], place: "Eastern - IN (Switzerland)", id: 381 }, { country: "US", timeZone: "America/Chicago", latitude: 41.85, longitude: -87.65, languages: ["en-US", "en"], place: "Central (most areas)", id: 382 }, { country: "US", timeZone: "America/Indiana/Tell_City", latitude: 37.9531, longitude: -86.7614, languages: ["en-US", "en"], place: "Central - IN (Perry)", id: 383 }, { country: "US", timeZone: "America/Indiana/Knox", latitude: 41.2958, longitude: -86.625, languages: ["en-US", "en"], place: "Central - IN (Starke)", id: 384 }, { country: "US", timeZone: "America/Menominee", latitude: 45.1078, longitude: -87.6142, languages: ["en-US", "en"], place: "Central - MI (Wisconsin border)", id: 385 }, { country: "US", timeZone: "America/North_Dakota/Center", latitude: 47.1164, longitude: -101.2992, languages: ["en-US", "en"], place: "Central - ND (Oliver)", id: 386 }, { country: "US", timeZone: "America/North_Dakota/New_Salem", latitude: 46.845, longitude: -101.4108, languages: ["en-US", "en"], place: "Central - ND (Morton rural)", id: 387 }, { country: "US", timeZone: "America/North_Dakota/Beulah", latitude: 47.2642, longitude: -101.7778, languages: ["en-US", "en"], place: "Central - ND (Mercer)", id: 388 }, { country: "US", timeZone: "America/Denver", latitude: 39.7392, longitude: -104.9842, languages: ["en-US", "en"], place: "Mountain (most areas)", id: 389 }, { country: "US", timeZone: "America/Boise", latitude: 43.6136, longitude: -116.2025, languages: ["en-US", "en"], place: "Mountain - ID (south), OR (east)", id: 390 }, { country: "US", timeZone: "America/Phoenix", latitude: 33.4483, longitude: -112.0733, languages: ["en-US", "en"], place: "MST - AZ (except Navajo)", id: 391 }, { country: "US", timeZone: "America/Los_Angeles", latitude: 34.0522, longitude: -118.2428, languages: ["en-US", "en"], place: "Pacific", id: 392 }, { country: "US", timeZone: "America/Anchorage", latitude: 61.2181, longitude: -149.9003, languages: ["en-US", "en"], place: "Alaska (most areas)", id: 393 }, { country: "US", timeZone: "America/Juneau", latitude: 58.3019, longitude: -134.4197, languages: ["en-US", "en"], place: "Alaska - Juneau area", id: 394 }, { country: "US", timeZone: "America/Sitka", latitude: 57.1764, longitude: -135.3019, languages: ["en-US", "en"], place: "Alaska - Sitka area", id: 395 }, { country: "US", timeZone: "America/Metlakatla", latitude: 55.1269, longitude: -131.5764, languages: ["en-US", "en"], place: "Alaska - Annette Island", id: 396 }, { country: "US", timeZone: "America/Yakutat", latitude: 59.5469, longitude: -139.7272, languages: ["en-US", "en"], place: "Alaska - Yakutat", id: 397 }, { country: "US", timeZone: "America/Nome", latitude: 64.5011, longitude: -165.4064, languages: ["en-US", "en"], place: "Alaska (west)", id: 398 }, { country: "US", timeZone: "America/Adak", latitude: 51.88, longitude: -176.6581, languages: ["en-US", "en"], place: "Alaska - western Aleutians", id: 399 }, { country: "US", timeZone: "Pacific/Honolulu", latitude: 21.3069, longitude: -157.8583, languages: ["en-US", "en"], place: "Hawaii", id: 400 }, { country: "UY", timeZone: "America/Montevideo", latitude: -34.9092, longitude: -56.2125, languages: ["es-UY", "es"], place: "America/Montevideo", id: 401 }, { country: "UZ", timeZone: "Asia/Samarkand", latitude: 39.6667, longitude: 66.8, languages: ["uz-UZ", "uz"], place: "Uzbekistan (west)", id: 402 }, { country: "UZ", timeZone: "Asia/Tashkent", latitude: 41.3333, longitude: 69.3, languages: ["uz-UZ", "uz"], place: "Uzbekistan (east)", id: 403 }, { country: "VA", timeZone: "Europe/Vatican", latitude: 41.9022, longitude: 12.4531, languages: ["it-VA", "it"], place: "Europe/Vatican", id: 404 }, { country: "VC", timeZone: "America/St_Vincent", latitude: 13.15, longitude: -61.2333, languages: ["en-VC", "en"], place: "America/St_Vincent", id: 405 }, { country: "VE", timeZone: "America/Caracas", latitude: 10.5, longitude: -66.9333, languages: ["es-VE", "es"], place: "America/Caracas", id: 406 }, { country: "VG", timeZone: "America/Tortola", latitude: 18.45, longitude: -64.6167, languages: ["en-VG", "en"], place: "America/Tortola", id: 407 }, { country: "VI", timeZone: "America/St_Thomas", latitude: 18.35, longitude: -64.9333, languages: ["en-VI", "en"], place: "America/St_Thomas", id: 408 }, { country: "VN", timeZone: "Asia/Ho_Chi_Minh", latitude: 10.75, longitude: 106.6667, languages: ["vi-VN", "vi"], place: "Asia/Ho_Chi_Minh", id: 409 }, { country: "VU", timeZone: "Pacific/Efate", latitude: -17.6667, longitude: 168.4167, languages: ["bi-VU", "bi"], place: "Pacific/Efate", id: 410 }, { country: "WF", timeZone: "Pacific/Wallis", latitude: -13.3, longitude: -176.1667, languages: ["fr-WF", "fr"], place: "Pacific/Wallis", id: 411 }, { country: "WS", timeZone: "Pacific/Apia", latitude: -13.8333, longitude: -171.7333, languages: ["sm-WS", "sm"], place: "Pacific/Apia", id: 412 }, { country: "YE", timeZone: "Asia/Aden", latitude: 12.75, longitude: 45.2, languages: ["ar-YE", "ar"], place: "Asia/Aden", id: 413 }, { country: "YT", timeZone: "Indian/Mayotte", latitude: -12.7833, longitude: 45.2333, languages: ["fr-YT", "fr"], place: "Indian/Mayotte", id: 414 }, { country: "ZA", timeZone: "Africa/Johannesburg", latitude: -26.25, longitude: 28, languages: ["en-ZA", "en"], place: "Africa/Johannesburg", id: 415 }, { country: "ZM", timeZone: "Africa/Lusaka", latitude: -15.4167, longitude: 28.2833, languages: ["en-ZM", "en"], place: "Africa/Lusaka", id: 416 }, { country: "ZW", timeZone: "Africa/Harare", latitude: -17.8333, longitude: 31.05, languages: ["sn-ZW", "sn"], place: "Africa/Harare", id: 417 }];

  // src/ip-profile.ts
  var REGION_CATALOG = regions_default.map((item) => ({
    ...item,
    accuracy: item.accuracy || 5e3
  }));
  var PROFILE_TTL = 6 * 60 * 60 * 1e3;
  function isValidIP(value) {
    if (typeof value !== "string") return false;
    const text = value.trim();
    if (!text || text.length > 45) return false;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)) {
      return text.split(".").every((part) => Number(part) <= 255 && !(part.length > 1 && part[0] === "0"));
    }
    return text.includes(":") && /^[0-9a-fA-F:.]+$/.test(text);
  }
  function isValidTimeZone(value) {
    if (typeof value !== "string" || !value || value.length > 80) return false;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
      return true;
    } catch (e) {
      return false;
    }
  }
  function findRegion(timeZone, country) {
    const tz = String(timeZone || "");
    const cc = String(country || "").toUpperCase();
    let match = REGION_CATALOG.find((item) => item.timeZone === tz && item.country === cc);
    if (!match) match = REGION_CATALOG.find((item) => item.timeZone === tz);
    if (!match && cc) match = REGION_CATALOG.find((item) => item.country === cc);
    return match || null;
  }
  function parseIpLookup(data, now = Date.now()) {
    if (!data || typeof data !== "object") throw new Error("IP \u67E5\u8BE2\u8FD4\u56DE\u683C\u5F0F\u65E0\u6548");
    if (data.success === false) throw new Error("IP \u67E5\u8BE2\u5931\u8D25");
    const ip = typeof data.ip === "string" ? data.ip.trim() : "";
    if (!isValidIP(ip)) throw new Error("IP \u5730\u5740\u65E0\u6548");
    const country = typeof data.country_code === "string" ? data.country_code.toUpperCase() : typeof data.countryCode === "string" ? data.countryCode.toUpperCase() : "";
    const timeZone = data.timezone && typeof data.timezone === "object" ? data.timezone.id : typeof data.timezone === "string" ? data.timezone : "";
    if (!isValidTimeZone(timeZone)) throw new Error("\u65F6\u533A\u65E0\u6548");
    const latitude = Number(data.latitude);
    const longitude = Number(data.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new Error("\u5750\u6807\u65E0\u6548");
    }
    const region = findRegion(timeZone, country);
    if (!region) throw new Error("\u6CA1\u6709\u5339\u914D\u7684\u65F6\u533A\u5730\u533A\u914D\u7F6E");
    return {
      ip,
      country,
      region: typeof data.region === "string" ? data.region : void 0,
      city: typeof data.city === "string" ? data.city : void 0,
      timeZone: region.timeZone,
      languages: [...region.languages],
      latitude: region.latitude,
      longitude: region.longitude,
      accuracy: region.accuracy || 5e3,
      regionId: region.id,
      updatedAt: now
    };
  }
  function profileFromStored(value) {
    try {
      if (!value || typeof value !== "object") return null;
      if (!isValidIP(value.ip) || !isValidTimeZone(value.timeZone)) return null;
      const region = findRegion(value.timeZone, value.country);
      if (!region) return null;
      const languages = Array.isArray(value.languages) && value.languages.every((item) => typeof item === "string" && item.length <= 24) && value.languages.length > 0 ? value.languages : region.languages;
      const latitude = Number(value.latitude);
      const longitude = Number(value.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      const updatedAt = Number(value.updatedAt);
      if (!Number.isFinite(updatedAt)) return null;
      return {
        ...value,
        country: String(value.country || region.country).toUpperCase(),
        languages,
        latitude,
        longitude,
        accuracy: Number.isFinite(Number(value.accuracy)) ? Number(value.accuracy) : region.accuracy || 5e3,
        regionId: Number.isInteger(value.regionId) ? value.regionId : region.id,
        updatedAt
      };
    } catch (e) {
      return null;
    }
  }

  // src/profile-store.ts
  var STATE_KEY = "profileState";
  var LAST_ATTEMPT_KEY = "profileLastAttempt";
  var DEFAULT_ENDPOINT = "https://ipwho.is/";
  var RETRY_COOLDOWN = 10 * 60 * 1e3;
  var inFlight = null;
  function readProfileState() {
    try {
      const raw = GM_getValue(STATE_KEY, null);
      if (!raw || typeof raw !== "object") {
        return { status: "idle", profile: null, checkedAt: 0, error: null };
      }
      const profile = profileFromStored(raw.profile);
      const checkedAt = Number(raw.checkedAt) || 0;
      if (profile) {
        return {
          status: raw.status === "stale" || Date.now() - checkedAt > PROFILE_TTL ? "stale" : "ok",
          profile,
          checkedAt,
          error: typeof raw.error === "string" ? raw.error : null
        };
      }
      return {
        status: raw.status === "error" ? "error" : "idle",
        profile: null,
        checkedAt,
        error: typeof raw.error === "string" ? raw.error : null
      };
    } catch (e) {
      return { status: "error", profile: null, checkedAt: 0, error: "\u8BFB\u53D6\u914D\u7F6E\u5931\u8D25" };
    }
  }
  function requestJson(url) {
    return new Promise((resolve, reject) => {
      try {
        GM_xmlhttpRequest({
          method: "GET",
          url,
          headers: { Accept: "application/json" },
          anonymous: true,
          timeout: 8e3,
          onload(response) {
            if (response.status < 200 || response.status >= 300) {
              reject(new Error("HTTP " + response.status));
              return;
            }
            try {
              resolve(JSON.parse(response.responseText));
            } catch (e) {
              reject(new Error("IP \u67E5\u8BE2\u8FD4\u56DE\u683C\u5F0F\u65E0\u6548"));
            }
          },
          onerror() {
            reject(new Error("\u7F51\u7EDC\u9519\u8BEF"));
          },
          ontimeout() {
            reject(new Error("\u67E5\u8BE2\u8D85\u65F6"));
          }
        });
      } catch (e) {
        reject(e);
      }
    });
  }
  function refreshProfile() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const endpoint = GM_getValue("ipLookupEndpoint", DEFAULT_ENDPOINT);
        const response = await requestJson(typeof endpoint === "string" && endpoint ? endpoint : DEFAULT_ENDPOINT);
        const profile = parseIpLookup(response);
        const state3 = { status: "ok", profile, checkedAt: Date.now(), error: null };
        GM_setValue(STATE_KEY, state3);
        return state3;
      } catch (e) {
        const previous = readProfileState();
        const state3 = {
          ...previous,
          status: previous.profile ? "stale" : "error",
          checkedAt: Date.now(),
          error: String(e && e.message || e)
        };
        GM_setValue(STATE_KEY, state3);
        return state3;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }
  function refreshProfileIfStale(enabled) {
    if (!enabled) return;
    try {
      const state3 = readProfileState();
      const stale = !state3.profile || state3.status !== "ok" || Date.now() - state3.checkedAt > PROFILE_TTL;
      if (!stale) return;
      const last = Number(GM_getValue(LAST_ATTEMPT_KEY, 0)) || 0;
      if (Date.now() - last < RETRY_COOLDOWN) return;
      GM_setValue(LAST_ATTEMPT_KEY, Date.now());
      refreshProfile().catch(() => {
      });
    } catch (e) {
    }
  }

  // src/settings.ts
  var defaults = {
    enabled: true,
    canvas: true,
    webgl: true,
    audio: true,
    fonts: true,
    webrtc: true,
    diag: false,
    ipSpoof: true,
    languageSpoof: true,
    uaPreset: "native",
    blockThirdPartyCookies: false
  };
  var options = Object.keys(defaults);
  var booleanOptions = options.filter((key) => key !== "uaPreset");
  function readSettings() {
    const result = { ...defaults };
    for (const key of options) {
      if (key === "languageSpoof") {
        const value2 = GM_getValue("languageSpoof", void 0);
        if (typeof value2 === "boolean") {
          result.languageSpoof = value2;
        } else {
          result.languageSpoof = result.ipSpoof;
          try {
            GM_setValue("languageSpoof", result.languageSpoof);
          } catch (e) {
          }
        }
        continue;
      }
      const value = GM_getValue(key, defaults[key]);
      if (key === "uaPreset") result.uaPreset = normalizeUAPreset(value);
      else if (typeof value === "boolean") result[key] = value;
    }
    return result;
  }
  function saveOption(key, value) {
    GM_setValue(key, value);
  }

  // src/panel.ts
  var labels = {
    enabled: ["\u542F\u7528\u9632\u62A4", "\u5BF9\u6240\u6709\u5339\u914D\u7F51\u7AD9\u751F\u6548\u3002"],
    canvas: ["\u753B\u5E03\u6307\u7EB9", "\u4E3A\u6BCF\u4E2A\u753B\u5E03\u52A0\u5165\u8F7B\u5FAE\u5DEE\u5F02\uFF0C\u540C\u4E00\u753B\u5E03\u91CD\u590D\u8BFB\u53D6\u548C\u5BFC\u51FA\u7ED3\u679C\u4E00\u81F4\u3002"],
    webgl: ["\u663E\u5361\u6307\u7EB9", "\u8BA9 WebGL \u4E0E WebGPU \u663E\u793A\u540C\u4E00\u663E\u5361\u578B\u53F7\uFF0C\u4FDD\u7559\u5B9E\u9645\u6027\u80FD\u4E0E\u753B\u9762\u3002"],
    audio: ["\u97F3\u9891\u6307\u7EB9", "\u4E3A\u97F3\u9891\u8BFB\u53D6\u7ED3\u679C\u52A0\u5165\u8F7B\u5FAE\u5DEE\u5F02\uFF0C\u6B63\u5E38\u64AD\u653E\u4FDD\u6301\u539F\u6837\u3002"],
    fonts: ["\u5B57\u4F53\u5217\u8868", "\u6309 Windows\u3001macOS\u3001Linux \u7684\u9ED8\u8BA4\u5B57\u4F53\u5217\u8868\u8FD4\u56DE\u7ED3\u679C\u3002"],
    ipSpoof: ["\u65F6\u533A\u4E0E\u5B9A\u4F4D", "\u6839\u636E\u51FA\u53E3 IP \u5339\u914D\u65F6\u533A\u548C\u5B9A\u4F4D\uFF1B\u67E5\u8BE2\u5931\u8D25\u65F6\u7EE7\u7EED\u4F7F\u7528\u6700\u8FD1\u4E00\u6B21\u7ED3\u679C\u3002"],
    languageSpoof: ["\u8BED\u8A00\u4F2A\u88C5", "\u6839\u636E\u51FA\u53E3 IP \u5339\u914D\u9875\u9762\u8BED\u8A00\u4E0E\u8BED\u97F3\u5408\u6210\u97F3\u8272\uFF1B\u67E5\u8BE2\u5931\u8D25\u65F6\u7EE7\u7EED\u4F7F\u7528\u6700\u8FD1\u4E00\u6B21\u7ED3\u679C\u3002"],
    blockThirdPartyCookies: ["\u963B\u6B62\u7B2C\u4E09\u65B9 Cookie", "\u53EA\u5C4F\u853D\u7B2C\u4E09\u65B9\u5D4C\u5165\u5185\u5BB9\u7684\u9875\u9762 Cookie \u8BFB\u5199\uFF0C\u7F51\u7EDC\u8BF7\u6C42\u4E2D\u7684 Cookie \u4FDD\u6301\u539F\u6837\u3002"],
    webrtc: ["WebRTC \u9632\u62A4", "\u963B\u6B62\u7F51\u9875\u5EFA\u7ACB WebRTC \u8FDE\u63A5\uFF0C\u53EF\u80FD\u5F71\u54CD\u7F51\u9875\u901A\u8BDD\u3002"],
    diag: ["\u8BCA\u65AD\u7EDF\u8BA1", "\u8BB0\u5F55\u753B\u5E03\u76F8\u5173\u63A5\u53E3\u7684\u8C03\u7528\u6B21\u6570\u548C\u4FDD\u62A4\u72B6\u6001\uFF0C\u4E0D\u4FDD\u5B58\u7ED8\u5236\u5185\u5BB9\u6216\u56FE\u50CF\u3002"]
  };
  var css = `
:host { all: initial; }
dialog { color-scheme: dark; width: min(430px, 92vw); max-height: 88vh; overflow: auto;
  box-sizing: border-box; background: #11151b; color: #e6edf6; padding: 18px; border: 1px solid #35404f;
  border-radius: 14px; font: 14px/1.5 system-ui, sans-serif; }
dialog::backdrop { background: #05091288; }
header, footer, .section-head { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
h1 { font-size: 19px; margin: 0; }
section, pre { background: #1a2029; padding: 4px 12px; border-radius: 9px; }
label { display: flex; gap: 10px; padding: 8px 0; cursor: pointer; }
label + label { border-top: 1px solid #2a3340; }
input { margin: 3px 0 0; align-self: flex-start; accent-color: #5ee0b5; }
input:disabled + span { opacity: .55; }
small, p, pre { display: block; color: #b0bfce; font-size: 12px; }
pre { padding: 10px; white-space: pre-wrap; font-size: 11px; }
p[role=status] { color: #83e5ca; }
button { border-radius: 7px; border: 1px solid #35404f; padding: 7px 12px; color: inherit;
  background: #222b36; cursor: pointer; font: inherit; font-size: 12px; }
button:hover, :focus-visible { outline: 2px solid #5ee0b5; }
footer button:last-child { background: #1f6a58; border-color: #5ee0b5; }
.profile-card, .select-card { margin: 10px 0; }
.section-head button { padding: 5px 9px; font-size: 11px; }
select { width: 100%; box-sizing: border-box; padding: 7px 8px; border-radius: 7px; border: 1px solid #35404f;
  background: #222b36; color: inherit; font: inherit; font-size: 12px; }
.wrap { word-break: break-all; }
`;
  function diagnostics(snap) {
    const lines = [`${snap.siteId} \xB7 ${snap.frames} \u5E27`, "\u8C03\u7528 / \u5DF2\u4FDD\u62A4 / \u672A\u4FDD\u62A4 / \u666E\u901A\u753B\u5E03 / \u79BB\u5C4F\u753B\u5E03"];
    for (const [name, c] of Object.entries(snap.apis)) {
      lines.push(`${name}  ${c.calls} / ${c.protected} / ${c.unprotected} / ${c.canvas} / ${c.offscreen}`);
    }
    return lines.join("\n");
  }
  function profileText(state3) {
    const profile = state3.profile;
    if (!profile) {
      const error = state3.error ? "\uFF1A" + state3.error : "";
      return [state3.status === "error" ? "\u51FA\u53E3 IP \u67E5\u8BE2\u5931\u8D25" + error + "\uFF1B\u6682\u672A\u5E94\u7528\u4F2A\u88C5\u3002" : "\u5C1A\u672A\u68C0\u6D4B\u51FA\u53E3 IP\u3002\u70B9\u51FB\u201C\u5237\u65B0\u51FA\u53E3 IP\u201D\u83B7\u53D6\u3002", ""];
    }
    let countryName = profile.country;
    try {
      const names = new Intl.DisplayNames(["zh-CN"], { type: "region" });
      countryName = names.of(profile.country) || profile.country;
    } catch (e) {
    }
    const updated = profile.updatedAt ? new Date(profile.updatedAt).toLocaleString("zh-CN") : "\u672A\u77E5";
    const prefix = state3.status === "stale" ? "\uFF08\u5DF2\u8FC7\u671F\uFF0C\u7EE7\u7EED\u4F7F\u7528\uFF09" : "";
    return [
      prefix + profile.ip + " \xB7 " + countryName + "\uFF08" + profile.country + "\uFF09 \xB7 \u65F6\u533A " + profile.timeZone + " \xB7 \u8BED\u8A00 " + profile.languages.join(", ") + (state3.error ? " \xB7 " + state3.error : ""),
      "\u53C2\u8003\u4F4D\u7F6E " + Number(profile.latitude).toFixed(4) + ", " + Number(profile.longitude).toFixed(4) + " \xB7 \u7CBE\u5EA6\u7EA6 " + profile.accuracy + " \u7C73 \xB7 \u66F4\u65B0\u4E8E " + updated
    ];
  }
  function registerPanel(active2, id, warning2, rtc2, enableRTC2, refreshProfile2, nativeUA2) {
    let refresh;
    let current;
    GM_registerMenuCommand("FP Guard \u8BBE\u7F6E", () => {
      if (current?.isConnected && current.open) return;
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
      const dialog = document.createElement("dialog");
      dialog.setAttribute("aria-label", "FP Guard \u8BBE\u7F6E");
      root.append(dialog);
      current = dialog;
      dialog.onclose = () => {
        if (current === dialog) refresh = void 0;
        host.remove();
      };
      function add(parent, tag, text = "") {
        const node = document.createElement(tag);
        node.textContent = text;
        parent.append(node);
        return node;
      }
      const header = add(dialog, "header");
      add(header, "h1", "FP Guard");
      add(header, "button", "\u5173\u95ED").onclick = (event) => {
        if (event.isTrusted) dialog.close();
      };
      const status = add(dialog, "p");
      status.className = "wrap";
      const profileCard = add(dialog, "section");
      profileCard.className = "profile-card";
      const profileHead = add(profileCard, "div", "");
      profileHead.className = "section-head";
      add(profileHead, "strong", "\u51FA\u53E3 IP \u4E0E\u5730\u533A");
      const refreshButton = add(profileHead, "button", "\u5237\u65B0\u51FA\u53E3 IP");
      const profileStatus = add(profileCard, "p");
      profileStatus.id = "profile-status";
      profileStatus.className = "wrap";
      const profileDetail = add(profileCard, "p");
      profileDetail.className = "wrap";
      const group = add(dialog, "section");
      const inputs = {};
      for (const key of booleanOptions) {
        const label = add(group, "label");
        const input = inputs[key] = add(label, "input");
        input.type = "checkbox";
        input.id = key;
        input.setAttribute("aria-label", labels[key][0]);
        add(add(label, "span", labels[key][0]), "small", labels[key][1]);
        input.onchange = (event) => {
          if (!event.isTrusted) return;
          try {
            saveOption(key, input.checked);
            enableRTC2(readSettings());
            update();
          } catch {
            input.checked = !input.checked;
            hint.textContent = "\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u3002";
          }
        };
      }
      const selectCard = add(dialog, "section");
      selectCard.className = "select-card";
      const selectLabel = add(selectCard, "label", "\u6D4F\u89C8\u5668\u6807\u8BC6");
      selectLabel.htmlFor = "uaPreset";
      const uaSelect = add(selectCard, "select");
      uaSelect.id = "uaPreset";
      uaSelect.setAttribute("aria-label", "\u6D4F\u89C8\u5668\u6807\u8BC6");
      for (const preset of UA_PRESETS) {
        const option = add(uaSelect, "option", preset.label);
        option.value = preset.id;
      }
      const uaPreview = add(selectCard, "p");
      uaPreview.className = "wrap";
      uaSelect.onchange = (event) => {
        if (!event.isTrusted) return;
        try {
          saveOption("uaPreset", normalizeUAPreset(uaSelect.value));
          update();
        } catch {
          hint.textContent = "\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u3002";
        }
      };
      if (active2.enabled && active2.diag && !active2.canvas) {
        add(dialog, "p", "\u753B\u5E03\u9632\u62A4\u5DF2\u5173\u95ED\uFF0C\u8BCA\u65AD\u6682\u505C\u3002");
      } else if (active2.enabled && active2.diag) {
        let text = "\u5F53\u524D\u9875\u6682\u65E0\u8BCA\u65AD\u6570\u636E\u3002";
        try {
          const snap = unsafeWindow.__FP_DIAG__;
          if (snap) text = diagnostics(snap);
        } catch {
          text = "\u5F53\u524D\u9875\u8BCA\u65AD\u6570\u636E\u4E0D\u53EF\u7528\u3002";
        }
        const diagPre = add(dialog, "pre", text);
        diagPre.id = "diagnostics";
      }
      add(dialog, "p", "\u9632\u62A4\u5BC6\u94A5\u6BCF 24 \u5C0F\u65F6\u81EA\u52A8\u66F4\u6362\uFF0C\u66F4\u6362\u540E\u9700\u5237\u65B0\u5DF2\u6253\u5F00\u7684\u9875\u9762\u3002");
      add(dialog, "p", "\u6CB9\u7334\u7248\u53EA\u80FD\u5C4F\u853D\u9875\u9762\u811A\u672C\u8BFB\u5199 Cookie\uFF0C\u7F51\u7EDC\u8BF7\u6C42\u4E2D\u7684 Cookie \u4ECD\u7531\u6D4F\u89C8\u5668\u5904\u7406\u3002");
      const hint = add(dialog, "p");
      hint.setAttribute("role", "status");
      const footer = add(dialog, "footer");
      add(footer, "button", "\u66F4\u6362\u5BC6\u94A5").onclick = (event) => {
        if (!event.isTrusted) return;
        try {
          rotateRoot();
          update();
          hint.textContent = "\u5BC6\u94A5\u5DF2\u66F4\u6362\uFF0C\u5237\u65B0\u9875\u9762\u540E\u751F\u6548\u3002";
        } catch {
          hint.textContent = "\u5BC6\u94A5\u66F4\u6362\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u3002";
        }
      };
      refreshButton.onclick = (event) => {
        if (!event.isTrusted) return;
        refreshButton.disabled = true;
        refreshProfile2().then((state3) => {
          refreshButton.disabled = false;
          update();
          if (state3.status === "ok") {
            hint.textContent = "\u51FA\u53E3 IP \u5DF2\u5237\u65B0\uFF0C\u5237\u65B0\u9875\u9762\u540E\u751F\u6548\u3002";
          } else {
            const reason = state3.error ? "\uFF1A" + state3.error + "\uFF1B" : "\u3002";
            hint.textContent = state3.status === "stale" ? "\u51FA\u53E3 IP \u5237\u65B0\u5931\u8D25" + reason + "\u7EE7\u7EED\u4F7F\u7528\u4E0A\u4E00\u4EFD\u914D\u7F6E\u3002" : state3.status === "error" ? "\u51FA\u53E3 IP \u5237\u65B0\u5931\u8D25" + reason + "\u6682\u672A\u5E94\u7528\u4F2A\u88C5\u3002" : "\u51FA\u53E3 IP \u73AF\u5883\u5DF2\u5173\u95ED\u3002";
          }
        }).catch((error) => {
          refreshButton.disabled = false;
          hint.textContent = "\u51FA\u53E3 IP \u5237\u65B0\u5931\u8D25\uFF1A" + String(error && error.message || error);
        });
      };
      add(footer, "button", "\u5E94\u7528\u5E76\u5237\u65B0\u5F53\u524D\u9875").onclick = (event) => {
        if (event.isTrusted) location.reload();
      };
      function update() {
        const saved = readSettings();
        for (const key of booleanOptions) {
          inputs[key].checked = saved[key];
          inputs[key].disabled = key !== "enabled" && !saved.enabled;
        }
        uaSelect.value = saved.uaPreset;
        uaSelect.disabled = !saved.enabled;
        if (!saved.enabled) {
          uaPreview.textContent = "\u6D4F\u89C8\u5668\u6807\u8BC6\uFF1A\u5DF2\u505C\u7528\u3002";
        } else if (saved.uaPreset === "native") {
          uaPreview.textContent = "\u5F53\u524D\uFF1A" + nativeUA2;
        } else {
          const built = buildUAPreset(saved.uaPreset, nativeUA2);
          uaPreview.textContent = built ? "\u5237\u65B0\u540E\uFF1A" + built.userAgent : "\u5F53\u524D\u6D4F\u89C8\u5668\u7248\u672C\u4E0D\u652F\u6301\u6B64\u9884\u8BBE\u3002";
        }
        const state3 = readProfileState();
        if (!saved.ipSpoof && !saved.languageSpoof) {
          profileStatus.textContent = "\u51FA\u53E3 IP \u73AF\u5883\u5DF2\u5173\u95ED\u3002";
          profileDetail.textContent = "";
        } else {
          const [main, detail] = profileText(state3);
          profileStatus.textContent = main;
          profileDetail.textContent = detail;
        }
        const rtcState = rtc2() ? "\u5DF2\u62E6\u622A" : "\u672A\u62E6\u622A";
        status.textContent = `\u5F53\u524D\u9875\uFF1A${active2.enabled ? "\u5DF2\u542F\u7528" : "\u5DF2\u5173\u95ED"} \xB7 WebRTC ${rtcState}` + (id ? ` \xB7 \u4F1A\u8BDD ${id}` : "") + (warning2 ? ` \xB7 ${warning2}` : "");
        const changed = options.some((key) => saved[key] !== active2[key]) || id && loadSession().id !== id || rtc2() && !(saved.enabled && saved.webrtc);
        hint.textContent = changed ? "\u5DF2\u4FDD\u5B58\uFF0C\u5237\u65B0\u9875\u9762\u540E\u751F\u6548\u3002" : "\u8BBE\u7F6E\u5DF2\u81EA\u52A8\u4FDD\u5B58\u3002";
      }
      refresh = () => {
        try {
          update();
        } catch {
          hint.textContent = "\u8BBE\u7F6E\u8BFB\u53D6\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u3002";
        }
      };
      refresh();
      document.documentElement.append(host);
      dialog.showModal();
    });
    return () => refresh?.();
  }

  // src/webrtc-guard.ts
  var blockedConstructors = /* @__PURE__ */ new WeakSet();
  function installWebRTC(G) {
    const Native = G.RTCPeerConnection || G.webkitRTCPeerConnection;
    if (typeof Native !== "function") return false;
    if (blockedConstructors.has(Native)) return true;
    const deny = () => {
      const Err = typeof G.DOMException === "function" ? G.DOMException : Error;
      throw new Err("WebRTC is disabled by FP Guard", "NotAllowedError");
    };
    let target;
    try {
      target = Function.prototype.bind.call(Native, null);
    } catch (e) {
      target = function RTCPeerConnection() {
      };
    }
    const statics = /* @__PURE__ */ Object.create(null);
    statics.generateCertificate = deny;
    statics.startDiagnosticLogging = deny;
    statics.stopDiagnosticLogging = deny;
    statics.cancelDiagnosticLogging = deny;
    let Blocked;
    try {
      Blocked = new Proxy(target, {
        construct: deny,
        apply: deny,
        get(t, prop, receiver) {
          if (prop === "name") return "RTCPeerConnection";
          const fn = statics[prop];
          if (fn) return fn;
          return Reflect.get(t, prop, receiver);
        }
      });
      if (Blocked.prototype && Blocked.prototype.constructor === Native) {
        Blocked = function RTCPeerConnection() {
          deny();
        };
      }
    } catch (e) {
      Blocked = function RTCPeerConnection() {
        deny();
      };
    }
    blockedConstructors.add(Blocked);
    const desc = {
      value: Blocked,
      writable: true,
      enumerable: false,
      configurable: true
    };
    const patch = (obj, name) => {
      try {
        if (obj && Object.prototype.hasOwnProperty.call(obj, name)) {
          Object.defineProperty(obj, name, desc);
        }
      } catch (e) {
      }
    };
    patch(G, "RTCPeerConnection");
    patch(G, "webkitRTCPeerConnection");
    patch(G, "mozRTCPeerConnection");
    try {
      if (G.Window && Object.prototype.hasOwnProperty.call(G.Window.prototype, "RTCPeerConnection")) {
        Object.defineProperty(G.Window.prototype, "RTCPeerConnection", desc);
      }
    } catch (e) {
    }
    return (G.RTCPeerConnection || G.webkitRTCPeerConnection) === Blocked;
  }

  // src/main.ts
  var page = unsafeWindow;
  var nativeUA = String(page.navigator && page.navigator.userAgent || "");
  var active;
  try {
    active = readSettings();
  } catch {
    if (page.top === page) {
      GM_registerMenuCommand("FP Guard \u8BBE\u7F6E", () => {
        alert("\u8BBE\u7F6E\u8BFB\u53D6\u5931\u8D25\uFF0C\u5F53\u524D\u9875\u672A\u542F\u7528\u9632\u62A4\u3002\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u540E\u5237\u65B0\u3002");
      });
    }
  }
  var rtc = false;
  var watching = false;
  var protectFrame;
  var sessionId = "";
  var warning = "";
  function ensureFrameListener() {
    if (watching) return;
    watching = true;
    watchFrames(page, (frame) => {
      if (rtc) installWebRTC(frame);
      protectFrame?.(frame);
    });
  }
  function enableRTC(settings) {
    if (!settings.enabled || !settings.webrtc || rtc) return;
    rtc = installWebRTC(page);
    if (rtc) ensureFrameListener();
  }
  function needsRuntime(settings) {
    return settings.canvas || settings.audio || settings.webgl || settings.fonts || settings.ipSpoof || settings.languageSpoof || settings.blockThirdPartyCookies || settings.uaPreset !== "native";
  }
  if (active) enableRTC(active);
  if (active?.enabled && needsRuntime(active)) {
    try {
      const session = loadSession();
      sessionId = session.id;
      const profileState = readProfileState();
      protectFrame = install7(page, active, session.key, profileState.profile);
      ensureFrameListener();
    } catch {
      warning = "\u9632\u62A4\u521D\u59CB\u5316\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6CB9\u7334\u5B58\u50A8\u6743\u9650\u3002";
    }
  }
  if (page.top === page && active?.enabled && (active.ipSpoof || active.languageSpoof)) {
    refreshProfileIfStale(true);
  }
  if (active) {
    let refresh;
    try {
      for (const key of [...options, "root", "profileState"]) {
        GM_addValueChangeListener(key, (_name, _old, _next, remote) => {
          if (!remote) return;
          try {
            if (key === "enabled" || key === "webrtc") enableRTC(readSettings());
            refresh?.();
          } catch {
          }
        });
      }
    } catch {
      warning += "\u8DE8\u6807\u7B7E\u9875\u540C\u6B65\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u540E\u5E94\u7528\u8BBE\u7F6E\u3002";
    }
    if (page.top === page) {
      refresh = registerPanel(
        active,
        sessionId,
        warning,
        () => rtc,
        enableRTC,
        refreshProfile,
        nativeUA
      );
    }
  }
})();
