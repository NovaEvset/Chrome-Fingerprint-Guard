// Script-visible cookie isolation for third-party frames.
//
// This layer complements the extension's network rules and provides the
// script-only fallback in Tampermonkey: page script cannot read or write
// document.cookie/CookieStore from a cross-site frame. Network cookies remain
// governed by the host browser in the userscript case.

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
      if (!desc || desc.configurable !== false) {
        Object.defineProperty(Doc.prototype, 'cookie', {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get() { return ''; },
          set(_value: any) { /* 第三方帧禁止写入 */ }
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
    const replace = (name: string, fn: Function) => {
      try {
        if (typeof Store.prototype[name] !== 'function') return;
        const desc = Object.getOwnPropertyDescriptor(Store.prototype, name);
        if (desc && desc.configurable === false) return;
        Object.defineProperty(Store.prototype, name, {
          configurable: true,
          writable: true,
          enumerable: desc ? desc.enumerable : false,
          value: fn
        });
      } catch (e) {}
    };
    replace('get', function () { return resolvedNull(); });
    replace('getAll', function () { return resolvedEmpty(); });
    replace('set', function () { return resolvedVoid(); });
    replace('delete', function () { return resolvedVoid(); });
  }
}
