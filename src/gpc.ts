// Global Privacy Control signal for page and worker Navigator objects.
//
// The DOM property `navigator.globalPrivacyControl` lets sites read the user's
// GPC opt-out preference without modifying HTTP request headers. Each patch
// keeps a native getter as the Proxy target so Function.prototype.toString and
// receiver checks retain their native appearance.

// This function is serialized with Function.prototype.toString into Blob
// workers, so it must stay self-contained.
export function applyGlobalPrivacyControl(G: any): void {
  if (!G) return;
  const fallbackProps = ['doNotTrack', 'cookieEnabled', 'onLine', 'hardwareConcurrency'];
  const wrap = (getter: Function): any => new Proxy(getter, {
    apply(target, thisArg, args) {
      Reflect.apply(target, thisArg, args);
      return true;
    },
    get(target, prop, receiver) {
      if (prop === 'name') return 'get globalPrivacyControl';
      return Reflect.get(target, prop, receiver);
    }
  });
  const patch = (proto: any): void => {
    if (!proto) return;
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, 'globalPrivacyControl');
      if (desc && desc.configurable === false) return;
      if (desc && typeof desc.get === 'function') {
        Object.defineProperty(proto, 'globalPrivacyControl', {
          configurable: true,
          enumerable: desc.enumerable,
          get: wrap(desc.get)
        });
        return;
      }
      for (const prop of fallbackProps) {
        const fallback = Object.getOwnPropertyDescriptor(proto, prop);
        if (!fallback || fallback.configurable === false || typeof fallback.get !== 'function') {
          continue;
        }
        Object.defineProperty(proto, 'globalPrivacyControl', {
          configurable: true,
          enumerable: true,
          get: wrap(fallback.get)
        });
        return;
      }
    } catch (e) {}
  };
  patch(G.Navigator && G.Navigator.prototype);
  patch(G.WorkerNavigator && G.WorkerNavigator.prototype);
}

export function installGlobalPrivacyControl(G: any): void {
  try {
    applyGlobalPrivacyControl(G);
  } catch (e) {}
}
