// Optional tracker blocking catalog shared by GM_webRequest and page-side
// network interception.

export interface TrackerGroup {
  id: string;
  label: string;
  domains: readonly string[];
}

export const TRACKER_GROUPS: readonly TrackerGroup[] = [
  {
    id: 'google-analytics',
    label: 'Google Analytics',
    domains: ['google-analytics.com', 'analytics.google.com', 'googletagmanager.com']
  },
  {
    id: 'google-ads',
    label: 'Google Ads',
    domains: ['doubleclick.net', 'googleadservices.com', 'googlesyndication.com', 'adservice.google.com']
  },
  {
    id: 'meta-pixel',
    label: 'Meta Pixel',
    domains: ['connect.facebook.net']
  },
  {
    id: 'microsoft-ads',
    label: 'Microsoft Ads',
    domains: ['bat.bing.com']
  },
  {
    id: 'tiktok-pixel',
    label: 'TikTok Pixel',
    domains: ['analytics.tiktok.com', 'business-api.tiktok.com', 'ads.tiktok.com']
  },
  {
    id: 'baidu-tongji',
    label: '百度统计',
    domains: ['hm.baidu.com', 'hmcdn.baidu.com', 'tongji.baidu.com']
  },
  {
    id: 'hotjar',
    label: 'Hotjar',
    domains: ['hotjar.com', 'hotjar.io']
  }
];

const TRACKER_PATH_PATTERNS: readonly { host: string; pattern: RegExp }[] = [
  { host: 'facebook.com', pattern: /^\/tr(?:\/|$)/i },
  { host: 'google.com', pattern: /^\/(?:ads|pagead|ccm)(?:\/|$)/i }
];

export function trackerHostMatch(hostname: string): boolean {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  for (const group of TRACKER_GROUPS) {
    for (const domain of group.domains) {
      if (host === domain || host.endsWith('.' + domain)) return true;
    }
  }
  return false;
}

export function trackerUrlMatch(value: string, base?: string): boolean {
  let url: URL;
  try {
    url = new URL(String(value || ''), base);
  } catch (e) {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (trackerHostMatch(host)) return true;
  for (const item of TRACKER_PATH_PATTERNS) {
    if ((host === item.host || host.endsWith('.' + item.host)) &&
        item.pattern.test(url.pathname)) {
      return true;
    }
  }
  return false;
}

export function trackerWebRequestRules(): { selector: string; action: 'cancel' }[] {
  const rules: { selector: string; action: 'cancel' }[] = [];
  for (const group of TRACKER_GROUPS) {
    for (const domain of group.domains) {
      rules.push({ selector: '*://*.' + domain + '/*', action: 'cancel' });
    }
  }
  for (const selector of [
    '*://*.facebook.com/tr*',
    '*://*.google.com/ads/*',
    '*://*.google.com/pagead/*',
    '*://*.google.com/ccm/*'
  ]) {
    rules.push({ selector, action: 'cancel' });
  }
  return rules;
}
