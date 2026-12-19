// Generate static document-start profile fragments selected by background.js.
// A background service worker cannot write extension files at runtime, so the
// finite region and UA preset catalogs are emitted ahead of time.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const regions = JSON.parse(fs.readFileSync(path.join(root, 'data/regions.json'), 'utf8'));
const outDir = path.join(root, 'profiles');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const prefix = 'Object.assign(globalThis.__FP_PROFILE__||(globalThis.__FP_PROFILE__={}),';
for (const item of regions) {
  const region = {
    id: item.id,
    country: item.country,
    timeZone: item.timeZone,
    languages: item.languages,
    latitude: item.latitude,
    longitude: item.longitude,
    accuracy: 5000
  };
  fs.writeFileSync(path.join(outDir, `region-${item.id}.js`),
    prefix + JSON.stringify({ region }) + ');\n');
}

for (const preset of ['win', 'mac', 'linux']) {
  fs.writeFileSync(path.join(outDir, `ua-${preset}.js`),
    prefix + JSON.stringify({ uaPreset: preset }) + ');\n');
}

console.log('generated profiles:', regions.length + 3, 'in', outDir);
