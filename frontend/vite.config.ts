/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Locally the SPA proxies /api and signed document URLs to the local Lambda server.
// Deployed, the Cloudflare Worker routes /api/* to API Gateway on the same domain.
// Ports can be moved (e.g. a second checkout running): WEB_PORT=5183 API_PORT=4100 npm run dev
const api = `http://localhost:${process.env.API_PORT || 4000}`;

/**
 * Document reading (src/kyc) runs Tesseract in the browser. Its worker, engine and English
 * language data are served by this app under /ocr/ – never from a CDN – so a scanned card is
 * read entirely on the user's device. Only the browser's engine variant is downloaded
 * (about 4 MB, plus 3 MB of language data, then cached).
 */
function ocrAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
  const files: Record<string, string> = {
    'worker.min.js': join(pkgDir('tesseract.js'), 'dist/worker.min.js'),
    'eng.traineddata.gz': join(pkgDir('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'),
  };
  for (const v of ['', 'simd-', 'relaxedsimd-']) files[`tesseract-core-${v}lstm.wasm.js`] = join(pkgDir('tesseract.js-core'), `tesseract-core-${v}lstm.wasm.js`);
  const type = (f: string) => (f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
  return {
    name: 've-ocr-assets',
    configureServer(server) {
      server.middlewares.use('/ocr/', (req, res, next) => {
        const f = files[(req.url ?? '').replace(/^\//, '').split('?')[0]];
        if (!f) return next();
        res.setHeader('Content-Type', type(f));
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.end(readFileSync(f));
      });
    },
    generateBundle() {
      for (const [name, f] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(f) });
    },
  };
}

export default defineConfig({
  plugins: [react(), ocrAssets()],
  envDir: '..',
  server: {
    port: Number(process.env.WEB_PORT || 5173),
    strictPort: true,
    proxy: {
      '/api': api,
      '/local-storage': api,
      '/local/': api, // dev-only helpers (role picker)
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
