// FP Guard canvas protection.
//
// MAIN world, document_start. Protects 2D canvas readback and export only:
// CanvasRenderingContext2D / OffscreenCanvasRenderingContext2D getImageData,
// HTMLCanvasElement toDataURL / toBlob and OffscreenCanvas convertToBlob.
// WebGL rendering and readPixels stay native.
//
// Each canvas derives a key from the site seed and a random nonce. Reads and
// lossless exports reuse that key for the lifetime of the source canvas.
// Opaque 8-bit pixels receive sparse +/-1 on RGB. Semi-transparent pixels use
// representable premultiplied values. Alpha remains unchanged.

import { hmacSha256 } from './crypto';
import type { PatchOptions } from './types';

const DOMAIN_NOISE = 0x434e5653; // "CNVS"
const DOMAIN_MASK = 0x4d41534b; // "MASK"

type DataKind = 'u8' | 'f16' | 'f32' | 'u16' | null;

interface CanvasKey {
  words: Uint32Array;
  phase: number;
}

interface ExportPlan {
  copy: any;
}

type PrepareExport = (canvas: object, offscreen: boolean) => ExportPlan | null;

interface CopyCanvas {
  canvas: any;
  ctx: any;
}

const installedRealms = new WeakSet<object>();
let internalReads = 0;

export function installCanvasProtection(options: PatchOptions): void {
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
  const fallback = deriveKey(options);
  const keys = new WeakMap<object, CanvasKey>();
  let randomBytes: ((buffer: Uint8Array) => Uint8Array) | undefined;
  try { randomBytes = G.crypto.getRandomValues.bind(G.crypto); } catch (e) {}

  function keyFor(canvas: object): CanvasKey {
    const cached = keys.get(canvas);
    if (cached) return cached;
    let key = fallback;
    if (randomBytes) {
      try {
        const nonce = randomBytes(new Uint8Array(16));
        key = deriveKey({ ...options, seed: hmacSha256(options.seed, nonce) });
      } catch (e) {
        // Cache the site key even if the random source fails temporarily.
      }
    }
    keys.set(canvas, key);
    return key;
  }

  const diag = (options && options.diag) || null;
  const contexts = new WeakMap<object, any>();
  const kindOf = (value: any): 'canvas' | 'offscreen' => {
    try {
      return G.OffscreenCanvas && value instanceof G.OffscreenCanvas
        ? 'offscreen' : 'canvas';
    } catch (e) {
      return 'canvas';
    }
  };
  const count = (api: string, context: any, wasProtected: boolean): void => {
    if (!diag) return;
    try { diag.record(api as any, kindOf(context), wasProtected); } catch (e) {}
  };

  const recordContext = (proto: any): void => {
    if (!proto || typeof proto.getContext !== 'function') return;
    const orig = proto.getContext;
    proto.getContext = new Proxy(orig, {
      apply(t, th, a) {
        const ctx = Reflect.apply(t, th, a);
        try {
          if (ctx && String(a[0]).toLowerCase() === '2d') contexts.set(th, ctx);
        } catch (e) {}
        return ctx;
      }
    });
  };

  try { recordContext(G.HTMLCanvasElement && G.HTMLCanvasElement.prototype); } catch (e) {}
  try { recordContext(G.OffscreenCanvas && G.OffscreenCanvas.prototype); } catch (e) {}

  patchGetImageData(G.CanvasRenderingContext2D, keyFor, count);
  patchGetImageData(G.OffscreenCanvasRenderingContext2D, keyFor, count);

  const prepare: PrepareExport = (canvas, offscreen) => {
    const ctx = contexts.get(canvas);
    if (!ctx) return null;
    return prepareExport(canvas, ctx, offscreen, G, (copy) => {
      // The temporary canvas represents the source, even on export-first reads.
      keys.set(copy, keyFor(canvas));
    });
  };

  const htmlToBlob =
    G.HTMLCanvasElement && typeof G.HTMLCanvasElement.prototype.toBlob === 'function'
      ? G.HTMLCanvasElement.prototype.toBlob
      : null;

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

// ---------------------------------------------------------------------------
// Key derivation and deterministic per-coordinate noise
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

function deriveKey(options: PatchOptions): CanvasKey {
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

  return { words, phase: mix32(words[0] ^ words[3] ^ words[5] ^ words[7]) & 63 };
}

function hashAt(key: CanvasKey, x: number, y: number, c: number, domain: number): number {
  const w = key.words;
  let h = (domain ^ w[0]) >>> 0;
  h = Math.imul(h ^ (x | 0), 0x9e3779b1);
  h = Math.imul(h ^ (y | 0), 0x85ebca77);
  h = Math.imul(h ^ (c | 0), 0xc2b2ae3d);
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

// ---------------------------------------------------------------------------
// getImageData
// ---------------------------------------------------------------------------

function patchGetImageData(Ctx: any, keyFor: (canvas: object) => CanvasKey, count: any): void {
  try {
    const proto = Ctx && Ctx.prototype;
    if (!proto || typeof proto.getImageData !== 'function') return;
    const orig = proto.getImageData;

    proto.getImageData = new Proxy(orig, {
      apply(t, th, a) {
        const internal = internalReads > 0;
        let img: any;
        try {
          img = Reflect.apply(t, th, a);
        } catch (e) {
          if (!internal) count('getImageData', th && th.canvas, false);
          throw e;
        }
        let wasProtected = false;
        try {
          const canvas: any = th && th.canvas;
          const cw = canvas && typeof canvas.width === 'number' ? canvas.width | 0 : 0;
          const ch = canvas && typeof canvas.height === 'number' ? canvas.height | 0 : 0;
          const rw = toInt(a[2]) || (img && img.width | 0) || 0;
          const rh = toInt(a[3]) || (img && img.height | 0) || 0;
          wasProtected = noiseImage(
            img,
            toInt(a[0]),
            toInt(a[1]),
            rw,
            rh,
            cw || rw,
            ch || rh,
            keyFor(canvas)
          );
        } catch (e) {}
        if (!internal) count('getImageData', th && th.canvas, wasProtected);
        return img;
      }
    });
  } catch (e) {}
}

function toInt(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n | 0 : 0;
}

function dataKind(d: any): DataKind {
  if (!d) return null;
  try {
    const tag = Object.prototype.toString.call(d);
    if (tag === '[object Float16Array]') return 'f16';
    if (tag === '[object Uint8ClampedArray]' || tag === '[object Uint8Array]') return 'u8';
    if (tag === '[object Float32Array]') return 'f32';
    if (tag === '[object Uint16Array]') return 'u16';
  } catch (e) {}
  return null;
}

function noiseImage(
  img: any,
  sx: number,
  sy: number,
  rw: number,
  rh: number,
  canvasWidth: number,
  canvasHeight: number,
  key: CanvasKey
): boolean {
  const d = img && img.data;
  if (!d || typeof d.length !== 'number' || rw <= 0 || rh <= 0) return false;
  const kind = dataKind(d);
  if (!kind) return false;

  const total = Math.min(d.length >> 2, rw * rh);
  if (total <= 0) return false;

  const cw = canvasWidth > 0 ? canvasWidth : rw;
  const ch = canvasHeight > 0 ? canvasHeight : rh;
  const canvasTotal = cw > 0 && ch > 0 ? cw * ch : total;

  const apply = (px: number, ax: number, ay: number): void => {
    noisePixel(d, kind, px, ax, ay, key);
  };

  // Canvases smaller than one stride still need a touched pixel. The target
  // is an absolute index, so a full read and a region read agree on tiny
  // canvases.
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

  // Narrow/scattered reads can miss every stride position. Touch one pixel in
  // the read so a 1x1 probe is never a clean native value. Full-canvas reads
  // and export paths keep the absolute-stride pattern.
  if (!touched) {
    const px = key.phase % total;
    const x = px % rw;
    const y = (px / rw) | 0;
    apply(px, sx + x, sy + y);
    touched = true;
  }
  return touched;
}

function noisePixel(
  d: any,
  kind: DataKind,
  px: number,
  ax: number,
  ay: number,
  key: CanvasKey
): void {
  const base = px << 2;
  if (base < 0 || base + 3 >= d.length) return;

  if (kind === 'u8') {
    const alpha = d[base + 3];
    if (!(alpha > 0)) return; // RGB under fully transparent pixels is not preserved by encoders.
    // At RGB endpoints the only valid step is inward. Vary which channels
    // move so solid black and white images are not limited to 64 phases.
    if (alpha === 255 && (d[base] === 0 || d[base] === 255) &&
        (d[base + 1] === 0 || d[base + 1] === 255) &&
        (d[base + 2] === 0 || d[base + 2] === 255)) {
      const mask = 1 + hashAt(key, ax, ay, 0, DOMAIN_MASK) % 7;
      for (let c = 0; c < 3; c++) {
        if (mask & (1 << c)) d[base + c] = d[base + c] === 0 ? 1 : 254;
      }
      return;
    }
    for (let c = 0; c < 3; c++) {
      const i = base + c;
      const v = d[i];
      if (!Number.isFinite(v)) continue;
      const h = hashAt(key, ax, ay, c, DOMAIN_NOISE);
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

  if (kind === 'f16') {
    const scale = 2e-3;
    for (let c = 0; c < 3; c++) {
      const i = base + c;
      const v = d[i];
      if (!Number.isFinite(v)) continue;
      const frac = hashAt(key, ax, ay, c, DOMAIN_NOISE) / 4294967296;
      let nv = v + (frac - 0.5) * scale;
      if (v >= 0 && v <= 1) {
        if (nv < 0) nv = 0;
        else if (nv > 1) nv = 1;
      }
      d[i] = nv;
      // A sub-ULP delta can round back to the native float16 value. One
      // float16 step (2^-10) stays under the 0.001 bound.
      if (d[i] === v) {
        let alt = v + (v < 0.5 ? 9.765625e-4 : -9.765625e-4);
        if (v >= 0 && v <= 1) {
          if (alt < 0) alt = 0;
          else if (alt > 1) alt = 1;
        }
        d[i] = alt;
      }
    }
    return;
  }

  if (kind === 'f32') {
    for (let c = 0; c < 3; c++) {
      const i = base + c;
      const v = d[i];
      if (!Number.isFinite(v)) continue;
      const frac = hashAt(key, ax, ay, c, DOMAIN_NOISE) / 4294967296;
      let nv = v + (frac - 0.5) * 2e-6;
      if (v >= 0 && v <= 1) {
        if (nv < 0) nv = 0;
        else if (nv > 1) nv = 1;
      }
      if (nv !== v) d[i] = nv;
    }
    return;
  }

  if (kind === 'u16') {
    for (let c = 0; c < 3; c++) {
      const i = base + c;
      const v = d[i];
      if (!Number.isFinite(v)) continue;
      const h = hashAt(key, ax, ay, c, DOMAIN_NOISE);
      let delta = (h & 1) === 0 ? -1 : 1;
      if (v <= 0) delta = 1;
      else if (v >= 65535) delta = -1;
      d[i] = v + delta;
    }
  }
}

// Semi-transparent canvas pixels live in a premultiplied backing store.
// Chrome rounds unpremultiplied bytes differently between canvas readback and
// PNG decoding for some alpha values (with alpha 102, byte 202 survives one
// path as 202 and the other as 203). Only move to a value whose premultiplied
// form is an exact byte (q * alpha divisible by 255); every path then returns
// q unchanged. Pixels without such a value within the noise radius stay
// native, which keeps getImageData and every export byte-identical.
function premultipliedStep(v: number, alpha: number, h: number): number {
  const dir = (h & 1) === 0 ? -1 : 1;
  for (let r = 1; r <= 8; r++) {
    const a = v + dir * r;
    if (a >= 0 && a <= 255 && (a * alpha) % 255 === 0) return a;
    const b = v - dir * r;
    if (b >= 0 && b <= 255 && (b * alpha) % 255 === 0) return b;
  }
  return v;
}

// ---------------------------------------------------------------------------
// Export: toDataURL / toBlob / convertToBlob
// ---------------------------------------------------------------------------

function patchToDataURL(Ctor: any, prepare: PrepareExport, count: any): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto || typeof proto.toDataURL !== 'function') return;
    const orig = proto.toDataURL;

    proto.toDataURL = new Proxy(orig, {
      apply(t, th, a) {
        let plan: any = null;
        try { plan = prepare(th, false); } catch (e) {}
        if (plan) {
          try {
            const out = Reflect.apply(t, plan.copy, a);
            count('toDataURL', th, true);
            return out;
          } catch (e) {}
        }
        count('toDataURL', th, false);
        return Reflect.apply(t, th, a);
      }
    });
  } catch (e) {}
}

function patchToBlob(Ctor: any, prepare: PrepareExport, count: any): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto || typeof proto.toBlob !== 'function') return;
    const orig = proto.toBlob;

    proto.toBlob = new Proxy(orig, {
      apply(t, th, a) {
        const cb = a[0];
        if (typeof cb !== 'function') {
          count('toBlob', th, false);
          return Reflect.apply(t, th, a);
        }
        let plan: any = null;
        try { plan = prepare(th, false); } catch (e) {}
        if (plan) {
          try {
            const out = Reflect.apply(t, plan.copy, a);
            count('toBlob', th, true);
            return out;
          } catch (e) {}
        }
        count('toBlob', th, false);
        return Reflect.apply(t, th, a);
      }
    });
  } catch (e) {}
}

function patchConvertToBlob(
  Ctor: any,
  prepare: PrepareExport,
  htmlToBlob: any,
  G: any,
  count: any
): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto || typeof proto.convertToBlob !== 'function') return;
    const orig = proto.convertToBlob;

    proto.convertToBlob = new Proxy(orig, {
      apply(t, th, a) {
        let plan: any = null;
        let offscreenCopy = false;
        try {
          const opts = a[0];
          if (opts == null || typeof opts === 'object') {
            offscreenCopy = typeof G.document === 'undefined';
            plan = prepare(th, offscreenCopy);
            if (plan) {
              if (!offscreenCopy) {
                if (htmlToBlob && isHtmlCanvas(plan.copy, G)) {
                  const out = convertWithHtmlBlob(plan.copy, opts, htmlToBlob, G);
                  count('convertToBlob', th, true);
                  return out;
                }
              } else {
                const out = Reflect.apply(t, plan.copy, a);
                count('convertToBlob', th, true);
                return out;
              }
            }
          }
        } catch (e) {}
        count('convertToBlob', th, false);
        return Reflect.apply(t, th, a);
      }
    });
  } catch (e) {}
}

function patchTransferToImageBitmap(Ctor: any, count: any): void {
  try {
    const proto = Ctor && Ctor.prototype;
    if (!proto || typeof proto.transferToImageBitmap !== 'function') return;
    const orig = proto.transferToImageBitmap;
    proto.transferToImageBitmap = new Proxy(orig, {
      apply(t, th, a) {
        count('transferToImageBitmap', th, false);
        return Reflect.apply(t, th, a);
      }
    });
  } catch (e) {}
}

function isHtmlCanvas(value: any, G: any): boolean {
  try {
    return typeof G.HTMLCanvasElement === 'function' && value instanceof G.HTMLCanvasElement;
  } catch (e) {
    return false;
  }
}

function convertWithHtmlBlob(canvas: any, opts: any, htmlToBlob: any, G: any): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const type = opts && opts.type != null ? String(opts.type) : 'image/png';
    const quality = opts ? opts.quality : undefined;
    const done = (blob: Blob | null): void => {
      if (blob) {
        resolve(blob);
        return;
      }
      try {
        const Err: any = typeof G.DOMException === 'function' ? G.DOMException : G.Error;
        reject(new Err('The source image could not be encoded.', 'NotSupportedError'));
      } catch (e) {
        reject(new Error('The source image could not be encoded.'));
      }
    };
    try {
      if (quality === undefined) Reflect.apply(htmlToBlob, canvas, [done, type]);
      else Reflect.apply(htmlToBlob, canvas, [done, type, quality]);
    } catch (e) {
      reject(e);
    }
  });
}

function prepareExport(
  canvas: any,
  ctx: any,
  offscreenCopy: boolean,
  G: any,
  bindSource: (copy: object) => void
): ExportPlan | null {
  const w = canvas.width | 0;
  const h = canvas.height | 0;
  if (w <= 0 || h <= 0) return null;

  let attrs: any = null;
  try {
    attrs = typeof ctx.getContextAttributes === 'function' ? ctx.getContextAttributes() : null;
  } catch (e) {}

  const copy = makeCopy(canvas, attrs, offscreenCopy, G);
  if (!copy) return null;
  bindSource(copy.canvas);
  if (!paintNoisedCopy(copy.ctx, canvas, w, h, attrs)) return null;
  return { copy: copy.canvas };
}

// Draw the page canvas into the scratch canvas before reading it. Chrome warns
// after the second getImageData on an accelerated canvas; reading the page
// canvas here would be that second read whenever the page had already read its
// own pixels. The scratch canvas is marked willReadFrequently and exports still
// contain exactly one noise layer.
function paintNoisedCopy(
  copyCtx: any,
  source: any,
  w: number,
  h: number,
  attrs: any
): boolean {
  internalReads++;
  try {
    try { copyCtx.drawImage(source, 0, 0); } catch (e) { return false; }

    let img: any = null;
    if (attrs && attrs.colorSpace && attrs.colorSpace !== 'srgb') {
      try {
        img = copyCtx.getImageData(0, 0, w, h, { colorSpace: attrs.colorSpace });
      } catch (e) {}
    }
    if (!img) {
      try { img = copyCtx.getImageData(0, 0, w, h); } catch (e) { return false; }
    }
    try {
      copyCtx.putImageData(img, 0, 0);
      return true;
    } catch (e) {}

    // Float16 ImageData cannot always be written back to the scratch canvas.
    // Read the same pixels as 8-bit sRGB and apply noise once there.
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

function makeCopy(source: any, attrs: any, offscreenCopy: boolean, G: any): CopyCanvas | null {
  const w = source.width | 0;
  const h = source.height | 0;
  if (w <= 0 || h <= 0) return null;

  let copy: any = null;
  try {
    if (
      offscreenCopy &&
      typeof G.OffscreenCanvas === 'function'
    ) {
      copy = new G.OffscreenCanvas(w, h);
    } else if (typeof G.document !== 'undefined' && typeof G.document.createElement === 'function') {
      copy = G.document.createElement('canvas');
      copy.width = w;
      copy.height = h;
    } else if (typeof G.OffscreenCanvas === 'function') {
      copy = new G.OffscreenCanvas(w, h);
    }
  } catch (e) {
    return null;
  }
  if (!copy) return null;

  const opts: any = {
    alpha: !attrs || attrs.alpha !== false,
    willReadFrequently: true
  };
  if (attrs && typeof attrs.colorSpace === 'string' && attrs.colorSpace !== 'srgb') {
    opts.colorSpace = attrs.colorSpace;
  }

  let ctx: any = null;
  try { ctx = copy.getContext('2d', opts); } catch (e) {}
  if (!ctx) {
    try { ctx = copy.getContext('2d'); } catch (e) {}
  }
  if (!ctx) return null;
  return { canvas: copy, ctx };
}
