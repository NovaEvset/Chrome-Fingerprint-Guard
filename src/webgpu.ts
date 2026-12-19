// WebGPU adapter identity guard. Shares the model selection in gpu.ts with
// WebGL, so both APIs describe the same vendor/model/architecture profile.
// Adapter features and numeric limits remain native.

import {
  configureGpuState, currentGpuProfile, gpuInfoFromWebGPU, gpuProfileFor,
  probeNativeGpu, type GpuProfile
} from './gpu';
import type { PatchOptions } from './types';

const installedRealms = new WeakSet<object>();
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

function spoofAdapterInfo(adapter: any, nativeInfo: any, G: any): any {
  if (!nativeInfo || typeof nativeInfo !== 'object') return nativeInfo;
  const profile = ensureProfile(G, adapter, nativeInfo);
  if (!profile) return nativeInfo;
  return wrapInfo(nativeInfo, profile, G);
}

export function installWebGPUProtection(options: PatchOptions): void {
  try {
    const seed = options && options.seed instanceof Uint8Array ? options.seed : new Uint8Array(0);
    configureGpuState({ seed, platform: options ? options.platform : undefined });
    const realm = (options && options.realm) || globalThis;
    if (installedRealms.has(realm)) return;
    const G: any = realm;
    const gpuProto = G.GPU && G.GPU.prototype;
    const adapterProto = G.GPUAdapter && G.GPUAdapter.prototype;
    if (!gpuProto || typeof gpuProto.requestAdapter !== 'function' || !adapterProto) return;
    const infoDesc = Object.getOwnPropertyDescriptor(adapterProto, 'info');
    if (!infoDesc || typeof infoDesc.get !== 'function' || infoDesc.configurable === false) return;
    installedRealms.add(realm);
    const nativeGetInfo = infoDesc.get;
    Object.defineProperty(adapterProto, 'info', {
      ...infoDesc,
      get: new Proxy(nativeGetInfo, {
        apply(target, thisArg, args) {
          const nativeInfo = Reflect.apply(target, thisArg, args);
          return spoofAdapterInfo(thisArg, nativeInfo, G);
        }
      })
    });
    const nativeRequestInfo = adapterProto.requestAdapterInfo;
    if (typeof nativeRequestInfo === 'function') {
      adapterProto.requestAdapterInfo = new Proxy(nativeRequestInfo, {
        apply(target, thisArg, args) {
          return Promise.resolve(Reflect.apply(target, thisArg, args))
            .then((nativeInfo: any) => spoofAdapterInfo(thisArg, nativeInfo, G));
        }
      });
    }
  } catch (e) {}
}
