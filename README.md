# FP Guard

Chrome 141+ 的站点级指纹与环境伪装扩展，使用 Manifest V3 与 TypeScript 编写，通过 esbuild 打包为 MAIN world 内容脚本。油猴脚本版本位于 [tampermonkey 分支](https://github.com/NovaEvset/Chrome-Fingerprint-Guard/tree/tampermonkey)。

> 本仓库源码多数为 vibe coding 产物：功能由对话式迭代与自动化测试驱动，未经过完整人工代码审计。仅用于隐私保护、兼容性研究和获得授权的测试，使用风险自行承担。

## 功能

- **Canvas / OffscreenCanvas**：对 `getImageData`、`toDataURL`、`toBlob`、`convertToBlob` 及导出像素加入站点级确定性扰动。
- **WebAudio**：对 `AudioBuffer.getChannelData`、`copyFromChannel` 与 `AnalyserNode` 读回加入噪声。
- **WebGL / WebGPU**：将 GPU vendor、renderer 与适配器信息替换为同品牌、同档位的候选型号。
- **字体**：标准化 `measureText`、`document.fonts.check()` 与本地字体枚举结果。
- **出口 IP 环境**：对 fake-IP 主机按出口 IP 设置时区、语言、定位与语音合成音色；公网主机保持原生环境设置。时区与定位、语言伪装可独立开关。
- **身份与网络**：提供 Chrome / Windows / macOS / Linux UA 预设，覆盖 Navigator、Client Hints、`Accept-Language` 与 Blob Worker；支持第三方 Cookie 隔离、WebRTC 阻断、退出后可选清理缓存与 Canvas 诊断计数。

## 原理

1. **站点与密钥**：以顶级站点主机名为指纹上下文，各子域分别派生独立密钥；第三方 Cookie 隔离仍按 eTLD+1 判定第一方。`chrome.storage.session` 保存会话密钥，经 HKDF-SHA-256 派生站点密钥，再经 HMAC-SHA-256 派生 Canvas、Audio、GPU、字体与语音密钥。同一主机名在单次浏览器会话内刷新保持稳定，切换主机名或浏览器重启后变化。
2. **页面注入**：内容脚本在 `document-start` 运行；被覆盖的 getter 与方法以原生函数为 Proxy 目标，保留 `[native code]` 外观。同源 iframe、Blob Worker 与 Trusted Types 策略复用相同主机密钥。
3. **出口 IP 分类**：`chrome.webRequest` 的 `details.ip` 按帧主机名分类；`198.18.0.0/16` fake-IP 与未知主机执行伪装，公网 IPv4/IPv6 主机保持原生。需要伪装时查询 `https://ipwho.is/` 获取出口 IP，按地区映射时区、语言与代表坐标，结果缓存 6 小时。
4. **网络与存储策略**：动态 DNR 规则写入 `Accept-Language`、UA / Client Hints 并过滤第三方 Cookie；可选 `browsingData` 权限在最后一个普通窗口关闭后及下次启动时清理 HTTP 缓存与 CacheStorage。

扩展只修改页面可见值与可写的请求头；TLS、HTTP/2、真实渲染、系统音色与权限存储保持原生。完整限制见测试与源码说明。

## 安装与构建

从 Release 下载 `fp-guard-extension-v0.7.6.zip`，解压后在 `chrome://extensions` 开启开发者模式并加载已解压扩展。

```bash
npm install
npm --prefix tests install
npm run build
npm run export
npm test
```

`npm run export` 输出到 `dist/fp-guard-unpacked/`。测试需安装 Playwright Chromium，或设置 `CHROME_PATH` 指向 Chrome for Testing 141+。

## 分支

- `main`：Chrome 扩展源码与构建工具。
- `tampermonkey`：独立油猴脚本版本，使用 GM API 实现页面级防护；网络请求头保持原生，会话密钥按 24 小时周期轮换。

## 许可

MIT，见 [LICENSE](LICENSE)。
