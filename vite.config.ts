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
  plugins: [
    viteStaticCopy({
      targets: [
        { src: `../${cesiumSource}/ThirdParty`, dest: cesiumBaseUrl },
        { src: `../${cesiumSource}/Workers`, dest: cesiumBaseUrl },
        { src: `../${cesiumSource}/Assets`, dest: cesiumBaseUrl },
        { src: `../${cesiumSource}/Widgets`, dest: cesiumBaseUrl },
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
