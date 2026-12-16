// scripts/stamp.mjs: the site GitHub Pages publishes (.github/workflows/pages.yml).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

test('stamp: only the app is published, with its version in the cache name, every module kept offline, and VERSION set', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/stamp.mjs'), '123', out]);
  const sw = fs.readFileSync(path.join(out, 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE = 'libreria-123';/);
  for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js')))
    assert.ok(sw.includes(`'js/${f}'`), `js/${f} kept offline`);
  assert.match(fs.readFileSync(path.join(out, 'js/version.js'), 'utf8'), /export const VERSION = 123;/);
  for (const f of ['index.html', 'manifest.json', 'css/style.css', 'icons/icon-192.png', 'data/demo/books.json'])
    assert.ok(fs.existsSync(path.join(out, f)), f);
  for (const f of ['js/package.json', 'apps-script', 'tests', 'README.md', 'FEATURES.md', 'scripts', 'package.json'])
    assert.ok(!fs.existsSync(path.join(out, f)), `${f} not published`);
  // The repository keeps its own values.
  assert.match(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), /const CACHE = 'libreria-dev';/);
  assert.match(fs.readFileSync(path.join(ROOT, 'js/version.js'), 'utf8'), /export const VERSION = 0;/);
  fs.rmSync(out, { recursive: true, force: true });
});

test('the script says its version in every answer, never in an error', () => {
  const src = fs.readFileSync(path.join(ROOT, 'apps-script/api.gs'), 'utf8');
  assert.match(src, /^const SCRIPT_VERSION = 0;$/m, 'deploy.yml finds the line to stamp');
});
