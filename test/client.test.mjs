import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import fs from 'node:fs';
import vm from 'node:vm';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('vérifications statiques (script inline, CSP, service worker, manifeste)', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/check.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('LS.removeItem supprime bien la clé dans localStorage (thème Auto persistant)', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const match = html.match(/const _MEM_LS=new Map\(\);[\s\S]*?const LS=\{[\s\S]*?\};/);
  assert.ok(match, 'Bloc LS introuvable dans index.html');

  const backing = new Map([['aov_theme', 'light']]);
  const storage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(k, String(v)); },
    removeItem: (k) => { backing.delete(k); },
  };
  const ctx = vm.createContext({ window: { localStorage: storage }, Map, Object });
  vm.runInContext(`${match[0]}\nLS.removeItem('aov_theme');`, ctx);
  assert.equal(backing.has('aov_theme'), false);
});

test('sécurité client et ergonomie mobile : échappement Ludo, safeMediaSrc pairs et zoom accessible', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ludoHtml = fs.readFileSync(path.join(root, 'ludo.html'), 'utf8');
  const ludoJs = fs.readFileSync(path.join(root, 'public/ludo/main.js'), 'utf8');

  assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(html));
  assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(ludoHtml));
  assert.ok(html.includes('safeMediaSrc(b.proofImg'));
  assert.ok(html.includes('safeMediaSrc(sb.img'));
  assert.ok(ludoJs.includes('function escHtml('));
  assert.ok(ludoJs.includes('escHtml(p.name)'));
  assert.ok(ludoHtml.includes('id="players-bar"'));
  assert.ok(html.includes('function runAutoNotifTest('));
});
