import { installAudioProtection } from './audio';
import { createDiagState, installDiagSnapshot } from './diag';
import { installCanvasProtection } from './canvas';
import { installFontProtection } from './fonts';
import { detectPlatform, deriveSiteKeys } from './session';
import { getTopLevelSiteId } from './site';
import { installWebGLProtection } from './webgl';

import type { Settings } from './settings';

export function install(G: Window & typeof globalThis, features: Settings, sessionKey: Uint8Array) {
  const siteId = getTopLevelSiteId();
  const platform = detectPlatform();
  const keys = deriveSiteKeys(sessionKey, siteId);

  // A sandboxed about:blank frame may run at document_start before it can read
  // a top-level origin. Do not install with the generic 'page' context there;
  // the parent's contentWindow/contentDocument patch installs the real top
  // site context before the sandbox is used.
  let isSubframe = false;
  try { isSubframe = G.top !== G; } catch (e) { isSubframe = true; }
  if (siteId === 'page' && isSubframe) return;

  const REALM_MARK = Symbol.for('__fp_guard_realm__');

  function installRealm(realm: any): void {
    if (!realm) return;
    try {
      if (realm[REALM_MARK] === siteId) return;
    } catch (e) {}
    const diag = features.canvas && features.diag ? createDiagState(siteId) : null;
    const base = { siteId, platform, realm, diag };
    if (features.canvas) {
      try { installCanvasProtection({ ...base, seed: keys.canvas }); } catch (e) {}
    }
    if (features.audio) {
      try { installAudioProtection({ ...base, seed: keys.audio }); } catch (e) {}
    }
    if (features.webgl) {
      try { installWebGLProtection({ ...base, seed: keys.webgl }); } catch (e) {}
    }
    if (features.fonts) {
      try { installFontProtection({ ...base, seed: keys.fonts }); } catch (e) {}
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
        value: siteId,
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
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || typeof desc.get !== 'function') return;
      Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get() {
          const value = desc.get.call(this);
          try {
            const win = windowOf(value);
            if (win) onFrame(win);
          } catch (e) {}
          return value;
        }
      });
    } catch (e) {}
  }

  try {
    const proto = G.HTMLIFrameElement && G.HTMLIFrameElement.prototype;
    patchFrameAccess(proto, 'contentWindow', (value) => value);
    patchFrameAccess(proto, 'contentDocument', (value) => value && value.defaultView);
  } catch (e) {}
}
