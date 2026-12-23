// @ts-nocheck
import { getDomain } from 'tldts';
import {
  PROFILE_CHECK_INTERVAL_MINUTES, PROFILE_TTL, acceptLanguage, parseIpLookup,
  profileFromStored, profileRegion, type StoredProfile
} from './ip-profile';
import { hostClassForIp, hostFromUrl, hostPattern } from './host-class';
import { TRACKER_GROUPS, TRACKER_URL_FILTERS } from './trackers';
import { buildUAPreset, normalizeUAPreset } from './ua';

const SCRIPT_ID = 'fp-main';
const SCRIPT_NATIVE_ID = 'fp-native';
const NATIVE_HOSTS_STORAGE_KEY = 'fpNativeHosts';
const MAX_NATIVE_HOSTS = 500;
const SESSION_POOLS = 16;
const SESSION_VARIANTS = 64;
const SESSION_STORAGE_KEY = 'fpSession';
const BROWSING_DATA_PERMISSION = 'browsingData';
const WEBRTC_POLICY = 'disable_non_proxied_udp';
const DEFAULT_IP_ENDPOINT = 'https://ipwho.is/';
const PROFILE_STORAGE_KEY = 'fpProfileState';
const TOP_SITES_STORAGE_KEY = 'fpTopSites';
const MAX_TOP_SITES = 500;
const RULE_ID_MIN = 1000;
const RULE_ID_MAX = 2999;
const ALL_RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other'
];
const DEFAULT_SETTINGS = {
  enabled: true,
  canvas: true,
  webgl: true,
  audio: true,
  fonts: true,
  webrtc: true,
  diag: false,
  ipSpoof: true,
  languageSpoof: false,
  globalSpoof: false,
  uaPreset: 'native',
  blockThirdPartyCookies: false,
  blockTrackers: false,
  removeChineseFonts: false,
  clearCacheOnExit: false
};

let settings = { ...DEFAULT_SETTINGS };
let ready = null;
let syncQueue = Promise.resolve();
let ruleQueue = Promise.resolve();
let session = null;
let sessionReady = null;
let profileState = { status: 'idle', profile: null, checkedAt: 0, error: null };
let profileRefreshInFlight = null;
let topSites = [];
let nativeHosts = new Set();
let ruleStatus = { applied: false, error: null, cookieSites: 0, headers: 0, trackers: 0 };
let webrtcPolicy = {
  supported: false,
  desired: false,
  applied: false,
  value: null,
  levelOfControl: null,
  blockedBy: null,
  error: null
};

function normalize(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const s = { ...DEFAULT_SETTINGS, ...raw };
  return {
    enabled: s.enabled !== false,
    canvas: s.canvas !== false,
    webgl: s.webgl !== false,
    audio: s.audio !== false,
    fonts: s.fonts !== false,
    webrtc: s.webrtc !== false,
    diag: s.diag === true,
    ipSpoof: s.ipSpoof !== false,
    languageSpoof: typeof raw.languageSpoof === 'boolean'
      ? raw.languageSpoof
      : false,
    globalSpoof: s.globalSpoof === true,
    uaPreset: normalizeUAPreset(s.uaPreset),
    blockThirdPartyCookies: s.blockThirdPartyCookies === true,
    blockTrackers: s.blockTrackers === true,
    removeChineseFonts: s.removeChineseFonts === true,
    clearCacheOnExit: s.clearCacheOnExit === true
  };
}

function maskOf(s) {
  return (s.canvas ? 1 : 0) | (s.webgl ? 2 : 0) | (s.audio ? 4 : 0) | (s.fonts ? 8 : 0);
}

function wantsWebRtc() {
  return !!settings.enabled && !!settings.webrtc;
}

function wantsProfile() {
  return !!settings.enabled && (!!settings.ipSpoof || !!settings.languageSpoof);
}

async function reloadSettings() {
  const data = await chrome.storage.local.get('settings');
  settings = normalize(data.settings);
  return settings;
}

async function loadProfileState() {
  try {
    const data = await chrome.storage.local.get(PROFILE_STORAGE_KEY);
    const stored = data && data[PROFILE_STORAGE_KEY];
    if (!stored || typeof stored !== 'object') return;
    const profile = profileFromStored(stored.profile);
    const checkedAt = Number(stored.checkedAt) || 0;
    if (profile) {
      profileState = {
        status: stored.status === 'stale' ||
          Date.now() - checkedAt > PROFILE_TTL ? 'stale' : 'ok',
        profile,
        checkedAt,
        error: typeof stored.error === 'string' ? stored.error : null
      };
    }
  } catch (e) {}
}

async function loadTopSites() {
  try {
    const data = await chrome.storage.local.get(TOP_SITES_STORAGE_KEY);
    if (Array.isArray(data && data[TOP_SITES_STORAGE_KEY])) {
      topSites = data[TOP_SITES_STORAGE_KEY]
        .filter((item) => typeof item === 'string' && item.length > 0 && item.length <= 255)
        .slice(-MAX_TOP_SITES);
    }
  } catch (e) {}
}

function validHost(host) {
  return typeof host === 'string' && host.length > 0 && host.length <= 255 &&
    /^[a-z0-9.-]+$/.test(host);
}

async function loadNativeHosts() {
  try {
    const data = await chrome.storage.session.get(NATIVE_HOSTS_STORAGE_KEY);
    const entries = data && data[NATIVE_HOSTS_STORAGE_KEY];
    if (!Array.isArray(entries)) return;
    const next = new Set();
    for (const item of entries) {
      const host = typeof item === 'string' ? item.trim().toLowerCase().replace(/\.$/, '') : '';
      if (validHost(host)) next.add(host);
    }
    nativeHosts = new Set(Array.from(next).slice(-MAX_NATIVE_HOSTS));
  } catch (e) {}
}

async function saveNativeHosts() {
  try {
    await chrome.storage.session.set({ [NATIVE_HOSTS_STORAGE_KEY]: Array.from(nativeHosts) });
  } catch (e) {}
}

function setHostNative(host, native) {
  if (!validHost(host)) return false;
  if (native) {
    if (nativeHosts.has(host)) {
      nativeHosts.delete(host);
      nativeHosts.add(host);
      return false;
    }
    nativeHosts.add(host);
    while (nativeHosts.size > MAX_NATIVE_HOSTS) {
      const oldest = nativeHosts.values().next().value;
      if (typeof oldest !== 'string') break;
      nativeHosts.delete(oldest);
    }
    return true;
  }
  return nativeHosts.delete(host);
}

function isNativeHost(host) {
  return !!host && nativeHosts.has(host);
}

function nativeHostList() {
  return Array.from(nativeHosts);
}

function nativeHostPatterns() {
  const patterns = [];
  for (const host of nativeHosts) {
    const pattern = hostPattern(host);
    if (pattern) patterns.push(pattern);
  }
  return patterns;
}

function recordResponseHost(details) {
  if (!details) return;
  if (details.type !== 'main_frame' && details.type !== 'sub_frame') return;
  const host = hostFromUrl(details.url);
  if (!host) return;
  const kind = hostClassForIp(details.ip);
  init().then(async () => {
    const changed = setHostNative(host, kind === 'native');
    if (!changed) return;
    await saveNativeHosts();
    await sync();
  }).catch(() => {});
}

function init() {
  if (!ready) {
    ready = (async () => {
      await reloadSettings();
      await loadProfileState();
      await loadTopSites();
      await loadNativeHosts();
      await sync();
      await ensureAlarm();
      refreshProfile(false).catch(() => {});
    })().catch(() => {});
  }
  return ready;
}

async function ensureAlarm() {
  try {
    if (!chrome.alarms) return;
    const existing = await chrome.alarms.get('fp-profile-refresh');
    if (existing && existing.periodInMinutes === PROFILE_CHECK_INTERVAL_MINUTES) return;
    await chrome.alarms.create('fp-profile-refresh', {
      delayInMinutes: PROFILE_CHECK_INTERVAL_MINUTES,
      periodInMinutes: PROFILE_CHECK_INTERVAL_MINUTES
    });
  } catch (e) {}
}

async function clearBrowserCache() {
  if (!settings.enabled || !settings.clearCacheOnExit) return false;
  if (!chrome.browsingData) return false;
  try {
    const granted = await chrome.permissions.contains({
      permissions: [BROWSING_DATA_PERMISSION]
    });
    if (!granted) return false;
    await chrome.browsingData.remove(
      { since: 0 },
      { cache: true, cacheStorage: true }
    );
    return true;
  } catch (e) {
    return false;
  }
}

async function unregister() {
  for (const id of [SCRIPT_ID, SCRIPT_NATIVE_ID]) {
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    } catch (e) {}
  }
}

function validParts(parts) {
  return Array.isArray(parts) && parts.length === SESSION_POOLS &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n < SESSION_VARIANTS);
}

function randomParts() {
  const a = new Uint32Array(SESSION_POOLS);
  crypto.getRandomValues(a);
  const out = [];
  for (let i = 0; i < SESSION_POOLS; i++) out.push(a[i] % SESSION_VARIANTS);
  return out;
}

function sessionIdOf(parts) {
  let h = 0x811c9dc5;
  for (const p of parts) h = Math.imul(h ^ (p + 1), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function sessionFiles(parts) {
  return parts.map((n, i) => 'boot/p' + i + '-' + String(n).padStart(2, '0') + '.js');
}

async function loadSession() {
  let stored = null;
  try {
    const data = await chrome.storage.session.get(SESSION_STORAGE_KEY);
    stored = data && data[SESSION_STORAGE_KEY];
  } catch (e) {}

  let parts = stored && stored.parts;
  if (!validParts(parts)) {
    parts = randomParts();
    try {
      await chrome.storage.session.set({
        [SESSION_STORAGE_KEY]: {
          parts,
          id: sessionIdOf(parts),
          createdAt: Date.now()
        }
      });
    } catch (e) {}
  }
  session = { parts, id: sessionIdOf(parts) };
  return session;
}

function ensureSession() {
  if (!sessionReady) {
    sessionReady = loadSession().catch(() => {
      const parts = randomParts();
      session = { parts, id: sessionIdOf(parts) };
      return session;
    });
  }
  return sessionReady;
}

async function fetchProfile() {
  const stored = await chrome.storage.local.get('ipLookupEndpoint');
  const endpoint = typeof stored.ipLookupEndpoint === 'string' && stored.ipLookupEndpoint
    ? stored.ipLookupEndpoint : DEFAULT_IP_ENDPOINT;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    return parseIpLookup(data);
  } finally {
    clearTimeout(timer);
  }
}

function sameProfile(a, b) {
  if (!a || !b) return false;
  return a.ip === b.ip && a.regionId === b.regionId && a.timeZone === b.timeZone;
}

async function refreshProfile(force) {
  if (!wantsProfile()) return profileState;
  if (!force && profileState.profile && profileState.status === 'ok' &&
      Date.now() - profileState.checkedAt <= PROFILE_TTL) {
    return profileState;
  }
  if (profileRefreshInFlight) {
    if (!force) return profileRefreshInFlight;
    try { await profileRefreshInFlight; } catch (e) {}
  }
  if (profileRefreshInFlight) return profileRefreshInFlight;
  profileRefreshInFlight = (async () => {
    try {
      const profile = await fetchProfile();
      profileState = { status: 'ok', profile, checkedAt: Date.now(), error: null };
      try { await chrome.storage.local.set({ [PROFILE_STORAGE_KEY]: profileState }); } catch (e) {}
      await sync();
      return profileState;
    } catch (e) {
      const message = String((e && e.message) || e);
      profileState = {
        ...profileState,
        status: profileState.profile ? 'stale' : 'error',
        error: message,
        checkedAt: Date.now()
      };
      try { await chrome.storage.local.set({ [PROFILE_STORAGE_KEY]: profileState }); } catch (e2) {}
      return profileState;
    } finally {
      profileRefreshInFlight = null;
    }
  })();
  return profileRefreshInFlight;
}

function siteFromUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host) return null;
    const domain = getDomain(host, { allowPrivateDomains: true });
    return domain || host;
  } catch (e) {
    return null;
  }
}

async function rememberTopSite(url) {
  const site = siteFromUrl(url);
  if (!site) return false;
  const index = topSites.indexOf(site);
  if (index !== -1) topSites.splice(index, 1);
  topSites.push(site);
  if (topSites.length > MAX_TOP_SITES) topSites.splice(0, topSites.length - MAX_TOP_SITES);
  try {
    await chrome.storage.local.set({ [TOP_SITES_STORAGE_KEY]: topSites });
  } catch (e) {}
  await refreshCookieRules();
  return true;
}

async function seedTopSitesFromTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      const site = tab && siteFromUrl(tab.url);
      if (!site) continue;
      const index = topSites.indexOf(site);
      if (index !== -1) topSites.splice(index, 1);
      topSites.push(site);
    }
    if (topSites.length > MAX_TOP_SITES) topSites.splice(0, topSites.length - MAX_TOP_SITES);
    await chrome.storage.local.set({ [TOP_SITES_STORAGE_KEY]: topSites });
  } catch (e) {}
}

function ruleIdRange(list) {
  return list.filter((rule) => rule && rule.id >= RULE_ID_MIN && rule.id <= RULE_ID_MAX)
    .map((rule) => rule.id);
}

function buildHeaderRules() {
  const rules = [];
  if (!settings.enabled) return rules;
  if (settings.uaPreset !== 'native') {
    const built = buildUAPreset(settings.uaPreset, navigator.userAgent);
    if (built) {
      rules.push({
        id: 1001,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'user-agent', operation: 'set', value: built.userAgent }]
        },
        condition: { resourceTypes: ALL_RESOURCE_TYPES }
      });
      rules.push({
        id: 1002,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'sec-ch-ua-platform', operation: 'set', value: '"' + built.platformName + '"' },
            { header: 'sec-ch-ua-mobile', operation: 'set', value: '?0' }
          ]
        },
        condition: { resourceTypes: ALL_RESOURCE_TYPES }
      });
      rules.push({
        id: 1004,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'sec-ch-ua-arch', operation: 'set', value: '"x86"' },
            { header: 'sec-ch-ua-bitness', operation: 'set', value: '"64"' },
            { header: 'sec-ch-ua-model', operation: 'set', value: '""' },
            { header: 'sec-ch-ua-platform-version', operation: 'set', value: '"' + built.platformVersion + '"' },
            { header: 'sec-ch-ua-wow64', operation: 'set', value: '?0' },
            { header: 'sec-ch-ua-form-factors', operation: 'set', value: '"Desktop"' }
          ]
        },
        condition: { resourceTypes: ALL_RESOURCE_TYPES }
      });
    }
  }
  const profile = profileState.profile;
  if (settings.languageSpoof && profile) {
    const condition = { resourceTypes: ALL_RESOURCE_TYPES };
    const nativeDomains = settings.globalSpoof ? [] : nativeHostList();
    if (nativeDomains.length > 0) condition.excludedTopDomains = nativeDomains;
    rules.push({
      id: 1003,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{
          header: 'accept-language', operation: 'set',
          value: acceptLanguage(profile.languages)
        }]
      },
      condition
    });
  }
  return rules;
}

function buildCookieRules() {
  const rules = [];
  if (!settings.enabled || !settings.blockThirdPartyCookies) return rules;
  const sites = topSites.slice(-MAX_TOP_SITES);
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (!site || /[^a-zA-Z0-9.-]/.test(site)) continue;
    const base = 2000 + i * 2;
    if (base + 1 > RULE_ID_MAX) break;
    rules.push({
      id: base,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'cookie', operation: 'remove' }]
      },
      condition: {
        topDomains: [site],
        excludedRequestDomains: [site],
        resourceTypes: ALL_RESOURCE_TYPES
      }
    });
    rules.push({
      id: base + 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [{ header: 'set-cookie', operation: 'remove' }]
      },
      condition: {
        topDomains: [site],
        excludedRequestDomains: [site],
        resourceTypes: ALL_RESOURCE_TYPES
      }
    });
  }
  return rules;
}

function buildTrackerRules() {
  const rules = [];
  if (!settings.enabled || !settings.blockTrackers) return rules;
  let id = 1100;
  for (const group of TRACKER_GROUPS) {
    if (id > 1199) break;
    rules.push({
      id: id++,
      priority: 1,
      action: { type: 'block' },
      condition: {
        requestDomains: [...group.domains],
        resourceTypes: ALL_RESOURCE_TYPES
      }
    });
  }
  for (const filter of TRACKER_URL_FILTERS) {
    if (id > 1199) break;
    rules.push({
      id: id++,
      priority: 1,
      action: { type: 'block' },
      condition: {
        urlFilter: filter,
        resourceTypes: ALL_RESOURCE_TYPES
      }
    });
  }
  return rules;
}

async function applyRules(addRules, cookieSites, headers, trackers) {
  if (!chrome.declarativeNetRequest) {
    ruleStatus = {
      applied: false, error: 'declarativeNetRequest 不可用',
      cookieSites: 0, headers: 0, trackers: 0
    };
    return ruleStatus;
  }
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = ruleIdRange(existing);
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  ruleStatus = { applied: true, error: null, cookieSites, headers, trackers: trackers || 0 };
  return ruleStatus;
}

async function syncNetworkRulesOnce() {
  const headerRules = buildHeaderRules();
  const cookieRules = buildCookieRules();
  const trackerRules = buildTrackerRules();
  const ruleBase = [...trackerRules, ...cookieRules];
  const cookieSites = Math.floor(cookieRules.length / 2);
  const attempts = [
    headerRules,
    headerRules.filter((rule) => rule.id !== 1004),
    headerRules.filter((rule) => rule.id !== 1004 && rule.id !== 1002)
  ];
  let lastError = null;
  for (let i = 0; i < attempts.length; i++) {
    const headers = attempts[i];
    try {
      await applyRules([...headers, ...ruleBase], cookieSites, headers.length,
        trackerRules.length);
      if (i > 0) {
        ruleStatus.error = '浏览器标识请求信息未完全生效：' +
          String((lastError && lastError.message) || lastError);
      }
      return ruleStatus;
    } catch (e) {
      lastError = e;
    }
  }
  try {
    await applyRules([], 0, 0, 0);
  } catch (e) {}
  ruleStatus = {
    applied: false,
    error: String((lastError && lastError.message) || lastError),
    cookieSites: 0,
    headers: 0,
    trackers: 0
  };
  return ruleStatus;
}

function syncNetworkRules() {
  const run = () => syncNetworkRulesOnce().catch((e) => {
    ruleStatus = {
      applied: false, error: String((e && e.message) || e),
      cookieSites: 0, headers: 0, trackers: 0
    };
  });
  ruleQueue = ruleQueue.then(run, run);
  return ruleQueue;
}

function refreshCookieRules() {
  return syncNetworkRules();
}

function policySetting() {
  try {
    return (chrome.privacy && chrome.privacy.network &&
      chrome.privacy.network.webRTCIPHandlingPolicy) || null;
  } catch (e) {
    return null;
  }
}

function policyCall(method, details) {
  const setting = policySetting();
  return new Promise((resolve, reject) => {
    if (!setting || typeof setting[method] !== 'function') {
      reject(new Error('webRTCIPHandlingPolicy.' + method + ' unavailable'));
      return;
    }
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const fail = (e) => { if (!settled) { settled = true; reject(e); } };
    try {
      const ret = setting[method](details, (v) => {
        const err = chrome.runtime.lastError;
        if (err) fail(new Error(err.message || String(err)));
        else done(v);
      });
      if (ret && typeof ret.then === 'function') ret.then(done, fail);
    } catch (e) {
      fail(e);
    }
  });
}

function blockedBy(level) {
  if (level === 'not_controllable') return 'policy';
  if (level === 'controlled_by_other_extensions') return 'other-extension';
  return null;
}

async function syncPolicy(desired) {
  const setting = policySetting();
  if (!setting) {
    webrtcPolicy = {
      supported: false, desired: !!desired, applied: false, value: null,
      levelOfControl: null, blockedBy: null, error: null
    };
    return webrtcPolicy;
  }

  let before;
  try {
    before = await policyCall('get', {});
  } catch (e) {
    webrtcPolicy = {
      supported: true, desired: !!desired, applied: false, value: null,
      levelOfControl: null, blockedBy: null, error: String((e && e.message) || e)
    };
    return webrtcPolicy;
  }

  if (desired) {
    const blocked = blockedBy(before.levelOfControl);
    if (blocked) {
      webrtcPolicy = {
        supported: true, desired: true, applied: false, value: before.value,
        levelOfControl: before.levelOfControl, blockedBy: blocked, error: null
      };
      return webrtcPolicy;
    }
    if (before.levelOfControl !== 'controlled_by_this_extension' ||
        before.value !== WEBRTC_POLICY) {
      try {
        await policyCall('set', { value: WEBRTC_POLICY });
      } catch (e) {
        webrtcPolicy = {
          supported: true, desired: true, applied: false, value: before.value,
          levelOfControl: before.levelOfControl, blockedBy: null,
          error: String((e && e.message) || e)
        };
        return webrtcPolicy;
      }
    }
  } else {
    try { await policyCall('clear', {}); } catch (e) {}
  }

  let after = null;
  try { after = await policyCall('get', {}); } catch (e) {}
  webrtcPolicy = {
    supported: true,
    desired: !!desired,
    applied: !!desired && !!after &&
      after.value === WEBRTC_POLICY &&
      after.levelOfControl === 'controlled_by_this_extension',
    value: after ? after.value : null,
    levelOfControl: after ? after.levelOfControl : null,
    blockedBy: after ? blockedBy(after.levelOfControl) : null,
    error: null
  };
  return webrtcPolicy;
}

try {
  const setting = policySetting();
  if (setting && setting.onChange && setting.onChange.addListener) {
    setting.onChange.addListener(() => {
      if (wantsWebRtc()) sync().catch(() => {});
    });
  }
} catch (e) {}

function regionFiles() {
  const files = [];
  const profile = profileState.profile;
  if ((settings.ipSpoof || settings.languageSpoof) && profile) {
    const region = profileRegion(profile) || profile;
    if (region) {
      const id = Number.isInteger(region.id) ? region.id : region.regionId;
      if (Number.isInteger(id)) files.push('profiles/region-' + id + '.js');
    }
  }
  return files;
}

function uaFiles() {
  return settings.uaPreset !== 'native'
    ? ['profiles/ua-' + settings.uaPreset + '.js'] : [];
}

function needsCommonInjection() {
  return maskOf(settings) !== 0 || settings.blockThirdPartyCookies ||
    settings.uaPreset !== 'native';
}

function needsInjection() {
  return needsCommonInjection() || settings.ipSpoof || settings.languageSpoof;
}

async function buildInjectionFiles(includeIp) {
  const files = [];
  const inject = includeIp ? needsInjection() : needsCommonInjection();
  if (inject) {
    const s = await ensureSession();
    files.push(...sessionFiles(s.parts));
    files.push('configs/' + maskOf(settings) + '.js');
    if (settings.diag && maskOf(settings)) files.push('configs/diag-on.js');
    if (includeIp && settings.ipSpoof) files.push('configs/ip-on.js');
    if (includeIp && settings.languageSpoof) files.push('configs/language-on.js');
    if (settings.blockThirdPartyCookies) files.push('configs/cookies-on.js');
    if (settings.fonts && settings.removeChineseFonts) {
      files.push('configs/no-chinese-fonts.js');
    }
    if (includeIp) files.push(...regionFiles());
    files.push(...uaFiles());
  }
  if (settings.webrtc) files.push('webrtc-guard.js');
  if (inject) files.push('inject.js');
  return files;
}

async function upsertContentScript(script) {
  try {
    await chrome.scripting.registerContentScripts([script]);
  } catch (e) {
    try { await chrome.scripting.updateContentScripts([script]); } catch (e2) {}
  }
}

async function syncContentScripts(scripts) {
  const ids = [SCRIPT_ID, SCRIPT_NATIVE_ID];
  const wanted = new Set(scripts.map((script) => script.id));
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts();
    const removeIds = existing
      .map((script) => script.id)
      .filter((id) => ids.includes(id) && !wanted.has(id));
    if (removeIds.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: removeIds });
    }
  } catch (e) {}
  for (const script of scripts) await upsertContentScript(script);
}

async function syncOnce() {
  if (!settings.enabled) {
    await syncPolicy(false);
    await unregister();
    await syncNetworkRules();
    return;
  }

  const gating = wantsProfile();
  const publicPatterns = gating && !settings.globalSpoof ? nativeHostPatterns() : [];
  const scripts = [];
  const mainFiles = await buildInjectionFiles(gating);
  if (mainFiles.length > 0) {
    const main = {
      id: SCRIPT_ID,
      matches: ['<all_urls>'],
      excludeMatches: publicPatterns,
      js: mainFiles,
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true
    };
    scripts.push(main);
    if (publicPatterns.length > 0) {
      const nativeFiles = await buildInjectionFiles(false);
      if (nativeFiles.length > 0) {
        scripts.push({
          id: SCRIPT_NATIVE_ID,
          matches: publicPatterns,
          js: nativeFiles,
          runAt: 'document_start',
          world: 'MAIN',
          allFrames: true,
          matchOriginAsFallback: true,
          persistAcrossSessions: true
        });
      }
    }
  }
  await syncContentScripts(scripts);
  await syncPolicy(wantsWebRtc());
  await syncNetworkRules();
}

function sync() {
  const run = () => syncOnce().catch(() => {});
  syncQueue = syncQueue.then(run, run);
  return syncQueue;
}

async function injectGuardIntoOpenTabs() {
  if (!wantsWebRtc()) return;
  let tabs = [];
  try { tabs = await chrome.tabs.query({}); } catch (e) { return; }
  for (const tab of tabs) {
    if (!tab || typeof tab.id !== 'number') continue;
    const url = String(tab.url || '');
    if (/^(chrome|chrome-extension|devtools|edge|chrome-untrusted|about):/i.test(url)) continue;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        world: 'MAIN',
        files: ['webrtc-guard.js']
      });
    } catch (e) {}
  }
}

function publicProfileState() {
  const profile = profileState.profile;
  return {
    status: profileState.status,
    profile: profile ? { ...profile, languages: [...profile.languages] } : null,
    checkedAt: profileState.checkedAt,
    error: profileState.error
  };
}

function uaPreview() {
  if (settings.uaPreset === 'native') return null;
  const built = buildUAPreset(settings.uaPreset, navigator.userAgent);
  return built ? built.userAgent : null;
}

function status() {
  return {
    settings: { ...settings },
    mask: maskOf(settings),
    scriptId: SCRIPT_ID,
    sessionId: session ? session.id : null,
    webrtcPolicy: { ...webrtcPolicy },
    profile: publicProfileState(),
    rules: { ...ruleStatus },
    uaPreview: uaPreview(),
    nativeHosts: Array.from(nativeHosts)
  };
}

chrome.runtime.onInstalled.addListener(() => {
  init().then(() => {
    injectGuardIntoOpenTabs().catch(() => {});
    refreshProfile(true).catch(() => {});
  }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  init().then(() => {
    clearBrowserCache().catch(() => {});
    injectGuardIntoOpenTabs().catch(() => {});
    refreshProfile(true).catch(() => {});
  }).catch(() => {});
});

if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener(() => {
    init().then(async () => {
      if (!settings.enabled || !settings.clearCacheOnExit) return;
      try {
        const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
        if (windows.length > 0) return;
      } catch (e) {
        return;
      }
      await clearBrowserCache();
    }).catch(() => {});
  });
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || alarm.name !== 'fp-profile-refresh') return;
    init().then(async () => {
      await reloadSettings();
      await refreshProfile(false);
    }).catch(() => {});
  });
}

if (chrome.webNavigation && chrome.webNavigation.onBeforeNavigate) {
  chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    if (!details || details.frameId !== 0) return;
    init().then(() => {
      if (!settings.enabled || !settings.blockThirdPartyCookies) return;
      return rememberTopSite(details.url);
    }).catch(() => {});
  });
}

if (chrome.webNavigation && chrome.webNavigation.onCommitted) {
  chrome.webNavigation.onCommitted.addListener((details) => {
    if (!details || details.frameId !== 0 || details.transitionType !== 'reload') return;
    try {
      const protocol = new URL(String(details.url || '')).protocol;
      if (protocol !== 'http:' && protocol !== 'https:' && protocol !== 'file:') return;
    } catch (e) {
      return;
    }
    init().then(async () => {
      await reloadSettings();
      if (!settings.globalSpoof && isNativeHost(hostFromUrl(details.url))) return;
      await refreshProfile(true);
    }).catch(() => {});
  });
}

if (chrome.webRequest && chrome.webRequest.onResponseStarted) {
  chrome.webRequest.onResponseStarted.addListener(recordResponseHost, {
    urls: ['http://*/*', 'https://*/*'],
    types: ['main_frame', 'sub_frame']
  });
}

if (chrome.webRequest && chrome.webRequest.onCompleted) {
  chrome.webRequest.onCompleted.addListener(recordResponseHost, {
    urls: ['http://*/*', 'https://*/*'],
    types: ['main_frame', 'sub_frame']
  });
}

if (chrome.storage.session && chrome.storage.session.onChanged) {
  chrome.storage.session.onChanged.addListener((changes) => {
    if (!changes || !changes[NATIVE_HOSTS_STORAGE_KEY]) return;
    const before = Array.from(nativeHosts).join('\n');
    init().then(async () => {
      await loadNativeHosts();
      if (Array.from(nativeHosts).join('\n') !== before) await sync();
    }).catch(() => {});
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const before = normalize(changes.settings.oldValue);
  const wasWebRtc = before.enabled && before.webrtc;
  const wasCookies = before.enabled && before.blockThirdPartyCookies;
  settings = normalize(changes.settings.newValue);
  const nowWebRtc = settings.enabled && settings.webrtc;
  const nowCookies = settings.enabled && settings.blockThirdPartyCookies;
  const cookieTask = nowCookies && !wasCookies
    ? seedTopSitesFromTabs().then(() => sync())
    : sync();
  cookieTask.then(async () => {
    if (nowWebRtc && !wasWebRtc) injectGuardIntoOpenTabs().catch(() => {});
    if (wantsProfile() &&
        (!profileState.profile || profileState.status !== 'ok' || Date.now() - profileState.checkedAt > 30 * 60 * 1000)) {
      await refreshProfile(false);
    }
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    await init();
    switch (msg && msg.type) {
      case 'get-status': {
        await reloadSettings();
        await syncPolicy(wantsWebRtc());
        if (maskOf(settings)) await ensureSession();
        return status();
      }
      case 'refresh-profile': {
        await reloadSettings();
        await refreshProfile(true);
        await sync();
        return status();
      }
      case 'apply-settings': {
        await reloadSettings();
        await sync();
        return status();
      }
      case 'apply-and-reload': {
        await reloadSettings();
        await sync();
        if (typeof msg.tabId === 'number') {
          try { await chrome.tabs.reload(msg.tabId); } catch (e) {}
        }
        return status();
      }
      default:
        return { error: 'unknown message' };
    }
  })().then(sendResponse).catch((e) => sendResponse({ error: String((e && e.message) || e) }));
  return true;
});

init();
