import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.test.js'],
    // openGym's Storage polyfill (their frontend/vite.config.js test.setupFiles):
    // Node 24+ ships a Web Storage whose getter throws, and happy-dom does not
    // overwrite an existing global (#733). The vendored tests also carry
    // per-file `// @vitest-environment happy-dom` docblocks where they need a DOM.
    setupFiles: ['./src/vendor/opengym/test-setup.js'],
  },
});
