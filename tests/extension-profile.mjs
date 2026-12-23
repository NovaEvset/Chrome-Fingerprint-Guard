// End-to-end checks for the 0.7 environment features in the MV3 extension.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTestExtensionCopy, launchPersistentWithExtension } from './browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(__dirname, '..');
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpguard-cert-'));
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', path.join(certDir, 'key.pem'),
  '-out', path.join(certDir, 'cert.pem'),
  '-days', '1', '-subj', '/CN=example.test',
  '-addext', 'subjectAltName=DNS:*.example.test,DNS:*.example2.test,DNS:*.other.test'
], { stdio: 'ignore' });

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

function speechNativeAppearanceOk(speech) {
  return !!speech && speech.getterNative.every(Boolean) &&
    speech.methodsNative.every(Boolean) && speech.fakeGetter === 'TypeError' &&
    speech.fakeGetVoices === 'TypeError' && speech.fakeSpeak === 'TypeError' &&
    speech.protocol.array && speech.protocol.fresh && speech.protocol.mutationSafe &&
    !speech.protocol.frozen;
}

function speechConsistentOk(speech, locale) {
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
      userAgent: navigator.userAgent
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
    userAgent: navigator.userAgent
  };
  onmessage = (event) => { value.doubled = event.data * 2; postMessage(value); };`));
}

const ipState = { mode: 'tokyo' };
const ipData = {
  tokyo: {
    success: true, ip: '203.0.113.7', country_code: 'JP', region: 'Tokyo', city: 'Tokyo',
    timezone: { id: 'Asia/Tokyo' }, latitude: 35.68, longitude: 139.76
  },
  newyork: {
    success: true, ip: '198.51.100.24', country_code: 'US', region: 'New York', city: 'New York',
    timezone: { id: 'America/New_York' }, latitude: 40.71, longitude: -74.0
  },
  andorra: {
    success: true, ip: '203.0.113.9', country_code: 'AD', region: 'Andorra',
    timezone: { id: 'Europe/Andorra' }, latitude: 42.5, longitude: 1.5167
  }
};
let ipLookups = 0;
const ipServer = http.createServer((req, res) => {
  ipLookups++;
  if (ipState.mode === 'fail') {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end('{}');
    return;
  }
  const body = ipState.mode === 'bad' ? { success: true, ip: 'x', timezone: 'bad' }
    : ipData[ipState.mode];
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});
await new Promise((resolve) => ipServer.listen(0, '0.0.0.0', resolve));
const ipPort = ipServer.address().port;

const logs = [];
const webServer = https.createServer({
  key: fs.readFileSync(path.join(certDir, 'key.pem')),
  cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
}, (req, res) => {
  const u = new URL(req.url, 'https://x');
  const port = webServer.address().port;
  logs.push({
    host: req.headers.host, path: u.pathname + u.search,
    ua: req.headers['user-agent'] || '', lang: req.headers['accept-language'] || '',
    platform: req.headers['sec-ch-ua-platform'] || '',
    platformVersion: req.headers['sec-ch-ua-platform-version'] || '',
    arch: req.headers['sec-ch-ua-arch'] || '',
    bitness: req.headers['sec-ch-ua-bitness'] || '',
    model: req.headers['sec-ch-ua-model'] || '',
    wow64: req.headers['sec-ch-ua-wow64'] || '',
    formFactors: req.headers['sec-ch-ua-form-factors'] || '',
    cookie: req.headers.cookie || ''
  });
  if (u.pathname === '/top') {
    res.writeHead(200, {
      'content-type': 'text/html',
      'set-cookie': 'first=1; Path=/; SameSite=Lax; Secure'
    });
    res.end(`<!doctype html><body><div id="box" style="width:100px;height:20px">top</div>
      <iframe id="frame3p" src="https://b.example2.test:${port}/frame"></iframe></body>`);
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
    res.end(`<!doctype html><body><script>document.cookie='jsthird=3; Path=/; SameSite=None; Secure';</script>
      <iframe id="nested" src="https://c.other.test:${port}/nested"></iframe></body>`);
    return;
  }
  if (u.pathname === '/nested') {
    res.writeHead(200, {
      'content-type': 'text/html',
      'set-cookie': 'nested=1; Path=/; SameSite=None; Secure'
    });
    res.end(`<!doctype html><body><script>document.cookie='jsnested=4; Path=/; SameSite=None; Secure';</script></body>`);
    return;
  }
  if (u.pathname === '/echo') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.headers));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html>ok');
});
await new Promise((resolve) => webServer.listen(0, '0.0.0.0', resolve));
const webPort = webServer.address().port;
const topUrl = `https://a.example.test:${webPort}/top`;

const TEST_EXT = createTestExtensionCopy(EXT);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpguard-profile-'));
let ctx = null;
try {
  const launched = await launchPersistentWithExtension(TEST_EXT, profileDir,
    ['--ignore-certificate-errors', '--enable-unsafe-webgpu']);
  ctx = launched.context;
  const popup = await ctx.newPage();
  await popup.goto('chrome-extension://' + launched.id + '/popup.html', { waitUntil: 'load' });
  await popup.waitForTimeout(300);

  const controls = await popup.evaluate(() => ({
    ids: ['ipSpoof', 'languageSpoof', 'globalSpoof', 'blockThirdPartyCookies', 'uaPreset',
      'blockTrackers', 'removeChineseFonts',
      'refresh-profile', 'profile-status', 'clearCacheOnExit']
      .map((id) => !!document.getElementById(id)),
    absent: ['fixWindowSize', 'geometry-diagnostics'].map((id) => !document.getElementById(id)),
    options: Array.from(document.querySelectorAll('#uaPreset option')).map((o) => o.value)
  }));
  check('popup exposes environment controls and UA presets',
    controls.ids.every(Boolean) && controls.absent.every(Boolean) &&
    JSON.stringify(controls.options) === JSON.stringify(['native', 'win', 'mac', 'linux']),
    JSON.stringify(controls));

  const defaults = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'get-status' }));
  check('new settings defaults are coherent',
    defaults.settings.ipSpoof === true &&
    defaults.settings.languageSpoof === false &&
    defaults.settings.globalSpoof === false &&
    defaults.settings.blockThirdPartyCookies === false &&
    defaults.settings.blockTrackers === false &&
    defaults.settings.removeChineseFonts === false &&
    defaults.settings.clearCacheOnExit === false &&
    !('fixWindowSize' in defaults.settings) &&
    defaults.settings.uaPreset === 'native', JSON.stringify(defaults.settings));

  await popup.locator('#globalSpoof').check();
  await popup.waitForFunction(async () => {
    const settings = (await chrome.storage.local.get('settings')).settings || {};
    return settings.globalSpoof === true;
  }, null, { timeout: 5000 });
  check('global mode toggle persists in settings',
    await popup.evaluate(async () =>
      (await chrome.runtime.sendMessage({ type: 'get-status' })).settings.globalSpoof === true));
  await popup.locator('#globalSpoof').uncheck();
  await popup.waitForFunction(async () => {
    const settings = (await chrome.storage.local.get('settings')).settings || {};
    return settings.globalSpoof === false;
  }, null, { timeout: 5000 });
  check('global mode toggle clears the setting',
    await popup.evaluate(async () =>
      (await chrome.runtime.sendMessage({ type: 'get-status' })).settings.globalSpoof === false));

  const cachePermissionBefore = await popup.evaluate(() =>
    chrome.permissions.contains({ permissions: ['browsingData'] }));
  await popup.locator('#clearCacheOnExit').check();
  let cacheOn = null;
  for (let i = 0; i < 50; i++) {
    cacheOn = await popup.evaluate(async () => ({
      permission: await chrome.permissions.contains({ permissions: ['browsingData'] }),
      settings: (await chrome.storage.local.get('settings')).settings || {}
    }));
    if (cacheOn.permission && cacheOn.settings.clearCacheOnExit === true) break;
    await popup.waitForTimeout(100);
  }
  check('enabling clearCacheOnExit requests browsingData permission and persists setting',
    cachePermissionBefore === false && !!cacheOn && cacheOn.permission === true &&
    cacheOn.settings.clearCacheOnExit === true,
    JSON.stringify({ cachePermissionBefore, cacheOn }));

  await popup.locator('#clearCacheOnExit').uncheck();
  let cacheOff = null;
  for (let i = 0; i < 50; i++) {
    cacheOff = await popup.evaluate(async () => ({
      permission: await chrome.permissions.contains({ permissions: ['browsingData'] }),
      settings: (await chrome.storage.local.get('settings')).settings || {}
    }));
    if (!cacheOff.permission && cacheOff.settings.clearCacheOnExit === false) break;
    await popup.waitForTimeout(100);
  }
  check('disabling clearCacheOnExit persists false and removes optional permission',
    !!cacheOff && cacheOff.permission === false &&
    cacheOff.settings.clearCacheOnExit === false,
    JSON.stringify(cacheOff));

  await popup.evaluate(async () => {
    const current = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({
      settings: { ...current, clearCacheOnExit: true }
    });
  });
  await popup.reload({ waitUntil: 'load' });
  await popup.waitForTimeout(400);
  const cacheFallback = await popup.evaluate(async () => ({
    checked: document.getElementById('clearCacheOnExit').checked,
    permission: await chrome.permissions.contains({ permissions: ['browsingData'] }),
    settings: (await chrome.storage.local.get('settings')).settings || {}
  }));
  check('missing browsingData permission falls back to disabled on load',
    cacheFallback.checked === false && cacheFallback.permission === false &&
    cacheFallback.settings.clearCacheOnExit === false,
    JSON.stringify(cacheFallback));

  await popup.evaluate(async (endpoint) => {
    await chrome.storage.local.set({ ipLookupEndpoint: endpoint });
  }, `http://a.example.test:${ipPort}/ip`);
  const refreshed = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh-profile' }));
  check('IP lookup derives Tokyo profile and language list',
    refreshed.profile.status === 'ok' &&
    refreshed.profile.profile.ip === '203.0.113.7' &&
    refreshed.profile.profile.timeZone === 'Asia/Tokyo' &&
    refreshed.profile.profile.languages.join(',') === 'ja-JP,ja' &&
    refreshed.profile.profile.regionId === 197,
    JSON.stringify(refreshed.profile));

  await popup.reload({ waitUntil: 'load' });
  await popup.waitForFunction(() => {
    const el = document.getElementById('profile-status');
    return el && el.textContent.includes('203.0.113.7');
  });
  const profileText = await popup.locator('#profile-status').innerText();
  check('popup shows exit IP, timezone and language',
    profileText.includes('Asia/Tokyo') && profileText.includes('ja-JP'), profileText);

  async function setSettings(patch) {
    return popup.evaluate(async (patch) => {
      const cur = (await chrome.storage.local.get('settings')).settings || {};
      await chrome.storage.local.set({ settings: { ...cur, ...patch } });
      return chrome.runtime.sendMessage({ type: 'apply-settings' });
    }, patch);
  }
  async function scripts(id = 'fp-main') {
    return popup.evaluate(async (id) => {
      const script = (await chrome.scripting.getRegisteredContentScripts())
        .find((item) => item.id === id);
      return script ? script.js : [];
    }, id);
  }
  const settings1 = {
    enabled: true, canvas: true, webgl: true, audio: true, fonts: true,
    webrtc: false, diag: false, ipSpoof: true, languageSpoof: true, globalSpoof: false,
    uaPreset: 'win', blockThirdPartyCookies: false, blockTrackers: true,
    removeChineseFonts: true
  };
  const settingsNeither = {
    ...settings1, ipSpoof: false, languageSpoof: false, uaPreset: 'native'
  };
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const latestTop = () => [...logs].reverse().find((item) => item.path === '/top');
  const readLocaleState = () => page.evaluate(async () => ({
    language: navigator.language,
    languages: Array.from(navigator.languages),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    offset: new Date().getTimezoneOffset(),
    permission: (await navigator.permissions.query({ name: 'geolocation' })).state
  }));

  const appliedNeither = await setSettings(settingsNeither);
  await popup.waitForTimeout(300);
  const jsNeither = await scripts();
  await popup.reload({ waitUntil: 'load' });
  await popup.waitForTimeout(300);
  check('refresh button is disabled when timezone and language are off',
    await popup.locator('#refresh-profile').isDisabled());
  await page.goto(topUrl, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  const nativeProfileState = await readLocaleState();
  const nativeTopLog = latestTop();
  const nativeProfileSpeech = await probeSpeech(page);
  check('native speech synthesis keeps native API appearance',
    speechNativeAppearanceOk(nativeProfileSpeech) &&
    nativeProfileSpeech.voice.initialLang === '' &&
    nativeProfileSpeech.voice.explicitLang === 'fr-FR',
    JSON.stringify(nativeProfileSpeech));
  check('disabling timezone, geolocation and language restores native values',
    !jsNeither.includes('configs/ip-on.js') &&
    !jsNeither.includes('configs/language-on.js') &&
    !jsNeither.some((f) => f.startsWith('profiles/region-')) &&
    appliedNeither.rules.applied && appliedNeither.rules.headers === 0 &&
    nativeProfileState.timeZone !== 'Asia/Tokyo' &&
    nativeProfileState.language !== 'ja-JP' &&
    nativeProfileState.locale !== 'ja-JP' && !!nativeTopLog,
    JSON.stringify({ jsNeither, rules: appliedNeither.rules, nativeProfileState, nativeTopLog }));

  const applied1 = await setSettings(settings1);
  await popup.waitForTimeout(300);
  const js1 = await scripts();
  check('settings register profile, UA and language files',
    js1.includes('configs/15.js') && js1.includes('configs/ip-on.js') &&
    js1.includes('configs/language-on.js') && js1.includes('configs/no-chinese-fonts.js') &&
    !js1.includes('configs/cookies-on.js') && !js1.includes('configs/geometry-on.js') &&
    js1.includes('profiles/region-197.js') && js1.includes('profiles/ua-win.js') &&
    js1.includes('inject.js'), JSON.stringify(js1));
  const trackerRules = await popup.evaluate(async () => {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    return rules.filter((rule) => rule.id >= 1100 && rule.id < 1200).map((rule) => ({
      action: rule.action && rule.action.type,
      domains: rule.condition && rule.condition.requestDomains || [],
      filter: rule.condition && rule.condition.urlFilter || ''
    }));
  });
  const blockedDomains = trackerRules.flatMap((rule) => rule.domains);
  check('tracker blocking rules cover requested providers',
    trackerRules.every((rule) => rule.action === 'block') &&
    ['google-analytics.com', 'doubleclick.net', 'connect.facebook.net', 'bat.bing.com',
      'analytics.tiktok.com', 'hm.baidu.com', 'hotjar.com'].every((domain) =>
      blockedDomains.includes(domain)) &&
    trackerRules.some((rule) => rule.filter.includes('facebook.com/tr')),
    JSON.stringify(trackerRules));
  check('header rules count matches UA, client hints and language',
    applied1.rules.applied && applied1.rules.headers === 4, JSON.stringify(applied1.rules));

  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(700);

  const chineseFonts = await page.evaluate(() => ({
    yahei: document.fonts.check('16px "Microsoft YaHei"'),
    simsun: document.fonts.check('16px "SimSun"'),
    fangsong: document.fonts.check('16px "FangSong"'),
    jhenghei: document.fonts.check('16px "Microsoft JhengHei"'),
    segoe: document.fonts.check('16px "Segoe UI"'),
    arial: document.fonts.check('16px "Arial"')
  }));
  check('Chinese fonts are removed from the spoofed font list',
    chineseFonts.yahei === false && chineseFonts.simsun === false &&
    chineseFonts.fangsong === false && chineseFonts.jhenghei === false &&
    chineseFonts.segoe === true && chineseFonts.arial === true,
    JSON.stringify(chineseFonts));

  let topLog = latestTop();
  check('DNR rewrites User-Agent, Client Hints and Accept-Language headers',
    !!topLog && topLog.ua.includes('Windows NT 10.0; Win64; x64') &&
    topLog.ua.includes('Chrome/') && !/HeadlessChrome/.test(topLog.ua) &&
    topLog.platform === '"Windows"' && topLog.lang === 'ja-JP,ja;q=0.9' &&
    topLog.platformVersion === '"10.0.0"' && topLog.arch === '"x86"' &&
    topLog.bitness === '"64"' && topLog.model === '""' &&
    topLog.wow64 === '?0' && topLog.formFactors === '"Desktop"',
    JSON.stringify(topLog));

  const js1State = await page.evaluate(() => ({
    ua: navigator.userAgent, platform: navigator.platform,
    language: navigator.language, languages: Array.from(navigator.languages),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    resolvedLocale: Intl.DateTimeFormat().resolvedOptions().locale,
    offset: new Date(Date.now()).getTimezoneOffset(),
    uadPlatform: navigator.userAgentData && navigator.userAgentData.platform,
    brands: navigator.userAgentData ? navigator.userAgentData.brands.map((b) => b.brand) : [],
    cookie: window.document["cookie"],
    innerWidth, innerHeight, outerWidth, outerHeight,
    screenWidth: screen.width, screenHeight: screen.height,
    availWidth: screen.availWidth, availHeight: screen.availHeight,
    screenX, screenY, devicePixelRatio,
    boxWidth: document.getElementById('box').getBoundingClientRect().width
  }));
  check('navigator and Intl follow the selected UA and IP profile',
    js1State.ua.includes('Windows NT 10.0; Win64; x64') &&
    js1State.platform === 'Win32' && js1State.language === 'ja-JP' &&
    js1State.languages.join(',') === 'ja-JP,ja' &&
    js1State.timeZone === 'Asia/Tokyo' && js1State.resolvedLocale === 'ja-JP' &&
    js1State.offset === -540 && js1State.uadPlatform === 'Windows' &&
    js1State.brands.includes('Google Chrome'),
    JSON.stringify(js1State));
  const winSpeech = await probeSpeech(page);
  check('speech synthesis voices follow the spoofed locale and Windows UA',
    speechConsistentOk(winSpeech, 'ja-JP') &&
    speechLanguagesSync(winSpeech, js1State.languages) &&
    winSpeech.voices.some((voice) => /^Microsoft .+ - Japanese \(Japan\)$/.test(voice.name) &&
      voice.localService) &&
    winSpeech.voices.some((voice) => voice.name === 'Google 日本語' && !voice.localService) &&
    !winSpeech.voices.some((voice) => voice.localService &&
      !voice.name.startsWith('Microsoft ')),
    JSON.stringify(winSpeech));
  check('first-party cookies remain available',
    js1State.cookie.includes('first=1') && js1State.boxWidth === 100, js1State.cookie);

  const hiState = await page.evaluate(() =>
    navigator.userAgentData.getHighEntropyValues(
      ['platformVersion', 'architecture', 'bitness', 'model', 'wow64', 'formFactors']));
  check('UA preset high entropy hints match spoofed platform',
    hiState.platformVersion === '10.0.0' && hiState.architecture === 'x86' &&
    hiState.bitness === '64' && hiState.model === '' && hiState.wow64 === false &&
    Array.isArray(hiState.formFactors) && hiState.formFactors.join(',') === 'Desktop',
    JSON.stringify(hiState));

  const nativeSurface = await probeNativeSurface(page);
  check('spoofed APIs keep native appearance and hidden iframe consistency',
    nativeSurfaceOk(nativeSurface), JSON.stringify(nativeSurface));

  const workerState = await probeBlobWorker(page);
  check('Blob worker shares page language, timezone, platform and UA identity',
    workerMatches(workerState, js1State), JSON.stringify(workerState));
  const moduleWorkerState = await probeBlobWorker(page, { type: 'module' });
  check('module Blob worker receives the same identity prelude',
    workerMatches(moduleWorkerState, js1State), JSON.stringify(moduleWorkerState));
  const ttPage = await ctx.newPage();
  const ttErrors = [];
  ttPage.on('pageerror', (e) => ttErrors.push(e.message));
  await ttPage.goto(topUrl.replace(/\/top$/, '/tt'), { waitUntil: 'load' });
  const ttWorkerState = await probeTrustedWorker(ttPage);
  check('Trusted Types Blob worker receives the identity prelude',
    workerMatches(ttWorkerState, js1State) && ttErrors.length === 0,
    JSON.stringify({ ttWorkerState, ttErrors }));
  await ttPage.close();

  const geoState = await page.evaluate(() => new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy, isPosition: pos instanceof GeolocationPosition,
        isCoords: pos.coords instanceof GeolocationCoordinates
      }),
      (err) => resolve({ error: err.code })
    );
  }));
  check('Geolocation returns a position in the IP region',
    geoState.isPosition && geoState.isCoords &&
    Math.abs(geoState.latitude - 35.6544) < 0.05 &&
    Math.abs(geoState.longitude - 139.7447) < 0.05 &&
    geoState.accuracy === 5000, JSON.stringify(geoState));
  const permissionState = await page.evaluate(async () =>
    (await navigator.permissions.query({ name: 'geolocation' })).state);
  check('Geolocation permission state matches synthetic success', permissionState === 'granted',
    permissionState);

  const gpuState = await page.evaluate(async () => {
    let gpu = null;
    if (navigator.gpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          gpu = {
            vendor: adapter.info.vendor,
            architecture: adapter.info.architecture,
            device: adapter.info.device,
            description: adapter.info.description
          };
        }
      } catch (e) { gpu = { error: String(e && e.message || e) }; }
    }
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    let webgl = null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      webgl = ext ? {
        vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
        renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE)
      } : null;
    }
    return { gpu, webgl };
  });
  if (gpuState.gpu && !gpuState.gpu.error) {
    check('WebGPU and WebGL expose the same selected GPU model',
      gpuState.webgl && gpuState.gpu.description &&
      gpuState.webgl.renderer.includes(gpuState.gpu.description) &&
      gpuState.gpu.vendor === 'google',
      JSON.stringify(gpuState));
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    const gpuReload = await page.evaluate(async () => {
      let gpu = null;
      if (navigator.gpu) {
        try {
          const adapter = await navigator.gpu.requestAdapter();
          if (adapter) {
            gpu = {
              vendor: adapter.info.vendor,
              architecture: adapter.info.architecture,
              device: adapter.info.device,
              description: adapter.info.description
            };
          }
        } catch (e) { gpu = { error: String(e && e.message || e) }; }
      }
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      let webgl = null;
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        webgl = ext ? {
          vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
          renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
          maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE)
        } : null;
      }
      return { gpu, webgl };
    });
    check('same site reload keeps WebGPU and WebGL model stable',
      JSON.stringify(gpuReload) === JSON.stringify(gpuState),
      JSON.stringify({ gpuState, gpuReload }));
  } else {
    warn('WebGPU adapter unavailable; WebGPU consistency check skipped');
  }

  const frame3p = page.frames().find((f) => { try { return new URL(f.url()).hostname === 'b.example2.test'; } catch (e) { return false; } });
  const nested = page.frames().find((f) => { try { return new URL(f.url()).hostname === 'c.other.test'; } catch (e) { return false; } });
  check('third-party iframe loaded for cookie baseline', !!frame3p && !!nested,
    page.frames().map((f) => f.url()).join(' | '));
  if (frame3p && nested) {
    await frame3p.waitForLoadState('load');
    await nested.waitForLoadState('load');
    await page.waitForTimeout(300);
    const baselineEcho = await frame3p.evaluate(async () => {
      const res = await fetch('/echo?from=baseline');
      return res.json();
    });
    const baselineCookies = await ctx.cookies();
    check('without blocking, third-party cookies are stored and sent',
      baselineCookies.some((c) => c.name === 'third' && c.domain === 'b.example2.test') &&
      baselineCookies.some((c) => c.name === 'jsthird') &&
      String(baselineEcho.cookie || '').includes('third=1') &&
      String(baselineEcho.cookie || '').includes('jsthird=3'),
      JSON.stringify({ baselineCookies, baselineEcho }));
    check('without blocking, third-party script can read document.cookie',
      (await frame3p.evaluate(() => document.cookie)).includes('third=1'));
    const frameWorker = await probeBlobWorker(frame3p);
    check('third-party iframe Blob worker follows the page identity',
      workerMatches(frameWorker, js1State), JSON.stringify(frameWorker));
  }

  await ctx.clearCookies();
  const applied2 = await setSettings({ ...settings1, blockThirdPartyCookies: true });
  await popup.waitForTimeout(300);
  check('third-party cookie switch adds scripts and rules',
    applied2.rules.applied && applied2.rules.cookieSites >= 1 &&
    (await scripts()).includes('configs/cookies-on.js'), JSON.stringify(applied2.rules));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  const cookiesAfter = await ctx.cookies();
  const frame3pAfter = page.frames().find((f) => { try { return new URL(f.url()).hostname === 'b.example2.test'; } catch (e) { return false; } });
  const nestedAfter = page.frames().find((f) => { try { return new URL(f.url()).hostname === 'c.other.test'; } catch (e) { return false; } });
  if (frame3pAfter && nestedAfter) {
    await frame3pAfter.waitForLoadState('load');
    await nestedAfter.waitForLoadState('load');
    await page.waitForTimeout(300);
    const frameEcho = await frame3pAfter.evaluate(async () => (await fetch('/echo?from=blocked')).json());
    const nestedEcho = await nestedAfter.evaluate(async () => (await fetch('/echo?from=blocked')).json());
    check('blocking removes third-party request cookies in nested frames',
      !frameEcho.cookie && !nestedEcho.cookie,
      JSON.stringify({ frameEcho, nestedEcho }));
    check('blocking hides document.cookie in third-party frames',
      (await frame3pAfter.evaluate(() => document.cookie)) === '' &&
      (await nestedAfter.evaluate(() => document.cookie)) === '',
      await frame3pAfter.evaluate(() => document.cookie));
  }
  check('blocking prevents third-party Set-Cookie persistence while keeping first-party cookies',
    !cookiesAfter.some((c) => ['third', 'jsthird', 'nested', 'jsnested'].includes(c.name)) &&
    cookiesAfter.some((c) => c.name === 'first' && c.domain === 'a.example.test'),
    JSON.stringify(cookiesAfter));
  const firstPartyCookie = await page.evaluate(() => {
    document.cookie = 'topjs=1; Path=/; SameSite=Lax; Secure';
    return document.cookie;
  });
  check('first-party script cookies still work under blocking',
    firstPartyCookie.includes('first=1') && firstPartyCookie.includes('topjs=1'),
    firstPartyCookie);

  await setSettings({ ...settings1, blockThirdPartyCookies: false });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const frameUnblocked = page.frames().find((f) => { try { return new URL(f.url()).hostname === 'b.example2.test'; } catch (e) { return false; } });
  if (frameUnblocked) {
    await frameUnblocked.waitForLoadState('load');
    const allowedCookie = await frameUnblocked.evaluate(() => {
      document.cookie = 'jsallow=1; Path=/; SameSite=None; Secure';
      return document.cookie;
    });
    check('disabling third-party blocking restores script-visible cookies',
      allowedCookie.includes('jsallow=1'), allowedCookie);
  }

  const appliedLanguage = await setSettings({ ...settings1, ipSpoof: false, languageSpoof: true });
  await popup.waitForTimeout(300);
  const jsLanguage = await scripts();
  check('language-only mode registers language config and Accept-Language rule',
    jsLanguage.includes('configs/language-on.js') &&
    !jsLanguage.includes('configs/ip-on.js') &&
    jsLanguage.some((f) => f.startsWith('profiles/region-')) &&
    appliedLanguage.rules.applied && appliedLanguage.rules.headers === 4,
    JSON.stringify({ jsLanguage, rules: appliedLanguage.rules }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const languageOnlyState = await readLocaleState();
  const languageOnlyLog = latestTop();
  const languageOnlySurface = await probeNativeSurface(page);
  const languageOnlyWorker = await probeBlobWorker(page);
  check('language spoofing works while timezone and geolocation stay native',
    languageOnlyState.language === 'ja-JP' &&
    languageOnlyState.languages.join(',') === 'ja-JP,ja' &&
    languageOnlyState.locale === 'ja-JP' &&
    languageOnlyState.timeZone === nativeProfileState.timeZone &&
    languageOnlyState.offset === nativeProfileState.offset &&
    languageOnlyState.permission === nativeProfileState.permission &&
    languageOnlyLog.lang === 'ja-JP,ja;q=0.9' &&
    nativeSurfaceOk(languageOnlySurface),
    JSON.stringify({ languageOnlyState, nativeProfileState, languageOnlyLog }));
  check('language-only Blob worker keeps native timezone',
    languageOnlyWorker.language === 'ja-JP' &&
    languageOnlyWorker.languages.join(',') === 'ja-JP,ja' &&
    languageOnlyWorker.languageFrozen &&
    languageOnlyWorker.timeZone === nativeProfileState.timeZone &&
    languageOnlyWorker.offset === nativeProfileState.offset,
    JSON.stringify(languageOnlyWorker));
  const languageOnlySpeech = await probeSpeech(page);
  check('language-only mode keeps speech synthesis spoofing active',
    speechConsistentOk(languageOnlySpeech, 'ja-JP') &&
    speechLanguagesSync(languageOnlySpeech, languageOnlyState.languages) &&
    JSON.stringify(languageOnlySpeech.voices) === JSON.stringify(winSpeech.voices),
    JSON.stringify(languageOnlySpeech));

  const appliedTimeZone = await setSettings({ ...settings1, ipSpoof: true, languageSpoof: false });
  await popup.waitForTimeout(300);
  const jsTimeZone = await scripts();
  check('timezone-only mode drops language config and Accept-Language rule',
    jsTimeZone.includes('configs/ip-on.js') &&
    !jsTimeZone.includes('configs/language-on.js') &&
    jsTimeZone.some((f) => f.startsWith('profiles/region-')) &&
    appliedTimeZone.rules.applied && appliedTimeZone.rules.headers === 3,
    JSON.stringify({ jsTimeZone, rules: appliedTimeZone.rules }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const timeZoneOnlyState = await readLocaleState();
  const timeZoneOnlyLog = latestTop();
  const timeZoneOnlySurface = await probeNativeSurface(page);
  const timeZoneOnlyWorker = await probeBlobWorker(page);
  check('timezone and geolocation work while language stays native',
    timeZoneOnlyState.timeZone === 'Asia/Tokyo' &&
    timeZoneOnlyState.offset === -540 &&
    timeZoneOnlyState.language === nativeProfileState.language &&
    timeZoneOnlyState.languages.join(',') === nativeProfileState.languages.join(',') &&
    timeZoneOnlyState.locale === nativeProfileState.locale &&
    timeZoneOnlyState.permission === 'granted' &&
    timeZoneOnlyLog.lang === nativeTopLog.lang &&
    nativeSurfaceOk(timeZoneOnlySurface),
    JSON.stringify({ timeZoneOnlyState, nativeProfileState, timeZoneOnlyLog, nativeTopLog }));
  check('timezone-only Blob worker keeps native language',
    timeZoneOnlyWorker.timeZone === 'Asia/Tokyo' &&
    timeZoneOnlyWorker.offset === -540 &&
    timeZoneOnlyWorker.language === nativeProfileState.language &&
    timeZoneOnlyWorker.languages.join(',') === nativeProfileState.languages.join(','),
    JSON.stringify(timeZoneOnlyWorker));
  const timeZoneOnlySpeech = await probeSpeech(page);
  check('timezone-only mode leaves speech synthesis native',
    speechNativeAppearanceOk(timeZoneOnlySpeech) &&
    JSON.stringify(timeZoneOnlySpeech.voices) === JSON.stringify(nativeProfileSpeech.voices),
    JSON.stringify({ timeZoneOnlySpeech, nativeProfileSpeech }));

  await setSettings(settings1);
  await popup.waitForTimeout(300);

  ipState.mode = 'newyork';
  const lookupsBeforeReload = ipLookups;
  await page.reload({ waitUntil: 'load' });
  let reloadedProfile = null;
  for (let i = 0; i < 50; i++) {
    const state = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'get-status' }));
    if (state.profile && state.profile.profile && state.profile.profile.ip === '198.51.100.24') {
      reloadedProfile = state.profile;
      break;
    }
    await popup.waitForTimeout(100);
  }
  check('reloading a page refreshes the exit IP profile',
    ipLookups > lookupsBeforeReload && reloadedProfile && reloadedProfile.status === 'ok' &&
    reloadedProfile.profile.timeZone === 'America/New_York',
    JSON.stringify({ ipLookups, lookupsBeforeReload, reloadedProfile }));
  const refreshed2 = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh-profile' }));
  check('changing exit IP updates profile and static registration',
    refreshed2.profile.status === 'ok' &&
    refreshed2.profile.profile.timeZone === 'America/New_York' &&
    refreshed2.profile.profile.languages[0] === 'en-US' &&
    refreshed2.profile.profile.regionId !== 197 &&
    (await scripts()).some((f) => f.startsWith('profiles/region-') && f !== 'profiles/region-197.js'),
    JSON.stringify(refreshed2.profile));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const nyState = await page.evaluate(() => ({
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language, languages: Array.from(navigator.languages)
  }));
  const nyLog = latestTop();
  check('reload applies the new timezone, language and Accept-Language',
    nyState.timeZone === 'America/New_York' && nyState.language === 'en-US' &&
    nyState.languages.join(',') === 'en-US,en' && nyLog.lang === 'en-US,en;q=0.9',
    JSON.stringify({ nyState, nyLog }));
  const nySpeech = await probeSpeech(page);
  check('speech synthesis follows the refreshed locale',
    speechConsistentOk(nySpeech, 'en-US') &&
    speechLanguagesSync(nySpeech, nyState.languages) &&
    nySpeech.voices[0].name === 'Microsoft Zira - English (United States)' &&
    nySpeech.voices.some((voice) => voice.name === 'Google US English' && !voice.localService),
    JSON.stringify(nySpeech));

  ipState.mode = 'fail';
  const failed = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh-profile' }));
  check('failed IP lookup keeps the last valid profile and marks it stale',
    failed.profile.status === 'stale' && failed.profile.error &&
    failed.profile.profile.timeZone === 'America/New_York', JSON.stringify(failed.profile));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  const staleSpeech = await probeSpeech(page);
  check('stale profile remains applied after reload',
    await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone) === 'America/New_York' &&
    speechConsistentOk(staleSpeech, 'en-US'),
    JSON.stringify(staleSpeech));
  ipState.mode = 'andorra';
  const andorra = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh-profile' }));
  check('region 0 profile file is registered for Andorra',
    andorra.profile.status === 'ok' &&
    andorra.profile.profile.regionId === 0 &&
    (await scripts()).includes('profiles/region-0.js'),
    JSON.stringify(andorra.profile));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  const andorraState = await readLocaleState();
  const andorraSpeech = await probeSpeech(page);
  check('regional profile uses the canonical platform voice locale',
    andorraState.language === 'ca-AD' &&
    speechConsistentOk(andorraSpeech, 'ca-ES') &&
    speechLanguagesSync(andorraSpeech, andorraState.languages) &&
    andorraSpeech.voices.some((voice) => voice.name === 'Microsoft Herena - Catalan (Spain)' &&
      voice.localService === true) &&
    andorraSpeech.voices.some((voice) => voice.name === 'Google català' &&
      voice.localService === false),
    JSON.stringify({ andorraState, andorraSpeech }));
  ipState.mode = 'tokyo';
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh-profile' }));

  const appliedMac = await setSettings({ ...settings1, uaPreset: 'mac', blockThirdPartyCookies: false });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const macState = await page.evaluate(() => ({
    ua: navigator.userAgent, platform: navigator.platform
  }));
  const macLog = latestTop();
  check('UA preset changes JS and network identity together',
    macState.ua.includes('Macintosh; Intel Mac OS X 10_15_7') &&
    macState.platform === 'MacIntel' &&
    macLog.ua.includes('Macintosh') && macLog.platform === '"macOS"' &&
    appliedMac.rules.applied, JSON.stringify({ macState, macLog }));
  const macSpeech = await probeSpeech(page);
  check('speech synthesis voices follow the macOS UA preset',
    speechConsistentOk(macSpeech, 'ja-JP') &&
    macSpeech.voices.length === 2 &&
    macSpeech.voices[0].name === 'Kyoko' && macSpeech.voices[0].localService === true &&
    macSpeech.voices[1].name === 'Otoya' && macSpeech.voices[1].localService === true,
    JSON.stringify(macSpeech));

  await popup.evaluate(() => chrome.storage.session.set({ fpNativeHosts: ['a.example.test'] }));
  let nativeScript = null;
  let mainScript = null;
  for (let i = 0; i < 50; i++) {
    const registered = await popup.evaluate(() => chrome.scripting.getRegisteredContentScripts());
    nativeScript = registered.find((item) => item.id === 'fp-native') || null;
    mainScript = registered.find((item) => item.id === 'fp-main') || null;
    if (nativeScript && mainScript) break;
    await popup.waitForTimeout(100);
  }
  const dynamicRules = await popup.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  const languageRule = dynamicRules.find((rule) => rule.id === 1003);
  check('public host classification splits native content script and header rules',
    !!mainScript && !!nativeScript &&
    Array.isArray(mainScript.excludeMatches) &&
    mainScript.excludeMatches.includes('*://a.example.test/*') &&
    Array.isArray(nativeScript.matches) &&
    nativeScript.matches.includes('*://a.example.test/*') &&
    !nativeScript.js.includes('configs/ip-on.js') &&
    !nativeScript.js.includes('configs/language-on.js') &&
    !nativeScript.js.some((file) => file.startsWith('profiles/region-')) &&
    nativeScript.js.includes('configs/15.js') && nativeScript.js.includes('inject.js') &&
    !!languageRule && Array.isArray(languageRule.condition.excludedTopDomains) &&
    languageRule.condition.excludedTopDomains.includes('a.example.test'),
    JSON.stringify({ main: mainScript, native: nativeScript, languageRule }));

  const lookupsBeforeNativeReload = ipLookups;
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const nativeReloadState = await readLocaleState();
  const nativeReloadLog = latestTop();
  const nativeReloadPlatform = await page.evaluate(() => navigator.platform);
  const nativeReloadSpeech = await probeSpeech(page);
  check('public host reload keeps native locale and Accept-Language while keeping UA protection',
    nativeReloadState.timeZone === nativeProfileState.timeZone &&
    nativeReloadState.language === nativeProfileState.language &&
    nativeReloadState.languages.join(',') === nativeProfileState.languages.join(',') &&
    nativeReloadState.locale === nativeProfileState.locale &&
    nativeReloadState.offset === nativeProfileState.offset &&
    nativeReloadLog.lang === nativeTopLog.lang &&
    nativeReloadPlatform === 'MacIntel' &&
    ipLookups === lookupsBeforeNativeReload &&
    speechNativeAppearanceOk(nativeReloadSpeech) &&
    JSON.stringify(nativeReloadSpeech.voices) === JSON.stringify(nativeProfileSpeech.voices),
    JSON.stringify({ nativeReloadState, nativeProfileState, nativeReloadLog, nativeTopLog,
      nativeReloadPlatform, ipLookups, lookupsBeforeNativeReload, nativeReloadSpeech }));

  const globalSettings = {
    ...settings1, uaPreset: 'mac', blockThirdPartyCookies: false, globalSpoof: true
  };
  const appliedGlobal = await setSettings(globalSettings);
  await popup.waitForTimeout(300);
  const globalScripts = await popup.evaluate(() =>
    chrome.scripting.getRegisteredContentScripts());
  const globalMain = globalScripts.find((item) => item.id === 'fp-main') || null;
  const globalNative = globalScripts.find((item) => item.id === 'fp-native') || null;
  const globalRules = await popup.evaluate(() =>
    chrome.declarativeNetRequest.getDynamicRules());
  const globalLanguageRule = globalRules.find((rule) => rule.id === 1003);
  check('global mode bypasses native host classification',
    !!globalMain &&
    (!globalMain.excludeMatches || globalMain.excludeMatches.length === 0) &&
    !globalNative &&
    globalMain.js.includes('configs/ip-on.js') &&
    globalMain.js.includes('configs/language-on.js') &&
    !!globalLanguageRule &&
    (!globalLanguageRule.condition.excludedTopDomains ||
      globalLanguageRule.condition.excludedTopDomains.length === 0) &&
    appliedGlobal.rules.applied && appliedGlobal.rules.headers === 4,
    JSON.stringify({ globalMain, globalNative, globalLanguageRule, rules: appliedGlobal.rules }));

  await page.reload({ waitUntil: 'load' });
  await popup.waitForTimeout(500);
  const globalState = await readLocaleState();
  const globalLog = latestTop();
  check('global mode spoofs timezone, language and Accept-Language on a native host',
    globalState.timeZone === 'Asia/Tokyo' &&
    globalState.language === 'ja-JP' &&
    globalState.languages.join(',') === 'ja-JP,ja' &&
    globalLog.lang === 'ja-JP,ja;q=0.9',
    JSON.stringify({ globalState, globalLog }));

  await setSettings({ ...globalSettings, globalSpoof: false });
  await popup.waitForTimeout(300);
  await popup.evaluate(() => chrome.storage.session.set({ fpNativeHosts: [] }));
  let resetMain = null;
  let resetScripts = [];
  for (let i = 0; i < 50; i++) {
    resetScripts = await popup.evaluate(() => chrome.scripting.getRegisteredContentScripts());
    resetMain = resetScripts.find((item) => item.id === 'fp-main') || null;
    if (resetMain && (!resetMain.excludeMatches || resetMain.excludeMatches.length === 0)) break;
    await popup.waitForTimeout(100);
  }
  const resetRules = await popup.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  const resetLanguageRule = resetRules.find((rule) => rule.id === 1003);
  check('clearing public classification restores default spoof registration',
    !resetScripts.some((item) => item.id === 'fp-native') &&
    !!resetMain && (!resetMain.excludeMatches || resetMain.excludeMatches.length === 0) &&
    (!resetLanguageRule || !resetLanguageRule.condition.excludedTopDomains ||
      resetLanguageRule.condition.excludedTopDomains.length === 0),
    JSON.stringify({ resetMain, resetLanguageRule }));

  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await popup.close();
} catch (e) {
  failures++;
  console.error('FAIL  extension profile test crashed: ' + ((e && e.stack) || e));
} finally {
  if (ctx) await ctx.close().catch(() => {});
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(TEST_EXT, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(certDir, { recursive: true, force: true }); } catch (e) {}
  await new Promise((resolve) => ipServer.close(resolve));
  await new Promise((resolve) => webServer.close(resolve));
}
if (failures > 0) {
  console.error('\n' + failures + ' profile check(s) failed');
  process.exit(1);
}
console.log('\nAll extension profile checks passed');
