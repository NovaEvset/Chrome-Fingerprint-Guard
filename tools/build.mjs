import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const license = await readFile('node_modules/tldts/LICENSE', 'utf8');
const metadata = `// ==UserScript==
// @name         FP Guard
// @namespace    urn:fp-guard:userscript
// @version      ${version}
// @description  按顶级站点保护 Canvas、Audio、WebGL 和字体指纹，可阻断网页 WebRTC 连接。
// @match        http://*/*
// @match        https://*/*
// @match        file:///*
// @run-at       document-start
// @sandbox      raw
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// ==/UserScript==`;

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'fp-guard.user.js',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  banner: { js: `${metadata}\n/* tldts / tldts-core (MIT)\n${license}*/` },
  legalComments: 'inline',
  logLevel: 'info'
});
