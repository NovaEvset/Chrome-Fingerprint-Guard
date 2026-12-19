// Shared Chrome 159 launch helpers.
import { chromium } from 'playwright';
import { chromePath } from './chrome-path.mjs';

export const CHROME = chromePath();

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
export async function launchPersistentWithExtension(extensionPath, userDataDir, extraArgs = []) {
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROME,
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    env: { ...process.env },
    args: [...BASE_ARGS, '--enable-unsafe-extension-debugging', ...extraArgs]
  });

  const browser = context.browser();
  const session = await browser.newBrowserCDPSession();
  const { id } = await session.send('Extensions.loadUnpacked', { path: extensionPath });

  for (let i = 0; i < 30; i++) {
    const res = await session.send('Extensions.getExtensions');
    const ext = res.extensions.find((e) => e.id === id);
    if (ext && ext.enabled) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  return { context, browser, id, session };
}
