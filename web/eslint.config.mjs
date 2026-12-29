import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // src/vendor: the vendored openGym lib (ADR 0026 S1) — their code, their
  // conventions; `npm run lint` stays green without re-shaping it.
  { ignores: ['dist', 'node_modules', 'src/vendor'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['public/sw.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        caches: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
      },
    },
  },
);
