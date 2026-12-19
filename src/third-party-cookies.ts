// Script-visible cookie isolation for third-party frames.
//
// This layer complements the extension's network rules and provides the
// script-only fallback in Tampermonkey: page script cannot read or write
// document.cookie/CookieStore from a cross-site frame. Network cookies remain
// governed by the host browser in the userscript case.

import { defineNativeMethod, wrapNativeGetter, wrapNativeMethod } from './native';

const installedRealms = new WeakSet<object>();

export function installThirdPartyCookieGuard(realm: any, thirdParty: boolean): void {
  if (!realm || !thirdParty || installedRealms.has(realm)) return;
  try {
    install(realm);
    installedRealms.add(realm);
  } catch (e) {}
}

function install(G: any): void {
  const Doc = G.Document;
  if (Doc && Doc.prototype) {
    try {
      const desc = Object.getOwnPropertyDescriptor(Doc.prototype, 'cookie');
      if (desc && desc.configurable !== false &&
          typeof desc.get === 'function' && typeof desc.set === 'function') {
        Object.defineProperty(Doc.prototype, 'cookie', {
          configurable: true,
          enumerable: desc.enumerable,
          get: wrapNativeGetter(desc.get, () => ''),
          set: wrapNativeMethod(desc.set, () => undefined)
        });
      }
    } catch (e) {}
  }

  const Store = G.CookieStore;
  const PromiseCtor = G.Promise;
  if (Store && Store.prototype) {
    const resolvedNull = () => PromiseCtor ? PromiseCtor.resolve(null) : Promise.resolve(null);
    const resolvedEmpty = () => PromiseCtor ? PromiseCtor.resolve([]) : Promise.resolve([]);
    const resolvedVoid = () => PromiseCtor ? PromiseCtor.resolve() : Promise.resolve();
    defineNativeMethod(Store.prototype, 'get', () => resolvedNull());
    defineNativeMethod(Store.prototype, 'getAll', () => resolvedEmpty());
    defineNativeMethod(Store.prototype, 'set', () => resolvedVoid());
    defineNativeMethod(Store.prototype, 'delete', () => resolvedVoid());
  }
}
