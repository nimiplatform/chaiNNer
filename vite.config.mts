import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';

const REPO_ROOT = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: REPO_ROOT,
  base: './',
  publicDir: resolve(REPO_ROOT, 'src/public'),
  cacheDir: resolve(REPO_ROOT, '.vite'),
  plugins: [nimiAppVitePlugin({ root: REPO_ROOT }), react()],
  resolve: {
    alias: {
      path: '@chainner/node-path',
      '@chakra-ui/layout': '@chakra-ui/react',
      '@chakra-ui/image': '@chakra-ui/react',
      '@chakra-ui/checkbox': '@chakra-ui/react',
      '@chakra-ui/table': '@chakra-ui/react',
      '@chakra-ui/system': '@chakra-ui/react',
    },
  },
  build: {
    outDir: resolve(REPO_ROOT, 'dist/renderer'),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 4511,
    strictPort: true,
  },
});
