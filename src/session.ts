import { bytesToHex, hexToBytes, hkdfSha256, hmacSha256, sha256 } from './crypto';
import type { Platform, SiteKeys } from './types';

const SESSION_KEY_LEN = 32;
const SITE_HKDF_SALT = 'fpguard-site-v1';
const DAY = 86_400_000;

interface Root {
  created: number;
  seed: string;
}

function readStoredRoot(): Root | null {
  try {
    return GM_getValue<Root | null>('root', null);
  } catch (e) {
    return null;
  }
}

export function rotateRoot(): Root {
  const seed = bytesToHex(crypto.getRandomValues(new Uint8Array(SESSION_KEY_LEN)));
  const root = { created: Date.now(), seed };
  try { GM_setValue('root', root); } catch (e) {}
  return root;
}

// 各标签页按相同的起始时间计算周期，跨周期时无需并发写入存储。
export function loadSession() {
  let root = readStoredRoot();
  if (!Number.isSafeInteger(root?.created) || root.created <= 0 || root.created > Date.now() ||
      typeof root.seed !== 'string' || !/^[a-f0-9]{64}$/.test(root.seed)) {
    root = rotateRoot();
  }
  const period = Math.floor((Date.now() - root.created) / DAY);
  const key = hmacSha256(hexToBytes(root.seed), `fpguard-session-v1:${period}`);
  return { key, id: bytesToHex(sha256(key)).slice(0, 8) };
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
