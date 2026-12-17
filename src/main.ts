import { install } from './inject';
import { registerPanel } from './panel';
import { loadSession } from './session';
import { readSettings, type Settings } from './settings';
import { installWebRTC } from './webrtc-guard';

const page = unsafeWindow;
const active = readSettings();
let rtc = false;
let sessionId = '';
let warning = '';

// WebRTC 独立于密钥派生；已打开的标签页也响应阻断开关。
function enableRTC(settings: Settings) {
  if (settings.enabled && settings.webrtc && !rtc) rtc = installWebRTC(page);
}

enableRTC(active);
if (active.enabled && (active.canvas || active.audio || active.webgl || active.fonts)) {
  try {
    const session = loadSession();
    sessionId = session.id;
    install(page, active, session.key);
  } catch {
    warning = '指纹防护初始化失败，请检查脚本存储权限。';
  }
}

GM_addValueChangeListener<Settings>('settings', (_name, _old, next) => {
  enableRTC(readSettings(next));
});
if (page.top === page) {
  registerPanel(active, sessionId, warning, () => rtc, enableRTC);
}
