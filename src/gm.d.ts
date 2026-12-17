declare const unsafeWindow: Window & typeof globalThis;
declare function GM_getValue<T>(name: string, fallback: T): T;
declare function GM_setValue(name: string, value: unknown): void;
declare function GM_addValueChangeListener<T>(name: string,
  listener: (name: string, previous: T, next: T, remote: boolean) => void): number;
declare function GM_registerMenuCommand(label: string, callback: () => void): number | string;
