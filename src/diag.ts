export type DiagApiName =
  | 'getImageData'
  | 'toDataURL'
  | 'toBlob'
  | 'convertToBlob'
  | 'transferToImageBitmap';

export type CanvasKind = 'canvas' | 'offscreen';

export interface DiagApiCounter {
  calls: number;
  protected: number;
  unprotected: number;
  canvas: number;
  offscreen: number;
}

export interface DiagSnapshot {
  siteId: string;
  frames: number;
  apis: Record<DiagApiName, DiagApiCounter>;
}

export interface DiagState {
  siteId: string;
  record(api: DiagApiName, kind: CanvasKind, wasProtected: boolean): void;
  snapshot(): DiagSnapshot;
}

const API_NAMES: DiagApiName[] = [
  'getImageData',
  'toDataURL',
  'toBlob',
  'convertToBlob',
  'transferToImageBitmap'
];

function emptyApi(): DiagApiCounter {
  return { calls: 0, protected: 0, unprotected: 0, canvas: 0, offscreen: 0 };
}

export function createDiagState(siteId: string): DiagState {
  const apis = {} as Record<DiagApiName, DiagApiCounter>;
  for (const name of API_NAMES) apis[name] = emptyApi();

  return {
    siteId,
    record(api, kind, wasProtected) {
      const counter = apis[api];
      if (!counter) return;
      counter.calls++;
      if (wasProtected) counter.protected++;
      else counter.unprotected++;
      if (kind === 'offscreen') counter.offscreen++;
      else counter.canvas++;
    },
    snapshot() {
      const out = {} as Record<DiagApiName, DiagApiCounter>;
      for (const name of API_NAMES) out[name] = { ...apis[name] };
      return { siteId, frames: 1, apis: out };
    }
  };
}

function mergeInto(base: DiagSnapshot, child: DiagSnapshot): void {
  if (!child || !child.apis) return;
  base.frames += child.frames || 1;
  for (const name of API_NAMES) {
    const dst = base.apis[name];
    const src = child.apis[name];
    if (!dst || !src) continue;
    dst.calls += src.calls || 0;
    dst.protected += src.protected || 0;
    dst.unprotected += src.unprotected || 0;
    dst.canvas += src.canvas || 0;
    dst.offscreen += src.offscreen || 0;
  }
}

/**
 * Expose a read-only snapshot for the popup. The top-frame getter also merges
 * same-origin child frames, so sandboxed iframes that the extension API cannot
 * executeScript into are still represented. Only counters are exposed.
 */
export function installDiagSnapshot(
  realm: any,
  diag: DiagState,
  children?: () => DiagSnapshot[]
): void {
  try {
    Object.defineProperty(realm, '__FP_DIAG__', {
      configurable: true,
      enumerable: false,
      get() {
        const snap = diag.snapshot();
        if (children) {
          try {
            for (const child of children()) mergeInto(snap, child);
          } catch (e) {}
        }
        return snap;
      }
    });
  } catch (e) {}
}
