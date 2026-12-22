declare const unsafeWindow: Window & typeof globalThis;
declare const FP_CONFIG: Record<string, unknown>;
declare function GM_getValue<T>(name: string, fallback: T): T;
declare function GM_setValue(name: string, value: unknown): void;
declare function GM_addValueChangeListener<T>(name: string,
  listener: (name: string, previous: T, next: T, remote: boolean) => void): number;
declare function GM_registerMenuCommand(label: string, callback: () => void): number | string;
declare function GM_webRequest(rules: Array<{ selector: string | Record<string, unknown>; action: string | Record<string, unknown> }>, listener?: (info: unknown, message: unknown, details: unknown) => void): void;
declare function GM_xmlhttpRequest(details: {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  anonymous?: boolean;
  timeout?: number;
  onload?: (response: { status: number; responseText: string; responseHeaders: string }) => void;
  onerror?: (response: unknown) => void;
  ontimeout?: (response: unknown) => void;
}): { abort?: () => void };
