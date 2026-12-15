import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import wails from '@wailsio/runtime/plugins/vite';

export default defineConfig({
  plugins: [react(), wails('./frontend/bindings')],
  optimizeDeps: { entries: ['index.html'] },
  server: {
    watch: { ignored: ['**/.tmp/**'] },
    host: '127.0.0.1',
    port: 5700,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5700,
    strictPort: true,
  },
});
