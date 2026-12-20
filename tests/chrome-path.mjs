// Resolve a full Chrome/Chromium build (not the headless shell). Extensions
// need the full browser. Set CHROME_PATH to a Chrome for Testing 141+ binary:
//   CHROME_PATH=/tmp/chrome141/chrome-linux64/chrome npm test

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function chromePath() {
  if (process.env.CHROME_PATH) {
    if (!fs.existsSync(process.env.CHROME_PATH)) {
      throw new Error('CHROME_PATH does not exist: ' + process.env.CHROME_PATH);
    }
    return process.env.CHROME_PATH;
  }

  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  try {
    const dirs = fs.readdirSync(cache)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));

    for (const d of dirs) {
      const candidates = [
        path.join(cache, d, 'chrome-linux64', 'chrome'),
        path.join(cache, d, 'chrome-linux', 'chrome'),
        path.join(cache, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) return c;
      }
    }
  } catch (e) {}

  throw new Error(
    'No full Chromium build found. Run "npx playwright install chromium" or set CHROME_PATH.'
  );
}
