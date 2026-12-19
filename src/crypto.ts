// Synchronous, dependency-free cryptographic primitives for the MAIN-world
// inject bundle.
//
// WebCrypto digest/HMAC are async and therefore unusable: every patch must be
// installed synchronously at document_start. These implementations follow
// FIPS 180-4 (SHA-256), RFC 2104 (HMAC) and RFC 5869 (HKDF).

const SHA256_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const SHA256_LEN = 32;
const HMAC_BLOCK = 64;

// Capture the native encoder while the document is still pristine. TextEncoder
// is synchronous and standard; the manual fallback only covers contexts where
// it is missing.
const NativeTextEncoderCtor: typeof TextEncoder | null =
  typeof TextEncoder === 'function' ? TextEncoder : null;
const nativeTextEncoder = NativeTextEncoderCtor ? new NativeTextEncoderCtor() : null;

function encodeUtf8Fallback(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return Uint8Array.from(out);
}

function toBytes(value: Uint8Array | string): Uint8Array {
  if (typeof value === 'string') {
    return nativeTextEncoder ? nativeTextEncoder.encode(value) : encodeUtf8Fallback(value);
  }
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value as unknown as ArrayBufferLike);
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** SHA-256 of the given bytes. Returns a 32-byte digest. */
export function sha256(data: Uint8Array): Uint8Array {
  const input = toBytes(data);
  const len = input.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[len] = 0x80;

  // Message length in bits, big-endian, as a 64-bit value.
  const bitsHi = Math.floor(len / 0x20000000);
  const bitsLo = (len << 3) >>> 0;
  padded[paddedLen - 8] = (bitsHi >>> 24) & 0xff;
  padded[paddedLen - 7] = (bitsHi >>> 16) & 0xff;
  padded[paddedLen - 6] = (bitsHi >>> 8) & 0xff;
  padded[paddedLen - 5] = bitsHi & 0xff;
  padded[paddedLen - 4] = (bitsLo >>> 24) & 0xff;
  padded[paddedLen - 3] = (bitsLo >>> 16) & 0xff;
  padded[paddedLen - 2] = (bitsLo >>> 8) & 0xff;
  padded[paddedLen - 1] = bitsLo & 0xff;

  const H = new Uint32Array(SHA256_IV);
  const W = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      const p = off + i * 4;
      W[i] = (
        (padded[p] << 24) |
        (padded[p + 1] << 16) |
        (padded[p + 2] << 8) |
        padded[p + 3]
      ) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15];
      const w2 = W[i - 2];
      const s0 = (rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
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
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  const out = new Uint8Array(SHA256_LEN);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (H[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (H[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (H[i] >>> 8) & 0xff;
    out[i * 4 + 3] = H[i] & 0xff;
  }
  return out;
}

/** HMAC-SHA-256. `data` strings are encoded as UTF-8. */
export function hmacSha256(key: Uint8Array, data: Uint8Array | string): Uint8Array {
  let k = toBytes(key);
  if (k.length > HMAC_BLOCK) k = sha256(k);

  const ipad = new Uint8Array(HMAC_BLOCK);
  const opad = new Uint8Array(HMAC_BLOCK);
  ipad.fill(0x36);
  opad.fill(0x5c);
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i];
    opad[i] ^= k[i];
  }

  const inner = sha256(concatBytes(ipad, toBytes(data)));
  return sha256(concatBytes(opad, inner));
}

/**
 * HKDF-SHA-256 (RFC 5869). Defaults to a 32-byte output and a 32-byte PRK.
 * String salt/info values are encoded as UTF-8.
 */
export function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array | string,
  info: Uint8Array | string,
  length: number = SHA256_LEN
): Uint8Array {
  if (!Number.isFinite(length) || length < 0) {
    throw new RangeError('HKDF length must be a non-negative finite number');
  }
  const outLen = Math.floor(length);
  const maxLen = 255 * SHA256_LEN;
  if (outLen > maxLen) {
    throw new RangeError('HKDF length exceeds 255 * HashLen');
  }

  const ikmBytes = toBytes(ikm);
  const saltBytes = salt == null ? new Uint8Array(0) : toBytes(salt);
  const infoBytes = info == null ? new Uint8Array(0) : toBytes(info);

  // RFC 5869: if salt is not provided, use HashLen zero bytes. An empty salt
  // produces the same HMAC key after zero padding, so no special case is
  // needed beyond passing the bytes through.
  const prk = hmacSha256(saltBytes, ikmBytes);
  const out = new Uint8Array(outLen);
  let previous: Uint8Array = new Uint8Array(0);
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

/**
 * Decode a hex string. An optional 0x prefix and whitespace are accepted.
 * Throws on an odd digit count or a non-hex character.
 */
export function hexToBytes(hex: string): Uint8Array {
  let clean = hex;
  if (clean.startsWith('0x') || clean.startsWith('0X')) clean = clean.slice(2);
  clean = clean.replace(/\s+/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string: odd number of digits');
  }

  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = hexNibble(clean.charCodeAt(i * 2));
    const lo = hexNibble(clean.charCodeAt(i * 2 + 1));
    if (hi < 0 || lo < 0) {
      throw new Error('Invalid hex string');
    }
    out[i] = (hi << 4) | lo;
  }
  return out;
}

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

/** Lowercase hex encoding, two digits per byte. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

/** Concatenate byte arrays into a new Uint8Array. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    total += part instanceof Uint8Array ? part.length : new Uint8Array(part as unknown as ArrayBufferLike).length;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const bytes = part instanceof Uint8Array
      ? part
      : new Uint8Array(part as unknown as ArrayBufferLike);
    out.set(bytes, offset);
    offset += bytes.length;
  }
  return out;
}

/**
 * Read a big-endian unsigned 32-bit integer. Returns 0 when fewer than four
 * bytes are available at `offset`.
 */
export function readUint32BE(bytes: Uint8Array, offset: number = 0): number {
  const start = Math.trunc(offset);
  if (!(start >= 0) || start + 4 > bytes.length) return 0;
  return (
    (bytes[start] << 24) |
    (bytes[start + 1] << 16) |
    (bytes[start + 2] << 8) |
    bytes[start + 3]
  ) >>> 0;
}
