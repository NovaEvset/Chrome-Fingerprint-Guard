import type { DiagSnapshot } from './diag';
import { loadSession, rotateRoot } from './session';
import { options, readSettings, saveOption, type Option, type Settings } from './settings';

const labels: Record<Option, [string, string]> = {
  enabled: ['启用防护', '设置适用于所有匹配的站点。'],
  canvas: ['Canvas', '每个画布独立扰动，同一画布重复读取与 PNG 导出保持一致。'],
  webgl: ['WebGL', '在同品牌、同能力档位内替换显卡型号。'],
  audio: ['Audio', '扰动音频读取结果，保留播放数据。'],
  fonts: ['字体列表', '按操作系统默认字体集合统一检测结果。'],
  webrtc: ['WebRTC 阻断', '阻止网页新建连接，可能影响通话。浏览器全局 UDP 策略保持原值。'],
  diag: ['诊断计数', '统计 Canvas 调用与保护状态，仅记录计数。']
};

const css = `
:host { all: initial; }
dialog { color-scheme: dark; width: min(390px, 88vw); max-height: 85vh; overflow: auto;
  box-sizing: border-box; background: #11151b; color: #e6edf6; padding: 18px; border: 1px solid #35404f;
  border-radius: 14px; font: 14px/1.5 system-ui, sans-serif; }
dialog::backdrop { background: #05091288; }
header, footer { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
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
  background: #222b36; cursor: pointer; font: inherit; }
button:hover, :focus-visible { outline: 2px solid #5ee0b5; }
footer button:last-child { background: #1f6a58; border-color: #5ee0b5; }
`;

function diagnostics(snap: DiagSnapshot): string {
  const lines = [`${snap.siteId} · ${snap.frames} 帧`, '调用 / 已保护 / 未保护 / HTML / Offscreen'];
  for (const [name, c] of Object.entries(snap.apis)) {
    lines.push(`${name}  ${c.calls} / ${c.protected} / ${c.unprotected} / ${c.canvas} / ${c.offscreen}`);
  }
  return lines.join('\n');
}

export function registerPanel(active: Settings, id: string, warning: string,
  rtc: () => boolean, enableRTC: (settings: Settings) => void) {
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
    add(header, 'button', '关闭').onclick = () => dialog.close();
    const status = add(dialog, 'p');
    const group = add(dialog, 'section');
    const inputs = {} as Record<Option, HTMLInputElement>;
    for (const key of options) {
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
      add(dialog, 'pre', text);
    }
    add(dialog, 'p', '会话密钥每 24 小时轮换。轮换后，已打开的页面需重新加载。');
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
    add(footer, 'button', '应用并刷新当前页').onclick = event => {
      if (event.isTrusted) location.reload();
    };
    function update() {
      const saved = readSettings();
      for (const key of options) {
        inputs[key].checked = saved[key];
        inputs[key].disabled = key !== 'enabled' && !saved.enabled;
      }
      const rtcState = rtc() ? '已阻断' : '未阻断';
      status.textContent = `加载时总开关：${active.enabled ? '已启用' : '已关闭'} · WebRTC ${rtcState}`
        + (id ? ` · 会话 ${id}` : '') + (warning ? ` · ${warning}` : '');
      const changed = options.some(k => saved[k] !== active[k]) || (id && loadSession().id !== id)
        || (rtc() && !(saved.enabled && saved.webrtc));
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
