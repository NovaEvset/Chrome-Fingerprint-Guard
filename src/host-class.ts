// Host classification for per-site IP environment spoofing.
//
// The extension cannot query the system resolver from a stable Chrome
// extension. It classifies the actual destination IP reported by the
// webRequest API instead. Only the RFC 2544 IPv4 benchmarking range
// 198.18.0.0/15, the RFC 5180 IPv6 benchmarking range 2001:2::/48, and
// Mihomo's default IPv6 fake-IP range fdfe:dcba:9876::1/64 enable spoofing;
// all other results keep the native browser environment.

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
  if (parts) return parts[0] === 198 && (parts[1] === 18 || parts[1] === 19);
  return inIpv6Prefix(text, [0x2001, 0x2, 0x0]) ||
    inIpv6Prefix(text, [0xfdfe, 0xdcba, 0x9876, 0x0]);
}

export function hostClassForIp(value: unknown): HostClass {
  return isFakeIp(value) ? 'spoof' : 'native';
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
