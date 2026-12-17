import { install, watchFrames } from './inject';
import { registerPanel } from './panel';
import { loadSession } from './session';
import { readSettings, type Settings } from './settings';
import { installWebRTC } from './webrtc-guard';

const page = unsafeWindow;
const active = readSettings();
let rtc = false;
let watching = false;
let protectFrame: (frame: Window) => void;
let sessionId = '';
let warning = '';

function ensureFrameListener() {
  if (watching) return;
  watching = true;
  watchFrames(page, frame => {
    if (rtc) installWebRTC(frame);
    protectFrame?.(frame);
  });
}

// WebRTC 独立于密钥派生；已打开的标签页也响应阻断开关。
function enableRTC(settings: Settings) {
  if (!settings.enabled || !settings.webrtc || rtc) return;
  rtc = installWebRTC(page);
  if (rtc) ensureFrameListener();
}

enableRTC(active);
if (active.enabled && (active.canvas || active.audio || active.webgl || active.fonts)) {
  try {
    const session = loadSession();
    sessionId = session.id;
    protectFrame = install(page, active, session.key);
    ensureFrameListener();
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
