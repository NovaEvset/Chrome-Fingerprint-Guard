import { install, watchFrames } from './inject';
import { registerPanel } from './panel';
import { readProfileState, refreshProfile, refreshProfileIfStale } from './profile-store';
import { loadSession } from './session';
import { options, readSettings, type Settings } from './settings';
import { trackerWebRequestRules } from './trackers';
import { installWebRTC } from './webrtc-guard';

const page = unsafeWindow;
const nativeUA = String((page.navigator && page.navigator.userAgent) || '');
let active: Settings;
try {
  active = readSettings();
} catch {
  if (page.top === page && typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('FP Guard 设置', () => {
      alert('设置读取失败，当前页未启用防护。请检查油猴存储权限或脚本开头配置后刷新。');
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
  return settings.canvas || settings.audio || settings.fonts ||
    settings.ipSpoof || settings.languageSpoof || settings.blockThirdPartyCookies ||
    settings.blockTrackers || settings.removeChineseFonts ||
    settings.fixWindowSize || settings.globalPrivacyControl || settings.uaPreset !== 'native';
}

function enableTrackerWebRequest(settings: Settings) {
  if (!settings.blockTrackers || typeof GM_webRequest !== 'function') return;
  try {
    if (page.top !== page) return;
  } catch (e) {
    return;
  }
  try {
    GM_webRequest(trackerWebRequestRules(), () => {});
  } catch (e) {}
}

if (active) enableRTC(active);
if (active?.enabled) enableTrackerWebRequest(active);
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
    for (const key of [...options.map((option) => 'panel.' + option), 'root', 'profileState']) {
      GM_addValueChangeListener(key, (_name, _old, _next, remote) => {
        if (!remote) return;
        try {
          enableRTC(readSettings());
          refresh?.();
        } catch { /* 存储恢复后可重新打开面板。 */ }
      });
    }
  } catch {
    warning += '跨标签页同步不可用，请刷新页面后应用设置。';
  }
  if (page.top === page && typeof GM_registerMenuCommand === 'function') {
    try {
      refresh = registerPanel(active, sessionId, warning, () => rtc, enableRTC,
        refreshProfile, nativeUA);
    } catch {
      warning += '设置面板不可用，可编辑脚本开头配置。';
    }
  }
}
