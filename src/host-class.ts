// Host classification for per-site IP environment spoofing.
//
// The extension cannot query the system resolver from a stable Chrome
// extension. It classifies the actual destination IP reported by the
// webRequest API instead: fake-IP ranges (198.18.0.0/16 and 2001:2::/48)
// stay spoofed, public addresses keep the native browser environment, and
// other results retain the default spoof behavior.

export type HostClass = 'spoof' | 'native';

function normalizeIp(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function ipv4Parts(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const values: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    values.push(value);
  }
  return values;
}

function mappedIpv4(text: string): string | null {
  const match = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  return match ? match[1] : null;
}

function ipv6Words(text: string): number[] | null {
  const address = text.split('%', 1)[0];
  if (!address.includes(':')) return null;
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length >= 8) return null;
  const groups = halves.length === 2
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left;
  const words: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    words.push(parseInt(group, 16));
  }
  return words.length === 8 ? words : null;
}

function inIpv6Prefix(text: string, prefix: readonly number[]): boolean {
  const words = ipv6Words(text);
  return !!words && prefix.every((value, index) => words[index] === value);
}

export function isFakeIp(value: unknown): boolean {
  const text = normalizeIp(value);
  const mapped = mappedIpv4(text);
  if (mapped) return isFakeIp(mapped);
  const parts = ipv4Parts(text);
  if (parts) return parts[0] === 198 && parts[1] === 18;
  return inIpv6Prefix(text, [0x2001, 0x2, 0x0]);
}

export function isPublicIp(value: unknown): boolean {
  const text = normalizeIp(value);
  if (!text) return false;
  const mapped = mappedIpv4(text);
  if (mapped) return isPublicIp(mapped);
  const parts = ipv4Parts(text);
  if (parts) {
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && c === 0) return false;
    if (a === 192 && b === 0 && c === 2) return false;
    if (a === 192 && b === 88 && c === 99) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  if (!text.includes(':')) return false;
  if (text === '::' || text === '::1') return false;
  if (/^f[cd][0-9a-f]{0,2}:/.test(text)) return false;
  if (/^fe[89ab][0-9a-f]{0,2}:/.test(text)) return false;
  if (/^ff/.test(text)) return false;
  if (/^2001:db8:/.test(text)) return false;
  if (inIpv6Prefix(text, [0x2001, 0x2, 0x0])) return false;
  return true;
}

export function hostClassForIp(value: unknown): HostClass | null {
  if (isFakeIp(value)) return 'spoof';
  if (isPublicIp(value)) return 'native';
  return null;
}

export function hostFromUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || !/^[a-z0-9.-]+$/.test(host)) return null;
    return host;
  } catch (e) {
    return null;
  }
}

export function hostPattern(host: string): string | null {
  if (!host || !/^[a-z0-9.-]+$/.test(host)) return null;
  return '*://' + host + '/*';
}
