import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// La interfaz se compila a archivos estáticos dentro de public/decisiones-vue.
// Plantillas precompiladas (sin eval) y sin recursos "data:" para cumplir la política de seguridad (CSP) de helmet.
export default defineConfig({
  base: '/decisiones-vue/',
  plugins: [vue()],
  build: {
    outDir: '../public/decisiones-vue',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
    target: 'es2020',
  },
  server: { proxy: { '/api': 'http://localhost:3000', '/fuentes': 'http://localhost:3000' } },
});
