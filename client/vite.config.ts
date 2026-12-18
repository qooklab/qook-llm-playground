import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// 개발 중에는 /v1과 /api를 서버로 넘겨 같은 출처를 유지합니다 (freellmapi의 client/vite.config.ts와 같은 방식).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(import.meta.dirname, '..'), '');
  const serverPort = env.API_PORT || '3001';
  const target = `http://127.0.0.1:${serverPort}`;
  const siteUrl = (env.SITE_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        // 미리보기 그림 주소는 https://로 시작하는 전체 주소여야 읽는 곳이 많습니다.
        // SITE_URL을 직접 정하거나, Render가 빌드할 때 넣어 주는 RENDER_EXTERNAL_URL을 씁니다.
        // 둘 다 없으면(내 컴퓨터) 빈 값이라 /og.jpg가 됩니다.
        name: 'site-url',
        transformIndexHtml: (html: string) => html.replaceAll('%SITE_URL%', siteUrl),
      },
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': target,
        '/v1': target,
      },
    },
  };
});
