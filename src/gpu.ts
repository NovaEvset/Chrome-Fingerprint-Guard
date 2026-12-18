// Shared GPU identity selection for WebGL and WebGPU.
//
// A single canonical model is chosen from the per-platform model library using
// the site seed and native hardware signature. WebGL exposes its ANGLE strings
// and WebGPU exposes the matching adapter info fields from the same entry.

import { hmacSha256, readUint32BE } from './crypto';
import type { Platform } from './types';

export type Brand = 'nvidia' | 'amd' | 'intel' | 'apple' | 'google' | 'microsoft' | 'unknown';

export interface RendererModel {
  /** Family/model token used to reject the adapter's real model. */
  model: string;
  /** Full UNMASKED_RENDERER_WEBGL string. */
  renderer: string;
  /** MAX_TEXTURE_SIZE class this model is reported with by ANGLE/drivers. */
  maxTexture: number;
}

export interface GpuNativeInfo {
  vendor: string;
  renderer: string;
  maxTexture: number;
  model?: string;
  source?: 'webgl' | 'webgpu';
}

export interface GpuSpoof {
  vendor: string;
  renderer: string;
}

const GL_UNMASKED_VENDOR = 0x9245;
const GL_UNMASKED_RENDERER = 0x9246;
const GL_MAX_TEXTURE_SIZE = 0x0d33;
const DEBUG_EXTENSION = 'WEBGL_debug_renderer_info';

const VENDOR_LABEL: Record<Brand, string> = {
  nvidia: 'NVIDIA',
  amd: 'AMD',
  intel: 'Intel',
  apple: 'Apple',
  google: 'Google',
  microsoft: 'Microsoft',
  unknown: ''
};

const VENDOR_PLAIN: Record<Brand, string> = {
  nvidia: 'NVIDIA Corporation',
  amd: 'AMD',
  intel: 'Intel Inc.',
  apple: 'Apple Inc.',
  google: 'Google Inc.',
  microsoft: 'Microsoft Corporation',
  unknown: ''
};

function gpu(model: string, renderer: string, maxTexture: number): RendererModel {
  return { model, renderer, maxTexture };
}

const SWIFTSHADER_SUBZERO =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM8 =
  'ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 8.0.0) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM9 =
  'ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 9.0.0) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM10 =
  'ANGLE (Google, Vulkan 1.1.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM10_VK13 =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM12 =
  'ANGLE (Google, Vulkan 1.2.0 (SwiftShader Device (LLVM 12.0.0) (0x0000C0DE)), SwiftShader driver)';
const SWIFTSHADER_LLVM12_VK13 =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 12.0.0) (0x0000C0DE)), SwiftShader driver)';

function swiftshaderModels(maxTexture: number): RendererModel[] {
  return [
    gpu('SwiftShader Device (Subzero)', SWIFTSHADER_SUBZERO, maxTexture),
    gpu('SwiftShader Device (LLVM 8.0.0)', SWIFTSHADER_LLVM8, maxTexture),
    gpu('SwiftShader Device (LLVM 9.0.0)', SWIFTSHADER_LLVM9, maxTexture),
    gpu('SwiftShader Device (LLVM 10.0.0)', SWIFTSHADER_LLVM10, maxTexture),
    gpu('SwiftShader Device (LLVM 10.0.0)', SWIFTSHADER_LLVM10_VK13, maxTexture),
    gpu('SwiftShader Device (LLVM 12.0.0)', SWIFTSHADER_LLVM12, maxTexture),
    gpu('SwiftShader Device (LLVM 12.0.0)', SWIFTSHADER_LLVM12_VK13, maxTexture)
  ];
}

const SWIFTSHADER_PROFILES: RendererModel[] = [
  ...swiftshaderModels(8192),
  ...swiftshaderModels(16384)
];

// Renderer strings are grouped by the platform family that was detected from
// the real browser, not by invented hardware. Each entry keeps the native API
// dialect of that platform (D3D11 on Windows, Metal/OpenGL on macOS, Mesa/
// OpenGL on Linux) so that vendor, renderer, WebGL version and extension
// support remain mutually plausible.
const GPU_LIBRARY: Record<Platform, Partial<Record<Brand, RendererModel[]>>> = {
  win: {
    nvidia: [
      gpu('NVIDIA GeForce RTX 4090', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 4080', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 4070 Ti', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 3090', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 3080', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 3070', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 3060', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce RTX 2060', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce GTX 1660 SUPER', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce GTX 1080 Ti', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce GTX 1060 6GB', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce GTX 1650', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('NVIDIA GeForce GTX 760', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 760 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('NVIDIA GeForce GTX 670', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 670 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('NVIDIA GeForce GTX 660', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 660 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192)
    ],
    amd: [
      gpu('AMD Radeon RX 7900 XTX', 'ANGLE (AMD, AMD Radeon RX 7900 XTX Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 7800 XT', 'ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 7600', 'ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 6900 XT', 'ANGLE (AMD, AMD Radeon RX 6900 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 6800 XT', 'ANGLE (AMD, AMD Radeon RX 6800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 6700 XT', 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 6600', 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 5700 XT', 'ANGLE (AMD, AMD Radeon RX 5700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 580', 'ANGLE (AMD, AMD Radeon RX 580 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon RX 480', 'ANGLE (AMD, AMD Radeon RX 480 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('AMD Radeon HD 7850', 'ANGLE (AMD, AMD Radeon HD 7850 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('AMD Radeon HD 7770', 'ANGLE (AMD, AMD Radeon HD 7770 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('AMD Radeon R7 360', 'ANGLE (AMD, AMD Radeon R7 360 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192)
    ],
    intel: [
      gpu('Intel(R) UHD Graphics 630', 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('Intel(R) UHD Graphics 620', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('Intel(R) Iris(R) Xe Graphics', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('Intel(R) Arc(TM) A770 Graphics', 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('Intel(R) HD Graphics 530', 'ANGLE (Intel, Intel(R) HD Graphics 530 Direct3D11 vs_5_0 ps_5_0, D3D11)', 16384),
      gpu('Intel(R) HD Graphics 4000', 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('Intel(R) HD Graphics 3000', 'ANGLE (Intel, Intel(R) HD Graphics 3000 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192),
      gpu('Intel(R) HD Graphics 2500', 'ANGLE (Intel, Intel(R) HD Graphics 2500 Direct3D11 vs_5_0 ps_5_0, D3D11)', 8192)
    ],
    google: SWIFTSHADER_PROFILES,
    microsoft: [
      gpu(
        'Microsoft Basic Render Driver',
        'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
        16384
      )
    ]
  },

  mac: {
    apple: [
      gpu('Apple M1', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 16384),
      gpu('Apple M1 Pro', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)', 16384),
      gpu('Apple M1 Max', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)', 16384),
      gpu('Apple M1 Ultra', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Ultra, Unspecified Version)', 16384),
      gpu('Apple M2', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 16384),
      gpu('Apple M2 Pro', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)', 16384),
      gpu('Apple M2 Max', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max, Unspecified Version)', 16384),
      gpu('Apple M2 Ultra', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Ultra, Unspecified Version)', 16384),
      gpu('Apple M3', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)', 16384),
      gpu('Apple M3 Pro', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)', 16384),
      gpu('Apple M3 Max', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)', 16384),
      gpu('Apple M4', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)', 16384),
      gpu('Apple M4 Pro', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)', 16384),
      gpu('Apple M4 Max', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)', 16384)
    ],
    intel: [
      gpu('Intel(R) Iris(TM) Plus Graphics 640', 'ANGLE (Intel, Intel(R) Iris(TM) Plus Graphics 640, OpenGL 4.1)', 16384),
      gpu('Intel(R) Iris(TM) Plus Graphics 655', 'ANGLE (Intel, Intel(R) Iris(TM) Plus Graphics 655, OpenGL 4.1)', 16384),
      gpu('Intel(R) Iris(TM) Pro Graphics 580', 'ANGLE (Intel, Intel(R) Iris(TM) Pro Graphics 580, OpenGL 4.1)', 16384),
      gpu('Intel(R) HD Graphics 4000', 'ANGLE (Intel, Intel(R) HD Graphics 4000, OpenGL 4.1)', 8192),
      gpu('Intel(R) HD Graphics 5000', 'ANGLE (Intel, Intel(R) HD Graphics 5000, OpenGL 4.1)', 8192),
      gpu('Intel(R) Iris(TM) Graphics 5100', 'ANGLE (Intel, Intel(R) Iris(TM) Graphics 5100, OpenGL 4.1)', 8192)
    ],
    amd: [
      gpu('AMD Radeon Pro 5500M', 'ANGLE (AMD, AMD Radeon Pro 5500M, OpenGL 4.1)', 16384),
      gpu('AMD Radeon Pro 5600M', 'ANGLE (AMD, AMD Radeon Pro 5600M, OpenGL 4.1)', 16384),
      gpu('AMD Radeon Pro 5700 XT', 'ANGLE (AMD, AMD Radeon Pro 5700 XT, OpenGL 4.1)', 16384),
      gpu('AMD Radeon Pro Vega 20', 'ANGLE (AMD, AMD Radeon Pro Vega 20, OpenGL 4.1)', 16384),
      gpu('AMD Radeon Pro 450', 'ANGLE (AMD, AMD Radeon Pro 450, OpenGL 4.1)', 8192),
      gpu('AMD Radeon Pro 455', 'ANGLE (AMD, AMD Radeon Pro 455, OpenGL 4.1)', 8192),
      gpu('AMD Radeon Pro 460', 'ANGLE (AMD, AMD Radeon Pro 460, OpenGL 4.1)', 8192)
    ],
    google: SWIFTSHADER_PROFILES
  },

  linux: {
    intel: [
      gpu(
        'Intel(R) UHD Graphics 620',
        'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)',
        16384
      ),
      gpu(
        'Intel(R) UHD Graphics 630',
        'ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL 4.6)',
        16384
      ),
      gpu(
        'Intel(R) Iris(R) Xe Graphics',
        'ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL 4.6)',
        16384
      ),
      gpu(
        'Intel(R) Graphics',
        'ANGLE (Intel, Mesa Intel(R) Graphics (ADL GT2), OpenGL 4.6)',
        16384
      ),
      gpu(
        'Intel(R) HD Graphics 4000',
        'ANGLE (Intel, Mesa Intel(R) HD Graphics 4000 (IVB GT2), OpenGL 4.6)',
        8192
      ),
      gpu(
        'Intel(R) HD Graphics 530',
        'ANGLE (Intel, Mesa Intel(R) HD Graphics 530 (SKL GT2), OpenGL 4.6)',
        8192
      ),
      gpu(
        'Intel(R) HD Graphics 5500',
        'ANGLE (Intel, Mesa Intel(R) HD Graphics 5500 (BDW GT2), OpenGL 4.6)',
        8192
      )
    ],
    amd: [
      gpu(
        'AMD Radeon RX 6600',
        'ANGLE (AMD, Mesa AMD Radeon RX 6600 (radeonsi, navi23, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        16384
      ),
      gpu(
        'AMD Radeon RX 6700 XT',
        'ANGLE (AMD, Mesa AMD Radeon RX 6700 XT (radeonsi, navi22, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        16384
      ),
      gpu(
        'AMD Radeon RX 6800 XT',
        'ANGLE (AMD, Mesa AMD Radeon RX 6800 XT (radeonsi, navi21, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        16384
      ),
      gpu(
        'AMD Radeon RX 5700 XT',
        'ANGLE (AMD, Mesa AMD Radeon RX 5700 XT (radeonsi, navi10, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        16384
      ),
      gpu(
        'AMD Radeon RX 580',
        'ANGLE (AMD, Mesa AMD Radeon RX 580 (radeonsi, polaris10, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        16384
      ),
      gpu(
        'AMD Radeon R7 360',
        'ANGLE (AMD, Mesa AMD Radeon R7 360 (radeonsi, bonaire, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        8192
      ),
      gpu(
        'AMD Radeon HD 7750',
        'ANGLE (AMD, Mesa AMD Radeon HD 7750 (radeonsi, verde, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        8192
      ),
      gpu(
        'AMD Radeon R9 270',
        'ANGLE (AMD, Mesa AMD Radeon R9 270 (radeonsi, pitcairn, LLVM 17.0.6, DRM 3.54, 6.6.0), OpenGL 4.6)',
        8192
      )
    ],
    nvidia: [
      gpu(
        'NVIDIA GeForce RTX 3060',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (nvidia-0x2504), OpenGL 4.6)',
        16384
      ),
      gpu(
        'NVIDIA GeForce RTX 3070',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (nvidia-0x2484), OpenGL 4.6)',
        16384
      ),
      gpu(
        'NVIDIA GeForce RTX 3080',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (nvidia-0x2206), OpenGL 4.6)',
        16384
      ),
      gpu(
        'NVIDIA GeForce RTX 2060',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (nvidia-0x1f08), OpenGL 4.6)',
        16384
      ),
      gpu(
        'NVIDIA GeForce GTX 1660 SUPER',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER (nvidia-0x21c4), OpenGL 4.6)',
        16384
      ),
      gpu(
        'NVIDIA GeForce GTX 1050 Ti',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti (nvidia-0x1c82), OpenGL 4.6)',
        8192
      ),
      gpu(
        'NVIDIA GeForce GTX 960',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 960 (nvidia-0x1401), OpenGL 4.6)',
        8192
      ),
      gpu(
        'NVIDIA GeForce GTX 750 Ti',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 750 Ti (nvidia-0x1380), OpenGL 4.6)',
        8192
      ),
      gpu(
        'NVIDIA GeForce RTX 4090',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 (nvidia-0x2684), OpenGL 4.6)',
        32768
      ),
      gpu(
        'NVIDIA GeForce RTX 3090',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 (nvidia-0x2204), OpenGL 4.6)',
        32768
      ),
      gpu(
        'NVIDIA GeForce RTX 3060',
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (nvidia-0x2504), OpenGL 4.6)',
        32768
      )
    ],
    google: SWIFTSHADER_PROFILES
  }
};

export function detectBrand(vendor: string, renderer: string): Brand {
  const text = (vendor + ' ' + renderer).toLowerCase();
  if (/swiftshader|llvmpipe|softpipe/.test(text)) return 'google';
  if (/google inc\.\s*\(google(?: inc\.?)?\)/.test(text)) return 'google';
  if (/^\s*google\s*$/.test(String(vendor || '').toLowerCase())) return 'google';
  if (/^\s*apple\s*$/.test(String(vendor || '').toLowerCase())) return 'apple';
  if (/nvidia/.test(text)) return 'nvidia';
  if (/advanced micro devices|\bamd\b|radeon|\bati\b/.test(text)) return 'amd';
  if (/\bintel\b/.test(text)) return 'intel';
  if (/\bapple\b/.test(text)) return 'apple';
  if (/\bmicrosoft\b|basic render driver|\bwarp\b/.test(text)) return 'microsoft';
  return 'unknown';
}

function makeVendor(nativeVendor: string, brand: Brand): string {
  const label = VENDOR_LABEL[brand];
  if (!label) return nativeVendor;

  // Keep the native vendor when it already names the same brand: only the
  // model is being perturbed, so there is no reason to rewrite the vendor.
  // Inspect the ANGLE parenthetical, not the "Google Inc." prefix.
  const nativeText = String(nativeVendor || '');
  const parenthetical = /\(([^()]*)\)\s*$/.exec(nativeText);
  const brandText = parenthetical ? parenthetical[1] : nativeText;
  if (brandText.toLowerCase().indexOf(label.toLowerCase()) !== -1) {
    return nativeVendor;
  }

  // Otherwise rebuild a vendor string that matches the chosen brand. Chrome
  // exposes ANGLE vendors as "Google Inc. (<brand>)"; preserve that shape.
  const angle = /^(\s*[^(]+?)\s*\([^()]*\)\s*$/.exec(nativeVendor || '');
  if (angle && /google/i.test(angle[1])) {
    return angle[1].trim() + ' (' + label + ')';
  }

  const plain = VENDOR_PLAIN[brand];
  return plain || nativeVendor;
}

export function normalizeModel(value: string): string {
  let text = String(value || '').trim();

  // Strip the ANGLE wrapper, keeping only the device/model field.
  const angle = /^ANGLE\s*\(\s*[^,]+,\s*([\s\S]+?)\s*,\s*[^,]+\)\s*$/i.exec(text);
  if (angle) text = angle[1];

  text = text.replace(/^ANGLE\s+Metal\s+Renderer:\s*/i, '');
  text = text.replace(/\s+Direct3D(?:8|9|10|11|12)\b[\s\S]*$/i, '');
  text = text.replace(/\s*\((?:radeonsi|nvidia-0x[0-9a-f]+)[^)]*\)\s*$/i, '');
  text = text.replace(
    /\s*\((?:KBL|CFL|SKL|IVB|TGL|ADL|RKL|JSL|EHL|HSW|BDW|ICL|DG1|MTL|ARL)\s+GT\d\)\s*$/i,
    ''
  );
  text = text.replace(/^Mesa\s+/i, '');

  // SwiftShader builds differ only by their backend name; the surrounding
  // Vulkan version is not part of the model identity.
  const swiftshader = /SwiftShader Device \(([^)]+)\)/i.exec(text);
  if (swiftshader) text = 'SwiftShader Device ' + swiftshader[1];

  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function selectIndex(key: Uint8Array, label: string, count: number): number {
  if (count <= 0) return -1;
  const digest = hmacSha256(key, label);
  return readUint32BE(digest, 0) % count;
}

export interface WebGPUIdentity {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

export interface GpuProfile {
  brand: Brand;
  vendor: string;
  renderer: string;
  model: string;
  maxTexture: number;
  webgpu: WebGPUIdentity;
}

interface GpuState {
  key: Uint8Array;
  platform: Platform;
  resolved: boolean;
  profile: GpuProfile | null;
}

interface ProbeFactory {
  create?: (tag: string) => any;
  Offscreen?: any;
  getParameter: Function;
  getExtension: Function;
}

const probeFactories = new WeakMap<object, ProbeFactory>();
const probedRealms = new WeakMap<object, GpuNativeInfo | null>();
let state: GpuState | null = null;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function configureGpuState(options: { seed?: Uint8Array; platform?: Platform }): void {
  const seed = options && options.seed instanceof Uint8Array ? options.seed : new Uint8Array(0);
  const platform: Platform = options && (options.platform === 'win' || options.platform === 'mac' ||
    options.platform === 'linux') ? options.platform : 'linux';
  const key = hmacSha256(seed, 'fp-guard/gpu/selection-v1');
  if (state && state.platform === platform && sameBytes(state.key, key)) return;
  state = { key, platform, resolved: false, profile: null };
}

export function gpuProfileFor(native: GpuNativeInfo): GpuProfile | null {
  const current = state;
  if (!current) return null;
  if (current.resolved) return current.profile;
  if (!native || !Number.isFinite(native.maxTexture) || native.maxTexture <= 0) return null;

  const text = [native.vendor, native.renderer, native.model || ''].join(' ');
  const brand = detectBrand(native.vendor, text);
  if (brand === 'unknown') return null;
  const models = (GPU_LIBRARY[current.platform] || {})[brand];
  if (!models || !models.length) return null;

  const nativeModel = normalizeModel(native.model || native.renderer);
  const candidates = models.filter((entry) => (
    entry.maxTexture === native.maxTexture &&
    (!native.renderer || entry.renderer !== native.renderer) &&
    normalizeModel(entry.model) !== nativeModel
  ));
  if (!candidates.length) return null;
  const label = 'gpu|' + current.platform + '|' + brand + '|' + native.maxTexture;
  const index = selectIndex(current.key, label, candidates.length);
  if (index < 0) return null;
  const selected = candidates[index];

  let vendor: string;
  if (native.source === 'webgpu' || !/[()]/.test(String(native.vendor || ''))) {
    vendor = 'Google Inc. (' + VENDOR_LABEL[brand] + ')';
  } else {
    vendor = makeVendor(native.vendor, brand);
  }

  const profile: GpuProfile = {
    brand,
    vendor,
    renderer: selected.renderer,
    model: selected.model,
    maxTexture: selected.maxTexture,
    webgpu: webgpuIdentity(selected, brand)
  };
  current.profile = profile;
  current.resolved = true;
  return profile;
}

export function currentGpuProfile(): GpuProfile | null {
  return state && state.resolved ? state.profile : null;
}

function architectureOf(model: string, brand: Brand): string {
  const name = model.toLowerCase();
  if (brand === 'nvidia') {
    if (/rtx 40/.test(name)) return 'ada';
    if (/rtx 30/.test(name)) return 'ampere';
    if (/rtx 20|gtx 16/.test(name)) return 'turing';
    if (/gtx 10/.test(name)) return 'pascal';
    if (/gtx 9/.test(name)) return 'maxwell';
    if (/gtx 7/.test(name)) return 'kepler';
  } else if (brand === 'amd') {
    if (/rx 7|7\d{3}/.test(name)) return 'rdna-3';
    if (/rx 6/.test(name)) return 'rdna-2';
    if (/rx 5/.test(name)) return 'rdna';
    if (/rx 4|rx 580/.test(name)) return 'gcn-4';
    if (/hd 7|hd 7750|r7 360|r9 270/.test(name)) return 'gcn-1';
    if (/radeon pro/.test(name)) return 'gcn-4';
  } else if (brand === 'intel') {
    if (/arc/.test(name)) return 'xe-hpg';
    if (/iris.*xe|\(tm\) graphics|adl/.test(name)) return 'gen-12lp';
    if (/uhd|hd graphics 5/.test(name)) return 'gen-9';
    if (/hd graphics 4000|5000/.test(name)) return 'gen-7';
    if (/hd graphics 3000|2500/.test(name)) return 'gen-6';
  } else if (brand === 'apple') {
    const match = /m([1-4])/.exec(name);
    if (match) return 'apple-m' + match[1];
  } else if (brand === 'google') {
    return 'swiftshader';
  }
  return '';
}

function deviceOf(renderer: string): string {
  const match = /(0x[0-9a-f]{4,8})/i.exec(renderer);
  return match ? match[1].toLowerCase() : '';
}

function webgpuIdentity(entry: RendererModel, brand: Brand): WebGPUIdentity {
  const vendorMap: Record<Brand, string> = {
    nvidia: 'nvidia', amd: 'amd', intel: 'intel', apple: 'apple',
    google: 'google', microsoft: 'microsoft', unknown: ''
  };
  return {
    vendor: vendorMap[brand],
    architecture: architectureOf(entry.model, brand),
    device: deviceOf(entry.renderer),
    description: entry.model
  };
}

/** Capture unpatched WebGL entry points before installing WebGL wrappers. */
export function prepareGpuProbe(G: any): void {
  if (!G || probeFactories.has(G)) return;
  try {
    const proto = (G.WebGL2RenderingContext && G.WebGL2RenderingContext.prototype) ||
      (G.WebGLRenderingContext && G.WebGLRenderingContext.prototype);
    if (!proto || typeof proto.getParameter !== 'function' ||
        typeof proto.getExtension !== 'function') return;
    probeFactories.set(G, {
      create: G.document && typeof G.document.createElement === 'function'
        ? G.document.createElement.bind(G.document) : undefined,
      Offscreen: G.OffscreenCanvas,
      getParameter: proto.getParameter,
      getExtension: proto.getExtension
    });
  } catch (e) {}
}

export function probeNativeGpu(G: any): GpuNativeInfo | null {
  if (probedRealms.has(G)) return probedRealms.get(G) || null;
  let result: GpuNativeInfo | null = null;
  try {
    const factory = probeFactories.get(G);
    if (factory) {
      let canvas: any = null;
      try {
        if (factory.Offscreen) canvas = new factory.Offscreen(1, 1);
        else if (factory.create) canvas = factory.create('canvas');
      } catch (e) {}
      if (canvas) {
        canvas.width = 1;
        canvas.height = 1;
        let gl: any = null;
        try { gl = canvas.getContext('webgl2') || canvas.getContext('webgl'); } catch (e) {}
        if (gl) {
          try {
            const ext = Reflect.apply(factory.getExtension, gl, ['WEBGL_debug_renderer_info']);
            if (ext) {
              const vendor = Reflect.apply(factory.getParameter, gl, [0x9245]);
              const renderer = Reflect.apply(factory.getParameter, gl, [0x9246]);
              const maxTexture = Reflect.apply(factory.getParameter, gl, [0x0d33]);
              if (typeof vendor === 'string' && vendor && typeof renderer === 'string' && renderer &&
                  typeof maxTexture === 'number' && maxTexture > 0) {
                result = { vendor, renderer, maxTexture, source: 'webgl' };
              }
            }
          } catch (e) {}
          try {
            const lose = Reflect.apply(factory.getExtension, gl, ['WEBGL_lose_context']);
            if (lose) lose.loseContext();
          } catch (e) {}
        }
      }
    }
  } catch (e) {}
  probedRealms.set(G, result);
  return result;
}

export function gpuInfoFromWebGPU(adapterInfo: any, limits?: any): GpuNativeInfo | null {
  try {
    const vendor = String(adapterInfo && adapterInfo.vendor || '');
    const description = String(adapterInfo && adapterInfo.description || '');
    const architecture = String(adapterInfo && adapterInfo.architecture || '');
    const device = String(adapterInfo && adapterInfo.device || '');
    const renderer = [description, architecture, device].filter(Boolean).join(' ');
    if (!vendor && !renderer) return null;
    let maxTexture = Number(limits && limits.maxTextureDimension2D);
    if (!Number.isFinite(maxTexture) || maxTexture <= 0) maxTexture = 16384;
    if (maxTexture > 16384) maxTexture = 32768;
    else if (maxTexture > 8192 && maxTexture < 16384) maxTexture = 8192;
    else if (maxTexture <= 8192) maxTexture = 8192;
    return { vendor, renderer, model: renderer, maxTexture, source: 'webgpu' };
  } catch (e) {
    return null;
  }
}
