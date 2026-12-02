import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: { environment: 'happy-dom' },
  server: {
    port: 5180,
    proxy: {
      '/api': { target: process.env.API_TARGET ?? 'http://localhost:3020', changeOrigin: true },
    },
  },
});
