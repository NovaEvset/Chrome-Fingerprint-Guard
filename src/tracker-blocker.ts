// Page-side tracker blocking fallback for userscript managers without
// GM_webRequest support. Intercepts fetch, XHR, sendBeacon, image/script URL
// setters and setAttribute for URLs matching the tracker catalog.

import { trackerUrlMatch } from './trackers';

const installedRealms = new WeakSet<object>();

function urlOf(value: any): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    if (typeof value.url === 'string') return value.url;
    if (typeof value.href === 'string') return value.href;
  }
  return String(value || '');
}

function isBlocked(G: any, value: any): boolean {
  let base = '';
  try { base = String((G.location && G.location.href) || ''); } catch (e) {}
  return trackerUrlMatch(urlOf(value), base);
}

function replaceFunction(owner: any, name: string,
  wrap: (native: Function) => Function): void {
  if (!owner) return;
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, name);
    const native = desc && typeof desc.value === 'function' ? desc.value : owner[name];
    if (typeof native !== 'function') return;
    if (desc && desc.configurable === false) return;
    const value = wrap(native);
    if (desc) Object.defineProperty(owner, name, { ...desc, value });
    else owner[name] = value;
  } catch (e) {}
}

function rejectFetch(G: any): Promise<never> {
  const Ctor = typeof G.Promise === 'function' ? G.Promise : Promise;
  const Err = typeof G.TypeError === 'function' ? G.TypeError : TypeError;
  return Ctor.reject(new Err('Failed to fetch'));
}

function patchFetch(G: any): void {
  replaceFunction(G, 'fetch', (native) => new Proxy(native, {
    apply(target, thisArg, args) {
      try {
        if (isBlocked(G, args[0])) return rejectFetch(G);
      } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  }));
}

function patchXHR(G: any): void {
  const XHR = G.XMLHttpRequest;
  if (!XHR || !XHR.prototype) return;
  const blocked = new WeakMap<object, boolean>();
  replaceFunction(XHR.prototype, 'open', (native) => new Proxy(native, {
    apply(target, thisArg, args) {
      try { blocked.set(thisArg, isBlocked(G, args[1])); } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  }));
  replaceFunction(XHR.prototype, 'send', (native) => new Proxy(native, {
    apply(target, thisArg, args) {
      if (blocked.get(thisArg)) {
        blocked.delete(thisArg);
        const fire = () => {
          try { thisArg.dispatchEvent(new G.Event('error')); } catch (e) {}
          try { thisArg.dispatchEvent(new G.Event('loadend')); } catch (e) {}
        };
        try { G.setTimeout(fire, 0); } catch (e) { fire(); }
        return;
      }
      return Reflect.apply(target, thisArg, args);
    }
  }));
}

function patchSendBeacon(G: any): void {
  const proto = G.Navigator && G.Navigator.prototype;
  replaceFunction(proto, 'sendBeacon', (native) => new Proxy(native, {
    apply(target, thisArg, args) {
      try {
        if (isBlocked(G, args[0])) return false;
      } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  }));
}

function patchUrlSetter(G: any, proto: any, prop: string): void {
  if (!proto) return;
  try {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || typeof desc.set !== 'function' || desc.configurable === false) return;
    const nativeSet = desc.set;
    const wrapped = new Proxy(nativeSet, {
      apply(target, thisArg, args) {
        try {
          if (isBlocked(G, args[0])) {
            const fire = () => {
              try { thisArg.dispatchEvent(new G.Event('error')); } catch (e) {}
            };
            try { G.setTimeout(fire, 0); } catch (e) { fire(); }
            return;
          }
        } catch (e) {}
        return Reflect.apply(target, thisArg, args);
      }
    });
    Object.defineProperty(proto, prop, { ...desc, set: wrapped });
  } catch (e) {}
}

function patchSetAttribute(G: any): void {
  const proto = G.Element && G.Element.prototype;
  replaceFunction(proto, 'setAttribute', (native) => new Proxy(native, {
    apply(target, thisArg, args) {
      try {
        const name = String(args[0] || '').toLowerCase();
        const tag = String((thisArg && thisArg.tagName) || '').toUpperCase();
        if (name === 'src' && (tag === 'IMG' || tag === 'SCRIPT' || tag === 'IFRAME') &&
            isBlocked(G, args[1])) {
          if (tag === 'IMG') {
            try {
              G.setTimeout(() => {
                try { thisArg.dispatchEvent(new G.Event('error')); } catch (e) {}
              }, 0);
            } catch (e) {}
          }
          return;
        }
      } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  }));
}

export function installTrackerBlocking(G: any): void {
  if (!G || installedRealms.has(G)) return;
  try {
    patchFetch(G);
    patchXHR(G);
    patchSendBeacon(G);
    patchUrlSetter(G, G.HTMLImageElement && G.HTMLImageElement.prototype, 'src');
    patchUrlSetter(G, G.HTMLScriptElement && G.HTMLScriptElement.prototype, 'src');
    patchSetAttribute(G);
    installedRealms.add(G);
  } catch (e) {}
}
