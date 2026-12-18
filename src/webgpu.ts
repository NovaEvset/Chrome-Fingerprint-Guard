// WebGPU adapter identity guard. Shares the model selection in gpu.ts with
// WebGL, so both APIs describe the same vendor/model/architecture profile.
// Adapter features and numeric limits remain native.

import {
  configureGpuState, currentGpuProfile, gpuInfoFromWebGPU, gpuProfileFor,
  probeNativeGpu, type GpuProfile
} from './gpu';
import type { PatchOptions } from './types';

const installedRealms = new WeakSet<object>();
const adapterProxies = new WeakMap<object, any>();
const infoProxies = new WeakMap<object, any>();

function wrapInfo(nativeInfo: any, profile: GpuProfile, G: any): any {
  const existing = nativeInfo && typeof nativeInfo === 'object' ? infoProxies.get(nativeInfo) : undefined;
  if (existing) return existing;
  const proto = nativeInfo && typeof nativeInfo === 'object'
    ? Object.getPrototypeOf(nativeInfo)
    : (G.GPUAdapterInfo && G.GPUAdapterInfo.prototype) || Object.prototype;
  const target = Object.create(proto);
  const override: Record<string, any> = {
    vendor: profile.webgpu.vendor,
    architecture: profile.webgpu.architecture,
    device: profile.webgpu.device,
    description: profile.webgpu.description
  };
  const proxy = new Proxy(target, {
    get(_t, prop) {
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(override, prop)) {
        return override[prop];
      }
      if (nativeInfo && typeof nativeInfo === 'object') {
        try {
          const value = Reflect.get(nativeInfo, prop, nativeInfo);
          return typeof value === 'function' ? value.bind(nativeInfo) : value;
        } catch (e) {}
      }
      return undefined;
    },
    has(_t, prop) {
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(override, prop)) return true;
      return nativeInfo ? Reflect.has(nativeInfo, prop) : false;
    },
    ownKeys() { return Object.keys(override); },
    getOwnPropertyDescriptor(_t, prop) {
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(override, prop)) {
        return { configurable: true, enumerable: true, writable: false, value: override[prop] };
      }
      return undefined;
    }
  });
  if (nativeInfo && typeof nativeInfo === 'object') infoProxies.set(nativeInfo, proxy);
  return proxy;
}

function wrapAdapter(nativeAdapter: any, nativeInfo: any, profile: GpuProfile, G: any): any {
  const cached = adapterProxies.get(nativeAdapter);
  if (cached) return cached;
  const spoofInfo = wrapInfo(nativeInfo, profile, G);
  const methods = new Map<PropertyKey, Function>();
  const proxy = new Proxy(nativeAdapter, {
    get(target, prop) {
      if (prop === 'info') return spoofInfo;
      if (prop === 'requestAdapterInfo') {
        if (typeof target.requestAdapterInfo !== 'function') return undefined;
        return () => Promise.resolve(spoofInfo);
      }
      const value = Reflect.get(target, prop, target);
      if (typeof value === 'function') {
        let bound = methods.get(prop);
        if (!bound) {
          bound = value.bind(target);
          methods.set(prop, bound);
        }
        return bound;
      }
      return value;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
    has(target, prop) {
      if (prop === 'info' || prop === 'requestAdapterInfo') return true;
      return Reflect.has(target, prop);
    }
  });
  adapterProxies.set(nativeAdapter, proxy);
  return proxy;
}

function ensureProfile(G: any, adapter: any, nativeInfo: any): GpuProfile | null {
  const current = currentGpuProfile();
  if (current) return current;
  const probed = probeNativeGpu(G);
  if (probed) {
    const fromProbe = gpuProfileFor(probed);
    if (fromProbe) return fromProbe;
  }
  const fromGpu = gpuInfoFromWebGPU(nativeInfo, (() => {
    try { return adapter && adapter.limits; } catch (e) { return undefined; }
  })());
  return fromGpu ? gpuProfileFor(fromGpu) : null;
}

async function wrapResolvedAdapter(nativeAdapter: any, G: any): Promise<any> {
  if (!nativeAdapter || typeof nativeAdapter !== 'object') return nativeAdapter;
  if (adapterProxies.has(nativeAdapter)) return adapterProxies.get(nativeAdapter);
  let nativeInfo: any = null;
  try { nativeInfo = nativeAdapter.info; } catch (e) {}
  if (!nativeInfo && typeof nativeAdapter.requestAdapterInfo === 'function') {
    try { nativeInfo = await nativeAdapter.requestAdapterInfo(); } catch (e) {}
  }
  const profile = ensureProfile(G, nativeAdapter, nativeInfo);
  if (!profile) return nativeAdapter;
  return wrapAdapter(nativeAdapter, nativeInfo, profile, G);
}

export function installWebGPUProtection(options: PatchOptions): void {
  try {
    const seed = options && options.seed instanceof Uint8Array ? options.seed : new Uint8Array(0);
    configureGpuState({ seed, platform: options ? options.platform : undefined });
    const realm = (options && options.realm) || globalThis;
    if (installedRealms.has(realm)) return;
    const G: any = realm;
    const gpuProto = G.GPU && G.GPU.prototype;
    if (!gpuProto || typeof gpuProto.requestAdapter !== 'function') return;
    installedRealms.add(realm);
    const nativeRequest = gpuProto.requestAdapter;
    gpuProto.requestAdapter = new Proxy(nativeRequest, {
      apply(target, thisArg, args) {
        const result: any = Reflect.apply(target, thisArg, args);
        if (!result || typeof result.then !== 'function') return result;
        return result.then((adapter: any) => wrapResolvedAdapter(adapter, G));
      }
    });
  } catch (e) {}
}
