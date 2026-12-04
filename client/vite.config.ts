import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// 개발 중에는 /v1과 /api를 서버로 넘겨 같은 출처를 유지합니다 (freellmapi의 client/vite.config.ts와 같은 방식).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(import.meta.dirname, '..'), '');
  const serverPort = env.API_PORT || '3001';
  const target = `http://127.0.0.1:${serverPort}`;
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      proxy: {
        '/api': target,
        '/v1': target,
      },
    },
  };
});
