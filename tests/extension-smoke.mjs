// Chrome 141+ extension integration tests for the rewritten architecture.
//
// Run after `npm run build`:
//   CHROME_PATH=/tmp/chrome141/chrome-linux64/chrome npm run extension

import fs from 'node:fs';
import { canvasSequence, frameSequence } from './canvas-probes.mjs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestExtensionCopy, launchPersistentWithExtension, CHROME } from './browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(__dirname, '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS  ' + name);
  else {
    failures++;
    console.error('FAIL  ' + name + (detail !== undefined ? '  [' + detail + ']' : ''));
  }
}
function warn(message) {
  console.warn('WARN  ' + message);
}

function canvasProbe() {
  const c = document.createElement('canvas');
  c.width = 240;
  c.height = 80;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 240, 80);
  ctx.fillStyle = '#069';
  ctx.font = '16px Arial';
  ctx.fillText('Cwm fjordbank 指纹 😃', 4, 30);
  ctx.fillStyle = 'rgba(200, 40, 10, 0.6)';
  ctx.fillRect(12, 42, 120, 24);
  const data = ctx.getImageData(0, 0, 240, 80).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return h >>> 0;
}

async function audioProbe() {
  try {
    const ctx = new OfflineAudioContext(1, 44100, 44100);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 10000;
    const comp = ctx.createDynamicsCompressor();
    osc.connect(comp);
    comp.connect(ctx.destination);
    osc.start(0);
    const buf = await ctx.startRendering();
    const data = buf.getChannelData(0);
    let h = 0x811c9dc5;
    for (let i = 0; i < data.length; i++) {
      const v = new Uint32Array(new Float32Array([data[i]]).buffer)[0];
      h = Math.imul(h ^ v, 0x01000193);
    }
    return { ok: true, hash: h >>> 0 };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function webglProbe() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return { supported: false };
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null;
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const version = gl.getParameter(gl.VERSION);
  const exts = gl.getSupportedExtensions() || [];
  gl.clearColor(0.123, 0.456, 0.789, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const px = new Uint8Array(64 * 64 * 4);
  gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 0x01000193);
  return { supported: true, vendor, renderer, maxTexture, version, exts, pixels: h >>> 0 };
}

function fontProbe() {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const names = ['Arial', 'Calibri', 'Cambria', 'Consolas', 'Georgia', 'Segoe UI',
    'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'DejaVu Sans',
    'Liberation Sans', 'Noto Sans', 'DefinitelyMissingFontXYZ'];
  const out = {};
  for (const n of names) {
    ctx.font = '16px "' + n + '"';
    out[n] = ctx.measureText('mmmmmmmmmmlli').width;
  }
  return out;
}

const server = http.createServer((req, res) => {
  const body = '<!doctype html><body></body>';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
});
await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
const port = server.address().port;
const siteA = 'http://a.example.test:' + port + '/';
const siteASub = 'http://sub.example.test:' + port + '/';
const siteB = 'http://b.example2.test:' + port + '/';
const frameUrl = 'http://third.other.test:' + port + '/frame';

async function newPage(context, url) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'load' });
  return { page, errors };
}

async function readStatus(page) {
  return page.evaluate(() => chrome.runtime.sendMessage({ type: 'get-status' }));
}

async function readScripts(page) {
  return page.evaluate(async () => {
    try {
      return await chrome.scripting.getRegisteredContentScripts();
    } catch (e) {
      return [];
    }
  });
}

function fpScript(list) {
  return Array.isArray(list) ? list.find((s) => s.id === 'fp-main') : null;
}

console.log('Chrome:', CHROME);
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const permissions = manifest.permissions || [];
check('manifest version is 0.7.10', manifest.version === '0.7.10', manifest.version);
check('manifest minimum Chrome is 141', manifest.minimum_chrome_version === '141',
  manifest.minimum_chrome_version);
check('manifest has no debugger permission', !permissions.includes('debugger'),
  JSON.stringify(permissions));
check('TypeScript source is present', fs.existsSync(path.join(EXT, 'src/inject.ts')));
check('built inject bundle is present', fs.existsSync(path.join(EXT, 'inject.js')));

const bootDir = path.join(EXT, 'boot');
let bootFiles = [];
try { bootFiles = fs.readdirSync(bootDir).filter((f) => f.endsWith('.js')); } catch (e) {}
let expectedBoot = 0;
for (let p = 0; p < 16; p++) for (let v = 0; v < 64; v++) expectedBoot++;
check('session key pool has 16 x 64 files', bootFiles.length === expectedBoot,
  bootFiles.length + ' files');

const TEST_EXT = createTestExtensionCopy(EXT);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpguard-rewrite-'));
let extContext = null;
const errors = [];

try {
  let launched = await launchPersistentWithExtension(TEST_EXT, profileDir);
  extContext = launched.context;

  const popup = await extContext.newPage();
  await popup.goto('chrome-extension://' + launched.id + '/popup.html', { waitUntil: 'load' });
  await popup.waitForTimeout(700);
  const fields = await popup.evaluate(() =>
    ['enabled', 'canvas', 'webgl', 'audio', 'fonts', 'webrtc', 'diag',
      'ipSpoof', 'languageSpoof', 'globalSpoof', 'blockTrackers', 'removeChineseFonts']
      .map((id) => !!document.getElementById(id)));
  check('popup exposes all controls', fields.every(Boolean), JSON.stringify(fields));
  const panel = await popup.evaluate(() => ({
    dividers: document.querySelectorAll('.checks hr.divider').length,
    tags: Array.from(document.querySelectorAll('.checks .tag')).map((tag) => ({
      text: tag.textContent.trim(),
      id: tag.closest('label')?.querySelector('input')?.id || ''
    }))
  }));
  const taggedIds = ['removeChineseFonts', 'languageSpoof', 'globalSpoof',
    'blockThirdPartyCookies', 'blockTrackers', 'diag', 'clearCacheOnExit'];
  check('popup uses dividers and marks optional settings experimental',
    panel.dividers >= 3 && panel.tags.length === taggedIds.length &&
    panel.tags.every((item) => item.text === '实验性' && taggedIds.includes(item.id)) &&
    taggedIds.every((id) => panel.tags.some((item) => item.id === id)),
    JSON.stringify(panel));
  check('popup has no old seed reset control',
    !(await popup.evaluate(() => !!document.getElementById('reset'))));
  const status = await readStatus(popup);
  check('background exposes a session id',
    typeof status.sessionId === 'string' && /^[0-9a-f]{8}$/.test(status.sessionId),
    JSON.stringify(status));
  check('diagnostic mode is off by default', status.settings.diag === false,
    JSON.stringify(status.settings));
  const scripts = await readScripts(popup);
  const fp = fpScript(scripts);
  check('fingerprint script is registered', !!fp && fp.js.includes('inject.js'),
    JSON.stringify(fp));
  check('session key files are registered', !!fp && fp.js.filter((f) => f.startsWith('boot/')).length === 16,
    JSON.stringify(fp && fp.js));

  const targetA = await newPage(extContext, siteA);
  await targetA.page.waitForTimeout(700);
  await targetA.page.reload({ waitUntil: 'load' });
  const canvasA = await targetA.page.evaluate(canvasProbe);
  const audioA = await targetA.page.evaluate(audioProbe);
  const glA = await targetA.page.evaluate(webglProbe);
  const fontA = await targetA.page.evaluate(fontProbe);
  const seq = await targetA.page.evaluate(canvasSequence);
  check('fresh canvases match and same canvas stays stable',
    seq.repeats === 1 && seq.unstable === 0, JSON.stringify(seq));
  check('site A has no legacy localStorage seed',
    await targetA.page.evaluate(() => Object.keys(localStorage).length === 0));

  await targetA.page.reload({ waitUntil: 'load' });
  const canvasReload = await targetA.page.evaluate(canvasProbe);
  const glReload = await targetA.page.evaluate(webglProbe);
  const fontReload = await targetA.page.evaluate(fontProbe);
  check('same site reload keeps canvas stable', canvasReload === canvasA,
    canvasReload + ' vs ' + canvasA);
  check('same site reload keeps WebGL stable', glReload.renderer === glA.renderer,
    glReload.renderer + ' vs ' + glA.renderer);
  check('same site reload keeps font results stable',
    JSON.stringify(fontReload) === JSON.stringify(fontA),
    JSON.stringify({ fontA, fontReload }));

  const targetSub = await newPage(extContext, siteASub);
  const targetB = await newPage(extContext, siteB);
  const canvasSub = await targetSub.page.evaluate(canvasProbe);
  const canvasB = await targetB.page.evaluate(canvasProbe);
  const fontSub = await targetSub.page.evaluate(fontProbe);
  const fontB = await targetB.page.evaluate(fontProbe);
  check('different subdomain changes canvas noise', canvasSub !== canvasA,
    canvasSub + ' vs ' + canvasA);
  check('different site changes canvas noise', canvasB !== canvasA,
    canvasB + ' vs ' + canvasA);
  check('different subdomain changes font results',
    JSON.stringify(fontSub) !== JSON.stringify(fontA),
    JSON.stringify({ fontA, fontSub }));
  check('different site changes font results',
    JSON.stringify(fontB) !== JSON.stringify(fontA),
    JSON.stringify({ fontA, fontB }));
  for (const target of [targetSub, targetB]) {
    const result = await target.page.evaluate(canvasSequence);
    check(`fresh canvases are stable on ${new URL(target.page.url()).hostname}`,
      result.repeats === 1 && result.unstable === 0, JSON.stringify(result));
  }

  if (audioA.ok) {
    const audioReload = await targetA.page.evaluate(audioProbe);
    check('same site reload keeps audio stable', audioReload.hash === audioA.hash,
      audioReload.hash + ' vs ' + audioA.hash);
  } else {
    warn('OfflineAudioContext unavailable; audio stability check skipped');
  }

  if (glA.supported) {
    check('WebGL limits remain native', typeof glA.maxTexture === 'number');
    check('WebGL version remains native', typeof glA.version === 'string');
  } else {
    warn('WebGL unavailable; WebGL checks skipped');
  }

  check('fonts are standardized to a stable map',
    Object.keys(fontA).length > 0 && Object.values(fontA).every((v) => Number.isFinite(v)));

  await popup.evaluate(async () => {
    const data = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: { ...(data.settings || {}), diag: true }
    });
    await chrome.runtime.sendMessage({ type: 'apply-settings' });
  });
  await popup.waitForTimeout(700);
  const scriptsDiag = await readScripts(popup);
  const fpDiag = fpScript(scriptsDiag);
  check('diagnostic mode registers the diagnostic config',
    !!fpDiag && fpDiag.js.includes('configs/diag-on.js'), JSON.stringify(fpDiag));
  for (const [target, site] of [[targetA, 'example.test'], [targetSub, 'example.test'],
    [targetB, 'example2.test']]) {
    await target.page.reload({ waitUntil: 'load' });
    const id = await target.page.evaluate(() => window.__FP_DIAG__?.siteId);
    check(`diagnostic site for ${new URL(target.page.url()).hostname}`, id === site, id);
  }
  const topSeqA = await targetA.page.evaluate(canvasSequence);
  const topSeqB = await targetB.page.evaluate(canvasSequence);
  const frameA = await frameSequence(targetA.page, frameUrl);
  const frameB = await frameSequence(targetB.page, frameUrl);
  check('third-party iframe uses a distinct stable canvas context',
    frameA.siteId === 'example.test' && frameA.repeats === 1 && !frameA.unstable &&
    frameA.hash !== topSeqA.hash,
    JSON.stringify({ topSeqA, frameA }));
  check('same third-party frame under another top site changes canvas context',
    frameB.siteId === 'example2.test' && frameB.repeats === 1 && !frameB.unstable &&
    frameB.hash !== frameA.hash && frameB.hash !== topSeqB.hash,
    JSON.stringify({ topSeqB, frameA, frameB }));

  await popup.reload();
  await popup.locator('#diag:checked').waitFor();
  await popup.uncheck('#diag');
  await popup.waitForFunction(async () => {
    const scripts = await chrome.scripting.getRegisteredContentScripts();
    return scripts.some(s => s.id === 'fp-main' && !s.js.includes('configs/diag-on.js'));
  });
  for (const enabled of [false, true]) {
    await popup.setChecked('#canvas', enabled);
    await popup.waitForFunction(async (mask) => {
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      return scripts.some(s => s.id === 'fp-main' && s.js.includes(`configs/${mask}.js`));
    }, enabled ? 15 : 14);
    await targetA.page.reload({ waitUntil: 'load' });
    const result = await targetA.page.evaluate(canvasSequence, { pattern: 'white' });
    check(`popup Canvas ${enabled ? 'on' : 'off'} takes effect on reload`,
      result.repeats === 1 && !result.unstable && !result.invalid &&
      result.changed === (enabled ? 2 : 0), JSON.stringify(result));
  }

  const statusBefore = await readStatus(popup);
  await popup.close();
  await extContext.close();
  extContext = null;
  await new Promise((resolve) => setTimeout(resolve, 300));

  launched = await launchPersistentWithExtension(TEST_EXT, profileDir);
  extContext = launched.context;
  const popup2 = await extContext.newPage();
  await popup2.goto('chrome-extension://' + launched.id + '/popup.html', { waitUntil: 'load' });
  await popup2.waitForTimeout(700);
  const statusAfter = await readStatus(popup2);
  check('browser relaunch rotates the session key',
    !!statusAfter.sessionId && statusAfter.sessionId !== statusBefore.sessionId,
    statusAfter.sessionId + ' vs ' + statusBefore.sessionId);

  const targetR = await newPage(extContext, siteA);
  await targetR.page.waitForTimeout(700);
  await targetR.page.reload({ waitUntil: 'load' });
  const canvasR = await targetR.page.evaluate(canvasProbe);
  const audioR = await targetR.page.evaluate(audioProbe);
  const fontR = await targetR.page.evaluate(fontProbe);
  check('relaunch changes canvas output', canvasR !== canvasA,
    canvasR + ' vs ' + canvasA);
  if (audioA.ok && audioR.ok) {
    check('relaunch changes audio output', audioR.hash !== audioA.hash,
      audioR.hash + ' vs ' + audioA.hash);
  }
  check('relaunch changes font results',
    JSON.stringify(fontR) !== JSON.stringify(fontA),
    JSON.stringify({ fontA, fontR }));

  await popup2.close();
  const allErrors = [...targetA.errors, ...targetSub.errors, ...targetB.errors,
    ...targetR.errors, ...errors];
  check('no page errors', allErrors.length === 0, allErrors.join(' | '));
} catch (e) {
  failures++;
  console.error('FAIL  extension test crashed: ' + ((e && e.stack) || e));
} finally {
  if (extContext) await extContext.close().catch(() => {});
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(TEST_EXT, { recursive: true, force: true }); } catch (e) {}
  await new Promise((resolve) => server.close(resolve));
}

if (failures > 0) {
  console.error('\n' + failures + ' extension check(s) failed');
  process.exit(1);
}
console.log('\nAll extension checks passed');
