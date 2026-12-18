import {
  PROFILE_TTL, parseIpLookup, profileFromStored,
  type ProfileState, type StoredProfile
} from './ip-profile';

const STATE_KEY = 'profileState';
const LAST_ATTEMPT_KEY = 'profileLastAttempt';
const DEFAULT_ENDPOINT = 'https://ipwho.is/';
const RETRY_COOLDOWN = 10 * 60 * 1000;

let inFlight: Promise<ProfileState> | null = null;

export function readProfileState(): ProfileState {
  try {
    const raw = GM_getValue<ProfileState | null>(STATE_KEY, null);
    if (!raw || typeof raw !== 'object') {
      return { status: 'idle', profile: null, checkedAt: 0, error: null };
    }
    const profile = profileFromStored(raw.profile);
    const checkedAt = Number(raw.checkedAt) || 0;
    if (profile) {
      return {
        status: raw.status === 'stale' || Date.now() - checkedAt > PROFILE_TTL
          ? 'stale' : 'ok',
        profile,
        checkedAt,
        error: typeof raw.error === 'string' ? raw.error : null
      };
    }
    return {
      status: raw.status === 'error' ? 'error' : 'idle',
      profile: null,
      checkedAt,
      error: typeof raw.error === 'string' ? raw.error : null
    };
  } catch (e) {
    return { status: 'error', profile: null, checkedAt: 0, error: '读取配置失败' };
  }
}

export function currentProfile(): StoredProfile | null {
  return readProfileState().profile;
}

function requestJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: { Accept: 'application/json' },
        anonymous: true,
        timeout: 8000,
        onload(response) {
          if (response.status < 200 || response.status >= 300) {
            reject(new Error('HTTP ' + response.status));
            return;
          }
          try { resolve(JSON.parse(response.responseText)); }
          catch (e) { reject(new Error('IP 查询返回格式无效')); }
        },
        onerror() { reject(new Error('网络错误')); },
        ontimeout() { reject(new Error('查询超时')); }
      });
    } catch (e) {
      reject(e);
    }
  });
}

export function refreshProfile(): Promise<ProfileState> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const endpoint = GM_getValue('ipLookupEndpoint', DEFAULT_ENDPOINT);
      const response = await requestJson(typeof endpoint === 'string' && endpoint
        ? endpoint : DEFAULT_ENDPOINT);
      const profile = parseIpLookup(response);
      const state: ProfileState = { status: 'ok', profile, checkedAt: Date.now(), error: null };
      GM_setValue(STATE_KEY, state);
      return state;
    } catch (e) {
      const previous = readProfileState();
      const state: ProfileState = {
        ...previous,
        status: previous.profile ? 'stale' : 'error',
        checkedAt: Date.now(),
        error: String((e && e.message) || e)
      };
      GM_setValue(STATE_KEY, state);
      return state;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function refreshProfileIfStale(enabled: boolean): void {
  if (!enabled) return;
  try {
    const state = readProfileState();
    const stale = !state.profile || state.status !== 'ok' ||
      Date.now() - state.checkedAt > PROFILE_TTL;
    if (!stale) return;
    const last = Number(GM_getValue(LAST_ATTEMPT_KEY, 0)) || 0;
    if (Date.now() - last < RETRY_COOLDOWN) return;
    GM_setValue(LAST_ATTEMPT_KEY, Date.now());
    refreshProfile().catch(() => {});
  } catch (e) {}
}
