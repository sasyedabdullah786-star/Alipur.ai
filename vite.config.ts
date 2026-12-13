import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the API runs separately (`npm run server`, port 8787); proxy /api so
// relative fetch('/api/...') calls work exactly as they do in production.
export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', port: 3000, allowedHosts: true, proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } } },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
        },
      },
    },
  },
})
