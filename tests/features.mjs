// End-to-end checks for the 0.7 environment features in the userscript.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchBrowser } from './browser.mjs';
import { INJECT, initScript } from './manager.mjs';

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS  ' + name);
  else {
    failures++;
    console.error('FAIL  ' + name + (detail !== undefined ? '  [' + detail + ']' : ''));
  }
}
function warn(message) { console.warn('WARN  ' + message); }


function probeNativeSurface(target) {
  return target.evaluate(() => {
    const nativeCode = /\{\s*\[native code\]\s*\}\s*$/;
    const isNative = (fn) => typeof fn === 'function' &&
      nativeCode.test(Function.prototype.toString.call(fn));
    const navProto = Navigator.prototype;
    const getterNames = ['userAgent', 'appVersion', 'platform', 'vendor',
      'language', 'languages', 'userAgentData'];
    const getters = getterNames.map((prop) => {
      const desc = Object.getOwnPropertyDescriptor(navProto, prop);
      if (!desc || typeof desc.get !== 'function') return { prop, missing: true };
      let fake = 'no-throw';
      try { desc.get.call(Object.create(navProto)); } catch (e) { fake = e.name; }
      return {
        prop, native: isNative(desc.get),
        ownPrototype: Object.prototype.hasOwnProperty.call(desc.get, 'prototype'),
        fake
      };
    });
    const methods = [
      ['Date.getTimezoneOffset', Date.prototype.getTimezoneOffset],
      ['Date.toString', Date.prototype.toString],
      ['Permissions.query', Permissions.prototype.query]
    ].map(([name, fn]) => ({
      name, native: isNative(fn),
      ownPrototype: Object.prototype.hasOwnProperty.call(fn, 'prototype')
    }));
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(iframe);
    const child = iframe.contentWindow;
    const read = (win) => ({
      userAgent: win.navigator.userAgent,
      platform: win.navigator.platform,
      languages: Array.from(win.navigator.languages),
      hardwareConcurrency: win.navigator.hardwareConcurrency,
      deviceMemory: win.navigator.deviceMemory,
      screen: win.screen.width + 'x' + win.screen.height,
      timeZone: win.Intl.DateTimeFormat().resolvedOptions().timeZone,
      offset: new win.Date().getTimezoneOffset()
    });
    const main = read(window);
    const frame = child ? read(child) : null;
    if (iframe.parentNode) iframe.remove();
    return {
      getters, methods, main, frame,
      ownNavigator: Object.getOwnPropertyNames(navigator),
      ownScreen: Object.getOwnPropertyNames(screen)
    };
  });
}

function nativeSurfaceOk(native) {
  return native.getters.every((item) => !item.missing && item.native &&
      !item.ownPrototype && item.fake === 'TypeError') &&
    native.methods.every((item) => item.native && !item.ownPrototype) &&
    native.ownNavigator.length === 0 && native.ownScreen.length === 0 &&
    JSON.stringify(native.main) === JSON.stringify(native.frame);
}

function probeSpeech(target) {
  return target.evaluate(() => {
    if (typeof SpeechSynthesisVoice === 'undefined' ||
        typeof SpeechSynthesis === 'undefined' ||
        typeof SpeechSynthesisUtterance === 'undefined' ||
        typeof speechSynthesis === 'undefined') {
      return { available: false };
    }
    const nativeCode = /\{\s*\[native code\]\s*\}\s*$/;
    const isNative = (fn) => typeof fn === 'function' &&
      nativeCode.test(Function.prototype.toString.call(fn));
    const mapVoice = (voice) => ({
      name: voice.name, lang: voice.lang, voiceURI: voice.voiceURI,
      localService: voice.localService, default: voice.default
    });
    const list = speechSynthesis.getVoices();
    const list2 = speechSynthesis.getVoices();
    const list3 = speechSynthesis.getVoices();
    if (list3.length) list3.push('mutated');
    const mutationSafe = speechSynthesis.getVoices().length === list.length;
    const readWindow = (win) => Array.from(win.speechSynthesis.getVoices()).map(mapVoice);
    const voices = list.map(mapVoice);
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(iframe);
    const child = iframe.contentWindow;
    const frame = child ? readWindow(child) : null;
    if (iframe.parentNode) iframe.remove();
    const first = list[0];
    const voiceProto = SpeechSynthesisVoice.prototype;
    const getterNative = ['voiceURI', 'name', 'lang', 'localService', 'default'].map((prop) => {
      const desc = Object.getOwnPropertyDescriptor(voiceProto, prop);
      return !!desc && isNative(desc.get) &&
        !Object.prototype.hasOwnProperty.call(desc.get, 'prototype');
    });
    let fakeGetter = 'no-throw';
    try { Object.getOwnPropertyDescriptor(voiceProto, 'lang').get.call({}); }
    catch (e) { fakeGetter = e.name; }
    let fakeGetVoices = 'no-throw';
    try { SpeechSynthesis.prototype.getVoices.call({}); }
    catch (e) { fakeGetVoices = e.name; }
    let fakeSpeak = 'no-throw';
    try { SpeechSynthesis.prototype.speak.call({}, new SpeechSynthesisUtterance('probe')); }
    catch (e) { fakeSpeak = e.name; }
    const methodsNative = [SpeechSynthesis.prototype.getVoices, SpeechSynthesis.prototype.speak]
      .map((fn) => isNative(fn) && !Object.prototype.hasOwnProperty.call(fn, 'prototype'));
    const utterance = new SpeechSynthesisUtterance('probe');
    const initialLang = utterance.lang;
    let assigned = null;
    let bad = null;
    let cleared = null;
    try {
      if (first) {
        utterance.voice = first;
        assigned = utterance.voice === first;
      }
    } catch (e) { assigned = e.name; }
    try { utterance.voice = {}; bad = 'no-throw'; }
    catch (e) { bad = e.name; }
    try { utterance.voice = null; cleared = utterance.voice === null; }
    catch (e) { cleared = e.name; }
    const spoken = new SpeechSynthesisUtterance('probe');
    if (first) spoken.voice = first;
    let speak = 'ok';
    try { speechSynthesis.speak(spoken); speechSynthesis.cancel(); }
    catch (e) { speak = e.name; }
    const hiddenLang = spoken.lang;
    spoken.lang = 'fr-FR';
    const explicitLang = spoken.lang;
    try { speechSynthesis.speak(spoken); speechSynthesis.cancel(); }
    catch (e) {}
    const explicitAfterSpeak = spoken.lang;
    spoken.lang = '';
    try { speechSynthesis.speak(spoken); speechSynthesis.cancel(); }
    catch (e) {}
    const unsetAgain = spoken.lang;
    spoken.lang = spoken.lang;
    try { speechSynthesis.speak(spoken); speechSynthesis.cancel(); }
    catch (e) {}
    const afterCopy = spoken.lang;
    return {
      voices, frame,
      protocol: {
        array: Array.isArray(list),
        fresh: list !== list2,
        mutationSafe,
        stable: list.length > 0 && list[0] === list2[0],
        frozen: Object.isFrozen(list),
        tag: first ? Object.prototype.toString.call(first) : null,
        instance: first ? first instanceof SpeechSynthesisVoice : null,
        ownProps: first ? Object.getOwnPropertyNames(first).length : null,
        proto: first ? Object.getPrototypeOf(first) === voiceProto : null
      },
      getterNative, fakeGetter, fakeGetVoices, fakeSpeak, methodsNative,
      voice: { initialLang, assigned, bad, cleared, speak, hiddenLang, explicitLang,
        explicitAfterSpeak, unsetAgain, afterCopy }
    };
  });
}

function speechUnavailable(speech) {
  return !!speech && speech.available === false;
}

function speechNativeAppearanceOk(speech) {
  if (speechUnavailable(speech)) return true;
  return !!speech && speech.getterNative.every(Boolean) &&
    speech.methodsNative.every(Boolean) && speech.fakeGetter === 'TypeError' &&
    speech.fakeGetVoices === 'TypeError' && speech.fakeSpeak === 'TypeError' &&
    speech.protocol.array && speech.protocol.fresh && speech.protocol.mutationSafe &&
    !speech.protocol.frozen;
}

function speechConsistentOk(speech, locale) {
  if (speechUnavailable(speech)) return true;
  if (!speechNativeAppearanceOk(speech)) return false;
  const p = speech.protocol;
  const u = speech.voice;
  const v = speech.voices;
  return p.tag === '[object SpeechSynthesisVoice]' && p.instance === true &&
    p.ownProps === 0 && p.proto === true && p.stable === true &&
    v.length > 0 && v.every((voice) => voice.lang === locale) &&
    v.every((voice) => voice.voiceURI === voice.name) &&
    v.filter((voice) => voice.default).length === 1 && v[0].default === true &&
    u.initialLang === '' && u.assigned === true && u.bad === 'TypeError' &&
    u.cleared === true && u.speak === 'ok' && u.hiddenLang === '' &&
    u.explicitLang === 'fr-FR' && u.explicitAfterSpeak === 'fr-FR' && u.unsetAgain === '' &&
    u.afterCopy === '' &&
    JSON.stringify(v) === JSON.stringify(speech.frame);
}

function speechLanguagesSync(speech, languages) {
  if (speechUnavailable(speech)) return true;
  const primary = String((languages && languages[0]) || '').split('-')[0].toLowerCase();
  return !!speech && !!primary && speech.voices.length > 0 &&
    speech.voices.every((voice) => String(voice.lang || '').split('-')[0].toLowerCase() === primary);
}

function probeBlobWorker(target, workerOptions) {
  return target.evaluate((options) => new Promise((resolve) => {
    const code = `const value = {
      language: navigator.language,
      languages: Array.from(navigator.languages),
      languageFrozen: Object.isFrozen(navigator.languages),
      languageStable: navigator.languages === navigator.languages,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      offset: new Date(Date.now()).getTimezoneOffset(),
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      globalPrivacyControl: navigator.globalPrivacyControl
    };
    onmessage = (event) => { value.doubled = event.data * 2; postMessage(value); };`;
    const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = options ? new Worker(blobUrl, options) : new Worker(blobUrl);
    const timer = setTimeout(() => {
      worker.terminate(); URL.revokeObjectURL(blobUrl); resolve({ timeout: true });
    }, 5000);
    worker.onmessage = (event) => {
      clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(blobUrl);
      resolve({
        ...event.data,
        workerNative: Function.prototype.toString.call(Worker).includes('[native code]')
      });
    };
    worker.onerror = (event) => {
      clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(blobUrl);
      resolve({ error: event.message || 'worker error' });
    };
    worker.postMessage(21);
  }), workerOptions || null);
}

function workerMatches(worker, state) {
  return !!worker && !worker.error && !worker.timeout &&
    worker.language === state.language &&
    worker.languages.join(',') === state.languages.join(',') &&
    worker.languageFrozen && worker.languageStable &&
    worker.timeZone === state.timeZone &&
    worker.offset === state.offset &&
    worker.platform === state.platform &&
    worker.userAgent === state.ua &&
    worker.globalPrivacyControl === true &&
    worker.doubled === 42 && worker.workerNative;
}

function probeTrustedWorker(target) {
  return target.evaluate(() => window.__ttWorker(`const value = {
    language: navigator.language,
    languages: Array.from(navigator.languages),
    languageFrozen: Object.isFrozen(navigator.languages),
    languageStable: navigator.languages === navigator.languages,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    offset: new Date(Date.now()).getTimezoneOffset(),
    platform: navigator.platform,
    userAgent: navigator.userAgent,
    globalPrivacyControl: navigator.globalPrivacyControl
  };
  onmessage = (event) => { value.doubled = event.data * 2; postMessage(value); };`));
}

const metadata = INJECT.split('// ==/UserScript==')[0];
check('metadata grants cross-origin IP lookup and request rules',
  /@grant\s+GM_xmlhttpRequest/.test(metadata) && /@connect\s+ipwho\.is/.test(metadata) &&
  /@grant\s+GM_webRequest/.test(metadata));

const TOKYO = {
  success: true, ip: '203.0.113.7', country_code: 'JP', region: 'Tokyo', city: 'Tokyo',
  timezone: { id: 'Asia/Tokyo' }, latitude: 35.68, longitude: 139.76
};
const NEWYORK = {
  success: true, ip: '198.51.100.24', country_code: 'US', region: 'New York', city: 'New York',
  timezone: { id: 'America/New_York' }, latitude: 40.71, longitude: -74.0
};

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpguard-tm-cert-'));
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', path.join(certDir, 'key.pem'),
  '-out', path.join(certDir, 'cert.pem'),
  '-days', '1', '-subj', '/CN=example.test',
  '-addext', 'subjectAltName=DNS:*.example.test,DNS:*.example2.test,DNS:*.other.test'
], { stdio: 'ignore' });
const server = https.createServer({
  key: fs.readFileSync(path.join(certDir, 'key.pem')),
  cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
}, (req, res) => {
  const u = new URL(req.url, 'https://x');
  const port = server.address().port;
  if (u.pathname === '/top') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><body><iframe id="frame3p" src="https://b.example2.test:${port}/frame"></iframe></body>`);
    return;
  }
  if (u.pathname === '/tt') {
    res.writeHead(200, {
      'content-type': 'text/html',
      'content-security-policy': "default-src 'self'; script-src 'nonce-tt' 'unsafe-eval'; " +
        "worker-src blob:; require-trusted-types-for 'script'; trusted-types default"
    });
    res.end(`<!doctype html><body><script nonce="tt">
      window.__ttWorker = (code) => new Promise((resolve) => {
        const policy = window.__ttPolicy || (window.__ttPolicy = trustedTypes.createPolicy('default', {
          createScriptURL: (value) => value
        }));
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        const trusted = policy.createScriptURL(url);
        const worker = new Worker(trusted);
        const timer = setTimeout(() => { worker.terminate(); resolve({ timeout: true }); }, 5000);
        worker.onmessage = (event) => {
          clearTimeout(timer); worker.terminate();
          resolve({
            ...event.data,
            workerNative: Function.prototype.toString.call(Worker).includes('[native code]')
          });
        };
        worker.onerror = (event) => {
          clearTimeout(timer); worker.terminate();
          resolve({ error: event.message || 'worker error' });
        };
        worker.postMessage(21);
      });
    </script></body>`);
    return;
  }
  if (u.pathname === '/frame') {
    res.writeHead(200, {
      'content-type': 'text/html',
      'set-cookie': 'third=1; Path=/; SameSite=None; Secure'
    });
    res.end(`<!doctype html><body><script>document.cookie='jsthird=3; Path=/; SameSite=None; Secure';</script></body>`);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html>ok');
});
await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
const url = `https://a.example.test:${server.address().port}/top`;

const browser = await launchBrowser(['--ignore-certificate-errors', '--enable-unsafe-webgpu']);
let context = null;
try {
  context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  await context.addInitScript({ content: initScript({ languageSpoof: true }, true, TOKYO) });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => {
    try { return JSON.parse(localStorage.getItem('profileState') || 'null')?.profile?.ip === '203.0.113.7'; }
    catch (e) { return false; }
  });
  const requests = await page.evaluate(() => window.gmRequests || []);
  check('automatic IP lookup uses GM_xmlhttpRequest and stores the profile',
    requests.includes('https://ipwho.is/'), JSON.stringify(requests));

  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(300);
  const state = await page.evaluate(() => ({
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language, languages: Array.from(navigator.languages),
    offset: new Date().getTimezoneOffset(),
    ua: navigator.userAgent, platform: navigator.platform
  }));
  check('stored profile controls timezone and language after reload',
    state.timeZone === 'Asia/Tokyo' && state.language === 'ja-JP' &&
    state.languages.join(',') === 'ja-JP,ja' && state.offset === -540,
    JSON.stringify(state));
  const storedSpeech = await probeSpeech(page);
  check('stored profile syncs speech synthesis language',
    speechConsistentOk(storedSpeech, 'ja-JP') &&
    speechLanguagesSync(storedSpeech, state.languages),
    JSON.stringify(storedSpeech));

  const geo = await page.evaluate(() => new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy, isPosition: pos instanceof GeolocationPosition,
        isCoords: pos.coords instanceof GeolocationCoordinates
      }),
      (err) => resolve({ error: err.code })
    );
  }));
  check('Geolocation returns synthetic coordinates in the IP region',
    geo.isPosition && geo.isCoords && geo.accuracy === 5000 &&
    Math.abs(geo.latitude - 35.6544) < 0.05 &&
    Math.abs(geo.longitude - 139.7447) < 0.05, JSON.stringify(geo));
  check('Geolocation permission state is granted',
    await page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state) === 'granted');

  const geometry = await page.evaluate(() => {
    const g = globalThis.__FP_GEOMETRY__;
    return g ? {
      corrected: g.corrected, platform: g.platform, reasons: g.reasons,
      reported: g.reported,
      media: matchMedia('(device-width: ' + g.reported.screenWidth + 'px)').matches
    } : null;
  });
  const gr = geometry && geometry.reported;
  check('headless impossible geometry is corrected with consistent media query',
    !!gr && geometry.corrected && gr.outerWidth > gr.innerWidth &&
    gr.outerHeight > gr.innerHeight && gr.outerWidth <= gr.availWidth &&
    gr.outerHeight <= gr.availHeight && gr.availWidth <= gr.screenWidth &&
    gr.availHeight <= gr.screenHeight && geometry.media &&
    gr.screenX >= 0 && gr.screenY >= 0, JSON.stringify(geometry));

  const gpc = await page.evaluate(() => {
    const desc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'globalPrivacyControl');
    let fake = 'no-throw';
    try { desc.get.call(Object.create(Navigator.prototype)); } catch (e) { fake = e.name; }
    return {
      value: navigator.globalPrivacyControl,
      native: !!desc && typeof desc.get === 'function' &&
        /\[native code\]/.test(Function.prototype.toString.call(desc.get)),
      name: desc && typeof desc.get === 'function' ? desc.get.name : null,
      fake
    };
  });
  check('GPC signal is exposed through navigator.globalPrivacyControl',
    gpc.value === true && gpc.native && gpc.name === 'get globalPrivacyControl' &&
    gpc.fake === 'TypeError', JSON.stringify(gpc));

  const androidContext = await browser.newContext({
    viewport: { width: 360, height: 640 },
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36'
  });
  try {
    await androidContext.addInitScript({ content: `(() => {
      for (const prop of ['outerWidth', 'outerHeight']) {
        Object.defineProperty(window, prop, {
          configurable: true, enumerable: true, get() { return 0; }
        });
      }
    })();` });
    await androidContext.addInitScript({ content: initScript({}, false, TOKYO) });
    const androidPage = await androidContext.newPage();
    await androidPage.goto(url, { waitUntil: 'load' });
    const androidGeometry = await androidPage.evaluate(() => {
      const g = globalThis.__FP_GEOMETRY__;
      return g ? {
        corrected: g.corrected, platform: g.platform, reasons: g.reasons,
        reported: g.reported, inner: [innerWidth, innerHeight],
        outer: [outerWidth, outerHeight],
        screen: [screen.width, screen.height],
        avail: [screen.availWidth, screen.availHeight],
        position: [screenX, screenY]
      } : null;
    });
    const ar = androidGeometry && androidGeometry.reported;
    check('Android WebView impossible geometry is corrected',
      !!ar && androidGeometry.platform === 'android' && androidGeometry.corrected &&
      ar.outerWidth > ar.innerWidth && ar.outerHeight > ar.innerHeight &&
      ar.outerWidth <= ar.availWidth && ar.outerHeight <= ar.availHeight &&
      ar.availWidth <= ar.screenWidth && ar.availHeight <= ar.screenHeight &&
      ar.screenX >= 0 && ar.screenY >= 0 &&
      ar.screenX + ar.outerWidth <= ar.screenWidth &&
      ar.screenY + ar.outerHeight <= ar.screenHeight &&
      androidGeometry.outer[0] === ar.outerWidth &&
      androidGeometry.screen[0] === ar.screenWidth,
      JSON.stringify(androidGeometry));
  } finally {
    await androidContext.close().catch(() => {});
  }

  const probeGpu = (target) => target.evaluate(async () => {
    let adapter = null;
    if (navigator.gpu) {
      try {
        const a = await navigator.gpu.requestAdapter();
        if (a) adapter = {
          vendor: a.info.vendor, architecture: a.info.architecture,
          device: a.info.device, description: a.info.description
        };
      } catch (e) { adapter = { error: String(e && e.message || e) }; }
    }
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    let webgl = null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) webgl = {
        vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
        renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      };
    }
    return { adapter, webgl };
  });
  const plainPage = await browser.newPage();
  await plainPage.goto(url, { waitUntil: 'load' });
  const baselineGpu = await probeGpu(plainPage);
  await plainPage.close();
  const gpu = await probeGpu(page);
  check('WebGL vendor and renderer stay native',
    JSON.stringify(gpu.webgl) === JSON.stringify(baselineGpu.webgl),
    JSON.stringify({ baselineGpu, gpu }));
  if (baselineGpu.adapter && !baselineGpu.adapter.error) {
    check('WebGPU adapter info stays native',
      JSON.stringify(gpu.adapter) === JSON.stringify(baselineGpu.adapter),
      JSON.stringify({ baselineGpu, gpu }));
  } else {
    warn('WebGPU adapter unavailable; native comparison skipped');
  }
  check('WebGL spoofing is absent from the userscript bundle',
    !/installWebGLProtection|installWebGPUProtection/.test(
      fs.readFileSync(new URL('../fp-guard.user.js', import.meta.url), 'utf8')));

  const frame = page.frames().find((f) => {
    try { return new URL(f.url()).hostname === 'b.example2.test'; } catch (e) { return false; }
  });
  check('third-party iframe exists for cookie baseline', !!frame);
  if (frame) {
    await frame.waitForLoadState('load');
    await page.waitForTimeout(300);
    const cookies = await context.cookies();
    check('without blocking, third-party cookies exist in the browser',
      cookies.some((c) => c.name === 'third' && c.domain === 'b.example2.test') &&
      cookies.some((c) => c.name === 'jsthird'));
    check('without blocking, third-party script reads document.cookie',
      (await frame.evaluate(() => document.cookie)).includes('third=1'));
  }

  const nativeContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await nativeContext.addInitScript({ content: initScript({ ipSpoof: false }, true, TOKYO) });
  const nativePage = await nativeContext.newPage();
  await nativePage.goto(url, { waitUntil: 'load' });
  await nativePage.waitForTimeout(300);
  const nativeState = await nativePage.evaluate(async () => ({
    language: navigator.language,
    languages: Array.from(navigator.languages),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    offset: new Date().getTimezoneOffset(),
    permission: (await navigator.permissions.query({ name: 'geolocation' })).state
  }));
  const nativeSpeech = await probeSpeech(nativePage);
  check('native speech synthesis keeps native API appearance',
    speechUnavailable(nativeSpeech) ||
    (speechNativeAppearanceOk(nativeSpeech) &&
    nativeSpeech.voice.initialLang === '' &&
    nativeSpeech.voice.explicitLang === 'fr-FR'),
    JSON.stringify(nativeSpeech));
  const defaultStored = await nativePage.evaluate(() => localStorage.getItem('languageSpoof'));
  await nativePage.evaluate(() => menu.open());
  await nativePage.getByRole('dialog').waitFor();
  const defaultBefore = {
    ipSpoof: await nativePage.locator('#ipSpoof').isChecked(),
    languageSpoof: await nativePage.locator('#languageSpoof').isChecked()
  };
  await nativePage.locator('#ipSpoof').check();
  await Promise.all([
    nativePage.waitForEvent('load'),
    nativePage.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await nativePage.waitForTimeout(300);
  await nativePage.evaluate(() => menu.open());
  await nativePage.getByRole('dialog').waitFor();
  const defaultAfter = {
    ipSpoof: await nativePage.locator('#ipSpoof').isChecked(),
    languageSpoof: await nativePage.locator('#languageSpoof').isChecked()
  };
  check('language spoof stays off by default when timezone is enabled',
    defaultStored === null &&
    defaultBefore.ipSpoof === false && defaultBefore.languageSpoof === false &&
    defaultAfter.ipSpoof === true && defaultAfter.languageSpoof === false,
    JSON.stringify({ defaultStored, defaultBefore, defaultAfter }));
  await nativeContext.close();

  const configContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    await configContext.addInitScript({
      content: initScript({}, true, TOKYO)
        .replace('languageSpoof: false', 'languageSpoof: true')
        .replace('uaPreset: 0', 'uaPreset: 1')
        .replace('removeChineseFonts: false', 'removeChineseFonts: true')
        .replace('blockTrackers: false', 'blockTrackers: true')
    });
    const configPage = await configContext.newPage();
    await configPage.goto(url, { waitUntil: 'load' });
    await configPage.waitForFunction(() => {
      try { return JSON.parse(localStorage.getItem('profileState') || 'null')?.profile?.ip === '203.0.113.7'; }
      catch (e) { return false; }
    });
    await configPage.reload({ waitUntil: 'load' });
    await configPage.waitForTimeout(300);
    const configState = await configPage.evaluate(() => ({
      language: navigator.language, languages: Array.from(navigator.languages),
      platform: navigator.platform, ua: navigator.userAgent
    }));
    check('top-level FP_CONFIG bool and numeric UA preset control settings',
      configState.language === 'ja-JP' &&
      configState.languages.join(',') === 'ja-JP,ja' &&
      configState.platform === 'Win32' &&
      configState.ua.includes('Windows NT 10.0; Win64; x64'),
      JSON.stringify(configState));
    const chineseFonts = await configPage.evaluate(() => ({
      yahei: document.fonts.check('16px "Microsoft YaHei"'),
      simsun: document.fonts.check('16px "SimSun"'),
      fangsong: document.fonts.check('16px "FangSong"'),
      jhenghei: document.fonts.check('16px "Microsoft JhengHei"'),
      segoe: document.fonts.check('16px "Segoe UI"'),
      arial: document.fonts.check('16px "Arial"')
    }));
    check('removeChineseFonts removes Chinese fonts from spoofed list',
      chineseFonts.yahei === false && chineseFonts.simsun === false &&
      chineseFonts.fangsong === false && chineseFonts.jhenghei === false &&
      chineseFonts.segoe === true && chineseFonts.arial === true,
      JSON.stringify(chineseFonts));
    const trackerBlock = await configPage.evaluate(async () => {
      let fetchResult = 'allowed';
      try {
        await fetch('https://www.google-analytics.com/collect');
      } catch (e) {
        fetchResult = e && e.message === 'Failed to fetch' ? 'blocked' : String(e);
      }
      const xhrResult = await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        let errored = false;
        let finished = false;
        const done = (value) => {
          if (finished) return;
          finished = true;
          resolve(value);
        };
        xhr.addEventListener('error', () => { errored = true; });
        xhr.addEventListener('loadend', () => done(errored ? 'error' : 'loadend-without-error'));
        xhr.open('GET', 'https://hm.baidu.com/hm.js');
        xhr.send();
        setTimeout(() => done('timeout'), 1500);
      });
      const imageResult = await new Promise((resolve) => {
        const image = new Image();
        let finished = false;
        const done = (value) => {
          if (finished) return;
          finished = true;
          resolve(value);
        };
        image.addEventListener('error', () =>
          done(image.hasAttribute('src') ? 'error-with-src' : 'error'));
        image.src = 'https://bat.bing.com/bat.js';
        setTimeout(() => done('timeout'), 1500);
      });
      const scriptResult = await new Promise((resolve) => {
        const script = document.createElement('script');
        let finished = false;
        const done = (value) => {
          if (finished) return;
          finished = true;
          resolve(value);
        };
        script.addEventListener('error', () =>
          done(script.hasAttribute('src') ? 'error-with-src' : 'error'));
        script.src = 'https://analytics.tiktok.com/i18n/pixel/events.js';
        setTimeout(() => done('timeout'), 1500);
      });
      const setAttributeResult = await new Promise((resolve) => {
        const image = document.createElement('img');
        let finished = false;
        const done = (value) => {
          if (finished) return;
          finished = true;
          resolve(value);
        };
        image.addEventListener('error', () =>
          done(image.hasAttribute('src') ? 'error-with-src' : 'error'));
        image.setAttribute('src', 'https://doubleclick.net/pixel.gif');
        setTimeout(() => done('timeout'), 1500);
      });
      let regularFetch = 'error';
      try {
        regularFetch = (await fetch(location.origin + '/ok')).status;
      } catch (e) {
        regularFetch = 'error:' + e.message;
      }
      const rules = window.gmWebRequestRules || [];
      return {
        fetchResult, xhrResult,
        beacon: navigator.sendBeacon('https://hm.baidu.com/hm.js', 'x'),
        imageResult, scriptResult, setAttributeResult, regularFetch,
        webRequest: {
          count: rules.length,
          allCancel: rules.length > 0 && rules.every((rule) => rule.action === 'cancel'),
          selectors: rules.map((rule) => rule.selector)
        }
      };
    });
    check('blockTrackers blocks tracker APIs and configures request rules',
      trackerBlock.fetchResult === 'blocked' && trackerBlock.xhrResult === 'error' &&
      trackerBlock.beacon === false && trackerBlock.imageResult === 'error' &&
      trackerBlock.scriptResult === 'error' && trackerBlock.setAttributeResult === 'error' &&
      trackerBlock.regularFetch === 200 &&
      trackerBlock.webRequest.allCancel &&
      ['*://*.google-analytics.com/*', '*://*.doubleclick.net/*',
        '*://*.connect.facebook.net/*', '*://*.bat.bing.com/*',
        '*://*.analytics.tiktok.com/*', '*://*.hm.baidu.com/*',
        '*://*.hotjar.com/*', '*://*.facebook.com/tr*', '*://*.google.com/ads/*']
        .every((selector) => trackerBlock.webRequest.selectors.includes(selector)),
      JSON.stringify(trackerBlock));
    await configPage.evaluate(() => {
      localStorage.setItem('languageSpoof', 'false');
      localStorage.setItem('uaPreset', JSON.stringify('mac'));
    });
    await configPage.reload({ waitUntil: 'load' });
    await configPage.waitForTimeout(300);
    const legacyIgnored = await configPage.evaluate(() => ({
      language: navigator.language, platform: navigator.platform
    }));
    check('legacy per-option storage keys do not override FP_CONFIG',
      legacyIgnored.language === 'ja-JP' && legacyIgnored.platform === 'Win32',
      JSON.stringify(legacyIgnored));
  } finally {
    await configContext.close().catch(() => {});
  }

  const readLocaleState = () => page.evaluate(async () => ({
    language: navigator.language,
    languages: Array.from(navigator.languages),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    offset: new Date().getTimezoneOffset(),
    permission: (await navigator.permissions.query({ name: 'geolocation' })).state
  }));

  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  check('panel exposes settings, profile and UA controls',
    (await page.getByRole('checkbox').count()) === 13 &&
    (await page.locator('#uaPreset option').count()) === 4 &&
    (await page.locator('#webgl').count()) === 0 &&
    !await page.locator('#blockTrackers').isChecked() &&
    !await page.locator('#removeChineseFonts').isChecked() &&
    await page.locator('#fixWindowSize').isChecked() &&
    await page.locator('#globalPrivacyControl').isChecked() &&
    (await page.locator('#profile-status').innerText()).includes('203.0.113.7') &&
    (await page.locator('#profile-status').innerText()).includes('Asia/Tokyo') &&
    (await page.locator('dialog').innerText()).includes('页面 Cookie'),
    await page.locator('dialog').innerText());

  await page.locator('#languageSpoof').uncheck();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  const timeZoneOnly = await readLocaleState();
  const timeZoneOnlySurface = await probeNativeSurface(page);
  const timeZoneOnlyWorker = await probeBlobWorker(page);
  check('timezone and geolocation stay active when language is off',
    timeZoneOnly.timeZone === 'Asia/Tokyo' && timeZoneOnly.offset === -540 &&
    timeZoneOnly.language === nativeState.language &&
    timeZoneOnly.languages.join(',') === nativeState.languages.join(',') &&
    timeZoneOnly.locale === nativeState.locale &&
    timeZoneOnly.permission === 'granted' && nativeSurfaceOk(timeZoneOnlySurface),
    JSON.stringify({ timeZoneOnly, nativeState }));
  check('Blob worker keeps timezone when language is off',
    timeZoneOnlyWorker.timeZone === 'Asia/Tokyo' && timeZoneOnlyWorker.offset === -540 &&
    timeZoneOnlyWorker.language === nativeState.language &&
    timeZoneOnlyWorker.languages.join(',') === nativeState.languages.join(','),
    JSON.stringify(timeZoneOnlyWorker));
  const timeZoneOnlySpeech = await probeSpeech(page);
  check('timezone-only mode leaves speech synthesis native',
    speechUnavailable(timeZoneOnlySpeech) ||
    (speechNativeAppearanceOk(timeZoneOnlySpeech) &&
    JSON.stringify(timeZoneOnlySpeech.voices) === JSON.stringify(nativeSpeech.voices)),
    JSON.stringify({ timeZoneOnlySpeech, nativeSpeech }));

  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  await page.locator('#ipSpoof').uncheck();
  await page.locator('#languageSpoof').check();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  const languageOnly = await readLocaleState();
  const languageOnlySurface = await probeNativeSurface(page);
  const languageOnlyWorker = await probeBlobWorker(page);
  check('language stays active when timezone and geolocation are off',
    languageOnly.language === 'ja-JP' &&
    languageOnly.languages.join(',') === 'ja-JP,ja' &&
    languageOnly.locale === 'ja-JP' &&
    languageOnly.timeZone === nativeState.timeZone &&
    languageOnly.offset === nativeState.offset &&
    languageOnly.permission === nativeState.permission &&
    nativeSurfaceOk(languageOnlySurface),
    JSON.stringify({ languageOnly, nativeState }));
  check('Blob worker keeps language when timezone is off',
    languageOnlyWorker.language === 'ja-JP' &&
    languageOnlyWorker.languages.join(',') === 'ja-JP,ja' &&
    languageOnlyWorker.timeZone === nativeState.timeZone &&
    languageOnlyWorker.offset === nativeState.offset,
    JSON.stringify(languageOnlyWorker));
  const languageOnlySpeech = await probeSpeech(page);
  check('language-only mode spoofs speech synthesis voices',
    speechConsistentOk(languageOnlySpeech, 'ja-JP') &&
    speechLanguagesSync(languageOnlySpeech, languageOnly.languages),
    JSON.stringify(languageOnlySpeech));

  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  await page.locator('#ipSpoof').check();
  await page.locator('#languageSpoof').check();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();

  await page.locator('#uaPreset').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  const macState = await page.evaluate(() => ({
    ua: navigator.userAgent, platform: navigator.platform,
    language: navigator.language, languages: Array.from(navigator.languages),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    offset: new Date(Date.now()).getTimezoneOffset()
  }));
  check('UA preset updates JS identity',
    macState.ua.includes('Macintosh; Intel Mac OS X 10_15_7') &&
    macState.platform === 'MacIntel', JSON.stringify(macState));
  const macSpeech = await probeSpeech(page);
  check('speech synthesis voices follow the macOS UA preset',
    speechUnavailable(macSpeech) ||
    (speechConsistentOk(macSpeech, 'ja-JP') &&
    speechLanguagesSync(macSpeech, macState.languages) &&
    macSpeech.voices.length === 2 &&
    macSpeech.voices[0].name === 'Kyoko' && macSpeech.voices[0].localService === true &&
    macSpeech.voices[1].name === 'Otoya' && macSpeech.voices[1].localService === true),
    JSON.stringify(macSpeech));
  const nativeSurface = await probeNativeSurface(page);
  check('spoofed APIs keep native appearance and hidden iframe consistency',
    nativeSurfaceOk(nativeSurface), JSON.stringify(nativeSurface));
  const macWorker = await probeBlobWorker(page);
  check('Blob worker follows the selected UA and IP profile',
    workerMatches(macWorker, macState), JSON.stringify(macWorker));
  const macModuleWorker = await probeBlobWorker(page, { type: 'module' });
  check('module Blob worker follows the selected UA and IP profile',
    workerMatches(macModuleWorker, macState), JSON.stringify(macModuleWorker));
  const ttPage = await context.newPage();
  await ttPage.goto(url.replace(/\/top$/, '/tt'), { waitUntil: 'load' });
  const ttWorker = await probeTrustedWorker(ttPage);
  check('Trusted Types Blob worker follows the selected UA and IP profile',
    workerMatches(ttWorker, macState), JSON.stringify(ttWorker));
  await ttPage.close();

  const blockedContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    await blockedContext.addInitScript({
      content: initScript({ blockThirdPartyCookies: true, ipSpoof: false }, true, TOKYO)
    });
    const blockedPage = await blockedContext.newPage();
    await blockedPage.goto(url, { waitUntil: 'load' });
    const blockedFrame = blockedPage.frames().find((f) => {
      try { return new URL(f.url()).hostname === 'b.example2.test'; } catch (e) { return false; }
    });
    check('third-party iframe exists for blocking check', !!blockedFrame);
    if (blockedFrame) {
      await blockedFrame.waitForLoadState('load');
      await blockedPage.waitForTimeout(300);
      const blockedFrameCookie = await blockedFrame.evaluate(() => document.cookie);
      check('third-party frame script cookie access is hidden',
        blockedFrameCookie === '', blockedFrameCookie);
    }
    await blockedPage.evaluate(() => menu.open());
    await blockedPage.getByRole('dialog').waitFor();
    check('panel reflects enabled third-party cookie blocking',
      await blockedPage.locator('#blockThirdPartyCookies').isChecked());
    const blockedCookies = await blockedContext.cookies();
    check('userscript leaves network cookies untouched while blocking script writes',
      blockedCookies.some((c) => c.name === 'third' && c.domain === 'b.example2.test') &&
      !blockedCookies.some((c) => c.name === 'jsthird'),
      JSON.stringify(blockedCookies));
  } finally {
    await blockedContext.close().catch(() => {});
  }

  await page.evaluate((data) => { window.__mockIp = data; }, NEWYORK);
  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: '刷新出口 IP' }).click();
  await page.waitForFunction(() => {
    const root = document.documentElement.lastChild?.shadowRoot;
    return root && root.textContent.includes('198.51.100.24');
  });
  const nyText = await page.locator('#profile-status').innerText();
  check('panel refresh applies a changed exit IP profile',
    nyText.includes('America/New_York') && nyText.includes('en-US'), nyText);
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  const nyState = await page.evaluate(() => ({
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language, languages: Array.from(navigator.languages),
    offset: new Date(Date.now()).getTimezoneOffset(),
    ua: navigator.userAgent, platform: navigator.platform
  }));
  check('reload applies the changed timezone and language',
    nyState.timeZone === 'America/New_York' && nyState.language === 'en-US' &&
    nyState.languages.join(',') === 'en-US,en', JSON.stringify(nyState));
  const nyWorker = await probeBlobWorker(page);
  check('Blob worker follows the changed timezone and language after reload',
    workerMatches(nyWorker, nyState), JSON.stringify(nyWorker));
  const nySpeech = await probeSpeech(page);
  const nyNames = speechUnavailable(nySpeech)
    ? [] : nySpeech.voices.map((voice) => voice.name).slice(1).sort();
  check('speech synthesis follows the refreshed locale and platform',
    speechUnavailable(nySpeech) ||
    (speechConsistentOk(nySpeech, 'en-US') &&
    speechLanguagesSync(nySpeech, nyState.languages) &&
    nySpeech.voices.length === 3 && nySpeech.voices[0].name === 'Samantha' &&
    nyNames.join(',') === 'Alex,Ava' &&
    nySpeech.voices.every((voice) => voice.localService === true)),
    JSON.stringify(nySpeech));

  await page.evaluate(() => { window.__gmFail = true; });
  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: '刷新出口 IP' }).click();
  await page.waitForFunction(() => {
    const root = document.documentElement.lastChild?.shadowRoot;
    return root && root.textContent.includes('已过期');
  });
  const staleText = await page.locator('#profile-status').innerText();
  check('failed lookup keeps the previous profile marked stale',
    staleText.includes('198.51.100.24') && staleText.includes('已过期'), staleText);
  await page.evaluate(() => { window.__gmFail = false; });

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  failures++;
  console.error('FAIL  userscript features test crashed: ' + ((e && e.stack) || e));
} finally {
  if (context) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  try { fs.rmSync(certDir, { recursive: true, force: true }); } catch (e) {}
}
if (failures > 0) {
  console.error('\n' + failures + ' userscript feature check(s) failed');
  process.exit(1);
}
console.log('\nAll userscript feature checks passed');
