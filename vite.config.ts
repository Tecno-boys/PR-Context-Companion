import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Build the Custom UI bundle consumed by the Forge resource in manifest.yml. */
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'static/frontend/dist',
    emptyOutDir: true,
  },
});
