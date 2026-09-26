import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' makes the build work both at the root (Vercel) and under /<repo>/ (GitHub Pages).
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
  test: { include: ['pipeline/test/**/*.test.mjs', 'src/**/*.test.ts'] },
});
