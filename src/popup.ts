// @ts-nocheck
import { UA_PRESETS, buildUAPreset, normalizeUAPreset } from './ua';

const DEFAULT_SETTINGS = {
  enabled: true,
  canvas: true,
  webgl: true,
  audio: true,
  fonts: true,
  webrtc: true,
  diag: false,
  ipSpoof: true,
  languageSpoof: false,
  globalSpoof: false,
  uaPreset: 'native',
  blockThirdPartyCookies: false,
  blockTrackers: false,
  removeChineseFonts: false,
  clearCacheOnExit: false
};

const BROWSING_DATA_PERMISSION = 'browsingData';
const $ = (id) => document.getElementById(id);
const FIELDS = ['enabled', 'canvas', 'webgl', 'audio', 'fonts', 'webrtc', 'diag',
  'ipSpoof', 'languageSpoof', 'globalSpoof', 'blockThirdPartyCookies', 'blockTrackers',
  'removeChineseFonts', 'clearCacheOnExit'];
const FEATURE_KEYS = ['canvas', 'webgl', 'audio', 'fonts', 'webrtc',
  'ipSpoof', 'languageSpoof', 'globalSpoof', 'blockThirdPartyCookies', 'blockTrackers',
  'removeChineseFonts', 'clearCacheOnExit'];
const DIAG_APIS = ['getImageData', 'toDataURL', 'toBlob', 'convertToBlob', 'transferToImageBitmap'];
let diagData = null;
let diagError = '';

let settings = { ...DEFAULT_SETTINGS };
let policy = null;
let profileData = null;
let rulesData = null;
let uaPreview = null;
let sessionId = '';
let busy = '';
let notice = '';
let noticeTimer = 0;
let cacheChangeSeq = 0;

function messageOf(error) {
  return error && error.message ? error.message : String(error);
}

function collect() {
  settings = {
    enabled: $('enabled').checked,
    canvas: $('canvas').checked,
    webgl: $('webgl').checked,
    audio: $('audio').checked,
    fonts: $('fonts').checked,
    webrtc: $('webrtc').checked,
    diag: $('diag').checked,
    ipSpoof: $('ipSpoof').checked,
    languageSpoof: $('languageSpoof').checked,
    globalSpoof: $('globalSpoof').checked,
    uaPreset: normalizeUAPreset($('uaPreset').value),
    blockThirdPartyCookies: $('blockThirdPartyCookies').checked,
    blockTrackers: $('blockTrackers').checked,
    removeChineseFonts: $('removeChineseFonts').checked,
    clearCacheOnExit: $('clearCacheOnExit').checked
  };
}

function setNotice(text, ttl = 3000) {
  notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice = '';
    render();
  }, ttl);
  render();
}

function acceptData(res) {
  if (!res) return;
  if (res.settings) settings = { ...DEFAULT_SETTINGS, ...res.settings };
  if (res.webrtcPolicy) policy = res.webrtcPolicy;
  if (res.sessionId) sessionId = res.sessionId;
  if ('profile' in res) profileData = res.profile;
  if ('rules' in res) rulesData = res.rules;
  if ('uaPreview' in res) uaPreview = res.uaPreview;
}

function renderDiagnostics() {
  const el = $('diagnostics');
  if (!settings.diag) {
    el.textContent = '诊断已关闭。开启并刷新页面后，只统计画布接口调用次数。';
    return;
  }
  if (diagError) {
    el.textContent = '统计信息读取失败：' + diagError;
    return;
  }
  if (!diagData) {
    el.textContent = '诊断已开启，刷新页面后显示结果。';
    return;
  }
  const lines = [
    '页面帧数：' + diagData.frames + ' · 站点：' + diagData.sites.join(', ')
  ];
  for (const api of DIAG_APIS) {
    const c = diagData.apis[api] || {};
    lines.push(api + '：调用 ' + (c.calls || 0) +
      ' · 已保护 ' + (c.protected || 0) +
      ' · 未保护 ' + (c.unprotected || 0) +
      ' · 普通画布 ' + (c.canvas || 0) +
      ' · 离屏画布 ' + (c.offscreen || 0));
  }
  el.textContent = lines.join('\n');
}

async function readDiagnostics() {
  diagError = '';
  diagData = null;
  if (!settings.diag) return;
  const tab = await activeTab();
  if (!tab || typeof tab.id !== 'number') {
    diagError = '当前页不可用';
    return;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => globalThis.__FP_DIAG__ || null
    });
    const apis = {};
    for (const api of DIAG_APIS) {
      apis[api] = { calls: 0, protected: 0, unprotected: 0, canvas: 0, offscreen: 0 };
    }
    const sites = new Set();
    let frames = 0;
    for (const item of results || []) {
      const snap = item && item.result;
      if (!snap || !snap.apis) continue;
      frames++;
      if (snap.siteId) sites.add(snap.siteId);
      for (const api of DIAG_APIS) {
        const src = snap.apis[api] || {};
        const dst = apis[api];
        dst.calls += src.calls || 0;
        dst.protected += src.protected || 0;
        dst.unprotected += src.unprotected || 0;
        dst.canvas += src.canvas || 0;
        dst.offscreen += src.offscreen || 0;
      }
    }
    diagData = { frames, sites: Array.from(sites), apis };
  } catch (e) {
    diagError = messageOf(e);
  }
}

function renderPolicy() {
  const el = $('webrtc-policy');
  if (!settings.enabled || !settings.webrtc) {
    el.textContent = 'WebRTC 防护已关闭；已打开的页面刷新后恢复。';
  } else if (!policy) {
    el.textContent = '网络策略读取中…';
  } else if (!policy.supported) {
    el.textContent = '页面连接已拦截；当前浏览器不支持调整网络策略。';
  } else if (policy.blockedBy === 'policy') {
    el.textContent = '网络策略由系统策略控制。';
  } else if (policy.blockedBy === 'other-extension') {
    el.textContent = '网络策略由其他扩展控制。';
  } else if (policy.applied) {
    el.textContent = '网络策略已生效。';
  } else {
    el.textContent = '网络策略未生效' + (policy.error ? '：' + policy.error : '。');
  }
}

function renderProfile() {
  const status = $('profile-status');
  const detail = $('profile-detail');
  if (!settings.ipSpoof && !settings.languageSpoof) {
    status.textContent = '出口 IP 环境已关闭。';
    detail.textContent = '';
    return;
  }
  const state = profileData;
  const profile = state && state.profile;
  if (!profile) {
    if (state && state.status === 'error' && state.error) {
      status.textContent = '出口 IP 查询失败：' + state.error + '；暂未应用伪装。';
    } else if (state && state.status === 'stale' && state.error) {
      status.textContent = '出口 IP 查询失败：' + state.error + '；暂无可用结果。';
    } else {
      status.textContent = '尚未检测出口 IP。点击“刷新出口 IP”获取。';
    }
    detail.textContent = '';
    return;
  }
  let countryName = profile.country;
  try {
    const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    countryName = names.of(profile.country) || profile.country;
  } catch (e) {}
  const updated = profile.updatedAt ? new Date(profile.updatedAt).toLocaleString('zh-CN') : '未知';
  const prefix = state.status === 'stale' ? '（已过期，继续使用）' : '';
  status.textContent = prefix + profile.ip + ' · ' + countryName + '（' + profile.country + '）' +
    ' · 时区 ' + profile.timeZone + ' · 语言 ' + profile.languages.join(', ') +
    (state.error ? ' · ' + state.error : '');
  detail.textContent = '参考位置 ' + Number(profile.latitude).toFixed(4) + ', ' +
    Number(profile.longitude).toFixed(4) + ' · 精度约 ' + profile.accuracy +
    ' 米 · 更新于 ' + updated;
}

function renderRules() {
  const el = $('rule-status');
  if (!rulesData) {
    el.textContent = '';

    return;
  }
  if (!settings.enabled) {
    el.textContent = '网络规则已停用。';
  } else if (rulesData.error) {
    el.textContent = '网络规则未完全生效：' + rulesData.error;
  } else {
    el.textContent = '网络规则已生效（请求信息 ' + (rulesData.headers || 0) +
      ' 项，第三方 Cookie 站点 ' + (rulesData.cookieSites || 0) +
      ' 个，追踪器规则 ' + (rulesData.trackers || 0) + ' 项）。';
  }
}

function renderUA() {
  const select = $('uaPreset');
  if (select && select.options.length === 0) {
    for (const preset of UA_PRESETS) {
      const option = document.createElement('option');
      option.value = preset.id;
      option.textContent = preset.label;
      select.append(option);
    }
  }
  const value = normalizeUAPreset(settings.uaPreset);
  if (select) select.value = value;
  const el = $('ua-preview');
  if (!settings.enabled) {
    el.textContent = '浏览器标识：已停用。';
  } else if (value === 'native') {
    el.textContent = '当前：' + navigator.userAgent;
  } else {
    const built = uaPreview || (buildUAPreset(value, navigator.userAgent) || {}).userAgent;
    el.textContent = built ? '刷新后：' + built : '当前浏览器版本不支持此预设。';
  }
}

function render() {
  for (const id of FIELDS) {
    const el = $(id);
    if (el) el.checked = !!settings[id];
  }
  for (const key of FEATURE_KEYS) {
    const el = $(key);
    if (el) el.disabled = !settings.enabled || !!busy;
  }
  if ($('diag')) $('diag').disabled = !settings.enabled || !!busy;
  if ($('uaPreset')) $('uaPreset').disabled = !settings.enabled || !!busy;
  if ($('globalSpoof')) {
    $('globalSpoof').disabled = !settings.enabled || !!busy ||
      (!settings.ipSpoof && !settings.languageSpoof);
  }
  if ($('refresh-profile')) {
    $('refresh-profile').disabled = !settings.enabled || !!busy ||
      (!settings.ipSpoof && !settings.languageSpoof);
  }

  const apply = $('apply');
  apply.disabled = !settings.enabled || !!busy;
  apply.textContent = busy === 'apply' ? '正在应用…' : '应用并刷新当前页';

  const status = $('status');
  const detail = $('status-detail');
  if (!settings.enabled) {
    status.textContent = '已关闭';
    detail.textContent = '';
  } else {
    status.textContent = '已启用';
    detail.textContent = sessionId ? '会话 ' + sessionId : '';
  }

  renderProfile();
  renderPolicy();
  renderRules();
  renderUA();
  renderDiagnostics();
  $('hint').textContent = notice ||
    '设置会自动保存。当前页点击“应用并刷新当前页”后生效，其他标签页刷新后生效。';
}

async function activeTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] || null;
  } catch (e) {
    return null;
  }
}

async function load() {
  const data = await chrome.storage.local.get('settings');
  const stored = data.settings && typeof data.settings === 'object' ? data.settings : {};
  settings = { ...DEFAULT_SETTINGS, ...stored };
  if (typeof stored.languageSpoof !== 'boolean') {
    settings.languageSpoof = false;
  }
  if (typeof stored.globalSpoof !== 'boolean') {
    settings.globalSpoof = false;
  }
  settings.uaPreset = normalizeUAPreset(settings.uaPreset);
  if (settings.clearCacheOnExit) {
    let granted = false;
    try {
      granted = await chrome.permissions.contains({
        permissions: [BROWSING_DATA_PERMISSION]
      });
    } catch (e) {}
    if (!granted) {
      settings.clearCacheOnExit = false;
      try { await chrome.storage.local.set({ settings }); } catch (e) {}
    }
  }

  try {
    const res = await chrome.runtime.sendMessage({ type: 'get-status' });
    acceptData(res);
  } catch (e) {}
  render();
  if (settings.diag) await readDiagnostics();
  render();
}

async function save() {
  collect();
  busy = 'apply';
  render();

  try {
    await chrome.storage.local.set({ settings });
    const tab = await activeTab();
    const res = await chrome.runtime.sendMessage({
      type: 'apply-and-reload',
      tabId: tab && tab.id
    });
    if (res && res.error) throw new Error(res.error);
    acceptData(res);
  } catch (e) {
    busy = '';
    setNotice('应用失败：' + messageOf(e), 6000);
    return;
  }

  busy = '';
  setNotice('已应用，正在刷新当前页…', 1500);
  setTimeout(async () => {
    if (settings.diag) await readDiagnostics();
    render();
  }, 1200);
}

async function refreshProfile() {
  collect();
  busy = 'profile';
  render();
  try {
    const res = await chrome.runtime.sendMessage({ type: 'refresh-profile' });
    if (res && res.error) throw new Error(res.error);
    acceptData(res);
    busy = '';
    const profile = res && res.profile;
    if (profile && profile.status !== 'ok') {
      const reason = profile.error ? '：' + profile.error + '；' : '。';
      setNotice(profile.status === 'stale'
        ? '出口 IP 刷新失败' + reason + '继续使用上一份配置。'
        : profile.status === 'error'
          ? '出口 IP 刷新失败' + reason + '暂未应用伪装。'
          : '出口 IP 环境已关闭。', 6000);
      return;
    }
    setNotice('出口 IP 已刷新；点击“应用并刷新当前页”后生效。', 5000);
  } catch (e) {
    busy = '';
    setNotice('出口 IP 刷新失败：' + messageOf(e), 6000);
  }
}

async function settingsChanged() {
  collect();
  try {
    await chrome.storage.local.set({ settings });
    const res = await chrome.runtime.sendMessage({ type: 'apply-settings' });
    if (res && res.error) throw new Error(res.error);
    acceptData(res);
    render();
    if (settings.diag) await readDiagnostics();
    render();
  } catch (e) {
    setNotice('保存失败：' + messageOf(e), 6000);
  }
}

async function clearCacheSettingChanged() {
  const el = $('clearCacheOnExit');
  if (!el) return;
  const seq = ++cacheChangeSeq;
  const enable = el.checked;
  if (enable) {
    let granted = false;
    try {
      granted = await chrome.permissions.request({
        permissions: [BROWSING_DATA_PERMISSION]
      });
    } catch (e) {}
    if (seq !== cacheChangeSeq) return;
    if (!granted) {
      el.checked = false;
      render();
      setNotice('未授予“清除浏览数据”权限，退出后清理缓存保持关闭。', 6000);
      return;
    }
  }
  collect();
  try {
    await chrome.storage.local.set({ settings });
    if (seq !== cacheChangeSeq) return;
    const res = await chrome.runtime.sendMessage({ type: 'apply-settings' });
    if (seq !== cacheChangeSeq) return;
    if (res && res.error) throw new Error(res.error);
    acceptData(res);
    if (!enable) {
      try {
        await chrome.permissions.remove({
          permissions: [BROWSING_DATA_PERMISSION]
        });
      } catch (e) {}
    }
    render();
    setNotice(enable ? '已开启退出后清理缓存。' : '已关闭退出后清理缓存。', 3000);
  } catch (e) {
    if (seq !== cacheChangeSeq) return;
    if (enable) {
      el.checked = false;
      try {
        await chrome.permissions.remove({
          permissions: [BROWSING_DATA_PERMISSION]
        });
      } catch (e2) {}
      render();
    }
    setNotice('保存失败：' + messageOf(e), 6000);
  }
}

for (const id of [...FIELDS, 'uaPreset']) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener('change', () => {
    if (id === 'clearCacheOnExit') {
      clearCacheSettingChanged().catch((e) => setNotice('保存失败：' + messageOf(e), 6000));
      return;
    }
    settingsChanged().catch(() => {});
  });
}

$('refresh-profile').addEventListener('click', () => {
  refreshProfile().catch((e) => setNotice('出口 IP 刷新失败：' + messageOf(e), 6000));
});

$('apply').addEventListener('click', () => {
  save().catch((e) => setNotice('应用失败：' + messageOf(e), 6000));
});

load().catch((e) => {
  $('status').textContent = '读取设置失败：' + messageOf(e);
});
