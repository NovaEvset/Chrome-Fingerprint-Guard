import regions from '../data/regions.json';

export interface RegionProfile {
  id: number;
  country: string;
  timeZone: string;
  latitude: number;
  longitude: number;
  languages: string[];
  place?: string;
  accuracy?: number;
}

export interface IpLookup {
  ip: string;
  country: string;
  region?: string;
  city?: string;
  timeZone: string;
  latitude: number;
  longitude: number;
}

export interface StoredProfile {
  ip: string;
  country: string;
  region?: string;
  city?: string;
  timeZone: string;
  languages: string[];
  latitude: number;
  longitude: number;
  accuracy: number;
  regionId: number;
  updatedAt: number;
}

export interface ProfileState {
  status: 'idle' | 'ok' | 'stale' | 'error';
  profile: StoredProfile | null;
  checkedAt: number;
  error: string | null;
}

export const REGION_CATALOG: readonly RegionProfile[] = (regions as RegionProfile[]).map((item) => ({
  ...item,
  accuracy: item.accuracy || 5000
}));

export const PROFILE_TTL = 6 * 60 * 60 * 1000;
export const PROFILE_CHECK_INTERVAL_MINUTES = 30;

export function isValidIP(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > 45) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)) {
    return text.split('.').every((part) => Number(part) <= 255 && !(part.length > 1 && part[0] === '0'));
  }
  return text.includes(':') && /^[0-9a-fA-F:.]+$/.test(text);
}

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0);
    return true;
  } catch (e) {
    return false;
  }
}

export function findRegion(timeZone: string, country: string): RegionProfile | null {
  const tz = String(timeZone || '');
  const cc = String(country || '').toUpperCase();
  let match = REGION_CATALOG.find((item) => item.timeZone === tz && item.country === cc);
  if (!match) match = REGION_CATALOG.find((item) => item.timeZone === tz);
  if (!match && cc) match = REGION_CATALOG.find((item) => item.country === cc);
  return match || null;
}

/** Adapt the public IP lookup response into a validated profile. */
export function parseIpLookup(data: any, now: number = Date.now()): StoredProfile {
  if (!data || typeof data !== 'object') throw new Error('IP 查询返回格式无效');
  if (data.success === false) throw new Error('IP 查询失败');
  const ip = typeof data.ip === 'string' ? data.ip.trim() : '';
  if (!isValidIP(ip)) throw new Error('IP 地址无效');
  const country = typeof data.country_code === 'string'
    ? data.country_code.toUpperCase()
    : typeof data.countryCode === 'string' ? data.countryCode.toUpperCase() : '';
  const timeZone = data.timezone && typeof data.timezone === 'object'
    ? data.timezone.id
    : typeof data.timezone === 'string' ? data.timezone : '';
  if (!isValidTimeZone(timeZone)) throw new Error('时区无效');
  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('坐标无效');
  }
  const region = findRegion(timeZone, country);
  if (!region) throw new Error('没有匹配的时区地区配置');
  return {
    ip,
    country,
    region: typeof data.region === 'string' ? data.region : undefined,
    city: typeof data.city === 'string' ? data.city : undefined,
    timeZone: region.timeZone,
    languages: [...region.languages],
    latitude: region.latitude,
    longitude: region.longitude,
    accuracy: region.accuracy || 5000,
    regionId: region.id,
    updatedAt: now
  };
}

export function profileFromStored(value: any): StoredProfile | null {
  try {
    if (!value || typeof value !== 'object') return null;
    if (!isValidIP(value.ip) || !isValidTimeZone(value.timeZone)) return null;
    const region = findRegion(value.timeZone, value.country);
    if (!region) return null;
    const languages = Array.isArray(value.languages) &&
      value.languages.every((item: any) => typeof item === 'string' && item.length <= 24) &&
      value.languages.length > 0 ? value.languages : region.languages;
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
      accuracy: Number.isFinite(Number(value.accuracy)) ? Number(value.accuracy) : region.accuracy || 5000,
      regionId: Number.isInteger(value.regionId) ? value.regionId : region.id,
      updatedAt
    };
  } catch (e) {
    return null;
  }
}

export function acceptLanguage(languages: readonly string[]): string {
  const list: string[] = [];
  for (const language of languages) {
    if (typeof language === 'string' && language && !list.includes(language)) list.push(language);
  }
  if (list.length === 0) return 'en-US,en;q=0.9';
  return list.map((language, index) => index === 0
    ? language
    : language + ';q=' + Math.max(0.1, 1 - index * 0.1).toFixed(1)).join(',');
}

export function profileRegion(profile: StoredProfile | null): RegionProfile | null {
  if (!profile) return null;
  const byId = REGION_CATALOG.find((item) => item.id === profile.regionId);
  if (byId && byId.timeZone === profile.timeZone) return byId;
  return findRegion(profile.timeZone, profile.country);
}
