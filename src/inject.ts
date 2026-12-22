import { installAudioProtection } from './audio';
import { createDiagState, installDiagSnapshot } from './diag';
import { installCanvasProtection } from './canvas';
import { installFontProtection } from './fonts';
import { installGeolocationProtection } from './geolocation';
import { installGeometryProtection, type GeometryPlatform } from './geometry';
import { installGlobalPrivacyControl } from './gpc';
import { installLocaleProtection } from './locale';
import { installSpeechSynthesisProtection } from './speech';
import { detectPlatform, deriveSiteKeys } from './session';
import { getFingerprintContextId, getOwnSiteId, getTopLevelSiteId } from './site';
import { installThirdPartyCookieGuard } from './third-party-cookies';
import { installTrackerBlocking } from './tracker-blocker';
import { installUA, presetPlatform, type BuiltUA } from './ua';
import { defineNativeGetter } from './native';
import { installWorkerIdentityProtection } from './worker';
import type { StoredProfile } from './ip-profile';
import type { Settings } from './settings';

export function install(G: Window & typeof globalThis, features: Settings, sessionKey: Uint8Array,
  storedProfile?: StoredProfile | null) {
  const siteId = getTopLevelSiteId(G);
  const contextId = getFingerprintContextId(G);
  const uaPreset = features.uaPreset;
  const platform = presetPlatform(uaPreset) || detectPlatform(G);
  const keys = deriveSiteKeys(sessionKey, contextId);
  const profile = (features.ipSpoof || features.languageSpoof) && storedProfile ? storedProfile : null;
  let nativeUA = '';
  let nativePlatform = '';
  try {
    nativeUA = String((G.navigator && G.navigator.userAgent) || '');
    nativePlatform = String((G.navigator && G.navigator.platform) || '');
  } catch (e) {}
  const android = uaPreset === 'native' &&
    (/Android/i.test(nativeUA) || /Android/i.test(nativePlatform));
  const geometryPlatform: GeometryPlatform = uaPreset !== 'native'
    ? (presetPlatform(uaPreset) || platform)
    : android ? 'android' : platform;

  let isSubframe = false;
  try { isSubframe = G.top !== G; } catch (e) { isSubframe = true; }
  if (contextId === 'page' && isSubframe) return;

  const REALM_MARK = Symbol.for('__fp_guard_realm__');

  function installRealm(realm: any): void {
    if (!realm) return;
    try {
      if (realm[REALM_MARK] === contextId) return;
    } catch (e) {}
    const diag = features.canvas && features.diag ? createDiagState(siteId) : null;
    const base = { siteId: contextId, platform, realm, diag };
    if (features.canvas) {
      try { installCanvasProtection({ ...base, seed: keys.canvas }); } catch (e) {}
    }
    if (features.audio) {
      try { installAudioProtection({ ...base, seed: keys.audio }); } catch (e) {}
    }
    if (features.fonts) {
      try {
        installFontProtection({
          ...base,
          seed: keys.fonts,
          removeChineseFonts: features.removeChineseFonts
        });
      } catch (e) {}
    }
    if (features.blockTrackers) {
      try { installTrackerBlocking(realm); } catch (e) {}
    }
    let builtUA: BuiltUA | null = null;
    if (uaPreset !== 'native') {
      try { builtUA = installUA(realm, uaPreset); } catch (e) {}
    }
    const localeProfile = profile ? {
      ...(features.ipSpoof ? { timeZone: profile.timeZone } : {}),
      ...(features.languageSpoof ? { languages: profile.languages } : {})
    } : null;
    if (localeProfile) {
      try { installLocaleProtection(realm, localeProfile); } catch (e) {}
    }
    if (features.languageSpoof && profile) {
      try {
        installSpeechSynthesisProtection({
          realm,
          languages: profile.languages,
          platform,
          seed: keys.speech
        });
      } catch (e) {}
    }
    if (features.ipSpoof && profile) {
      try {
        installGeolocationProtection(realm, {
          latitude: profile.latitude,
          longitude: profile.longitude,
          accuracy: profile.accuracy,
          seed: sessionKey
        });
      } catch (e) {}
    }
    if (features.globalPrivacyControl) {
      try { installGlobalPrivacyControl(realm); } catch (e) {}
    }
    if (localeProfile || builtUA || features.globalPrivacyControl) {
      try {
        installWorkerIdentityProtection(realm, localeProfile, builtUA,
          features.globalPrivacyControl);
      } catch (e) {}
    }
    if (features.blockThirdPartyCookies && realm === G) {
      try { installThirdPartyCookieGuard(realm, getOwnSiteId(G) !== siteId); } catch (e) {}
    }
    if (features.fixWindowSize) {
      try {
        installGeometryProtection({
          realm,
          platform: geometryPlatform,
          force: uaPreset !== 'native'
        });
      } catch (e) {}
    }
    if (diag) {
      installDiagSnapshot(realm, diag, () => {
        const out: any[] = [];
        try {
          const frames = realm.frames;
          for (let i = 0; i < frames.length; i++) {
            try {
              const child = frames[i];
              if (child.parent !== realm) continue;
              const snap = child.__FP_DIAG__;
              if (snap) out.push(snap);
            } catch (e) {}
          }
        } catch (e) {}
        return out;
      });
    }
    try {
      Object.defineProperty(realm, REALM_MARK, {
        value: contextId,
        configurable: true
      });
    } catch (e) {}
  }

  installRealm(G);
  return installRealm;
}

export function watchFrames(G: Window & typeof globalThis, onFrame: (realm: Window) => void) {
  // Patch same-origin frames at the moment the page obtains their Window. A
  // sandboxed about:blank frame can be drawn by its parent before Chrome runs
  // content scripts inside it; patching contentWindow/contentDocument closes
  // that realm gap without executing script inside the sandbox.
  function patchFrameAccess(proto: any, prop: string, windowOf: (value: any) => any): void {
    if (!proto) return;
    try {
      defineNativeGetter(proto, prop, (value) => {
        try {
          const win = windowOf(value);
          if (win) onFrame(win);
        } catch (e) {}
        return value;
      });
    } catch (e) {}
  }

  try {
    const proto = G.HTMLIFrameElement && G.HTMLIFrameElement.prototype;
    patchFrameAccess(proto, 'contentWindow', (value) => value);
    patchFrameAccess(proto, 'contentDocument', (value) => value && value.defaultView);
  } catch (e) {}
}
