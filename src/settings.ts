import { normalizeUAPreset, type UAPresetId } from './ua';

const fallback = {
  enabled: true,
  canvas: true,
  audio: true,
  fonts: true,
  webrtc: true,
  diag: false,
  ipSpoof: true,
  languageSpoof: false,
  blockThirdPartyCookies: false,
  blockTrackers: false,
  removeChineseFonts: false,
  fixWindowSize: true,
  globalPrivacyControl: true,
  uaPreset: 'native' as UAPresetId
};

export type Settings = typeof fallback;
export type Option = keyof Settings;
export type BooleanOption = Exclude<Option, 'uaPreset'>;

const UA_PRESET_IDS: readonly UAPresetId[] = ['native', 'win', 'mac', 'linux'];

function configNumber(value: unknown): UAPresetId | null {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value >= 0 && value < UA_PRESET_IDS.length ? UA_PRESET_IDS[value] : null;
  }
  return null;
}

function normalizeUAPresetValue(value: unknown): UAPresetId {
  const numeric = configNumber(value);
  return numeric || normalizeUAPreset(value);
}

function readConfig(): Record<string, unknown> {
  try {
    return FP_CONFIG && typeof FP_CONFIG === 'object'
      ? FP_CONFIG as Record<string, unknown>
      : {};
  } catch (e) {
    return {};
  }
}

function configuredDefaults(): Settings {
  const raw = readConfig();
  const result = { ...fallback };
  for (const key of Object.keys(fallback) as Option[]) {
    const value = raw[key];
    if (key === 'uaPreset') {
      if (value !== undefined) result.uaPreset = normalizeUAPresetValue(value);
    } else if (typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

const defaults = configuredDefaults();

export const options = Object.keys(defaults) as Option[];
export const booleanOptions = options.filter((key) => key !== 'uaPreset') as BooleanOption[];

const PANEL_PREFIX = 'panel.';

function readPanelValue(key: Option): unknown {
  try {
    return GM_getValue<unknown>(PANEL_PREFIX + key, undefined);
  } catch (e) {
    return undefined;
  }
}

// 脚本开头的 FP_CONFIG 提供默认值；设置面板按选项写入 panel.<key> 并覆盖对应默认值。
// 旧版本无前缀的逐项存储键不再读取，避免历史默认值覆盖脚本开头配置。
export function readSettings(): Settings {
  const result = { ...defaults };
  for (const key of options) {
    const value = readPanelValue(key);
    if (value === undefined) continue;
    if (key === 'uaPreset') result.uaPreset = normalizeUAPresetValue(value);
    else if (typeof value === 'boolean') result[key] = value;
  }
  return result;
}

export function saveOption(key: BooleanOption, checked: boolean): void;
export function saveOption(key: 'uaPreset', value: UAPresetId): void;
export function saveOption(key: Option, value: boolean | UAPresetId): void {
  GM_setValue(PANEL_PREFIX + key, value);
}
