// Native-looking wrappers for patched DOM/JS APIs.
//
// Anti-tamper probes call Function.prototype.toString on descriptors and
// invoke getters with fake receivers. Keeping a native function as the Proxy
// target preserves the "[native code]" marker and the lack of a prototype
// property; native getters also validate the receiver before the fake value is
// returned.

export function wrapNativeGetter(
  originalGetter: Function,
  getter: (nativeValue: any) => any
): any {
  return new Proxy(originalGetter, {
    apply(target, thisArg, args) {
      const nativeValue = Reflect.apply(target, thisArg, args);
      return getter.call(thisArg, nativeValue);
    }
  });
}

export function wrapNativeMethod(
  originalMethod: Function,
  impl: (target: Function, thisArg: any, args: any[]) => any
): any {
  return new Proxy(originalMethod, {
    apply(target, thisArg, args) {
      return impl(target, thisArg, args);
    }
  });
}

export function defineNativeGetter(
  owner: any,
  prop: string,
  getter: (nativeValue: any) => any
): boolean {
  if (!owner) return false;
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, prop);
    if (desc && desc.configurable === false) return false;
    const originalGetter = desc && desc.get;
    if (typeof originalGetter !== 'function') return false;
    Object.defineProperty(owner, prop, {
      configurable: true,
      enumerable: desc ? desc.enumerable : true,
      get: wrapNativeGetter(originalGetter, getter)
    });
    return true;
  } catch (e) {
    return false;
  }
}

export function defineNativeMethod(
  owner: any,
  prop: string,
  impl: (target: Function, thisArg: any, args: any[]) => any
): boolean {
  if (!owner) return false;
  try {
    const desc = Object.getOwnPropertyDescriptor(owner, prop);
    if (desc && desc.configurable === false) return false;
    const originalMethod = desc && desc.value;
    if (typeof originalMethod !== 'function') return false;
    Object.defineProperty(owner, prop, {
      configurable: true,
      writable: desc ? desc.writable !== false : true,
      enumerable: desc ? desc.enumerable : false,
      value: wrapNativeMethod(originalMethod, impl)
    });
    return true;
  } catch (e) {
    return false;
  }
}
