// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const noCrossDomain = require('./eslint-rules/no-cross-domain');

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
]);
