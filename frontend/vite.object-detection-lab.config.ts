import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'object-detection-lab-route-and-api-guard',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const requestUrl = request.url ?? '/';
          const pathname = requestUrl.split('?')[0];
          if (pathname === '/api' || pathname.startsWith('/api/')) {
            response.statusCode = 404;
            response.setHeader('Content-Type', 'text/plain; charset=utf-8');
            response.end('Backend API access is disabled in the object detection lab.');
            return;
          }
          if (pathname === '/') {
            response.statusCode = 302;
            response.setHeader('Location', '/object-detection-lab');
            response.end();
            return;
          }
          if (pathname === '/object-detection-lab') {
            request.url = requestUrl.replace('/object-detection-lab', '/object-detection-lab.html');
          }
          next();
        });
      },
    },
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
  build: {
    outDir: 'dist-object-detection-lab',
    emptyOutDir: true,
    rollupOptions: {
      input: fileURLToPath(new URL('./object-detection-lab.html', import.meta.url)),
    },
  },
});
