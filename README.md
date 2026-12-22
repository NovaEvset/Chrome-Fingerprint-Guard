# FP Guard · Tampermonkey

FP Guard 的独立油猴脚本版本，与 [main 分支](https://github.com/NovaEvset/Chrome-Fingerprint-Guard/tree/main) 的 Chrome 扩展共享站点级指纹与环境伪装思路。安装文件为 [fp-guard.user.js](fp-guard.user.js)。

> 本分支源码多数为 vibe coding 产物：功能由对话式迭代与自动化测试驱动，未经过完整人工代码审计。仅用于隐私保护、兼容性研究和获得授权的测试，使用风险自行承担。

## 功能

- **Canvas / OffscreenCanvas**：同一指纹上下文共用由会话与站点密钥派生的扰动，刷新后相同内容输出一致；切换到其他站点、跨站 iframe 宿主变化或会话周期轮换后变化。
- **WebAudio**：处理 `AudioBuffer.getChannelData`、`copyFromChannel` 与 `AnalyserNode` 读回，提供加噪可写视图。
- **字体**：统一 `measureText`、`document.fonts.check()` 与本地字体枚举结果；可选从伪装字体列表中移除中文字体。
- **出口 IP 环境**：通过 `GM_xmlhttpRequest` 查询 `https://ipwho.is/`，按结果设置时区、定位、语言与语音合成音色；结果缓存 6 小时，页面重新加载后生效。时区与定位默认开启，语言伪装默认关闭，两者可独立开关。
- **窗口尺寸**：检测到不可能的 inner / outer / screen 关系时，按平台生成一致的窗口与屏幕几何值，并同步 `device-width` / `device-height` 媒体查询；Android 设备使用移动端屏幕尺寸表。
- **隐私信号**：在页面与 Blob Worker 中通过 `navigator.globalPrivacyControl` 暴露 GPC 禁止追踪偏好。
- **追踪器拦截**：可选拦截 Google Analytics、Google Ads、Meta Pixel、Microsoft Ads、TikTok Pixel、百度统计与 Hotjar。支持 `GM_webRequest` 的脚本管理器在请求层取消匹配请求；其他环境在页面层拦截 `fetch`、XHR、`sendBeacon` 与资源 URL 加载。
- **身份与隔离**：提供 Chrome / Windows / macOS / Linux UA 预设、Blob Worker 环境注入、第三方 Cookie 脚本隔离、WebRTC 阻断与 Canvas 诊断计数。

## 原理

1. **站点与密钥**：指纹上下文使用顶级主机名，跨站 iframe 使用顶层主机名与自身主机名的组合，各子域使用不同密钥；随机根密钥保存在油猴存储中，从首次生成起每 24 小时轮换。同一上下文在会话周期内刷新稳定，切换站点、跨站帧宿主或轮换周期后变化。
2. **页面注入**：脚本在 `document-start` 运行；被覆盖的 getter 与方法以原生函数为 Proxy 目标，保留 `[native code]` 外观。同源 iframe 复用所在帧的上下文密钥，跨站 iframe 按顶层主机名与自身主机名派生独立密钥；Blob Worker 与 Trusted Types 策略复用同一环境注入路径。
3. **配置与构建**：默认配置位于 `fp-guard.user.js` 开头 `FP_CONFIG` 注释区，布尔项使用 bool，`uaPreset` 使用数字预设：0 跟随当前浏览器，1 Chrome / Windows，2 Chrome / macOS，3 Chrome / Linux。`tools/build.mjs` 使用 esbuild 生成单文件 IIFE，并内联 `tldts` 站点后缀库与许可证。支持 `GM_registerMenuCommand` 的浏览器同时提供设置面板，面板保存值写入油猴存储并覆盖对应默认值。

未启用追踪器拦截时，油猴脚本只修改页面 JS 可见值；HTTP 请求头、服务端 Cookie 与网络层策略保持浏览器原生。追踪器拦截在支持 `GM_webRequest` 的脚本管理器中通过请求规则取消匹配请求，并在页面层拦截常见网络 API 与资源 URL 作为回退；GPC 通过 `navigator.globalPrivacyControl` 暴露。退出浏览器时清理缓存依赖扩展的 `browsingData` 权限，油猴版不提供该功能。实际语音朗读依赖系统已安装音色。需要网络层规则、请求头改写或全局 Cookie 拦截时，使用 `main` 分支的 Chrome 扩展。

## 安装

1. 在 Chrome 的 Tampermonkey 扩展详情页启用“允许用户脚本”，并授予目标网站访问权限；访问本地文件另需启用“允许访问文件网址”。
2. 停用原 FP Guard 扩展，避免同一页面重复处理读回数据。
3. 从 Release 获取 `fp-guard.user.js`，在 Tampermonkey 管理面板“实用工具”中导入，或新建脚本并替换全文后保存。
4. 刷新目标网页。总开关与四项基础防护默认开启；时区与定位、窗口尺寸校正、GPC 信号默认开启；语言伪装、第三方 Cookie 拦截、追踪器拦截与字体列表去除中文字体默认关闭；浏览器标识默认“跟随当前浏览器”。无法打开油猴菜单设置时，编辑脚本开头 `FP_CONFIG` 中的值，保存后刷新页面生效。支持菜单的浏览器也可从油猴菜单打开 **FP Guard 设置**。

## 构建与测试

```bash
npm ci
npm run build
npx playwright install chromium
npm test
```

测试可使用 `CHROME_PATH` 指向本机 Chrome for Testing 113+。

## 许可

MIT，见 [LICENSE](LICENSE)。
