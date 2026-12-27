import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  const useHttps = process.env.HTTPS === '1';

  return {
    base: '/',
    plugins: [
      useHttps && basicSsl(),
      mode === 'android' && {
        name: 'offline-apk',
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
