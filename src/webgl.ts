// FP Guard WebGL identity guard.
//
// MAIN world, document_start, all frames. Only the two debug strings exposed by
// WEBGL_debug_renderer_info are replaced:
//   UNMASKED_VENDOR_WEBGL   (0x9245)
//   UNMASKED_RENDERER_WEBGL (0x9246)
// VERSION, SHADING_LANGUAGE_VERSION, the extension list, numeric limits,
// readPixels and actual rendering stay native.
//
// The replacement comes from the shared GPU profile selector in gpu.ts, which
// also supplies WebGPU adapter identity for the same model.

import { configureGpuState, gpuProfileFor, type GpuNativeInfo } from './gpu';
import type { PatchOptions } from './types';

const GL_UNMASKED_VENDOR = 0x9245;
const GL_UNMASKED_RENDERER = 0x9246;
const GL_MAX_TEXTURE_SIZE = 0x0d33;
const DEBUG_EXTENSION = 'WEBGL_debug_renderer_info';

const installedRealms = new WeakSet<object>();
const patchedPrototypes = new WeakSet<object>();

function readNative(
  context: any,
  nativeGetParameter: Function,
  nativeGetExtension: Function
): GpuNativeInfo | null {
  let extension: any;
  try {
    extension = Reflect.apply(nativeGetExtension, context, [DEBUG_EXTENSION]);
  } catch (e) {
    return null;
  }
  if (!extension) return null;

  let vendor: any;
  let renderer: any;
  let maxTexture: any;
  try {
    vendor = Reflect.apply(nativeGetParameter, context, [GL_UNMASKED_VENDOR]);
    renderer = Reflect.apply(nativeGetParameter, context, [GL_UNMASKED_RENDERER]);
    maxTexture = Reflect.apply(nativeGetParameter, context, [GL_MAX_TEXTURE_SIZE]);
  } catch (e) {
    return null;
  }
  if (typeof vendor !== 'string' || !vendor) return null;
  if (typeof renderer !== 'string' || !renderer) return null;
  if (typeof maxTexture !== 'number' || !Number.isFinite(maxTexture) || maxTexture <= 0) return null;
  return { vendor, renderer, maxTexture, source: 'webgl' };
}

function choiceFor(
  context: any,
  nativeGetParameter: Function,
  nativeGetExtension: Function
): { vendor: string; renderer: string } | null {
  const info = readNative(context, nativeGetParameter, nativeGetExtension);
  if (!info) return null;
  const profile = gpuProfileFor(info);
  if (!profile) return null;
  return { vendor: profile.vendor, renderer: profile.renderer };
}

function patchPrototype(proto: any): void {
  if (!proto || typeof proto.getParameter !== 'function') return;
  if (patchedPrototypes.has(proto)) return;
  const nativeGetParameter = proto.getParameter;
  const nativeGetExtension = typeof proto.getExtension === 'function' ? proto.getExtension : null;
  if (!nativeGetExtension) return;
  patchedPrototypes.add(proto);
  proto.getParameter = new Proxy(nativeGetParameter, {
    apply(target, thisArg, args) {
      try {
        const pname = args[0];
        if (pname === GL_UNMASKED_VENDOR || pname === GL_UNMASKED_RENDERER) {
          const spoof = choiceFor(thisArg, target, nativeGetExtension);
          if (spoof) return pname === GL_UNMASKED_VENDOR ? spoof.vendor : spoof.renderer;
        }
      } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  });
}

export function installWebGLProtection(options: PatchOptions): void {
  try {
    const seed = options && options.seed instanceof Uint8Array ? options.seed : new Uint8Array(0);
    configureGpuState({ seed, platform: options ? options.platform : undefined });
    const realm = (options && options.realm) || globalThis;
    if (installedRealms.has(realm)) return;
    installedRealms.add(realm);
    const G: any = realm;
    patchPrototype(G.WebGLRenderingContext && G.WebGLRenderingContext.prototype);
    patchPrototype(G.WebGL2RenderingContext && G.WebGL2RenderingContext.prototype);
  } catch (e) {}
}
