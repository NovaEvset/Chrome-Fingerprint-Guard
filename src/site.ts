// Top-level host, frame host and site identity for per-site fingerprint
// contexts.
//
// Fingerprint keys use the top-level hostname, plus the frame's own hostname
// when the two differ. A same-host frame shares its page key; a cross-site
// iframe receives a key that differs both from its embedder and from the same
// iframe embedded under another top-level host. Third-party cookie isolation
// uses the registrable domain (eTLD+1, including private suffixes such as
// github.io). IP literals, localhost and pages without a usable host fall back
// to the hostname or the literal 'page'.

import { getDomain } from 'tldts';

const FALLBACK_SITE_ID = 'page';

function normalizeHost(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.endsWith('.')) value = value.slice(0, -1);
  return value;
}

function hostnameFromUrl(value: string | null | undefined): string {
  if (!value) return '';
  try {
    const host = new URL(value).hostname;
    return normalizeHost(host);
  } catch (e) {
    return '';
  }
}

function topLevelHost(win: any): string {
  const { location, document } = win;
  // In a child frame, ancestorOrigins is ordered parent-first; the last entry
  // is the top-level origin.
  try {
    const ancestors = location.ancestorOrigins;
    if (ancestors && ancestors.length > 0) {
      const host = hostnameFromUrl(ancestors[ancestors.length - 1]);
      if (host) return host;
    }
  } catch (e) {}

  // A sandboxed about:blank frame can report an empty ancestorOrigins list
  // during document_start. If same-origin access to the top/parent window is
  // available, use it; cross-origin access throws and is ignored.
  try {
    if (win.top && win.top !== win) {
      const host = hostnameFromUrl(win.top.location.origin);
      if (host) return host;
    }
  } catch (e) {}

  try {
    if (win.parent && win.parent !== win) {
      const host = hostnameFromUrl(win.parent.location.origin);
      if (host) return host;
    }
  } catch (e) {}

  // A top-level document can have a cross-site referrer; use its own origin
  // before the referrer so navigation history cannot change the site context.
  try {
    if (win.top === win) {
      const origin = location.origin;
      if (origin && origin !== 'null') {
        const host = hostnameFromUrl(origin);
        if (host) return host;
      }
    }
  } catch (e) {}

  // Fallback for child frames where ancestorOrigins is unavailable: the
  // embedder URL is the closest available hint for the top-level site.
  try {
    const host = hostnameFromUrl(document.referrer);
    if (host) return host;
  } catch (e) {}

  try {
    const origin = location.origin;
    if (origin && origin !== 'null') {
      const host = hostnameFromUrl(origin);
      if (host) return host;
    }
  } catch (e) {}

  try {
    return normalizeHost(location.hostname || '');
  } catch (e) {
    return '';
  }
}

function frameOwnHost(win: any): string {
  try {
    const origin = win.location && win.location.origin;
    if (origin && origin !== 'null') {
      const host = hostnameFromUrl(origin);
      if (host) return host;
    }
  } catch (e) {}

  // A sandboxed frame has an opaque origin ("null"), while location.hostname
  // still reports the host of the frame's own URL.
  try {
    const host = normalizeHost((win.location && win.location.hostname) || '');
    if (host) return host;
  } catch (e) {}

  // about:blank and srcdoc frames have no host of their own. The immediate
  // parent origin identifies the document that created the frame.
  try {
    const ancestors = win.location && win.location.ancestorOrigins;
    if (ancestors && ancestors.length > 0) {
      const host = hostnameFromUrl(ancestors[0]);
      if (host) return host;
    }
  } catch (e) {}

  try {
    const host = hostnameFromUrl(win.document && win.document.referrer);
    if (host) return host;
  } catch (e) {}

  return '';
}

function siteIdFromHost(host: string): string {
  if (!host) return FALLBACK_SITE_ID;
  try {
    const domain = getDomain(host, { allowPrivateDomains: true });
    if (domain) {
      const normalized = normalizeHost(domain);
      if (normalized) return normalized;
    }
  } catch (e) {}
  return host || FALLBACK_SITE_ID;
}

/** Normalized top-level hostname. */
export function getTopLevelHostId(win?: any): string {
  const target = win || (typeof window !== 'undefined' ? window : globalThis);
  return topLevelHost(target) || FALLBACK_SITE_ID;
}

/**
 * Fingerprint context shared by all realms of a frame.
 *
 * Top-level and same-host frames use the top-level hostname alone. Frames
 * whose own hostname differs use `topHost|frameHost`, so a cross-site frame is
 * isolated from its embedder and from the same frame under another top-level
 * site while staying stable across reloads.
 */
export function getFingerprintContextId(win?: any): string {
  const target = win || (typeof window !== 'undefined' ? window : globalThis);
  const top = topLevelHost(target) || FALLBACK_SITE_ID;
  const own = frameOwnHost(target);
  if (!own || own === top) return top;
  return top + '|' + own;
}

/** Registrable top-level site (eTLD+1) shared by all frames of that site. */
export function getTopLevelSiteId(win?: any): string {
  const target = win || (typeof window !== 'undefined' ? window : globalThis);
  return siteIdFromHost(topLevelHost(target));
}

export function getOwnSiteId(win?: any): string {
  const target = win || (typeof window !== 'undefined' ? window : globalThis);
  try {
    const loc = target.location;
    const host = hostnameFromUrl(loc && loc.origin) || normalizeHost((loc && loc.hostname) || '');
    return siteIdFromHost(host);
  } catch (e) {
    return FALLBACK_SITE_ID;
  }
}
