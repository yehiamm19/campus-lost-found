import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// During local development ("npm run dev"), requests to /api are forwarded to the
// Express backend on port 3000. In Docker, Express serves the built files and the
// API from the same origin, so no proxy is needed there.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
