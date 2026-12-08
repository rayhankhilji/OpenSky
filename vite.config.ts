import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

const cesiumSource = 'node_modules/cesium/Build/Cesium';
// Cesium's workers, assets and widgets are served from /cesium at runtime.
const cesiumBaseUrl = 'cesium';

export default defineConfig({
  root: 'client',
  publicDir: 'public',
  envDir: '..',
  define: {
    CESIUM_BASE_URL: JSON.stringify(`./${cesiumBaseUrl}`),
  },
  // Cesium's runtime files are not needed when running unit tests.
  plugins: process.env.VITEST
    ? []
    : [
        viteStaticCopy({
          targets: [
            // Keep only the path below Build/Cesium (e.g. cesium/Assets/...).
            { src: `../${cesiumSource}/{ThirdParty,Workers,Assets,Widgets}/**/*`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
          ],
        }),
      ],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 6000,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  test: {
    root: '.',
    include: ['tests/**/*.test.ts'],
  },
});
