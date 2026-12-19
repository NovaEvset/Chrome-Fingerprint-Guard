# FP Guard · Tampermonkey

基于 FP Guard 0.7.4 Chrome 扩展的独立用户脚本。安装文件为 [fp-guard.user.js](fp-guard.user.js)，已内置站点后缀库和防护模块，可直接安装。

## 安装

1. 在 Chrome 的 Tampermonkey 扩展详情页启用“允许用户脚本”，并授予目标网站的访问权限。访问本地文件另需启用“允许访问文件网址”。
2. 停用原 FP Guard 扩展，避免同一页面重复处理读回数据。
3. 打开 Tampermonkey 管理面板，在“实用工具”中从文件导入 `fp-guard.user.js` 并安装。也可新建脚本，用文件全文替换模板后保存。
4. 刷新目标网页，从油猴菜单打开 **FP Guard 设置**。菜单只在顶层页面注册。

总开关与五项基础防护默认开启，诊断计数默认关闭；时区与定位、语言伪装默认开启，第三方 Cookie 拦截默认关闭，浏览器标识默认为“跟随当前浏览器”。开关自动保存，作用于所有匹配站点。选择“应用并刷新当前页”使全部设置生效，其他标签页在重新加载后生效。关闭总开关会保留分项选择。

## 功能与差异

| 功能 | 油猴版行为 |
| --- | --- |
| Canvas 2D / OffscreenCanvas | 同一站点共用由会话与站点密钥派生的扰动，刷新后相同内容输出一致；切换站点或会话周期变化。同一画布重复读回与 PNG 导出结果一致；透明或极小画布的结果可能重复。 |
| Audio | 处理 AudioBuffer 和 AnalyserNode 的读取结果。`getChannelData()` 返回加噪可写视图，页面写入会更新原始播放缓冲区；保护本身不写入噪声。 |
| GPU（WebGL / WebGPU） | 同品牌、同平台、同纹理上限的候选型号内替换 WebGL vendor / renderer，并让 WebGPU `adapter.info` 与 `requestAdapterInfo()` 返回同一型号的供应商、架构、设备与描述；缺少候选时保留原值。不同站点可选中同一型号。 |
| 字体 | 统一 `measureText`、`document.fonts.check()`、本地字体枚举结果。实际文字绘制及 DOM 宽度测量保持原样。 |
| 出口 IP 环境 | 顶层页面通过 `GM_xmlhttpRequest` 查询 `https://ipwho.is/`，省略凭据与 Referer，超时 8 秒；结果写入油猴存储，6 小时有效。页面加载时在配置缺失、已过期或上次失败时刷新，失败重试有 10 分钟冷却；查询失败保留上一份有效配置并标记已过期。查询结果在下次页面加载生效。 |
| 时区 / 定位 | 按出口 IP 设置 `Date`、`Intl` 默认时区，覆盖 `Geolocation` 回调与权限状态为 `granted`，坐标取时区代表点并按会话小幅偏移。只修改页面 JS 可见值。 |
| 语言 | 按出口 IP 设置 `navigator.language` / `languages` 与未指定 locale 的 `Intl` 默认值，并按目标语言与 UA 平台生成语音合成音色列表。只修改页面 JS 可见值，HTTP `Accept-Language` 请求头保持浏览器原生。语音合成实际朗读依赖系统已安装音色。 |
| 浏览器标识 | 提供“跟随当前浏览器”、Chrome / Windows、Chrome / macOS、Chrome / Linux。按当前 Chromium 主版本生成 UA，覆盖 Navigator 与 `userAgentData`，并驱动字体与 GPU 平台。只修改页面 JS 可见值，网络请求头保持浏览器原生。 |
| Worker 环境 | 页面创建的 Blob 专用/共享 Worker 在首条脚本前应用与页面相同的时区、语言、`Date` / `Intl` 与 UA/平台设置；Trusted Types 页面通过包装策略的 `createScriptURL` 生成包装后的 Blob URL。网络 URL Worker、Service Worker、Worklet 与 Worker 内嵌套 Worker 保持原生。 |
| 第三方 Cookie | 仅在第三方帧屏蔽 `document.cookie` 与 `CookieStore` 的脚本读写；服务端 `Set-Cookie`、HttpOnly Cookie 与网络请求 Cookie 仍由浏览器处理。 |
| WebRTC | 阻断网页新建 `RTCPeerConnection`，可能影响网页通话。开启时向已运行脚本的页面同步阻断设置；解除阻断需刷新。已建立的连接会保留。 |
| 诊断 | 开启并刷新后，在设置中查看 Canvas API 计数。再次打开面板可更新快照。网页可读取 `window.__FP_DIAG__`，其中包含站点、帧数和计数，不含图像数据。关闭 Canvas 后停止统计。 |

**网络策略**：油猴无法访问 `chrome.privacy` 与 `declarativeNetRequest`，页面阻断不等于浏览器全局的 `disable_non_proxied_udp`，第三方 Cookie 拦截仅覆盖脚本可见层，UA、时区与语言配置不修改请求头。需要网络层策略、网页请求头改写或第三方 Cookie 网络拦截时，应使用原扩展。

**会话**：油猴没有 `chrome.storage.session` 的退出清空语义。脚本把随机根密钥保存在油猴存储中，从首次生成起每 24 小时派生新会话密钥。浏览器重启不会提前轮换。“更换密钥”立即更新根密钥并重置周期。已有文档保留加载时的参数，刷新后使用新参数。面板显示的是会话摘要前八位。多标签页首次同时初始化时，可能在下一次刷新前使用不同的根密钥。

**站点**：按顶级站点的可注册域名（eTLD+1，含私有后缀）派生各模块密钥。同站子域共享上下文。Chrome 中的跨域 iframe 优先读取 `location.ancestorOrigins`，可访问的同源子帧合并诊断计数。

**注入**：匹配 HTTP、HTTPS 和授权的本地文件，请求在 `document-start` 运行。页面 API 覆盖使用原生函数作为 Proxy 目标，保留 `[native code]` 外观与伪造接收者的原生 `TypeError`。油猴版本、注入模式、站点权限和页面策略会影响实际执行时间。早于用户脚本的页面代码、特殊来源子帧、浏览器内部页、网络 URL Worker、Service Worker 和 Worklet 无法保证覆盖；Blob 专用/共享 Worker 由预置代码覆盖。硬件并发数、deviceMemory 与真实渲染保持原生；时区、语言、UA 与脚本可见 Cookie 仅在启用对应开关时覆盖。IP 查询在后台完成后写入存储，当前页面刷新后使用新配置。指纹防护不能保证匿名。

## 构建与验证

在本目录使用 Node.js 22 和 npm。修改 `src/` 后重新生成安装文件。

```bash
npm ci
```

```bash
npm run build
```

测试使用 Playwright 的 Chromium，亦可用 `CHROME_PATH` 指向本机 Chrome for Testing 159+。Linux 需安装浏览器运行库。

```bash
npx playwright install chromium
```

```bash
npm test
```

`npm test` 执行类型检查、打包与三组浏览器回归。`tests/smoke.mjs` 比较原生页面与受保护页面，`tests/userscript.mjs` 验证设置交互、跨标签通知、密钥轮换和 WebRTC，`tests/features.mjs` 使用本地 IP 响应与自签 HTTPS 站点验证时区与定位/语言伪装的独立开关、浏览器标识、接口原生外观与隐藏 iframe 一致性、语音合成音色随语言与平台切换、Blob Worker 与 Trusted Types Worker 身份一致性、WebGPU / WebGL、第三方 Cookie 脚本隔离与设置面板。测试用 `addInitScript` 加载实际安装文件并模拟 GM 接口；交互测试的存储替身仅用于本地测试，正式脚本使用油猴存储。测试中的 IP 查询由模拟响应替代外部网络。

真实油猴验收：安装后在普通网页打开设置，开启诊断并刷新，执行下列浏览器控制台代码，再次打开设置检查 `toDataURL` 的调用数及保护计数。关闭防护并刷新后，新文档应恢复原生行为。

```js
const canvas = document.createElement('canvas');
canvas.getContext('2d').fillRect(0, 0, 120, 60);
canvas.toDataURL();
window.__FP_DIAG__?.apis.toDataURL;
```
