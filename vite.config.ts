import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  const useHttps = process.env.HTTPS === '1';

  const offline = mode === 'android';

  return {
    base: '/',
    publicDir: offline ? false : 'public',
    build: {
      rollupOptions: { input: offline ? 'index.html' : ['index.html', 'android/index.html'] },
    },
    plugins: [
      useHttps && basicSsl(),
      offline && {
        name: 'offline-apk',
        // Only ship runtime assets. The web download and promo media stay outside the APK.
        writeBundle({ dir }) {
          if (!dir) return;
          for (const asset of ['audio', 'favicon.svg', 'manifest.webmanifest']) {
            cpSync(resolve('public', asset), resolve(dir, asset), { recursive: true });
          }
        },
        transformIndexHtml(html: string) {
          return html
            .replace(/<script defer src="https:\/\/cloud\.umami\.is[^>]*><\/script>/, '')
            .replace(/<!-- xiaosang-author -->[\s\S]*?<!-- \/xiaosang-author -->/, '')
            .replace(/<footer>[\s\S]*?<\/footer>/, '<footer>Gravity Watch · 小桑<span>Android ' + process.env.GRAVITY_ANDROID_VERSION + '</span></footer>');
        },
      },
    ],
    server: {
      host: true,
      port: 5174,
      strictPort: true,
    },
    preview: {
      host: true,
      port: 4174,
      strictPort: true,
    },
  };
});
