// ESLint: mistakes, not style (style is Prettier's, .prettierrc.json).
// npm run lint. The app (js/) runs in the browser as ES modules; the tests
// and scripts run in Node.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['_site/', 'node_modules/', 'backup/', 'data/'] },
  js.configs.recommended,
  {
    rules: {
      // Unused arguments document a callback's shape; an ignored catch is on purpose.
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      // `catch { /* nothing to do */ }` is how the app says "best effort".
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['js/**/*.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.browser } },
  },
  {
    files: ['sw.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } },
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    // page.evaluate(() => …) runs in the page.
    files: ['tests/app.browser.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['scripts/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } },
  },
];
