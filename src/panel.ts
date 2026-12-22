import type { DiagSnapshot } from './diag';
import type { ProfileState } from './ip-profile';
import { readProfileState } from './profile-store';
import { loadSession, rotateRoot } from './session';
import { booleanOptions, options, readSettings, saveOption, type BooleanOption, type Option, type Settings } from './settings';
import { UA_PRESETS, buildUAPreset, normalizeUAPreset, type UAPresetId } from './ua';

const labels: Record<BooleanOption, [string, string]> = {
  enabled: ['启用防护', '对所有匹配网站生效。'],
  canvas: ['画布指纹', '为每个画布加入轻微差异，同一画布重复读取和导出结果一致。'],
  audio: ['音频指纹', '为音频读取结果加入轻微差异，正常播放保持原样。'],
  fonts: ['字体列表', '按 Windows、macOS、Linux 的默认字体列表返回结果。'],
  removeChineseFonts: ['字体列表去除中文字体', '从伪装字体列表中排除 Microsoft YaHei、SimSun、FangSong、Microsoft JhengHei 等中文字体。'],
  ipSpoof: ['时区与定位', '根据出口 IP 匹配时区和定位；查询失败时继续使用最近一次结果。'],
  languageSpoof: ['语言伪装', '根据出口 IP 匹配页面语言与语音合成音色；查询失败时继续使用最近一次结果。'],
  blockThirdPartyCookies: ['阻止第三方 Cookie', '只屏蔽第三方嵌入内容的页面 Cookie 读写，网络请求中的 Cookie 保持原样。'],
  blockTrackers: ['拦截追踪器', '拦截 Google Analytics、Google Ads、Meta Pixel、Microsoft Ads、TikTok Pixel、百度统计与 Hotjar 的请求。'],
  webrtc: ['WebRTC 防护', '阻止网页建立 WebRTC 连接，可能影响网页通话。'],
  diag: ['诊断统计', '记录画布相关接口的调用次数和保护状态，不保存绘制内容或图像。'],
  fixWindowSize: ['窗口尺寸校正', '检测到不可能的窗口与屏幕尺寸关系时生成一致读数。'],
  globalPrivacyControl: ['禁止追踪信号', '通过页面与 Worker 的 GPC 属性声明禁止追踪偏好。']
};

const css = `
:host { all: initial; }
dialog { color-scheme: dark; width: min(430px, 92vw); max-height: 88vh; overflow: auto;
  box-sizing: border-box; background: #11151b; color: #e6edf6; padding: 18px; border: 1px solid #35404f;
  border-radius: 14px; font: 14px/1.5 system-ui, sans-serif; }
dialog::backdrop { background: #05091288; }
header, footer, .section-head { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
h1 { font-size: 19px; margin: 0; }
section, pre { background: #1a2029; padding: 4px 12px; border-radius: 9px; }
label { display: flex; gap: 10px; padding: 8px 0; cursor: pointer; }
label + label { border-top: 1px solid #2a3340; }
input { margin: 3px 0 0; align-self: flex-start; accent-color: #5ee0b5; }
input:disabled + span { opacity: .55; }
small, p, pre { display: block; color: #b0bfce; font-size: 12px; }
pre { padding: 10px; white-space: pre-wrap; font-size: 11px; }
p[role=status] { color: #83e5ca; }
button { border-radius: 7px; border: 1px solid #35404f; padding: 7px 12px; color: inherit;
  background: #222b36; cursor: pointer; font: inherit; font-size: 12px; }
button:hover, :focus-visible { outline: 2px solid #5ee0b5; }
footer button:last-child { background: #1f6a58; border-color: #5ee0b5; }
.profile-card, .select-card { margin: 10px 0; }
.section-head button { padding: 5px 9px; font-size: 11px; }
select { width: 100%; box-sizing: border-box; padding: 7px 8px; border-radius: 7px; border: 1px solid #35404f;
  background: #222b36; color: inherit; font: inherit; font-size: 12px; }
.wrap { word-break: break-all; }
`;

function diagnostics(snap: DiagSnapshot): string {
  const lines = [`${snap.siteId} · ${snap.frames} 帧`, '调用 / 已保护 / 未保护 / 普通画布 / 离屏画布'];
  for (const [name, c] of Object.entries(snap.apis)) {
    lines.push(`${name}  ${c.calls} / ${c.protected} / ${c.unprotected} / ${c.canvas} / ${c.offscreen}`);
  }
  return lines.join('\n');
}

function profileText(state: ProfileState): [string, string] {
  const profile = state.profile;
  if (!profile) {
    const error = state.error ? '：' + state.error : '';
    return [state.status === 'error'
      ? '出口 IP 查询失败' + error + '；暂未应用伪装。'
      : '尚未检测出口 IP。点击“刷新出口 IP”获取。', ''];
  }
  let countryName = profile.country;
  try {
    const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    countryName = names.of(profile.country) || profile.country;
  } catch (e) {}
  const updated = profile.updatedAt ? new Date(profile.updatedAt).toLocaleString('zh-CN') : '未知';
  const prefix = state.status === 'stale' ? '（已过期，继续使用）' : '';
  return [
    prefix + profile.ip + ' · ' + countryName + '（' + profile.country + '） · 时区 ' +
      profile.timeZone + ' · 语言 ' + profile.languages.join(', ') +
      (state.error ? ' · ' + state.error : ''),
    '参考位置 ' + Number(profile.latitude).toFixed(4) + ', ' +
      Number(profile.longitude).toFixed(4) + ' · 精度约 ' + profile.accuracy +
      ' 米 · 更新于 ' + updated
  ];
}

export function registerPanel(active: Settings, id: string, warning: string,
  rtc: () => boolean, enableRTC: (settings: Settings) => void,
  refreshProfile: () => Promise<ProfileState>, nativeUA: string) {
  let refresh: (() => void) | undefined;
  let current: HTMLDialogElement;
  GM_registerMenuCommand('FP Guard 设置', () => {
    if (current?.isConnected && current.open) return;
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'FP Guard 设置');
    root.append(dialog);
    current = dialog;
    dialog.onclose = () => {
      if (current === dialog) refresh = undefined;
      host.remove();
    };

    function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '') {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    }
    const header = add(dialog, 'header');
    add(header, 'h1', 'FP Guard');
    add(header, 'button', '关闭').onclick = event => {
      if (event.isTrusted) dialog.close();
    };
    const status = add(dialog, 'p');
    status.className = 'wrap';

    const profileCard = add(dialog, 'section');
    profileCard.className = 'profile-card';
    const profileHead = add(profileCard, 'div', '');
    profileHead.className = 'section-head';
    add(profileHead, 'strong', '出口 IP 与地区');
    const refreshButton = add(profileHead, 'button', '刷新出口 IP') as HTMLButtonElement;
    const profileStatus = add(profileCard, 'p');
    profileStatus.id = 'profile-status';
    profileStatus.className = 'wrap';
    const profileDetail = add(profileCard, 'p');
    profileDetail.className = 'wrap';

    const group = add(dialog, 'section');
    const inputs = {} as Record<BooleanOption, HTMLInputElement>;
    for (const key of booleanOptions) {
      const label = add(group, 'label');
      const input = inputs[key] = add(label, 'input');
      input.type = 'checkbox';
      input.id = key;
      input.setAttribute('aria-label', labels[key][0]);
      add(add(label, 'span', labels[key][0]), 'small', labels[key][1]);
      input.onchange = event => {
        if (!event.isTrusted) return;
        try {
          saveOption(key, input.checked);
          enableRTC(readSettings());
          update();
        } catch {
          input.checked = !input.checked;
          hint.textContent = '保存失败，请检查油猴存储权限。';
        }
      };
    }

    const selectCard = add(dialog, 'section');
    selectCard.className = 'select-card';
    const selectLabel = add(selectCard, 'label', '浏览器标识') as HTMLLabelElement;
    selectLabel.htmlFor = 'uaPreset';
    const uaSelect = add(selectCard, 'select') as HTMLSelectElement;
    uaSelect.id = 'uaPreset';
    uaSelect.setAttribute('aria-label', '浏览器标识');
    for (const preset of UA_PRESETS) {
      const option = add(uaSelect, 'option', preset.label) as HTMLOptionElement;
      option.value = preset.id;
    }
    const uaPreview = add(selectCard, 'p');
    uaPreview.className = 'wrap';
    uaSelect.onchange = event => {
      if (!event.isTrusted) return;
      try {
        saveOption('uaPreset', normalizeUAPreset(uaSelect.value) as UAPresetId);
        update();
      } catch {
        hint.textContent = '保存失败，请检查油猴存储权限。';
      }
    };

    if (active.enabled && active.diag && !active.canvas) {
      add(dialog, 'p', '画布防护已关闭，诊断暂停。');
    } else if (active.enabled && active.diag) {
      let text = '当前页暂无诊断数据。';
      try {
        const snap = (unsafeWindow as any).__FP_DIAG__;
        if (snap) text = diagnostics(snap);
      } catch {
        text = '当前页诊断数据不可用。';
      }
      const diagPre = add(dialog, 'pre', text);
      diagPre.id = 'diagnostics';
    }

    add(dialog, 'p', '防护密钥每 24 小时自动更换，更换后需刷新已打开的页面。');
    add(dialog, 'p', '油猴版只能屏蔽页面脚本读写 Cookie，网络请求中的 Cookie 仍由浏览器处理。');
    const hint = add(dialog, 'p');
    hint.setAttribute('role', 'status');
    const footer = add(dialog, 'footer');
    add(footer, 'button', '更换密钥').onclick = event => {
      if (!event.isTrusted) return;
      try {
        rotateRoot();
        update();
        hint.textContent = '密钥已更换，刷新页面后生效。';
      } catch {
        hint.textContent = '密钥更换失败，请检查油猴存储权限。';
      }
    };
    refreshButton.onclick = event => {
      if (!event.isTrusted) return;
      refreshButton.disabled = true;
      refreshProfile().then((state) => {
        refreshButton.disabled = false;
        update();
        if (state.status === 'ok') {
          hint.textContent = '出口 IP 已刷新，刷新页面后生效。';
        } else {
          const reason = state.error ? '：' + state.error + '；' : '。';
          hint.textContent = state.status === 'stale'
            ? '出口 IP 刷新失败' + reason + '继续使用上一份配置。'
            : state.status === 'error'
              ? '出口 IP 刷新失败' + reason + '暂未应用伪装。'
              : '出口 IP 环境已关闭。';
        }
      }).catch((error: any) => {
        refreshButton.disabled = false;
        hint.textContent = '出口 IP 刷新失败：' + String((error && error.message) || error);
      });
    };
    add(footer, 'button', '应用并刷新当前页').onclick = event => {
      if (event.isTrusted) location.reload();
    };

    function update() {
      const saved = readSettings();
      for (const key of booleanOptions) {
        inputs[key].checked = saved[key];
        inputs[key].disabled = key !== 'enabled' && !saved.enabled;
      }
      uaSelect.value = saved.uaPreset;
      uaSelect.disabled = !saved.enabled;
      if (!saved.enabled) {
        uaPreview.textContent = '浏览器标识：已停用。';
      } else if (saved.uaPreset === 'native') {
        uaPreview.textContent = '当前：' + nativeUA;
      } else {
        const built = buildUAPreset(saved.uaPreset, nativeUA);
        uaPreview.textContent = built ? '刷新后：' + built.userAgent : '当前浏览器版本不支持此预设。';
      }

      const state = readProfileState();
      if (!saved.ipSpoof && !saved.languageSpoof) {
        profileStatus.textContent = '出口 IP 环境已关闭。';
        profileDetail.textContent = '';
      } else {
        const [main, detail] = profileText(state);
        profileStatus.textContent = main;
        profileDetail.textContent = detail;
      }

      const rtcState = rtc() ? '已拦截' : '未拦截';
      status.textContent = `当前页：${active.enabled ? '已启用' : '已关闭'} · WebRTC ${rtcState}`
        + (id ? ` · 会话 ${id}` : '') + (warning ? ` · ${warning}` : '');
      const changed = options.some((key: Option) => saved[key] !== active[key]) ||
        (id && loadSession().id !== id) || (rtc() && !(saved.enabled && saved.webrtc));
      hint.textContent = changed ? '已保存，刷新页面后生效。' : '设置已自动保存。';
    }
    refresh = () => {
      try { update(); }
      catch { hint.textContent = '设置读取失败，请检查油猴存储权限。'; }
    };
    refresh();
    document.documentElement.append(host);
    dialog.showModal();
  });
  return () => refresh?.();
}
