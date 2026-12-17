# FP Guard · Tampermonkey

基于 FP Guard 0.6.0 Chrome 扩展的独立用户脚本。安装文件为 [fp-guard.user.js](fp-guard.user.js)，已内置站点后缀库和防护模块，可直接安装。

## 安装

1. 在 Chrome 的 Tampermonkey 扩展详情页启用“允许用户脚本”，并授予目标网站的访问权限。访问本地文件另需启用“允许访问文件网址”。
2. 停用原 FP Guard 扩展，避免同一页面重复处理读回数据。
3. 打开 Tampermonkey 管理面板，在“实用工具”中从文件导入 `fp-guard.user.js` 并安装。也可新建脚本，用文件全文替换模板后保存。
4. 刷新目标网页，从油猴菜单打开 **FP Guard 设置**。菜单只在顶层页面注册。

总开关与五项防护默认开启，诊断计数默认关闭。开关自动保存，作用于所有匹配站点。选择“应用并刷新当前页”使全部设置生效，其他标签页在重新加载后生效。关闭总开关会保留分项选择。

## 功能与差异

| 功能 | 油猴版行为 |
| --- | --- |
| Canvas 2D / OffscreenCanvas | 每个画布独立生成参数，重复读回稳定，PNG 导出与同一画布读取结果一致。透明或极小画布的结果可能重复。 |
| Audio | 处理 AudioBuffer 和 AnalyserNode 的读取结果。`getChannelData()` 返回副本，写入该副本不会更新原始播放缓冲区。 |
| WebGL | 在同品牌、同平台、同纹理上限的候选型号内替换 vendor / renderer，缺少候选时保留原值。不同站点可选中同一型号。 |
| 字体 | 统一 `measureText`、`document.fonts.check()`、本地字体枚举结果。实际文字绘制及 DOM 宽度测量保持原样。 |
| WebRTC | 阻断网页新建 `RTCPeerConnection`，可能影响网页通话。开启时向已运行脚本的页面同步阻断设置；解除阻断需刷新。已建立的连接会保留。 |
| 诊断 | 开启并刷新后，在设置中查看 Canvas API 计数。再次打开面板可更新快照。网页可读取 `window.__FP_DIAG__`，其中包含站点、帧数和计数，不含图像数据。关闭 Canvas 后停止统计。 |

**网络策略**：油猴无法访问 `chrome.privacy`，页面阻断不等于浏览器全局的 `disable_non_proxied_udp`。需要该策略时应使用原扩展。

**会话**：油猴没有 `chrome.storage.session` 的退出清空语义。脚本把随机根密钥保存在油猴存储中，从首次生成起每 24 小时派生新会话密钥。浏览器重启不会提前轮换。“轮换密钥”立即更新根密钥并重置周期。已有文档保留加载时的参数，刷新后使用新参数。面板显示的是会话摘要前八位。多标签页首次同时初始化时，可能在下一次刷新前使用不同的根密钥。

**站点**：按顶级站点的可注册域名（eTLD+1，含私有后缀）派生各模块密钥。同站子域共享上下文。Chrome 中的跨域 iframe 优先读取 `location.ancestorOrigins`，可访问的同源子帧合并诊断计数。

**注入**：匹配 HTTP、HTTPS 和授权的本地文件，请求在 `document-start` 运行。油猴版本、注入模式、站点权限和页面策略会影响实际执行时间。早于用户脚本的页面代码、特殊来源子帧、浏览器内部页、Worker 和 Worklet 无法保证覆盖。脚本不会修改 UA、时区、语言、屏幕或硬件并发数。指纹防护不能保证匿名。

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

`npm test` 执行类型检查、打包与两组浏览器回归。`tests/smoke.mjs` 比较原生页面与受保护页面，`tests/userscript.mjs` 验证设置交互、跨标签通知、密钥轮换和 WebRTC。测试用 `addInitScript` 加载实际安装文件并模拟 GM 接口；交互测试的存储替身仅用于本地测试，正式脚本使用油猴存储。

真实油猴验收：安装后在普通网页打开设置，开启诊断并刷新，执行下列浏览器控制台代码，再次打开设置检查 `toDataURL` 的调用数及保护计数。关闭防护并刷新后，新文档应恢复原生行为。

```js
const canvas = document.createElement('canvas');
canvas.getContext('2d').fillRect(0, 0, 120, 60);
canvas.toDataURL();
window.__FP_DIAG__?.apis.toDataURL;
```
