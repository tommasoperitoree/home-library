// ESLint: mistakes, not style (style is Prettier's, .prettierrc.json).
// npm run lint. The app (js/) runs in the browser as ES modules; the tests
// and scripts run in Node.
import js from '@eslint/js';
import globals from 'globals';
import { readdirSync, readFileSync } from 'node:fs';

// Apps Script: every .gs file shares one global scope, so each file may use
// any other's top-level names. Read them from the files themselves.
const GS = readdirSync('apps-script').filter((f) => f.endsWith('.gs'));
const gsNames = Object.fromEntries(
  GS.flatMap((f) =>
    [
      ...readFileSync('apps-script/' + f, 'utf8').matchAll(
        /^(?:async\s+)?(function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
      ),
    ].map((m) => [m[2], m[1] === 'let' || m[1] === 'var' ? 'writable' : 'readonly']),
  ),
);
// The services Apps Script provides.
const appsScript = Object.fromEntries(
  [
    'SpreadsheetApp',
    'UrlFetchApp',
    'PropertiesService',
    'ScriptApp',
    'ContentService',
    'HtmlService',
    'LockService',
    'CacheService',
    'DriveApp',
    'Utilities',
    'Logger',
    'Session',
    'MailApp',
    'XmlService',
    'Browser',
    'console',
  ].map((n) => [n, 'readonly']),
);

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
    files: ['apps-script/**/*.gs'],
    languageOptions: { sourceType: 'script', ecmaVersion: 2022, globals: { ...appsScript, ...gsNames } },
    rules: {
      // Top-level functions are entry points (menu items, triggers, the editor's Run): not "unused".
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
      // Each name is also listed as a global above, for the other files.
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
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
    files: ['tests/*.browser.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['scripts/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } },
  },
];
