import { installAudioProtection } from './audio';
import { createDiagState, installDiagSnapshot } from './diag';
import { installCanvasProtection } from './canvas';
import { installFontProtection } from './fonts';
import { installGeolocationProtection } from './geolocation';
import { prepareGpuProbe } from './gpu';
import { installLocaleProtection } from './locale';
import { installSpeechSynthesisProtection } from './speech';
import { detectPlatform, deriveSiteKeys, readSessionKey } from './session';
import { getFingerprintContextId, getOwnSiteId, getTopLevelSiteId } from './site';
import { installThirdPartyCookieGuard } from './third-party-cookies';
import { installUA, normalizeUAPreset, presetPlatform, type BuiltUA } from './ua';
import { installWebGLProtection } from './webgl';
import { installWebGPUProtection } from './webgpu';
import { defineNativeGetter } from './native';
import { installWorkerIdentityProtection } from './worker';

(() => {
  const G = globalThis as any;
  const CFG = (G.__FP_CONFIG__ && typeof G.__FP_CONFIG__ === 'object')
    ? G.__FP_CONFIG__
    : {};
  const PROFILE = (G.__FP_PROFILE__ && typeof G.__FP_PROFILE__ === 'object')
    ? G.__FP_PROFILE__
    : {};

  const sessionKey = readSessionKey(
    typeof CFG.sessionKey === 'string' ? CFG.sessionKey : undefined
  );
  const siteId = getTopLevelSiteId(G);
  const contextId = getFingerprintContextId(G);
  const uaPreset = normalizeUAPreset(PROFILE.uaPreset);
  const platform = presetPlatform(uaPreset) || detectPlatform(G);
  const keys = deriveSiteKeys(sessionKey, contextId);

  try { delete G.__FP_CONFIG__; } catch (e) {}
  try { delete G.__FP_SESSION__; } catch (e) {}
  try { delete G.__FP_PROFILE__; } catch (e) {}

  const rawRegion = PROFILE.region;
  const region = rawRegion && typeof rawRegion === 'object' &&
    typeof rawRegion.timeZone === 'string' && rawRegion.timeZone.length <= 80 &&
    Array.isArray(rawRegion.languages) && rawRegion.languages.length > 0 &&
    rawRegion.languages.every((value: any) => typeof value === 'string' && value.length <= 24) &&
    Number.isFinite(Number(rawRegion.latitude)) && Number.isFinite(Number(rawRegion.longitude))
    ? {
        timeZone: rawRegion.timeZone,
        languages: rawRegion.languages.slice(),
        latitude: Number(rawRegion.latitude),
        longitude: Number(rawRegion.longitude),
        accuracy: Number.isFinite(Number(rawRegion.accuracy)) ? Number(rawRegion.accuracy) : 5000
      }
    : null;

  const features = {
    canvas: CFG.canvas !== false,
    audio: CFG.audio !== false,
    webgl: CFG.webgl !== false,
    fonts: CFG.fonts !== false,
    removeChineseFonts: CFG.removeChineseFonts === true,
    ipSpoof: CFG.ipSpoof === true && !!region,
    languageSpoof: CFG.languageSpoof === true && !!region,
    cookies: CFG.cookies === true,
    uaPreset
  };

  // A sandboxed about:blank frame may run at document_start before it can read
  // a top-level origin. Do not install with the generic 'page' context there;
  // the parent's contentWindow/contentDocument patch installs the real top
  // site context before the sandbox is used.
  let isSubframe = false;
  try { isSubframe = G.top !== G; } catch (e) { isSubframe = true; }
  if (contextId === 'page' && isSubframe) return;

  const REALM_MARK = Symbol.for('__fp_guard_realm__');

  function installRealm(realm: any): void {
    if (!realm) return;
    try {
      if (realm[REALM_MARK] === contextId) return;
    } catch (e) {}
    const diag = features.canvas && CFG.diag ? createDiagState(siteId) : null;
    const base = { siteId: contextId, platform, realm, diag };
    if (features.canvas) {
      try { installCanvasProtection({ ...base, seed: keys.canvas }); } catch (e) {}
    }
    if (features.audio) {
      try { installAudioProtection({ ...base, seed: keys.audio }); } catch (e) {}
    }
    if (features.webgl) {
      try {
        prepareGpuProbe(realm);
        installWebGLProtection({ ...base, seed: keys.webgl });
        installWebGPUProtection({ ...base, seed: keys.webgl });
      } catch (e) {}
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
    let builtUA: BuiltUA | null = null;
    if (features.uaPreset !== 'native') {
      try { builtUA = installUA(realm, features.uaPreset); } catch (e) {}
    }
    const localeProfile = features.ipSpoof || features.languageSpoof
      ? (region ? {
          ...(features.ipSpoof ? { timeZone: region.timeZone } : {}),
          ...(features.languageSpoof ? { languages: region.languages } : {})
        } : null)
      : null;
    if (localeProfile) {
      try { installLocaleProtection(realm, localeProfile); } catch (e) {}
    }
    if (features.languageSpoof && region) {
      try {
        installSpeechSynthesisProtection({
          realm,
          languages: region.languages,
          platform,
          seed: keys.speech
        });
      } catch (e) {}
    }
    if (features.ipSpoof && region) {
      try {
        installGeolocationProtection(realm, {
          latitude: region.latitude,
          longitude: region.longitude,
          accuracy: region.accuracy,
          seed: sessionKey
        });
      } catch (e) {}
    }
    if (localeProfile || builtUA) {
      try { installWorkerIdentityProtection(realm, localeProfile, builtUA); } catch (e) {}
    }
    if (features.cookies && realm === G) {
      try {
        installThirdPartyCookieGuard(realm, getOwnSiteId(G) !== siteId);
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
          if (win) installRealm(win);
        } catch (e) {}
        return value;
      });
    } catch (e) {}
  }

  installRealm(G);

  try {
    const proto = G.HTMLIFrameElement && G.HTMLIFrameElement.prototype;
    patchFrameAccess(proto, 'contentWindow', (value) => value);
    patchFrameAccess(proto, 'contentDocument', (value) => value && value.defaultView);
  } catch (e) {}
})();
