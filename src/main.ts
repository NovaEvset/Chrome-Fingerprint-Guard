import { install, watchFrames } from './inject';
import { registerPanel } from './panel';
import { readProfileState, refreshProfile, refreshProfileIfStale } from './profile-store';
import { loadSession } from './session';
import { options, readSettings, type Settings } from './settings';
import { installWebRTC } from './webrtc-guard';

const page = unsafeWindow;
const nativeUA = String((page.navigator && page.navigator.userAgent) || '');
let active: Settings;
try {
  active = readSettings();
} catch {
  if (page.top === page) {
    GM_registerMenuCommand('FP Guard 设置', () => {
      alert('设置读取失败，当前页未启用防护。请检查油猴存储权限后刷新。');
    });
  }
}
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

function needsRuntime(settings: Settings) {
  return settings.canvas || settings.audio || settings.webgl ||
    settings.fonts || settings.ipSpoof || settings.languageSpoof ||
    settings.blockThirdPartyCookies || settings.uaPreset !== 'native';
}

if (active) enableRTC(active);
if (active?.enabled && needsRuntime(active)) {
  try {
    const session = loadSession();
    sessionId = session.id;
    const profileState = readProfileState();
    protectFrame = install(page, active, session.key, profileState.profile);
    ensureFrameListener();
  } catch {
    warning = '防护初始化失败，请检查油猴存储权限。';
  }
}

if (page.top === page && active?.enabled && (active.ipSpoof || active.languageSpoof)) {
  refreshProfileIfStale(true);
}

if (active) {
  let refresh: (() => void) | undefined;
  try {
    for (const key of [...options, 'root', 'profileState']) {
      GM_addValueChangeListener(key, (_name, _old, _next, remote) => {
        if (!remote) return;
        try {
          if (key === 'enabled' || key === 'webrtc') enableRTC(readSettings());
          refresh?.();
        } catch { /* 存储恢复后可重新打开面板。 */ }
      });
    }
  } catch {
    warning += '跨标签页同步不可用，请刷新页面后应用设置。';
  }
  if (page.top === page) {
    refresh = registerPanel(active, sessionId, warning, () => rtc, enableRTC,
      refreshProfile, nativeUA);
  }
}
