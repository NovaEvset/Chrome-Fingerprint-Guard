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

const metadata = INJECT.split('// ==/UserScript==')[0];
check('metadata grants cross-origin IP lookup',
  /@grant\s+GM_xmlhttpRequest/.test(metadata) && /@connect\s+ipwho\.is/.test(metadata));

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
  await context.addInitScript({ content: initScript({}, true, TOKYO) });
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

  const gpu = await page.evaluate(async () => {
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
  if (gpu.adapter && !gpu.adapter.error) {
    check('WebGPU and WebGL share one selected model',
      gpu.webgl && gpu.adapter.description &&
      gpu.webgl.renderer.includes(gpu.adapter.description) &&
      gpu.adapter.vendor === 'google', JSON.stringify(gpu));
  } else {
    warn('WebGPU adapter unavailable; WebGPU consistency check skipped');
  }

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

  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  check('panel exposes settings, profile and UA controls',
    (await page.getByRole('checkbox').count()) === 10 &&
    (await page.locator('#uaPreset option').count()) === 4 &&
    (await page.locator('#profile-status').innerText()).includes('203.0.113.7') &&
    (await page.locator('#profile-status').innerText()).includes('Asia/Tokyo') &&
    (await page.locator('#geometry').innerText()).includes('已校正') &&
    (await page.locator('dialog').innerText()).includes('网络 Cookie'),
    await page.locator('dialog').innerText());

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
    offset: new Date(Date.now()).getTimezoneOffset(),
    geomPlatform: globalThis.__FP_GEOMETRY__ && globalThis.__FP_GEOMETRY__.platform
  }));
  check('UA preset updates JS identity and geometry platform',
    macState.ua.includes('Macintosh; Intel Mac OS X 10_15_7') &&
    macState.platform === 'MacIntel' && macState.geomPlatform === 'mac',
    JSON.stringify(macState));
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
      content: initScript({ blockThirdPartyCookies: true, ipSpoof: false, fixWindowSize: false }, true, TOKYO)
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

  await page.setViewportSize({ width: 1360, height: 760 });
  await page.waitForTimeout(200);
  const resized = await page.evaluate(() => {
    const g = globalThis.__FP_GEOMETRY__ && globalThis.__FP_GEOMETRY__.reported;
    return g ? { ...g, innerWidth, innerHeight } : null;
  });
  check('geometry follows viewport resize',
    !!resized && resized.innerWidth === 1360 && resized.innerHeight === 760 &&
    resized.outerWidth <= resized.availWidth &&
    resized.outerHeight <= resized.availHeight &&
    resized.availWidth <= resized.screenWidth &&
    resized.availHeight <= resized.screenHeight, JSON.stringify(resized));

  await page.evaluate(() => menu.open());
  await page.getByRole('dialog').waitFor();
  await page.locator('#fixWindowSize').uncheck();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: '应用并刷新当前页' }).click()
  ]);
  await page.waitForTimeout(300);
  check('disabling geometry correction removes the override',
    await page.evaluate(() => typeof globalThis.__FP_GEOMETRY__ === 'undefined' && innerWidth === 1360));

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
