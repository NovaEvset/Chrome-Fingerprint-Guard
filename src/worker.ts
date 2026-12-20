// Identity consistency for Blob-backed dedicated and shared workers.
//
// Turnstile and similar checks read navigator fields from a page-created Blob
// worker and compare them with the page and HTTP headers. Content scripts do
// not execute inside workers, so the worker script is wrapped to apply the
// same locale and UA patches before the original code runs. Network-URL
// workers are left untouched because a wrapper Blob would change their base
// URL for relative loads.

import { applyGlobalPrivacyControl } from './gpc';
import { applyLocale } from './locale';
import { applyWorkerUA, type BuiltUA } from './ua';
import type { LocaleProfile } from './types';

const installedRealms = new WeakSet<object>();
const MAX_TRACKED_BLOBS = 128;

export function installWorkerIdentityProtection(realm: any,
  localeProfile: LocaleProfile | null, builtUA: BuiltUA | null, gpc = false): void {
  if (!realm || installedRealms.has(realm)) return;
  if (!localeProfile && !builtUA && !gpc) return;
  try {
    install(realm, localeProfile, builtUA, gpc);
    installedRealms.add(realm);
  } catch (e) {}
}

function buildPrelude(profile: LocaleProfile | null, builtUA: BuiltUA | null,
  gpc: boolean): string {
  const parts = [';(function(){'];
  if (profile) {
    parts.push('(' + applyLocale.toString() + ')(self,' +
      JSON.stringify({ timeZone: profile.timeZone, languages: profile.languages }) + ');');
  }
  if (builtUA) {
    parts.push('(' + applyWorkerUA.toString() + ')(self,' +
      JSON.stringify({
        id: builtUA.id,
        userAgent: builtUA.userAgent,
        appVersion: builtUA.appVersion,
        platform: builtUA.platform,
        platformName: builtUA.platformName,
        platformVersion: builtUA.platformVersion,
        major: builtUA.major
      }) + ');');
  }
  if (gpc) {
    parts.push('(' + applyGlobalPrivacyControl.toString() + ')(self);');
  }
  parts.push('})();\n');
  return parts.join('');
}

function defineValue(owner: any, prop: string, value: any): void {
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, prop);
    if (desc && desc.configurable === false) return;
    Object.defineProperty(owner, prop, desc
      ? { ...desc, value }
      : { configurable: true, enumerable: true, writable: true, value });
  } catch (e) {}
}

function install(G: any, profile: LocaleProfile | null, builtUA: BuiltUA | null,
  gpc: boolean): void {
  const URLObject = G.URL;
  const BlobCtor = G.Blob;
  const originalCreate = URLObject && URLObject.createObjectURL;
  const originalRevoke = URLObject && URLObject.revokeObjectURL;
  if (typeof originalCreate !== 'function' || typeof BlobCtor !== 'function') return;

  const prelude = buildPrelude(profile, builtUA, gpc);
  const blobUrls = new Map<string, any>();
  const wrappedUrls = new Map<string, string>();

  function isBlob(value: any): boolean {
    if (!value || typeof value !== 'object') return false;
    if (typeof BlobCtor === 'function' && value instanceof BlobCtor) return true;
    return Object.prototype.toString.call(value) === '[object Blob]';
  }

  function createNative(blob: any): string | null {
    try {
      const url = Reflect.apply(originalCreate, URLObject, [blob]);
      return typeof url === 'string' ? url : null;
    } catch (e) {
      return null;
    }
  }

  function remember(url: string, blob: any): void {
    blobUrls.set(url, blob);
    if (blobUrls.size > MAX_TRACKED_BLOBS) {
      const oldest = blobUrls.keys().next().value;
      if (typeof oldest === 'string') blobUrls.delete(oldest);
    }
  }

  const wrappedCreate = new Proxy(originalCreate, {
    apply(target, thisArg, args) {
      const url = Reflect.apply(target, thisArg, args);
      try {
        if (typeof url === 'string' && url.indexOf('blob:') === 0 && isBlob(args[0])) {
          remember(url, args[0]);
        }
      } catch (e) {}
      return url;
    }
  });
  defineValue(URLObject, 'createObjectURL', wrappedCreate);

  if (typeof originalRevoke === 'function') {
    const wrappedRevoke = new Proxy(originalRevoke, {
      apply(target, thisArg, args) {
        try {
          const url = args[0];
          if (typeof url === 'string') {
            blobUrls.delete(url);
            const wrappedUrl = wrappedUrls.get(url);
            if (wrappedUrl) {
              wrappedUrls.delete(url);
              try { Reflect.apply(originalRevoke, URLObject, [wrappedUrl]); } catch (e) {}
            }
          }
        } catch (e) {}
        return Reflect.apply(target, thisArg, args);
      }
    });
    defineValue(URLObject, 'revokeObjectURL', wrappedRevoke);
  }

  function wrapBlobUrl(url: string, blob: any): string | null {
    try {
      const cached = wrappedUrls.get(url);
      if (cached) return cached;
      const wrappedBlob = new BlobCtor([prelude, blob], { type: blob.type || '' });
      const wrappedUrl = createNative(wrappedBlob);
      if (!wrappedUrl) return null;
      wrappedUrls.set(url, wrappedUrl);
      return wrappedUrl;
    } catch (e) {
      return null;
    }
  }

  // Trusted Types pages require a TrustedScriptURL when constructing a
  // Worker. Wrap the page's policy callback so it mints the URL of the
  // prelude-wrapped Blob instead of the original Blob URL.
  const policyProto = G.TrustedTypePolicyFactory && G.TrustedTypePolicyFactory.prototype;
  const createPolicyOwner = policyProto && typeof policyProto.createPolicy === 'function'
    ? policyProto
    : G.trustedTypes;
  const nativeCreatePolicy = createPolicyOwner && createPolicyOwner.createPolicy;
  if (typeof nativeCreatePolicy === 'function') {
    const wrappedCreatePolicy = new Proxy(nativeCreatePolicy, {
      apply(target, thisArg, args) {
        try {
          const rules = args[1];
          if (rules && typeof rules === 'object' && typeof rules.createScriptURL === 'function') {
            const originalRule = rules.createScriptURL;
            const wrappedRule = new Proxy(originalRule, {
              apply(ruleTarget, ruleThis, ruleArgs) {
                try {
                  const value = ruleArgs[0];
                  if (typeof value === 'string' && value.indexOf('blob:') === 0 &&
                      blobUrls.has(value)) {
                    const wrappedUrl = wrapBlobUrl(value, blobUrls.get(value));
                    if (wrappedUrl) {
                      const nextRuleArgs = ruleArgs.slice();
                      nextRuleArgs[0] = wrappedUrl;
                      return Reflect.apply(ruleTarget, ruleThis, nextRuleArgs);
                    }
                  }
                } catch (e) {}
                return Reflect.apply(ruleTarget, ruleThis, ruleArgs);
              }
            });
            const nextRules = Object.create(rules);
            Object.defineProperty(nextRules, 'createScriptURL', {
              configurable: true, enumerable: true, writable: true, value: wrappedRule
            });
            const nextArgs = args.slice();
            nextArgs[1] = nextRules;
            return Reflect.apply(target, thisArg, nextArgs);
          }
        } catch (e) {}
        return Reflect.apply(target, thisArg, args);
      }
    });
    defineValue(createPolicyOwner, 'createPolicy', wrappedCreatePolicy);
  }

  function wrapConstructor(ctor: any): any {
    if (typeof ctor !== 'function') return ctor;
    return new Proxy(ctor, {
      construct(target, args, newTarget) {
        try {
          const scriptArg = args[0];
          const candidate = typeof scriptArg === 'string'
            ? scriptArg
            : scriptArg && typeof scriptArg === 'object' && typeof scriptArg.href === 'string'
              ? scriptArg.href : null;
          if (candidate && candidate.indexOf('blob:') === 0 && blobUrls.has(candidate)) {
            const wrappedUrl = wrapBlobUrl(candidate, blobUrls.get(candidate));
            if (wrappedUrl) {
              const nextArgs = args.slice();
              nextArgs[0] = wrappedUrl;
              return Reflect.construct(target, nextArgs, newTarget);
            }
          }
        } catch (e) {}
        return Reflect.construct(target, args, newTarget);
      }
    });
  }

  const wrappedWorker = wrapConstructor(G.Worker);
  if (wrappedWorker !== G.Worker) defineValue(G, 'Worker', wrappedWorker);
  // SharedWorker is absent in some frames; proxy it when present.
  if (typeof G.SharedWorker === 'function') {
    const wrappedShared = wrapConstructor(G.SharedWorker);
    if (wrappedShared !== G.SharedWorker) defineValue(G, 'SharedWorker', wrappedShared);
  }
}
