// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const noCrossDomain = require('./eslint-rules/no-cross-domain');
const noLibConvexImport = require('./eslint-rules/no-lib-convex-import');
const noUiDataBoundary = require('./eslint-rules/no-ui-data-boundary');

// Single definition: separate `rules` blocks below activate individual
// rules per scope (redefining `plugins.local` in overlapping blocks is a
// flat-config error).
const localPlugin = {
  rules: {
    'no-cross-domain': noCrossDomain,
    'no-lib-convex-import': noLibConvexImport,
    'no-ui-data-boundary': noUiDataBoundary,
  },
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      local: localPlugin,
    },
  },
  {
    files: ['domains/**/*.{ts,tsx}'],
    rules: {
      'local/no-cross-domain': 'error',
    },
  },
  {
    // Repositories and other storage-agnostic lib code must not depend on
    // Convex. These directories are intentional infrastructure boundaries:
    // the Convex client adapter, auth bridge, and sync provider.
    files: ['lib/**/*.{ts,tsx}'],
    ignores: ['lib/convex/**', 'lib/auth/**', 'lib/sync/**'],
    rules: {
      'local/no-lib-convex-import': 'error',
    },
  },
  {
    // UI data boundary (proposal UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL
    // §4 B1c): UI layers must not import lib/repositories, and runtime
    // convex/ imports stay on the sanctioned surface. Hook→repository
    // imports are unaffected — hooks live outside the UI directories.
    files: ['**/*.{ts,tsx}'],
    rules: {
      'local/no-ui-data-boundary': 'error',
    },
  },
]);
