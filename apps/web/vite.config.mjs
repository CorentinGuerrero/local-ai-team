import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';

const entry = name => fileURLToPath(new URL(name, import.meta.url));
export default defineConfig({
  plugins: [vue()],
  publicDir: 'static',
  build: {
    rollupOptions: {
      input: [entry('index.html'), entry('missions.html')],
      output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name].[ext]' },
    },
  },
});
