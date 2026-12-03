import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// sim-web only talks to the sim-server, on the same origin: in development this proxy passes
// /sim/v1 and the app API (/app/u/{user}/api/...) on to it; the app's own pages (/app/...) stay
// here. No key or token ever reaches the browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.SIM_SERVER_URL || 'http://127.0.0.1:8090';
  // When the browser closes a proxied WebSocket, the proxy only half-closes its own connection
  // to the sim-server and never reads it again: whatever the sim-server still sent stays in the
  // OS buffers. Hundreds of reloads used up the Mac's network memory (ERR_NO_BUFFER_SPACE, Docker
  // losing its network). Destroy the sim-server side as soon as the browser side closes.
  const configure: ProxyOptions['configure'] = (proxy) => {
    proxy.on('open', (proxySocket) => {
      proxySocket.on('end', () => proxySocket.destroy());
    });
    proxy.on('proxyReqWs', (proxyReq, _req, socket) => {
      proxyReq.on('upgrade', (_res, proxySocket) => {
        socket.on('close', () => proxySocket.destroy());
      });
    });
  };
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: Number(env.PORT || 5181),
      strictPort: true,
      proxy: {
        '/sim/v1': { target, changeOrigin: true, ws: true, configure },
        '^/app/u/[^/]+/api/': { target, changeOrigin: true, ws: true, configure },
      },
    },
  };
});
