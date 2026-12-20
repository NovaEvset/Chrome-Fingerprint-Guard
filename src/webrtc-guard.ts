// @ts-nocheck
// FP Guard WebRTC guard.
//
// MAIN world, document_start, all frames. It removes every page-realm path to
// the native RTCPeerConnection constructor, so a page cannot create a peer
// connection / ICE gathering / STUN/TURN request from this document.
//
// Structural limitation: an iframe/window's *initial empty document* can exist
// before Chrome injects content scripts. A parent can synchronously read
// frame.contentWindow.RTCPeerConnection before that document commits and keep
// the native constructor. This file cannot close that race; background.js
// applies chrome.privacy.network.webRTCIPHandlingPolicy as a UDP backstop and
// the popup/README document the remaining TURN/TCP gap.
//
// This file is intentionally independent of inject.js: it must still run if a
// fingerprinting surface throws during initialization. It does not read the
// per-site seed and does not touch storage.

(() => {
  'use strict';

  const G = globalThis;
  const Native = G.RTCPeerConnection || G.webkitRTCPeerConnection;
  if (typeof Native !== 'function') return; // worker / unsupported context

  const deny = () => {
    const Err = (typeof G.DOMException === 'function') ? G.DOMException : Error;
    throw new Err('WebRTC is disabled by FP Guard', 'NotAllowedError');
  };

  // Important: use a *bound* native as the Proxy target. A bound function has
  // no own .prototype, so Proxy.prototype does not expose the native
  // RTCPeerConnection.prototype (whose .constructor is the real constructor).
  // Using the native itself as the target leaks it:
  //   new (RTCPeerConnection.prototype.constructor)()
  let target;
  try {
    target = Function.prototype.bind.call(Native, null);
  } catch (e) {
    target = function RTCPeerConnection() {};
  }

  const statics = Object.create(null);
  statics.generateCertificate = deny;
  statics.startDiagnosticLogging = deny;
  statics.stopDiagnosticLogging = deny;
  statics.cancelDiagnosticLogging = deny;

  let Blocked;
  try {
    Blocked = new Proxy(target, {
      construct() { deny(); },
      apply() { deny(); },
      get(t, prop, receiver) {
        if (prop === 'name') return 'RTCPeerConnection';
        const fn = statics[prop];
        if (fn) return fn;
        return Reflect.get(t, prop, receiver);
      }
    });

    // Defensive: if a future bind implementation returns a function whose
    // prototype still points at the native constructor, never leak it.
    if (Blocked.prototype && Blocked.prototype.constructor === Native) {
      Blocked = function RTCPeerConnection() { deny(); };
    }
  } catch (e) {
    Blocked = function RTCPeerConnection() { deny(); };
  }

  const desc = {
    value: Blocked,
    writable: true,
    enumerable: false,
    configurable: true
  };

  const patch = (obj, name) => {
    try {
      if (obj && Object.prototype.hasOwnProperty.call(obj, name)) {
        Object.defineProperty(obj, name, desc);
      }
    } catch (e) {}
  };

  // These are separate own properties on window and both point at the native
  // constructor. patch both; mozRTCPeerConnection is defensive only.
  patch(G, 'RTCPeerConnection');
  patch(G, 'webkitRTCPeerConnection');
  patch(G, 'mozRTCPeerConnection');

  // Chromium does not expose Window.prototype.RTCPeerConnection, but keep this
  // for future/reference-implementation variants.
  try {
    if (G.Window && Object.prototype.hasOwnProperty.call(G.Window.prototype, 'RTCPeerConnection')) {
      Object.defineProperty(G.Window.prototype, 'RTCPeerConnection', desc);
    }
  } catch (e) {}
})();
