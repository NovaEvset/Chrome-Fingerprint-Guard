const defaults = {
  enabled: true, canvas: true, webgl: true, audio: true, fonts: true, webrtc: true, diag: false
};
export type Settings = typeof defaults;
export type Option = keyof Settings;
export const options = Object.keys(defaults) as Option[];

// 各开关单独保存，避免不同标签页同时修改时覆盖其他选项。
export function readSettings(): Settings {
  const result = { ...defaults };
  for (const key of options) {
    const value = GM_getValue(key, defaults[key]);
    if (typeof value === 'boolean') result[key] = value;
  }
  return result;
}

export function saveOption(key: Option, checked: boolean): void {
  GM_setValue(key, checked);
}
