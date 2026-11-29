import { defineConfig } from 'vite'

/**
 * Builds the Pass the Laundry page as one JavaScript chunk and one stylesheet, which
 * `scripts/inline-single-file.mjs` then folds into a single HTML file.
 */
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist-laundry',
    emptyOutDir: true,
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rollupOptions: {
      input: 'laundry.html',
      output: { inlineDynamicImports: true },
    },
  },
})
