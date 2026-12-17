// FP Guard WebGL identity guard.
//
// MAIN world, document_start, all frames. Only the two debug strings exposed by
// WEBGL_debug_renderer_info are replaced:
//   UNMASKED_VENDOR_WEBGL   (0x9245)
//   UNMASKED_RENDERER_WEBGL (0x9246)
// VERSION, SHADING_LANGUAGE_VERSION, the extension list, numeric limits,
// readPixels and actual rendering stay native.
//
// The replacement comes from a per-platform, per-vendor model library. It must
// belong to the same vendor and the same MAX_TEXTURE_SIZE class as the real
// adapter and must not be the real model. When the library has no such entry
// (software renderers, unknown vendors, unusual limits), the native strings are
// returned unchanged.
//
// Selection is a pure function of the per-site seed, so all frames of one site
// agree and a reload keeps the same identity. A browser restart supplies a new
// session key and therefore a new selection.

import { hmacSha256, readUint32BE } from './crypto';
import type { PatchOptions, Platform } from './types';

type Brand = 'nvidia' | 'amd' | 'intel' | 'apple' | 'google' | 'microsoft' | 'unknown';

interface RendererModel {
  /** Family/model token used to reject the adapter's real model. */
  model: string;
  /** Full UNMASKED_RENDERER_WEBGL string. */
  renderer: string;
  /** MAX_TEXTURE_SIZE class this model is reported with by ANGLE/drivers. */
  maxTexture: number;
}

interface NativeInfo {
  vendor: string;
  renderer: string;
  maxTexture: number;
}

interface Spoof {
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

function resolvePlatform(options: PatchOptions): Platform {
  const requested = options && options.platform;
  if (requested === 'win' || requested === 'mac' || requested === 'linux') return requested;

  // Runtime fallback for callers that omit the field; mirrors session.ts.
  try {
    const nav = (globalThis as any).navigator || {};
    const platform = String(nav.platform || '');
    const ua = String(nav.userAgent || '');
    if (/^win/i.test(platform) || /windows/i.test(ua)) return 'win';
    if (/^mac|iphone|ipad|ipod/i.test(platform) || /mac os x|macintosh|iphone|ipad/i.test(ua)) {
      return 'mac';
    }
  } catch (e) {}
  return 'linux';
}

function detectBrand(vendor: string, renderer: string): Brand {
  const text = (vendor + ' ' + renderer).toLowerCase();
  if (/swiftshader|llvmpipe|softpipe/.test(text)) return 'google';
  if (/google inc\.\s*\(google(?: inc\.?)?\)/.test(text)) return 'google';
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

function normalizeModel(value: string): string {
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

interface WebGLState {
  key: Uint8Array;
  platform: Platform;
  resolved: boolean;
  spoof: Spoof | null;
}

let state: WebGLState | null = null;
const installedRealms = new WeakSet<object>();
const patchedPrototypes = new WeakSet<object>();

function readNative(
  context: any,
  nativeGetParameter: Function,
  nativeGetExtension: Function
): NativeInfo | null {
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
  if (typeof maxTexture !== 'number' || !Number.isFinite(maxTexture) || maxTexture <= 0) {
    return null;
  }

  return { vendor, renderer, maxTexture };
}

function chooseSpoof(info: NativeInfo, current: WebGLState): Spoof | null {
  const brand = detectBrand(info.vendor, info.renderer);
  if (brand === 'unknown') return null;

  const library = GPU_LIBRARY[current.platform];
  const models = library && library[brand];
  if (!models || models.length === 0) return null;

  const nativeModel = normalizeModel(info.renderer);
  const candidates = models.filter((entry) => (
    entry.maxTexture === info.maxTexture &&
    entry.renderer !== info.renderer &&
    normalizeModel(entry.model) !== nativeModel
  ));
  if (candidates.length === 0) return null;

  const label = 'webgl|' + current.platform + '|' + brand + '|' + info.maxTexture +
    '|' + info.vendor + '|' + info.renderer;
  const index = selectIndex(current.key, label, candidates.length);
  if (index < 0) return null;

  return {
    vendor: makeVendor(info.vendor, brand),
    renderer: candidates[index].renderer
  };
}

function choiceFor(
  context: any,
  nativeGetParameter: Function,
  nativeGetExtension: Function
): Spoof | null {
  const current = state;
  if (!current) return null;
  if (current.resolved) return current.spoof;

  const info = readNative(context, nativeGetParameter, nativeGetExtension);
  if (!info) return null;

  current.resolved = true;
  current.spoof = chooseSpoof(info, current);
  return current.spoof;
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
          if (spoof) {
            return pname === GL_UNMASKED_VENDOR ? spoof.vendor : spoof.renderer;
          }
        }
      } catch (e) {}
      return Reflect.apply(target, thisArg, args);
    }
  });
}

/**
 * Install the WebGL vendor/renderer guard. Synchronous; safe to call once per
 * document at document_start. Calling it again replaces the site state without
 * stacking another wrapper.
 */
export function installWebGLProtection(options: PatchOptions): void {
  try {
    const seed = options && options.seed instanceof Uint8Array
      ? options.seed
      : new Uint8Array(0);

    state = {
      key: hmacSha256(seed, 'fp-guard/webgl/selection-v1'),
      platform: resolvePlatform(options),
      resolved: false,
      spoof: null
    };

    const realm = (options && options.realm) || globalThis;
    if (installedRealms.has(realm)) return;
    installedRealms.add(realm);

    const G: any = realm;
    patchPrototype(G.WebGLRenderingContext && G.WebGLRenderingContext.prototype);
    patchPrototype(G.WebGL2RenderingContext && G.WebGL2RenderingContext.prototype);
  } catch (e) {}
}
