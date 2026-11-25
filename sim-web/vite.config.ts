import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// sim-web only talks to the sim-server, on the same origin: in development this proxy passes
// /sim/v1 and the app API (/app/u/{user}/api/...) on to it; the app's own pages (/app/...) stay
// here. No key or token ever reaches the browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.SIM_SERVER_URL || 'http://127.0.0.1:8090';
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: Number(env.PORT || 5181),
      strictPort: true,
      proxy: {
        '/sim/v1': { target, changeOrigin: true, ws: true },
        '^/app/u/[^/]+/api/': { target, changeOrigin: true, ws: true },
      },
    },
  };
});
