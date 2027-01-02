import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw || '/').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function injectBaseUrlHtmlPlugin(base: string): Plugin {
  return {
    name: 'sonus-inject-base-url-html',
    transformIndexHtml(html) {
      return html.replaceAll('%BASE_URL%', base);
    },
  };
}

export default defineConfig(() => {
  const base = normalizeBasePath(process.env.VITE_BASE_PATH);
  return {
    base,
    plugins: [react(), injectBaseUrlHtmlPlugin(base)],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      target: 'es2020',
    },
  };
});
