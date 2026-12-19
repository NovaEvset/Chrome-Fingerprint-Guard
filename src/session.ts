// Browser-session key and per-site key derivation.
//
// The session key is fixed for one browser session and is injected before the
// MAIN-world bundle: background.ts registers 16 static boot files that set
// globalThis.__FP_SESSION__.p0..p15 to 16-bit values. Assemble them
// big-endian into 32 bytes. When the boot files are unavailable, fall back to
// a fixed SHA-256 value so all frames of a page still agree; no Math.random is
// involved in any path.

import { hexToBytes, hkdfSha256, hmacSha256, sha256 } from './crypto';
import type { Platform, SiteKeys } from './types';

const SESSION_FIELD_COUNT = 16;
const SESSION_KEY_LEN = 32;
const FALLBACK_SESSION_INPUT = 'fp-guard-fallback';
const SITE_HKDF_SALT = 'fpguard-site-v1';

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

/**
 * Read the 32-byte session key.
 *
 * `configuredHex` takes precedence when it decodes to exactly 32 bytes.
 * Otherwise the 16 boot fields are assembled big-endian; a missing or
 * malformed boot object yields the deterministic fallback key.
 */
export function readSessionKey(configuredHex?: string): Uint8Array {
  if (configuredHex) {
    try {
      const configured = hexToBytes(configuredHex);
      if (configured.length === SESSION_KEY_LEN) return configured;
    } catch (e) {}
  }

  try {
    const holder = (globalThis as unknown as { __FP_SESSION__?: Record<string, unknown> })
      .__FP_SESSION__;
    if (holder && typeof holder === 'object') {
      const key = new Uint8Array(SESSION_KEY_LEN);
      let valid = true;
      for (let i = 0; i < SESSION_FIELD_COUNT; i++) {
        const value = holder['p' + i];
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          valid = false;
          break;
        }
        // Keep the low 16 bits; the boot files always write 0x0000..0xffff.
        const word = value & 0xffff;
        key[i * 2] = word >>> 8;
        key[i * 2 + 1] = word & 0xff;
      }
      if (valid) return key;
    }
  } catch (e) {}

  return sha256(asciiBytes(FALLBACK_SESSION_INPUT));
}

/**
 * Derive the site key and the five surface keys.
 *
 * siteKey = HKDF-SHA-256(sessionKey, salt = 'fpguard-site-v1', info = siteId)
 * surface = HMAC-SHA-256(siteKey, surfaceName)
 */
export function deriveSiteKeys(sessionKey: Uint8Array, siteId: string): SiteKeys {
  const siteKey = hkdfSha256(sessionKey, SITE_HKDF_SALT, siteId, SESSION_KEY_LEN);
  return {
    siteKey,
    canvas: hmacSha256(siteKey, 'canvas'),
    audio: hmacSha256(siteKey, 'audio'),
    webgl: hmacSha256(siteKey, 'webgl'),
    fonts: hmacSha256(siteKey, 'fonts'),
    speech: hmacSha256(siteKey, 'speech')
  };
}

/** Platform family from navigator.platform / navigator.userAgent. */
export function detectPlatform(win?: any): Platform {
  let platform = '';
  let userAgent = '';
  try {
    const nav = win && win.navigator ? win.navigator :
      (typeof navigator !== 'undefined' ? navigator : null);
    if (nav) {
      platform = String(nav.platform || '');
      userAgent = String(nav.userAgent || '');
    }
  } catch (e) {}

  if (/^win/i.test(platform) || /windows/i.test(userAgent)) return 'win';
  if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(userAgent)) {
    return 'mac';
  }
  return 'linux';
}
