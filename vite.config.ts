import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  clearScreen: false,
  build: {
    // Vite inlines images under 4 kB as base64 into the JS - ~90 class, raid
    // and boss icons put ~220 kB into the one chunk (over the 500 kB warning).
    // The app loads them from disk anyway, so files cost nothing.
    assetsInlineLimit: 0,
  },
  server: {
    port: 5174,
    strictPort: true,
    watch: {
      // Never watch the Rust build output — cargo/tauri already watches
      // src-tauri's *source*, and target/ (especially an AppImage bundle's
      // copied system libraries) can contain enough files to blow past
      // Linux's inotify watch limit on its own.
      ignored: ['**/src-tauri/**'],
    },
  },
})
