import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  const useHttps = mode === 'https';
  return {
    // Relative base so the app works identically on localhost AND GitHub Pages (/BanterSelect/)
    base: './',
    plugins: useHttps ? [basicSsl()] : [],
    server: {
      host: true,
      port: 5173,
      https: useHttps,
    },
  };
});
