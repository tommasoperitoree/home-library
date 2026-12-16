#!/usr/bin/env node
// Builds the site GitHub Pages serves, stamped with its version:
//
//   node scripts/stamp.mjs <version> [outDir=_site]
//
// Copies only the app's own files (the page, its scripts, styles, icons and
// the demo library) into outDir, then writes the version into:
//   sw.js         the cache name ('libreria-<version>') and the list of files
//                 kept for offline use (every file under js/ and css/, so a
//                 new module can't be forgotten);
//   js/version.js VERSION, which the app compares with the script's (api.js).
// The repository's own copies keep 'libreria-dev' and VERSION = 0: what the
// tests and a local server use. The workflow (.github/workflows/pages.yml)
// passes the number of commits on main, which only grows.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2];
const out = resolve(ROOT, process.argv[3] || '_site');
if (!/^\d+$/.test(version || '')) {
  console.error('usage: node scripts/stamp.mjs <version number> [outDir]');
  process.exit(1);
}

// What the site serves. Everything else in the repository (the script,
// tests, docs) is not published.
const SITE = ['index.html', 'manifest.json', 'sw.js', 'css', 'js', 'icons', 'data/demo'];

// outDir is emptied first: never the repository itself or a folder above it.
if (!relative(out, ROOT).startsWith('..')) {
  console.error('outDir must not be the repository or contain it: ' + out);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
for (const p of SITE) {
  const from = join(ROOT, p);
  if (!existsSync(from)) throw new Error('missing: ' + p);
  mkdirSync(dirname(join(out, p)), { recursive: true });
  cpSync(from, join(out, p), { recursive: true });
}

// Only for Node (the tests): not part of the site.
rmSync(join(out, 'js/package.json'), { force: true });

const files = (dir) =>
  readdirSync(join(out, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]))
    .map((f) => relative(out, join(out, f)).split('\\').join('/'))
    .sort();
const shell = [
  './',
  'index.html',
  'manifest.json',
  ...files('css'),
  ...files('js'),
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
];

const swPath = join(out, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
const cacheLine = /const CACHE = 'libreria-dev';/;
const shellBlock = /const SHELL = \[[\s\S]*?\];/;
if (!cacheLine.test(sw) || !shellBlock.test(sw)) throw new Error("sw.js: CACHE 'libreria-dev' or SHELL not found");
sw = sw
  .replace(cacheLine, `const CACHE = 'libreria-${version}';`)
  .replace(shellBlock, `const SHELL = ${JSON.stringify(shell, null, 2).replace(/"/g, "'")};`);
writeFileSync(swPath, sw);

const verPath = join(out, 'js/version.js');
const ver = readFileSync(verPath, 'utf8');
if (!/export const VERSION = 0;/.test(ver)) throw new Error('js/version.js: VERSION = 0 not found');
writeFileSync(verPath, ver.replace(/export const VERSION = 0;/, `export const VERSION = ${version};`));

console.log(`site in ${relative(ROOT, out)}, version ${version}, ${shell.length} files kept offline`);
