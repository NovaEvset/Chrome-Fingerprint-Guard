import assert from 'node:assert/strict';
import { launchBrowser } from './browser.mjs';
import { INJECT, initScript } from './manager.mjs';

assert.ok(INJECT.startsWith('// ==UserScript==\n'));
const metadata = INJECT.split('// ==/UserScript==')[0];
assert.match(metadata, /@run-at\s+document-start/);
assert.match(metadata, /@sandbox\s+raw/);
assert.doesNotMatch(metadata, /@noframes|@require/);
assert.match(metadata, /@connect\s+ipwho\.is/);
for (const api of ['unsafeWindow', 'GM_registerMenuCommand', 'GM_getValue', 'GM_setValue', 'GM_addValueChangeListener', 'GM_xmlhttpRequest', 'GM_webRequest']) {
  assert.match(metadata, new RegExp(`@grant\\s+${api}\\b`));
}
assert.doesNotMatch(INJECT, /chrome\.(storage|privacy|scripting|runtime)|__FP_SESSION__|__FP_CONFIG__/);
const configStart = INJECT.indexOf('const FP_CONFIG = {');
assert.ok(configStart > 0 && configStart < INJECT.indexOf('/* tldts /'));
const configBlock = INJECT.slice(configStart, INJECT.indexOf('};', configStart) + 2);
for (const line of ['enabled: true', 'canvas: true', 'audio: true', 'fonts: true',
  'webrtc: true', 'diag: false', 'ipSpoof: true', 'languageSpoof: false',
  'blockThirdPartyCookies: false', 'blockTrackers: false', 'removeChineseFonts: false',
  'fixWindowSize: true', 'globalPrivacyControl: true', 'uaPreset: 0']) {
  assert.match(configBlock, new RegExp(line.replace(':', ':\\s*')));
}
assert.match(configBlock, /\/\/.*bool/);
assert.match(configBlock, /\/\/.*int/);
assert.doesNotMatch(configBlock, /webgl|clearCacheOnExit/);
console.log('PASS  standalone metadata, grants and top-level config');

const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  await context.route('**/*', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>FP Guard test</title>',
    headers: { 'content-security-policy': "default-src 'none'; require-trusted-types-for 'script'" }
  }));
  await context.addInitScript({ content: initScript({}, true) });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const url = 'https://a.example.test/';
  await page.goto(url);
  const changes = () => page.evaluate(() => originals().map((fn, i) => fn !== before[i]));
  const open = async () => {
    await page.evaluate(() => menu.open());
    await page.getByRole('dialog').waitFor();
  };
  const apply = async () => {
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', {name: '应用并刷新当前页'}).click()
    ]);
  };
  const audio = () => page.evaluate(() => {
    const b = new AudioBuffer({ length: 8192, sampleRate: 44100 });
    b.copyToChannel(new Float32Array(b.length).fill(.25), 0);
    return Array.from(b.getChannelData(0)).filter(v => v !== .25).map(v => Math.round(v * 1e8)).join(',');
  });
  const rtc = () => {
    try {
      const pc = new RTCPeerConnection();
      pc.close();
      return 'allowed';
    } catch (e) { return e.name; }
  };
  assert.equal(await page.evaluate(() => menu.label), 'FP Guard 设置');
  assert.deepEqual(await changes(), [true, false, true, true, true]);
  assert.equal(await page.evaluate(rtc), 'NotAllowedError');
  assert.equal(await page.evaluate(() => window.__FP_DIAG__), undefined);
  assert.equal(await page.evaluate(() => navigator.globalPrivacyControl), true);
  const family = await page.evaluate(() => /^Win|^Mac/i.test(navigator.platform) ? 'Arial' : 'DejaVu Sans');
  assert.deepEqual(await page.evaluate(() => queryLocalFonts()), [{ family }]);
  const originalAudio = await audio();
  assert.ok(originalAudio.length);
  await open();
  assert.equal(await page.getByRole('checkbox').count(), 13);
  assert.equal(await page.locator('#diag').isChecked(), false);
  assert.equal(await page.locator('#ipSpoof').isChecked(), true);
  assert.equal(await page.locator('#languageSpoof').isChecked(), false);
  assert.equal(await page.locator('#blockTrackers').isChecked(), false);
  assert.equal(await page.locator('#removeChineseFonts').isChecked(), false);
  assert.equal(await page.locator('#fixWindowSize').isChecked(), true);
  assert.equal(await page.locator('#globalPrivacyControl').isChecked(), true);
  assert.match(await page.locator('dialog').innerText(), /会话 [0-9a-f]{8}/);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  console.log('PASS  default protection, WebRTC, font list and settings dialog under CSP');

  await page.reload();
  assert.equal(await audio(), originalAudio);
  await open();
  await page.getByRole('button', {name: '更换密钥'}).click();
  assert.equal(await audio(), originalAudio);
  await apply();
  const secondAudio = await audio();
  assert.notEqual(secondAudio, originalAudio);
  await page.evaluate(() => {
    const root = JSON.parse(localStorage.root);
    root.created -= 86400000;
    localStorage.root = JSON.stringify(root);
  });
  await page.reload();
  assert.notEqual(await audio(), secondAudio);
  await page.evaluate(() => { localStorage.root = '{}'; });
  await page.reload();
  assert.ok(await audio());
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.root).seed.length), 64);
  console.log('PASS  session reuse, manual rotation, 24-hour renewal and invalid storage recovery');

  await open();
  await page.locator('#diag').check();
  await apply();
  await page.evaluate(() => document.createElement('canvas').toDataURL());
  await open();
  assert.match(await page.locator('#diagnostics').innerText(), /toDataURL\s+1 \//);
  await page.getByRole('button', {name: '关闭'}).click();
  await page.locator('dialog').waitFor({state: 'detached'});
  await page.evaluate(() => Object.defineProperty(window, '__FP_DIAG__', {
    get() { throw new Error('invalid snapshot'); }
  }) && true);
  await open();
  assert.match(await page.locator('#diagnostics').innerText(), /不可用/);
  await page.locator('#diag').uncheck();
  for (const [key, index] of [['canvas', 0], ['audio', 2], ['fonts', 3], ['webrtc', 4]]) {
    await page.locator('#' + key).uncheck();
    await apply();
    assert.deepEqual(await changes(), Array.from({length: 5}, (_, i) => i !== index && i !== 1));
    await open();
    await page.locator('#' + key).check();
  }
  await page.locator('#audio').uncheck();
  await page.locator('#enabled').uncheck();
  assert.ok(await page.locator('#canvas').isDisabled());
  await apply();
  assert.deepEqual(await changes(), [false, false, false, false, false]);
  assert.equal(await page.evaluate(rtc), 'allowed');
  console.log('PASS  diagnostics, individual switches and master switch');

  const other = await context.newPage();
  await other.goto(url);
  assert.equal(await other.evaluate(rtc), 'allowed');
  await other.evaluate(() => menu.open());
  assert.ok(await other.locator('#canvas').isDisabled());
  await open();
  await page.locator('#enabled').check();
  assert.equal(await page.locator('#audio').isChecked(), false);
  await other.waitForFunction(() => RTCPeerConnection !== before[4], null, { timeout: 5000 });
  assert.equal(await other.evaluate(rtc), 'NotAllowedError');
  assert.ok(await other.locator('#enabled').isChecked());
  assert.ok(await other.locator('#canvas').isEnabled());
  const frameRTC = () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    try {
      new frame.contentWindow.RTCPeerConnection().close();
      return 'allowed';
    } catch (err) { return err.name; }
    finally { frame.remove(); }
  };
  assert.equal(await other.evaluate(frameRTC), 'NotAllowedError');
  await apply();
  assert.deepEqual(await changes(), [true, false, false, true, true]);
  await open();
  for (const key of ['canvas', 'fonts']) await page.locator('#' + key).uncheck();
  await apply();
  assert.deepEqual(await changes(), [false, false, false, false, true]);
  assert.equal(await page.evaluate(frameRTC), 'NotAllowedError');
  await open();
  await page.locator('#diag').check();
  await apply();
  await open();
  assert.match(await page.locator('dialog').innerText(), /诊断暂停/);
  assert.deepEqual(errors, []);
  console.log('PASS  settings retention, live panel sync and independent iframe WebRTC');

  for (const name of ['GM_getValue', 'GM_addValueChangeListener']) {
    const failure = await browser.newPage();
    await failure.route('**/*', r => r.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
    await failure.addInitScript({content: initScript().replace(`const ${name} =`,
      `const ${name} = () => { throw new Error('unavailable'); }; const unused =`)});
    await failure.goto(url);
    await failure.evaluate(() => menu.open());
    assert.equal(await failure.evaluate(() => document.documentElement.lastChild.tagName), 'DIV');
    assert.equal(await failure.evaluate(rtc), 'NotAllowedError');
    assert.equal(await failure.evaluate(() => navigator.globalPrivacyControl), true);
    await failure.close();
  }
  console.log('PASS  menu survives unavailable storage or listeners');

  const noMenu = await browser.newPage();
  await noMenu.route('**/*', r => r.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
  await noMenu.addInitScript({content: initScript().replace('const GM_registerMenuCommand =',
    'const GM_registerMenuCommand = undefined; const unused =')});
  await noMenu.goto(url);
  assert.equal(await noMenu.evaluate(rtc), 'NotAllowedError');
  assert.equal(await noMenu.evaluate(() => navigator.globalPrivacyControl), true);
  await noMenu.close();
  console.log('PASS  protections work without menu command support');
} finally {
  await browser.close();
}
