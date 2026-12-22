import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vitest/config';
import { contentSecurityPolicy } from './build/csp.ts';
import { serviceWorker } from './build/sw-plugin.ts';

// In dev there is no service worker, so the server sends the isolation headers itself.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// scripts/copy-ffmpeg.mjs serves each core under a versioned folder; the app loads it from there.
const coreVersion = (JSON.parse(readFileSync('node_modules/@ffmpeg/core/package.json', 'utf8')) as { version: string }).version;
const coreMtVersion = (JSON.parse(readFileSync('node_modules/@ffmpeg/core-mt/package.json', 'utf8')) as { version: string }).version;
const appVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

const coreWasm = readFileSync('node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm');

export default defineConfig(({ command }) => ({
  // Relative base: works on GitHub Pages under /compositio/ and from any other path.
  base: './',
  plugins: [contentSecurityPolicy(), serviceWorker()],
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __FFMPEG_CORE__: JSON.stringify(`ffmpeg/core-${coreVersion}/`),
    __FFMPEG_CORE_MT__: JSON.stringify(`ffmpeg/core-mt-${coreMtVersion}/`),
    // The core's load is counted against its size; the start screen shows it as what travels, which GitHub
    // Pages compresses. Only measured for the build: it takes a second.
    __FFMPEG_WASM_BYTES__: JSON.stringify(coreWasm.length),
    __FFMPEG_GZIP_BYTES__: JSON.stringify(command === 'build' ? gzipSync(coreWasm).length : coreWasm.length),
  },
  server: { headers: isolation },
  // @ffmpeg/ffmpeg starts its Worker from a URL relative to its own module; prebundling breaks it.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg'] },
  worker: { format: 'es' },
  // Nothing inlined as data: URIs, which the CSP does not allow.
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
}));
