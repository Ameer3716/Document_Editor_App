import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Client lives in ./client; production build goes to ./dist and is served by the Express server.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001' } },
});
