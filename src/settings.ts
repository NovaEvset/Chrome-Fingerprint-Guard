const defaults = {
  enabled: true, canvas: true, webgl: true, audio: true, fonts: true, webrtc: true, diag: false
};
export type Settings = typeof defaults;
export type Option = keyof Settings;
export const options = Object.keys(defaults) as Option[];

export function readSettings(value = GM_getValue<Partial<Settings>>('settings', {})): Settings {
  const result = { ...defaults };
  for (const key of options) {
    if (typeof value?.[key] === 'boolean') result[key] = value[key];
  }
  return result;
}

export function saveOption(key: Option, checked: boolean): void {
  GM_setValue('settings', { ...readSettings(), [key]: checked });
}
