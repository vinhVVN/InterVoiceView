import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { copyFileSync, mkdirSync } from 'fs';

// ============================================================
// vite.config.ts — Multi-Entry Build for Chrome Extension
//
// WHY NOT USE publicDir ALONE:
//   Vite's publicDir copies files to dist root — great for
//   manifest.json and icons. But popup HTML and content CSS
//   need to land in specific subdirectories (dist/popup/,
//   dist/content/), so we use a custom plugin for those.
//
// BUILD OUTPUT STRUCTURE:
//   dist/
//   ├── manifest.json              ← from public/ (Vite auto-copy)
//   ├── icons/                     ← from public/icons/ (auto-copy)
//   ├── background/index.js        ← Service Worker bundle
//   ├── content/
//   │   ├── index.js               ← Content Script bundle
//   │   └── overlay.css            ← copied by plugin
//   ├── popup/
//   │   ├── index.html             ← copied by plugin
//   │   └── index.js               ← Popup React bundle
//   └── worklet/
//       └── audioProcessor.worklet.js  ← AudioWorklet bundle
// ============================================================

/**
 * Custom Vite plugin that copies static extension assets
 * (HTML pages, CSS files) into the correct dist/ subdirectories
 * after the JS bundles have been written.
 *
 * These files are NOT processed by Rollup — they're copied as-is.
 */
function chromeExtensionAssetsPlugin() {
  return {
    name: 'chrome-extension-assets',
    // `writeBundle` runs after all chunks have been written to disk
    writeBundle() {
      // ── Popup HTML ──────────────────────────────────────────
      // Chrome loads the popup via the path in manifest.json:
      //   "default_popup": "popup/index.html"
      // So we need dist/popup/index.html to exist.
      mkdirSync('dist/popup', { recursive: true });
      copyFileSync('src/popup/index.html', 'dist/popup/index.html');

      // ── Content Script CSS ──────────────────────────────────
      // Declared in manifest content_scripts[].css array.
      // Must be present at dist/content/overlay.css.
      mkdirSync('dist/content', { recursive: true });
      copyFileSync('src/content/overlay.css', 'dist/content/overlay.css');

      // ── Offscreen HTML ───────────────────────────────────────
      mkdirSync('dist/offscreen', { recursive: true });
      copyFileSync('src/offscreen/index.html', 'dist/offscreen/index.html');

      console.log('[chrome-extension-assets] Static assets copied to dist/');
    },
  };
}

export default defineConfig({
  plugins: [react(), chromeExtensionAssetsPlugin()],

  // Vite copies everything inside publicDir to the dist root at build time.
  // We put manifest.json and icons/ here.
  //   public/manifest.json → dist/manifest.json  ✅
  //   public/icons/*.png   → dist/icons/*.png    ✅
  publicDir: 'public',

  build: {
    outDir: 'dist',
    emptyOutDir: true,

    rollupOptions: {
      input: {
        // Service Worker
        'background/index': resolve(__dirname, 'src/background/index.ts'),
        // Content Script
        'content/index': resolve(__dirname, 'src/content/index.tsx'),
        // Popup React app
        'popup/index': resolve(__dirname, 'src/popup/index.tsx'),
        // Offscreen document logic
        'offscreen/index': resolve(__dirname, 'src/offscreen/index.ts'),
        // AudioWorklet (separate thread — must NOT be bundled with SW)
        'worklet/audioProcessor.worklet': resolve(
          __dirname,
          'src/worklet/audioProcessor.worklet.ts'
        ),
      },
      output: {
        // Preserve directory structure: src/background/index.ts → dist/background/index.js
        entryFileNames: '[name].js',
        // Shared chunks (if any) go into chunks/ to avoid polluting root
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: '[name].[ext]',
        // ES modules required for MV3 Service Workers
        format: 'esm',
      },
    },

    // Source maps for Chrome DevTools debugging
    sourcemap: true,

    // Keep readable during development; minify only for production
    minify: false,
  },

  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@background': resolve(__dirname, 'src/background'),
      '@content': resolve(__dirname, 'src/content'),
      '@popup': resolve(__dirname, 'src/popup'),
    },
  },
});
