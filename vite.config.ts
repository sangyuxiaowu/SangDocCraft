import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {loadEnv} from 'vite';
import {defineConfig} from 'vitest/config';
import {VitePWA, type ManifestOptions} from 'vite-plugin-pwa';
import packageJson from './package.json' with { type: 'json' };

type FileHandlingManifest = Partial<ManifestOptions> & {
  launch_handler: { client_mode: 'navigate-new' };
  file_handlers: Array<{
    action: string;
    accept: Record<string, string[]>;
    icons: Array<{ src: string; sizes: string; type: string }>;
    launch_type: 'multiple-clients';
  }>;
};

export default defineConfig(({ mode }) => {
  const isTauriMode = mode === 'tauri';
  const env = loadEnv(mode, '.', '');
  let base = env.VITE_BASE || '/';
  if (!base.endsWith('/')) base += '/';
  const fileHandling: Pick<FileHandlingManifest, 'file_handlers' | 'launch_handler'> = {
    launch_handler: { client_mode: 'navigate-new' },
    file_handlers: [{
      action: base,
      accept: {
        'application/vnd.sangdoccraft.document+zip': ['.sdc'],
        'application/octet-stream': ['.sdc'],
      },
      icons: [{ src: `${base}sangdoc-192.png`, sizes: '192x192', type: 'image/png' }],
      launch_type: 'multiple-clients',
    }],
  };

  return {
    base,
    test: {
      include: ['src/**/*.test.{ts,tsx}'],
    },
    plugins: [
      mode !== 'test' && react(),
      tailwindcss(),
      !isTauriMode && mode !== 'test' && VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['reward-code.svg'],
        workbox: {
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globIgnores: ['assets/mathjax-*.js'],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        },
        manifest: {
          name: 'SangDocCraft - 智能 Markdown 排版工具',
          short_name: 'SangDocCraft',
          description: '智能 Markdown 排版与文档导出工具。',
          lang: 'zh-CN',
          id: base,
          start_url: base,
          scope: base,
          display: 'standalone',
          background_color: '#ffffff',
          theme_color: '#2563eb',
          screenshots: [
            {
              src: `${base}pwa-desktop.webp`,
              sizes: '1008x687',
              type: 'image/webp',
              form_factor: 'wide',
            },
          ],
          icons: [
            {
              src: `${base}sangdoc-192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}sangdoc-512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
          ],
          ...fileHandling,
        } satisfies FileHandlingManifest,
      }),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    optimizeDeps: {
      exclude: ['sang-ai-kit'],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true'
        ? null
        : { ignored: ['**/src-tauri/target/**'] },
    },
    build: {
      // Mermaid's independently lazy-loaded Cynefin renderer is about 691 kB,
      // and the lazily loaded MathJax SVG renderer is about 1.8 MB.
      chunkSizeWarningLimit: 1900,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const moduleId = id.replaceAll('\\', '/');
            if (moduleId.includes('/node_modules/mathjax-full/')) return 'mathjax';
            if (moduleId.includes('/node_modules/docx/')) return 'vendor-docx';
            if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(moduleId)) return 'vendor-react';
            if (moduleId.includes('/node_modules/marked/')) return 'vendor-marked';
            if (moduleId.includes('/node_modules/lucide-react/')) return 'vendor-icons';
          },
        },
      },
    },
  };
});
