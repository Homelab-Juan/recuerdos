// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const noCrossDomain = require('./eslint-rules/no-cross-domain');
const noLibConvexImport = require('./eslint-rules/no-lib-convex-import');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    files: ['domains/**/*.{ts,tsx}'],
    plugins: {
      local: {
        rules: {
          'no-cross-domain': noCrossDomain,
        },
      },
    },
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
    plugins: {
      local: {
        rules: {
          'no-lib-convex-import': noLibConvexImport,
        },
      },
    },
    rules: {
      'local/no-lib-convex-import': 'error',
    },
  },
]);
