import type { DiagSnapshot } from './diag';
import type { ProfileState } from './ip-profile';
import { readProfileState } from './profile-store';
import { loadSession, rotateRoot } from './session';
import { booleanOptions, options, readSettings, saveOption, type BooleanOption, type Option, type Settings } from './settings';
import { UA_PRESETS, buildUAPreset, normalizeUAPreset, type UAPresetId } from './ua';

const labels: Record<BooleanOption, [string, string]> = {
  enabled: ['启用防护', '设置适用于所有匹配的站点。'],
  canvas: ['Canvas', '每个画布独立扰动，同一画布重复读取与 PNG 导出保持一致。'],
  webgl: ['GPU 指纹（WebGL / WebGPU）', '同品牌、同能力档位内替换 GPU 型号，两项 API 共用同一身份。'],
  audio: ['Audio', '扰动音频读取结果，保留播放数据。'],
  fonts: ['字体列表', '按操作系统默认字体集合统一检测结果。'],
  ipSpoof: ['时区 / 语言 / 定位', '按出口 IP 同步时区、语言与 Geolocation 代表坐标。'],
  blockThirdPartyCookies: ['阻止第三方 Cookie', '仅屏蔽第三方帧脚本可见 Cookie；网络 Cookie 仍由浏览器处理。'],
  fixWindowSize: ['校正窗口尺寸', '检测到不可能的 inner / outer / screen 关系时生成一致几何值。'],
  webrtc: ['WebRTC 阻断', '阻止网页新建连接，可能影响通话。浏览器全局 UDP 策略保持原值。'],
  diag: ['诊断计数', '统计 Canvas 调用与保护状态，仅记录计数。']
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
  const lines = [`${snap.siteId} · ${snap.frames} 帧`, '调用 / 已保护 / 未保护 / HTML / Offscreen'];
  for (const [name, c] of Object.entries(snap.apis)) {
    lines.push(`${name}  ${c.calls} / ${c.protected} / ${c.unprotected} / ${c.canvas} / ${c.offscreen}`);
  }
  return lines.join('\n');
}

function geometryLine(prefix: string, data: any): string {
  return prefix + 'inner ' + data.innerWidth + '×' + data.innerHeight +
    ' · outer ' + data.outerWidth + '×' + data.outerHeight +
    ' · screen ' + data.screenWidth + '×' + data.screenHeight +
    ' · avail ' + data.availWidth + '×' + data.availHeight +
    ' · X/Y ' + data.screenX + '/' + data.screenY +
    ' · DPR ' + data.devicePixelRatio;
}

function profileText(state: ProfileState): [string, string] {
  const profile = state.profile;
  if (!profile) {
    const error = state.error ? '：' + state.error : '';
    return [state.status === 'error'
      ? '出口 IP 查询失败' + error + '；保持原生值。'
      : '尚未检测到出口 IP。点击“刷新出口 IP”查询。', ''];
  }
  let countryName = profile.country;
  try {
    const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    countryName = names.of(profile.country) || profile.country;
  } catch (e) {}
  const updated = state.checkedAt ? new Date(state.checkedAt).toLocaleString('zh-CN') : '未知';
  const prefix = state.status === 'stale' ? '（已过期，继续使用）' : '';
  return [
    prefix + profile.ip + ' · ' + countryName + '（' + profile.country + '） · ' +
      profile.timeZone + ' · ' + profile.languages.join(', ') +
      (state.error ? ' · ' + state.error : ''),
    '代表位置 ' + Number(profile.latitude).toFixed(4) + ', ' +
      Number(profile.longitude).toFixed(4) + ' · 精度约 ' + profile.accuracy +
      ' m · 更新 ' + updated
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
    add(profileHead, 'strong', '出口 IP 环境');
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
          hint.textContent = '设置保存失败，请检查油猴存储权限。';
        }
      };
    }

    const selectCard = add(dialog, 'section');
    selectCard.className = 'select-card';
    const selectLabel = add(selectCard, 'label', 'User-Agent 预设') as HTMLLabelElement;
    selectLabel.htmlFor = 'uaPreset';
    const uaSelect = add(selectCard, 'select') as HTMLSelectElement;
    uaSelect.id = 'uaPreset';
    uaSelect.setAttribute('aria-label', 'User-Agent 预设');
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
        hint.textContent = '设置保存失败，请检查油猴存储权限。';
      }
    };

    if (active.enabled && active.diag && !active.canvas) {
      add(dialog, 'p', '当前页 Canvas 防护已关闭，诊断暂停。');
    } else if (active.enabled && active.diag) {
      let text = '当前页未提供诊断计数。';
      try {
        const snap = (unsafeWindow as any).__FP_DIAG__;
        if (snap) text = diagnostics(snap);
      } catch {
        text = '当前页诊断数据不可用。';
      }
      const diagPre = add(dialog, 'pre', text);
      diagPre.id = 'diagnostics';
    }
    if (active.enabled && active.fixWindowSize) {
      let text = '窗口几何：当前页未提供诊断。';
      try {
        const geo = (unsafeWindow as any).__FP_GEOMETRY__;
        if (geo) {
          const reasons = Array.isArray(geo.reasons) && geo.reasons.length
            ? geo.reasons.join(', ') : '规则通过';
          text = [
            geometryLine('原始 ', geo.native),
            geometryLine('上报 ', geo.reported),
            '校正：' + (geo.corrected ? '已校正' : '保持原生') +
              ' · 平台 ' + geo.platform + ' · 原因 ' + reasons
          ].join('\n');
        }
      } catch {
        text = '窗口几何诊断不可用。';
      }
      const geoPre = add(dialog, 'pre', text);
      geoPre.id = 'geometry';
    }

    add(dialog, 'p', '会话密钥每 24 小时轮换，轮换后已打开的页面需重新加载。');
    add(dialog, 'p', '油猴版无法拦截网络 Cookie 头；第三方 Cookie 仅屏蔽页面脚本读写。');
    const hint = add(dialog, 'p');
    hint.setAttribute('role', 'status');
    const footer = add(dialog, 'footer');
    add(footer, 'button', '轮换密钥').onclick = event => {
      if (!event.isTrusted) return;
      try {
        rotateRoot();
        update();
        hint.textContent = '密钥已轮换，刷新后生效。';
      } catch {
        hint.textContent = '密钥轮换失败，请检查油猴存储权限。';
      }
    };
    refreshButton.onclick = event => {
      if (!event.isTrusted) return;
      refreshButton.disabled = true;
      refreshProfile().then(() => {
        refreshButton.disabled = false;
        update();
        hint.textContent = '出口 IP 配置已刷新，重新加载后生效。';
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
        uaPreview.textContent = 'UA 预设：已停用。';
      } else if (saved.uaPreset === 'native') {
        uaPreview.textContent = '当前：' + nativeUA;
      } else {
        const built = buildUAPreset(saved.uaPreset, nativeUA);
        uaPreview.textContent = built ? '将使用：' + built.userAgent : '当前浏览器版本无法构建该预设。';
      }

      const state = readProfileState();
      if (!saved.ipSpoof) {
        profileStatus.textContent = '出口 IP 环境伪装已关闭。';
        profileDetail.textContent = '';
      } else {
        const [main, detail] = profileText(state);
        profileStatus.textContent = main;
        profileDetail.textContent = detail;
      }

      const rtcState = rtc() ? '已阻断' : '未阻断';
      status.textContent = `加载时总开关：${active.enabled ? '已启用' : '已关闭'} · WebRTC ${rtcState}`
        + (id ? ` · 会话 ${id}` : '') + (warning ? ` · ${warning}` : '');
      const changed = options.some((key: Option) => saved[key] !== active[key]) ||
        (id && loadSession().id !== id) || (rtc() && !(saved.enabled && saved.webrtc));
      hint.textContent = changed ? '已保存。刷新当前页后应用全部设置。' : '更改自动保存。';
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
