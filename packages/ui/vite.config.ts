import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const require = createRequire(import.meta.url);

/**
 * The app-panel cage has `default-src 'none'`, so the view's runtime cannot be fetched: preact
 * and htm are read from disk at build time and shipped inside the `srcdoc` as text. Their UMD
 * builds are used because the frame runs classic inline scripts, and preact's `exports` map does
 * not expose `dist/`, which is why this is a plugin and not a `?raw` import.
 */
function frameRuntime(): Plugin {
  const sources: Record<string, string> = {
    'virtual:frame-preact': dist('preact', 'preact.min.umd.js'),
    'virtual:frame-preact-hooks': dist('preact', '../hooks/dist/hooks.umd.js'),
    'virtual:frame-htm': dist('htm', 'htm.umd.js'),
  };
  return {
    name: 'augdeck-frame-runtime',
    resolveId: (id) => (id in sources ? `\0${id}` : null),
    load: (id) => {
      if (!id.startsWith('\0')) return null;
      const path = sources[id.slice(1)];
      if (path === undefined) return null;
      return `export default ${JSON.stringify(readFileSync(path, 'utf8'))};`;
    },
  };
}

/**
 * Both packages point their main entry at `dist/`, which no `exports` map hides. `file` resolves
 * from there, so preact's hooks build is reached as `../hooks/dist/`.
 */
function dist(pkg: string, file: string): string {
  return join(dirname(require.resolve(pkg)), file);
}

export default defineConfig({
  plugins: [react(), frameRuntime()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  test: {
    name: 'ui',
    environment: 'jsdom',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
  },
});
