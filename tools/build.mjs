import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const license = await readFile('node_modules/tldts/LICENSE', 'utf8');
const metadata = `// ==UserScript==
// @name         FP Guard
// @namespace    urn:fp-guard:userscript
// @version      ${version}
// @description  按顶级站点与出口 IP 保护 Canvas、Audio、字体、时区、语言、定位与窗口环境。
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
// @grant        GM_webRequest
// @grant        GM_xmlhttpRequest
// @connect      ipwho.is
// ==/UserScript==`;

const config = `// ===== FP Guard 配置 =====
// 修改后保存脚本并刷新页面生效。支持设置面板的浏览器中，面板保存的选项优先于此处的值。
// 布尔项类型为 bool，取值 true 或 false。
const FP_CONFIG = {
  // 总开关（bool）
  enabled: true,
  // Canvas / OffscreenCanvas 指纹扰动（bool）
  canvas: true,
  // WebAudio 指纹扰动（bool）
  audio: true,
  // 字体列表与文本测量标准化（bool）
  fonts: true,
  // 从伪装字体列表中移除中文字体（bool）
  removeChineseFonts: false,
  // 拦截常见广告与统计追踪器请求（bool）
  blockTrackers: false,
  // WebRTC 阻断（bool）
  webrtc: true,
  // 画布诊断统计（bool）
  diag: false,
  // 按出口 IP 设置时区与定位（bool）
  ipSpoof: true,
  // 按出口 IP 设置页面语言与语音合成音色（bool）
  languageSpoof: false,
  // 第三方帧 Cookie 脚本隔离（bool）
  blockThirdPartyCookies: false,
  // 检测到不可能的窗口尺寸关系时校正窗口与屏幕读数（bool）
  fixWindowSize: true,
  // 暴露 navigator.globalPrivacyControl 作为 GPC 禁止追踪信号（bool）
  globalPrivacyControl: true,
  // 浏览器标识预设（int）：0 跟随当前浏览器，1 Chrome / Windows，2 Chrome / macOS，3 Chrome / Linux
  uaPreset: 0
};`;

const result = await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  legalComments: 'inline',
  logLevel: 'info'
});
const bundle = result.outputFiles[0].text;
await writeFile('fp-guard.user.js', `${metadata}

(() => {
${config}

/* tldts / tldts-core (MIT)
${license}*/
${bundle}
})();
`);
