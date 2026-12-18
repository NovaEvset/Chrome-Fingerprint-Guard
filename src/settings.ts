import { normalizeUAPreset, type UAPresetId } from './ua';

const defaults = {
  enabled: true,
  canvas: true,
  webgl: true,
  audio: true,
  fonts: true,
  webrtc: true,
  diag: false,
  ipSpoof: true,
  uaPreset: 'native' as UAPresetId,
  blockThirdPartyCookies: false,
  fixWindowSize: true
};

export type Settings = typeof defaults;
export type Option = keyof Settings;
export type BooleanOption = Exclude<Option, 'uaPreset'>;
export const options = Object.keys(defaults) as Option[];
export const booleanOptions = options.filter((key) => key !== 'uaPreset') as BooleanOption[];

// 各开关单独保存，避免不同标签页同时修改时覆盖其他选项。
export function readSettings(): Settings {
  const result = { ...defaults };
  for (const key of options) {
    const value = GM_getValue(key, defaults[key]);
    if (key === 'uaPreset') result.uaPreset = normalizeUAPreset(value);
    else if (typeof value === 'boolean') result[key] = value;
  }
  return result;
}

export function saveOption(key: BooleanOption, checked: boolean): void;
export function saveOption(key: 'uaPreset', value: UAPresetId): void;
export function saveOption(key: Option, value: boolean | UAPresetId): void {
  GM_setValue(key, value);
}
