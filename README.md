# Chrome Fingerprint Guard

基于 Chrome 运行的的防指纹追踪，环境伪装的隐私防护扩展，使用 Manifest V3 与 TypeScript 编写。仅在Chrome 141+ 上测试通过（还有人用老版本Chrome吗），另有油猴的版本（未充分测试） [tampermonkey 分支](https://github.com/NovaEvset/Chrome-Fingerprint-Guard/tree/tampermonkey)。

> 本人的玩具项目，源码多数为 vibe coding 产物，自测没什么问题

## 功能

- **Canvas / OffscreenCanvas**：对 `getImageData`、`toDataURL`、`toBlob`、`convertToBlob` 按域名 + 会话密钥的方式加入噪声。
- **WebAudio**：对 `AudioBuffer.getChannelData`、`copyFromChannel` 与 `AnalyserNode` 的读取加入噪声。
- **WebGL / WebGPU**：读取本机硬件信息，将 GPU vendor、renderer 等替换为同品牌、同档位的其他型号。
- **字体**：标准化 `measureText`、`document.fonts.check()` 与本地字体列表查找结果；可选从伪装字体列表中移除 Microsoft YaHei、SimSun、FangSong、Microsoft JhengHei 等中文字体。
- **出口 IP 环境**：对命中 fake-IP 网段的主机按出口 IP 设置时区、语言、定位与语音合成音色；其余主机保持原生环境设置。时区与定位默认开启，语言伪装默认关闭，可独立开关。可选全局模式忽略网段分类，对全部主机启用时区与语言伪装。
- **追踪器拦截**：可选拦截 Google Analytics、Google Ads、Meta Pixel、Microsoft Ads、TikTok Pixel、百度统计与 Hotjar 的脚本和请求。
- **身份与网络**：提供 Chrome / Windows / macOS / Linux 的 UA 预设，覆盖 Navigator、Client Hints、Accept-Language 与 Blob Worker；支持第三方 Cookie 隔离、WebRTC 阻断、退出后可选清理缓存与 Canvas 诊断计数。

## 原理

1. **用于指纹伪装的密钥生成**：以顶级域名与帧自身主机名的组合为指纹种子（同源帧使用顶级域名），各子域名分别生成独立密钥；跨站 iframe 与宿主页面及同一 iframe 在其他顶层站点下的结果均不同；第三方 Cookie 隔离按 eTLD+1 判定第一方。`chrome.storage.session` 保存会话密钥，经 HKDF-SHA-256 生成站点密钥，再经 HMAC-SHA-256 生成 Canvas、Audio、GPU、字体与语音密钥。同一上下文在单次浏览器会话内刷新保持稳定，切换主机名、跨站帧宿主或浏览器重启后变化。
2. **页面注入**：内容脚本在 `document-start` 运行；被覆盖的 getter 与方法以原生函数为 Proxy 目标，保留 `[native code]` 外观。同源 iframe 复用所在页面上下文；跨站 iframe 使用顶层主机名与自身主机名派生的独立密钥；Blob Worker 与 Trusted Types 策略复用同一环境注入路径。
3. **出口 IP 分类**：`chrome.webRequest` 的 `details.ip` 按主机名分类；目标地址命中 RFC 2544 的 `198.18.0.0/15`、RFC 5180 的 `2001:2::/48` 或 mihomo 默认 IPv6 fake-IP 段 `fdfe:dcba:9876::1/64` 时启用伪装，其余地址一律保持原生。开启全局模式时忽略该分类，对全部主机应用时区与语言伪装。需要伪装时查询 `https://ipwho.is/` 获取出口 IP，按地区映射时区、语言与代表坐标，结果缓存 6 小时。
4. **网络与存储策略**：动态 DNR 规则写入 `Accept-Language`、UA / Client Hints，屏蔽第三方 Cookie，并在开启追踪器拦截时按域名与路径规则阻断常见广告和统计请求；可选申请 `browsingData` 权限，在最后一个普通窗口关闭后及下次启动时清理 HTTP 缓存与 CacheStorage。

扩展只修改页面可见值与可写的请求头；TLS、HTTP/2、实际渲染、系统音色与权限存储保持原生。

## 安装与构建

从 Release 下载 `fp-guard-extension-v0.7.10.zip`，解压后在 `chrome://extensions` 开启开发者模式并加载已解压扩展。

```bash
npm install
npm --prefix tests install
npm run build
npm run export
npm test
```

`npm run export` 输出到 `dist/fp-guard-unpacked/`。测试使用 Playwright Chromium，或设置 `CHROME_PATH` 指向版本为141+ 的 Chrome。

## 分支

- `main`：Chrome 扩展源码与构建工具。
- `tampermonkey`：独立油猴脚本版本，使用 GM API 实现页面级防护；网络请求头保持原生，会话密钥按 24 小时周期轮换。

## 许可

MIT，见 [LICENSE](LICENSE)。
