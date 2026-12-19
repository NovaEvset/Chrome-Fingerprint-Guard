// Generate the static browser-session key pool.
//
// background.ts picks one file from each of 16 pools on browser startup and
// registers those 16 files before inject.js. They set
// globalThis.__FP_SESSION__.p0..p15 to 16-bit values; session.ts assembles the
// 32-byte session key. 16 x 64 selections give 96 bits of selection entropy.
//
// Run from the extension root:
//   node tools/gen-boot-pool.mjs

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const POOLS = 16;
const VARIANTS = 64;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'boot');

fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

for (let pool = 0; pool < POOLS; pool++) {
  const seen = new Set();
  for (let variant = 0; variant < VARIANTS; variant++) {
    let value;
    do {
      value = crypto.randomBytes(2).readUInt16BE(0);
    } while (seen.has(value));
    seen.add(value);

    const name = 'p' + pool + '-' + String(variant).padStart(2, '0') + '.js';
    const body =
      'globalThis.__FP_SESSION__=globalThis.__FP_SESSION__||{};' +
      'globalThis.__FP_SESSION__.p' + pool + '=0x' +
      value.toString(16).padStart(4, '0') + ';\n';
    fs.writeFileSync(path.join(dir, name), body);
  }
}

console.log('generated ' + (POOLS * VARIANTS) + ' session-key files in ' + dir);
