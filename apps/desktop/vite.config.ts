import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Tauri devUrl 固定为 5174，避免与 Web 开发服务器（5173）冲突
  server: { port: 5174, strictPort: true },
  build: { outDir: 'dist' },
});
