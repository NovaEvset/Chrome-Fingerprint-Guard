import { build } from 'esbuild';

await import('./gen-profiles.mjs');

const common = {
  bundle: true,
  target: 'chrome159',
  logLevel: 'info',
  legalComments: 'none'
};

await build({
  ...common,
  entryPoints: ['src/inject.ts'],
  outfile: 'inject.js',
  format: 'iife'
});

await build({
  ...common,
  entryPoints: ['src/webrtc-guard.ts'],
  outfile: 'webrtc-guard.js',
  format: 'iife'
});

await build({
  ...common,
  entryPoints: ['src/background.ts'],
  outfile: 'background.js',
  format: 'esm'
});

await build({
  ...common,
  entryPoints: ['src/popup.ts'],
  outfile: 'popup.js',
  format: 'esm'
});
