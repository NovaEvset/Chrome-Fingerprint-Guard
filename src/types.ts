import type { DiagState } from './diag';

export type Platform = 'win' | 'mac' | 'linux';

export interface LocaleProfile {
  timeZone?: string;
  languages?: string[];
}

export interface PatchOptions {
  /** eTLD+1 of the top-level site, shared by all frames. */
  siteId: string;
  /** 32-byte site- or surface-specific key. */
  seed: Uint8Array;
  platform: Platform;
  /** Same-origin realm to patch. Defaults to the current globalThis. */
  realm?: any;
  diag?: DiagState;
}

export interface SiteKeys {
  siteKey: Uint8Array;
  canvas: Uint8Array;
  audio: Uint8Array;
  webgl: Uint8Array;
  fonts: Uint8Array;
  speech: Uint8Array;
}
