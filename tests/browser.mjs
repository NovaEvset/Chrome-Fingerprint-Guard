// Shared Chrome 141+ launch helpers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { chromePath } from './chrome-path.mjs';

export const CHROME = chromePath();

// Integration tests serve local fixtures through loopback host-resolver rules.
// The production host classifier treats loopback as native under the strict
// fake-IP allowlist, so disable automatic response classification in a test
// copy; tests/host-class.mjs covers the classifier itself.
export function createTestExtensionCopy(extensionPath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpguard-ext-test-'));
  for (const name of ['manifest.json', 'background.js', 'inject.js',
    'webrtc-guard.js', 'popup.html', 'popup.css', 'popup.js',
    'configs', 'boot', 'profiles']) {
    fs.cpSync(path.join(extensionPath, name), path.join(dir, name), { recursive: true });
  }
  const backgroundPath = path.join(dir, 'background.js');
  const source = fs.readFileSync(backgroundPath, 'utf8');
  const marker = 'function recordResponseHost(details) {';
  if (!source.includes(marker)) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error('recordResponseHost not found in built background.js');
  }
  fs.writeFileSync(backgroundPath, source.replace(marker, marker + '\n  return;'));
  return dir;
}


const BASE_ARGS = [
  '--no-sandbox',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--disable-dev-shm-usage',
  '--host-resolver-rules=MAP *.example.test 127.0.0.1, MAP *.example2.test 127.0.0.1, MAP *.other.test 127.0.0.1'
];

export async function launchBrowser() {
  return chromium.launch({
    executablePath: CHROME,
    headless: true,
    env: { ...process.env },
    args: BASE_ARGS
  });
}

// Chrome 137+ ignores --load-extension in branded builds and Playwright adds
// --disable-extensions by default. Use CDP Extensions.loadUnpacked and enable
// the extension for incognito contexts (Playwright's newContext is incognito).
export async function launchWithExtension(extensionPath) {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    env: { ...process.env },
    args: [...BASE_ARGS, '--enable-unsafe-extension-debugging']
  });

  const session = await browser.newBrowserCDPSession();
  const { id } = await session.send('Extensions.loadUnpacked', {
    path: extensionPath,
    enableInIncognito: true
  });

  for (let i = 0; i < 30; i++) {
    const res = await session.send('Extensions.getExtensions');
    const ext = res.extensions.find((e) => e.id === id);
    if (ext && ext.enabled) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  return { browser, id, session };
}

// A persistent (non-incognito) profile: extension pages such as the popup are
// reachable at chrome-extension://<id>/popup.html, and the extension behaves
// like a normally installed one. Use a fresh userDataDir per test run.
// --load-extension works on Chrome for Testing across old and new versions;
// the CDP Extensions domain is absent in older Chromium builds.
export async function launchPersistentWithExtension(extensionPath, userDataDir, extraArgs = []) {
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROME,
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    env: { ...process.env },
    args: [...BASE_ARGS, '--headless=new', `--load-extension=${extensionPath}`, ...extraArgs]
  });

  const browser = context.browser();
  let id = '';
  for (let i = 0; i < 50; i++) {
    const worker = context.serviceWorkers()
      .find((candidate) => candidate.url().startsWith('chrome-extension://'));
    if (worker) {
      id = new URL(worker.url()).host;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!id) {
    await context.close();
    throw new Error('extension service worker did not start');
  }

  return { context, browser, id, session: null };
}
