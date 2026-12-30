// Vérifications statiques sans dépendance : node scripts/check.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const errors = [];
const fail = (msg) => errors.push(msg);

// 1. index.html : un seul <script> nu (le serveur y injecte le nonce CSP) et syntaxe valide
const html = read('index.html');
const bare = html.split('<script>').length - 1;
if (bare !== 1) fail(`index.html doit contenir exactement un "<script>" nu (trouvé : ${bare}), requis pour le nonce CSP.`);
const scripts = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)];
for (const [i, m] of scripts.entries()) {
  if (m[1] && /\bsrc=/.test(m[1])) continue;
  if (m[1] && /type=["']application\/ld\+json["']/i.test(m[1])) {
    try { JSON.parse(m[2]); }
    catch (e) { fail(`JSON-LD invalide dans index.html (script ${i}) : ${e.message}`); }
    continue;
  }
  try { new vm.Script(m[2], { filename: `index.html<script#${i}>` }); }
  catch (e) { fail(`Erreur de syntaxe dans index.html (script ${i}) : ${e.message}`); }
}
if (/\son(click|change|input|submit|load)=/i.test(html)) {
  fail('Attribut inline on*= détecté : interdit par la CSP (script-src sans unsafe-inline).');
}

// 2. Cartes, télémétrie, console, serveur et modules serveur
const jsTargets = ['server.js', 'public/cards.js', 'public/duova-crypto.js', 'public/duova-features.js', 'public/duova-firebase.js', 'public/duova-qr.js', 'public/duova-telemetry.js', 'public/duova-native.js', 'public/duova-export.js', 'public/apk-dl/download.js', 'console/admin.js'];
const serverDir = path.join(root, 'server');
if (fs.existsSync(serverDir)) {
  for (const name of fs.readdirSync(serverDir)) {
    if (name.endsWith('.mjs') || name.endsWith('.js')) jsTargets.push(path.join('server', name));
  }
}
const modulesDir = path.join(root, 'public', 'modules');
if (fs.existsSync(modulesDir)) {
  for (const name of fs.readdirSync(modulesDir)) {
    if (name.endsWith('.mjs') || name.endsWith('.js')) jsTargets.push(path.join('public', 'modules', name));
  }
}
for (const rel of jsTargets) {
  const res = spawnSync(process.execPath, ['--check', path.join(root, rel)], { encoding: 'utf8' });
  if (res.status !== 0) fail(`${rel} : ${(res.stderr || res.stdout || 'erreur de syntaxe').trim()}`);
}

// 3. Service worker et manifeste
try { new vm.Script(read('public/sw.js'), { filename: 'sw.js' }); } catch (e) { fail(`sw.js : ${e.message}`); }
let manifest = {};
try { manifest = JSON.parse(read('public/manifest.webmanifest')); } catch (e) { fail(`manifest : ${e.message}`); }
for (const icon of manifest.icons || []) {
  if (!fs.existsSync(path.join(root, 'public', icon.src))) fail(`Icône du manifeste introuvable : ${icon.src}`);
}
const shell = read('public/sw.js').match(/SHELL_ASSETS\s*=\s*\[([\s\S]*?)\]/);
for (const [, p] of (shell?.[1] || '').matchAll(/'([^']+)'/g)) {
  if (p !== '/' && !fs.existsSync(path.join(root, 'public', p))) fail(`Ressource du service worker introuvable : ${p}`);
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log('✓ index.html, serveur, modules, sw.js et manifeste OK');

