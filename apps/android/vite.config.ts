import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The screens, built into dist/ and wrapped as an Android app by Capacitor.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
})
