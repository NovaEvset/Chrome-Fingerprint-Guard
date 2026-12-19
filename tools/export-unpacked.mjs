// Export a clean unpacked-extension directory.
//
// Run from the extension root after `npm run build`:
//   npm run export
//
// The output contains only files Chrome needs at runtime plus README.md.
// TypeScript sources, tests, build tools, node_modules, package manifests and
// stale packages stay out of the directory.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'fp-guard-unpacked');

const runtimeFiles = [
  'manifest.json',
  'background.js',
  'inject.js',
  'webrtc-guard.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'README.md'
];

const runtimeDirs = ['configs', 'boot', 'profiles'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

function copyFile(rel) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error('missing runtime file: ' + rel);
  const dst = path.join(out, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyJsDir(rel) {
  const src = path.join(root, rel);
  const dst = path.join(out, rel);
  fs.mkdirSync(dst, { recursive: true });
  let count = 0;
  for (const name of fs.readdirSync(src)) {
    if (!name.endsWith('.js')) continue;
    fs.copyFileSync(path.join(src, name), path.join(dst, name));
    count++;
  }
  if (!count) throw new Error('no JavaScript files in ' + rel);
  return count;
}

for (const file of runtimeFiles) copyFile(file);
const configCount = copyJsDir('configs');
const bootCount = copyJsDir('boot');
const profileCount = copyJsDir('profiles');

// Verify dynamic content-script files referenced by background.js exist.
const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
const required = [
  manifest.background && manifest.background.service_worker,
  manifest.action && manifest.action.default_popup,
  'inject.js',
  'webrtc-guard.js',
  'popup.js',
  'popup.css'
].filter(Boolean);
for (const rel of required) {
  if (!fs.existsSync(path.join(out, rel))) {
    throw new Error('manifest/output missing: ' + rel);
  }
}

// The export must not contain development or debugging tooling.
const forbidden = ['tests', 'tools', 'src', 'node_modules', 'package.json',
  'package-lock.json', 'tsconfig.json'];
for (const name of forbidden) {
  if (fs.existsSync(path.join(out, name))) {
    throw new Error('development file leaked into export: ' + name);
  }
}

function countFiles(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += countFiles(path.join(dir, entry.name));
    else total++;
  }
  return total;
}

console.log('exported:', out);
console.log('runtime files:', runtimeFiles.length, 'configs:', configCount,
  'session-key files:', bootCount, 'profile files:', profileCount,
  'total files:', countFiles(out));
