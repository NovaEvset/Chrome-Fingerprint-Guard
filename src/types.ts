import type { DiagState } from './diag';

export type Platform = 'win' | 'mac' | 'linux';

export interface LocaleProfile {
  timeZone?: string;
  languages?: string[];
}

export interface PatchOptions {
  /** Top-level hostname, or topHost|frameHost for a cross-site frame. */
  siteId: string;
  /** 32-byte site- or surface-specific key. */
  seed: Uint8Array;
  platform: Platform;
  /** Same-origin realm to patch. Defaults to the current globalThis. */
  realm?: any;
  diag?: DiagState;
  /** Exclude Chinese families from the spoofed font surface. */
  removeChineseFonts?: boolean;
}

export interface SiteKeys {
  siteKey: Uint8Array;
  canvas: Uint8Array;
  audio: Uint8Array;
  webgl: Uint8Array;
  fonts: Uint8Array;
  speech: Uint8Array;
}
