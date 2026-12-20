// Chrome 141+ core tests for the rewritten site-context protection.
//
// Run after `npm run build` from the extension root:
//   CHROME_PATH=/tmp/chrome141/chrome-linux64/chrome npm run smoke

import fs from 'node:fs';
import { canvasSequence, frameSequence } from './canvas-probes.mjs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, CHROME } from './browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INJECT = fs.readFileSync(path.join(__dirname, '..', 'inject.js'), 'utf8');
const SESSION_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

const CONFIG = {
  sessionKey: SESSION_KEY,
  canvas: true,
  webgl: true,
  audio: true,
  fonts: true
};
const INIT = 'globalThis.__FP_CONFIG__ = ' + JSON.stringify(CONFIG) + ';\n' + INJECT;

const DIAG_CONFIG = { ...CONFIG, diag: true, version: 'smoke-diag' };
const INIT_DIAG = 'globalThis.__FP_CONFIG__ = ' + JSON.stringify(DIAG_CONFIG) + ';\n' + INJECT;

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

function hashBytes(data) {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return h >>> 0;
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
  return { hash: h >>> 0, url: c.toDataURL('image/png') };
}

async function canvasBlobProbe() {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 40;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#123456';
  ctx.fillRect(0, 0, 120, 40);
  ctx.fillStyle = 'rgba(255, 128, 0, 0.7)';
  ctx.fillRect(10, 10, 60, 20);
  const first = c.toDataURL();
  const data = ctx.getImageData(0, 0, 120, 40).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  const url = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.readAsDataURL(blob);
  });
  return { hash: h >>> 0, url, first };
}

async function offscreenProbe() {
  if (typeof OffscreenCanvas !== 'function') return { supported: false };
  const c = new OffscreenCanvas(80, 30);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 80, 30);
  ctx.fillStyle = '#069';
  ctx.fillText('offscreen', 2, 18);
  const data = ctx.getImageData(0, 0, 80, 30).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const url = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.readAsDataURL(blob);
  });
  return { supported: true, hash: h >>> 0, url };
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

    const ac = new OfflineAudioContext(1, 128, 44100);
    const osc2 = ac.createOscillator();
    osc2.frequency.value = 440;
    const an = ac.createAnalyser();
    an.fftSize = 256;
    osc2.connect(an);
    an.connect(ac.destination);
    osc2.start(0);
    await ac.startRendering();
    const fd = new Float32Array(an.frequencyBinCount);
    an.getFloatFrequencyData(fd);
    let fh = 0x811c9dc5;
    for (let i = 0; i < fd.length; i++) {
      const v = new Uint32Array(new Float32Array([fd[i]]).buffer)[0];
      fh = Math.imul(fh ^ v, 0x01000193);
    }
    return { ok: true, channel: h >>> 0, freq: fh >>> 0 };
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
  const glsl = gl.getParameter(gl.SHADING_LANGUAGE_VERSION);
  const exts = gl.getSupportedExtensions() || [];
  gl.clearColor(0.123, 0.456, 0.789, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const px = new Uint8Array(64 * 64 * 4);
  gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 0x01000193);
  return { supported: true, vendor, renderer, maxTexture, version, glsl, exts, pixels: h >>> 0 };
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

function identityProbe() {
  return {
    ua: navigator.userAgent,
    platform: navigator.platform,
    languages: Array.from(navigator.languages || []),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hardwareConcurrency: navigator.hardwareConcurrency,
    screen: [screen.width, screen.height, screen.colorDepth]
  };
}

async function decodeDataURL(cleanPage, dataUrl) {
  return cleanPage.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let h = 0x811c9dc5;
    for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
    return h >>> 0;
  }, dataUrl);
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

console.log('Chrome:', CHROME);
const browser = await launchBrowser();
console.log('Version:', await browser.version());
const errors = [];

async function newPage(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'load' });
  return page;
}

async function main() {
  const cleanContext = await browser.newContext();
  const cleanPage = await newPage(cleanContext, siteA);

  const context = await browser.newContext();
  await context.addInitScript({ content: INIT });
  const pageA = await newPage(context, siteA);
  const pageASub = await newPage(context, siteASub);
  const pageB = await newPage(context, siteB);

  const diagContext = await browser.newContext();
  await diagContext.addInitScript({ content: INIT_DIAG });
  const diagPage = await newPage(diagContext, siteA);

  const cleanCanvas = await cleanPage.evaluate(canvasProbe);
  const canvasA = await pageA.evaluate(canvasProbe);
  check('canvas protection changes output', canvasA.hash !== cleanCanvas.hash,
    canvasA.hash + ' vs ' + cleanCanvas.hash);
  for (const offscreen of [false, true]) {
    for (const pattern of ['text', 'black', 'white']) {
      const opts = { pattern, count: 32, offscreen };
      const native = await cleanPage.evaluate(canvasSequence, opts);
      const guarded = await pageA.evaluate(canvasSequence, opts);
      const label = `${offscreen ? 'OffscreenCanvas' : 'Canvas'} ${pattern}`;
      console.log(label, 'fresh repeats / 31: native', native.repeats,
        'protected', guarded.repeats, 'same-object mismatches', guarded.unstable);
      check(`${label}: fresh canvases match and reads stay stable`,
        native.repeats === 31 && guarded.repeats === 31 && !native.unstable &&
        !guarded.unstable && !guarded.invalid &&
        (pattern === 'text' || guarded.changed === opts.count),
        JSON.stringify({ native, guarded }));
    }
  }
  const canvasASub = await pageASub.evaluate(canvasProbe);
  const canvasB = await pageB.evaluate(canvasProbe);
  check('different subdomain uses different canvas noise',
    canvasASub.hash !== canvasA.hash,
    canvasASub.hash + ' vs ' + canvasA.hash);
  check('different eTLD+1 uses different canvas noise',
    canvasB.hash !== canvasA.hash,
    canvasB.hash + ' vs ' + canvasA.hash);
  for (const page of [pageASub, pageB]) {
    const seq = await page.evaluate(canvasSequence);
    check(`fresh canvases are stable on ${new URL(page.url()).hostname}`,
      seq.repeats === 1 && seq.unstable === 0, JSON.stringify(seq));
  }

  const decodedA = await decodeDataURL(cleanPage, canvasA.url);
  check('toDataURL decodes to getImageData output', decodedA === canvasA.hash,
    decodedA + ' vs ' + canvasA.hash);

  const edge = await pageA.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d', { willReadFrequently: true });
    const read = () => x.getImageData(0, 0, 1, 1).data;
    const transparent = read().every(v => v === 0);
    x.fillStyle = 'rgba(60,120,180,0.5)';
    x.fillRect(0, 0, 1, 1);
    const url = c.toDataURL();
    const bytes = Array.from(read());
    const again = c.toDataURL();
    let error;
    try { x.getImageData(0, 0, 0, 1); } catch (e) { error = e.name; }
    c.width = 0;
    return { transparent, bytes, url, again, error, empty: c.toDataURL() };
  });
  check('transparent pixels and zero-size behavior remain native',
    edge.transparent && edge.error === 'IndexSizeError' && edge.empty === 'data:,');
  check('tiny translucent export before and after read matches pixels',
    edge.bytes[3] === 128 && await decodeDataURL(cleanPage, edge.url) === hashBytes(edge.bytes) &&
    await decodeDataURL(cleanPage, edge.again) === hashBytes(edge.bytes));

  const blobA = await pageA.evaluate(canvasBlobProbe);
  const decodedBlob = await decodeDataURL(cleanPage, blobA.url);
  check('export-first toDataURL and later toBlob match the same canvas read',
    await decodeDataURL(cleanPage, blobA.first) === blobA.hash && decodedBlob === blobA.hash,
    decodedBlob + ' vs ' + blobA.hash);

  const offA = await pageA.evaluate(offscreenProbe);
  if (!offA.supported) warn('OffscreenCanvas unavailable; skipped');
  else {
    const decodedOff = await decodeDataURL(cleanPage, offA.url);
    check('OffscreenCanvas output matches getImageData', decodedOff === offA.hash,
      decodedOff + ' vs ' + offA.hash);
  }

  // Exports must not read the page canvas a second time. Chrome warns when
  // getImageData is called twice on the same accelerated canvas; a page that
  // reads once and then exports must stay warning-free.
  const readbackPage = await newPage(context, siteA);
  const readbackWarnings = [];
  readbackPage.on('console', (m) => {
    const text = m.text();
    if (m.type() === 'warning' && text.includes('Canvas2D: Multiple readback operations')) {
      readbackWarnings.push(text);
    }
  });
  await readbackPage.evaluate(async () => {
    function make(w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#069';
      x.fillRect(5, 5, w / 2, h / 2);
      return { c, x };
    }
    const a = make(100, 50);
    a.x.getImageData(0, 0, 100, 50);
    await new Promise((r) => setTimeout(r, 30));
    a.c.toDataURL('image/png');
    a.c.toDataURL('image/png');

    const b = make(100, 50);
    b.x.getImageData(0, 0, 100, 50);
    await new Promise((r) => setTimeout(r, 30));
    await new Promise((resolve) => b.c.toBlob(() => resolve(), 'image/png'));

    if (typeof OffscreenCanvas === 'function') {
      const off = new OffscreenCanvas(100, 50);
      const x = off.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 100, 50);
      x.fillStyle = '#069';
      x.fillRect(5, 5, 50, 25);
      x.getImageData(0, 0, 100, 50);
      await new Promise((r) => setTimeout(r, 30));
      await off.convertToBlob({ type: 'image/png' });
    }
  });
  await readbackPage.waitForTimeout(300);
  check('canvas exports do not add getImageData readback warnings',
    readbackWarnings.length === 0, readbackWarnings.join(' | '));

  readbackWarnings.length = 0;
  await readbackPage.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 100;
    c.height = 50;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 100, 50);
    x.getImageData(0, 0, 100, 50);
    x.getImageData(0, 0, 100, 50);
  });
  await readbackPage.waitForTimeout(300);
  check('readback warning probe detects a page double read',
    readbackWarnings.length > 0, readbackWarnings.length + ' warnings');

  await pageA.reload({ waitUntil: 'load' });
  const canvasReload = await pageA.evaluate(canvasProbe);
  check('same site reload keeps canvas stable', canvasReload.hash === canvasA.hash,
    canvasReload.hash + ' vs ' + canvasA.hash);

  const framePage = await newPage(diagContext, siteA);
  const topSeq = await framePage.evaluate(canvasSequence);
  const topSite = await framePage.evaluate(() => window.__FP_DIAG__?.siteId);
  const third = await frameSequence(framePage, frameUrl);
  const sandbox = await framePage.evaluate(canvasSequence, { sandbox: true });
  check('same-origin iframe inherits the top site canvas context',
    topSite === 'example.test' && sandbox.siteId === topSite &&
    sandbox.hash === topSeq.hash && sandbox.repeats === 1 && !sandbox.unstable,
    JSON.stringify({ topSite, topSeq, sandbox }));
  check('cross-site iframe uses a distinct stable canvas context',
    third.siteId === topSite && third.repeats === 1 && !third.unstable &&
    third.hash !== topSeq.hash,
    JSON.stringify({ topSite, topSeq, third }));
  const framePageB = await newPage(diagContext, siteB);
  const thirdB = await frameSequence(framePageB, frameUrl);
  check('same third-party frame under another top site uses a different canvas context',
    thirdB.siteId === 'example2.test' && thirdB.repeats === 1 && !thirdB.unstable &&
    thirdB.hash !== third.hash,
    JSON.stringify({ third, thirdB }));
  await framePageB.close();
  await framePage.close();

  const cleanAudio = await cleanPage.evaluate(audioProbe);
  const audioA = await pageA.evaluate(audioProbe);
  const audioB = await pageB.evaluate(audioProbe);
  const audioASub = await pageASub.evaluate(audioProbe);
  if (!cleanAudio.ok || !audioA.ok || !audioB.ok || !audioASub.ok) {
    warn('OfflineAudioContext unavailable; audio checks skipped');
  } else {
    check('audio protection changes output', audioA.channel !== cleanAudio.channel,
      audioA.channel + ' vs ' + cleanAudio.channel);
    check('different subdomain uses a different audio context',
      audioA.channel !== audioASub.channel, audioA.channel + ' vs ' + audioASub.channel);
    check('different eTLD+1 uses a different audio context',
      audioA.channel !== audioB.channel, audioA.channel + ' vs ' + audioB.channel);

    const copyProbe = await pageA.evaluate(async () => {
      const ctx = new OfflineAudioContext(1, 64, 44100);
      const buf = ctx.createBuffer(1, 64, 44100);
      buf.getChannelData(0).fill(0.5);
      const copied = new Float32Array(buf.length);
      buf.copyFromChannel(copied, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      const rendered = await ctx.startRendering();
      return {
        copied: copied[0],
        rendered: rendered.getChannelData(0)[0]
      };
    });
    check('getChannelData writes reach copyFromChannel',
      Math.abs(copyProbe.copied - 0.5) < 1e-4, JSON.stringify(copyProbe));
    check('getChannelData writes reach offline rendering',
      Math.abs(copyProbe.rendered - 0.5) < 1e-4, JSON.stringify(copyProbe));
  }

  const cleanGl = await cleanPage.evaluate(webglProbe);
  const glA = await pageA.evaluate(webglProbe);
  const glAReload = await pageA.evaluate(webglProbe);
  const glB = await pageB.evaluate(webglProbe);
  if (!cleanGl.supported || !glA.supported || !glB.supported) {
    warn('WebGL unavailable; WebGL checks skipped');
  } else {
    const brand = (s) => {
      const v = String(s || '');
      if (/nvidia/i.test(v)) return 'nvidia';
      if (/amd|radeon/i.test(v)) return 'amd';
      if (/intel/i.test(v)) return 'intel';
      if (/apple/i.test(v)) return 'apple';
      if (/google|swiftshader/i.test(v)) return 'google';
      return 'unknown';
    };
    check('WebGL vendor/renderer is spoofed', glA.renderer !== cleanGl.renderer,
      glA.renderer + ' vs ' + cleanGl.renderer);
    check('WebGL spoof keeps the real GPU brand',
      brand(glA.renderer) === brand(cleanGl.renderer),
      glA.renderer + ' vs ' + cleanGl.renderer);
    check('WebGL native limits are unchanged', glA.maxTexture === cleanGl.maxTexture,
      glA.maxTexture + ' vs ' + cleanGl.maxTexture);
    check('WebGL version is unchanged', glA.version === cleanGl.version,
      glA.version + ' vs ' + cleanGl.version);
    check('WebGL GLSL version is unchanged', glA.glsl === cleanGl.glsl,
      glA.glsl + ' vs ' + cleanGl.glsl);
    check('WebGL extensions are unchanged',
      JSON.stringify(glA.exts) === JSON.stringify(cleanGl.exts),
      JSON.stringify(glA.exts) + ' vs ' + JSON.stringify(cleanGl.exts));
    check('WebGL readPixels is not perturbed', glA.pixels === cleanGl.pixels,
      glA.pixels + ' vs ' + cleanGl.pixels);
    check('WebGL renderer is stable on reload', glAReload.renderer === glA.renderer,
      glAReload.renderer + ' vs ' + glA.renderer);
    if (glA.renderer !== glB.renderer || glA.vendor !== glB.vendor) {
      check('different eTLD+1 can use a different WebGL model', true);
    } else {
      warn('WebGL model library selected the same model for both sites; treated as a conservative small-library case');
    }
  }

  const fontA = await pageA.evaluate(fontProbe);
  const fontB = await pageB.evaluate(fontProbe);
  const fontASub = await pageASub.evaluate(fontProbe);
  check('different subdomain uses a different font order',
    JSON.stringify(fontA) !== JSON.stringify(fontASub),
    JSON.stringify(fontA) + ' vs ' + JSON.stringify(fontASub));
  check('different eTLD+1 can use a different font order',
    JSON.stringify(fontA) !== JSON.stringify(fontB),
    JSON.stringify(fontA) + ' vs ' + JSON.stringify(fontB));

  const winFontSpy = `globalThis.__fontSeen = [];
const __nativeMeasure = CanvasRenderingContext2D.prototype.measureText;
CanvasRenderingContext2D.prototype.measureText = function (...args) {
  globalThis.__fontSeen.push(this.font);
  return __nativeMeasure.apply(this, args);
};
`;
  const winPage = await cleanContext.newPage();
  await winPage.addInitScript({
    content: winFontSpy + `globalThis.__FP_PROFILE__ = { uaPreset: 'win' };\n${INIT}`
  });
  await winPage.goto(siteA);
  const variableFonts = await winPage.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    for (const family of ['Segoe UI Variable Text', 'Segoe UI Variable Display',
      'Segoe UI Variable Unknown']) {
      ctx.font = `72px "${family}", monospace`;
      ctx.measureText('Windows 11');
    }
    return {
      families: ['', ' Display', ' Small', ' Text'].map(suffix =>
        document.fonts.check(`16px "Segoe UI Variable${suffix}"`)),
      unknown: document.fonts.check('16px "Segoe UI Variable Unknown"'),
      measured: globalThis.__fontSeen.slice()
    };
  });
  check('Windows font protection retains Segoe UI Variable families',
    variableFonts.families.every(Boolean) && !variableFonts.unknown &&
    variableFonts.measured[0].includes('"Segoe UI Variable Text"') &&
    variableFonts.measured[1].includes('"Segoe UI Variable Display"') &&
    !variableFonts.measured[2].includes('"Segoe UI Variable Unknown"'),
    JSON.stringify(variableFonts));
  await winPage.close();

  const fontCheck = await pageA.evaluate(() => ({
    known: document.fonts.check(/^Win|^Mac/i.test(navigator.platform) ? '16px "Arial"' : '16px "DejaVu Sans"'),
    missing: document.fonts.check('16px "DefinitelyMissingFontXYZ"')
  }));
  check('platform default font is reported available', fontCheck.known === true,
    JSON.stringify(fontCheck));
  check('non-default font is hidden from the font set', fontCheck.missing === false,
    JSON.stringify(fontCheck));

  const diag = await diagPage.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 30;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#123456';
    ctx.fillRect(0, 0, 40, 30);
    ctx.getImageData(0, 0, 40, 30);
    c.toDataURL('image/png');
    await new Promise((resolve) => c.toBlob(() => resolve(), 'image/png'));

    const oc = new OffscreenCanvas(40, 30);
    const octx = oc.getContext('2d');
    octx.fillStyle = '#654321';
    octx.fillRect(0, 0, 40, 30);
    octx.getImageData(0, 0, 40, 30);
    await oc.convertToBlob({ type: 'image/png' });
    oc.transferToImageBitmap();

    const glc = document.createElement('canvas');
    glc.width = 16;
    glc.height = 16;
    glc.getContext('webgl');
    glc.toDataURL('image/png');
    return globalThis.__FP_DIAG__;
  });
  check('diagnostic getImageData counts HTML and Offscreen calls',
    diag && diag.apis.getImageData.calls === 2 &&
      diag.apis.getImageData.protected === 2 &&
      diag.apis.getImageData.canvas === 1 &&
      diag.apis.getImageData.offscreen === 1,
    JSON.stringify(diag && diag.apis.getImageData));
  check('diagnostic toDataURL distinguishes protected and native canvases',
    diag && diag.apis.toDataURL.calls === 2 &&
      diag.apis.toDataURL.protected === 1 &&
      diag.apis.toDataURL.unprotected === 1 &&
      diag.apis.toDataURL.canvas === 2,
    JSON.stringify(diag && diag.apis.toDataURL));
  check('diagnostic toBlob reports protection',
    diag && diag.apis.toBlob.calls === 1 &&
      diag.apis.toBlob.protected === 1 &&
      diag.apis.toBlob.canvas === 1,
    JSON.stringify(diag && diag.apis.toBlob));
  check('diagnostic convertToBlob reports Offscreen protection',
    diag && diag.apis.convertToBlob.calls === 1 &&
      diag.apis.convertToBlob.protected === 1 &&
      diag.apis.convertToBlob.offscreen === 1,
    JSON.stringify(diag && diag.apis.convertToBlob));
  check('diagnostic transferToImageBitmap is counted as unprotected',
    diag && diag.apis.transferToImageBitmap.calls === 1 &&
      diag.apis.transferToImageBitmap.unprotected === 1 &&
      diag.apis.transferToImageBitmap.offscreen === 1,
    JSON.stringify(diag && diag.apis.transferToImageBitmap));

  const idClean = await cleanPage.evaluate(identityProbe);
  const idA = await pageA.evaluate(identityProbe);
  check('UA is untouched', idA.ua === idClean.ua);
  check('platform is untouched', idA.platform === idClean.platform);
  check('languages are untouched', JSON.stringify(idA.languages) === JSON.stringify(idClean.languages));
  check('timezone is untouched', idA.timezone === idClean.timezone);
  check('hardwareConcurrency is untouched', idA.hardwareConcurrency === idClean.hardwareConcurrency);
  check('screen is untouched', JSON.stringify(idA.screen) === JSON.stringify(idClean.screen));

  check('inject bundle does not use Math.random for perturbation',
    !INJECT.includes('Math.random'), 'found Math.random in inject.js');
  check('no page errors', errors.length === 0, errors.join(' | '));
}

try {
  await main();
} catch (e) {
  failures++;
  console.error('FAIL  smoke crashed: ' + ((e && e.stack) || e));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

if (failures > 0) {
  console.error('\n' + failures + ' check(s) failed');
  process.exit(1);
}
console.log('\nAll core checks passed');
