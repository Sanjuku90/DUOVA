import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const start = html.indexOf('const THEMES=');
const end = html.indexOf('const WISH_CATS');
assert.ok(start > 0 && end > start, 'banques de contenu introuvables dans index.html');
const ctx = {};
vm.runInNewContext(`${html.slice(start, end)};this.THEMES=THEMES;this.GAGES=GAGES;this.QUIZ_BANK=QUIZ_BANK;`, ctx);
const { THEMES, GAGES, QUIZ_BANK } = ctx;

test('5 ambiances avec actions, vérités et « Tu préfères »', () => {
  assert.deepEqual(Object.keys(THEMES).sort(), ['couple', 'drole', 'hot', 'soft', 'soiree']);
  for (const [k, t] of Object.entries(THEMES)) {
    assert.ok(t.label && t.desc, `${k} : label/desc manquants`);
    for (const cat of ['action', 'verite', 'prefer']) {
      assert.ok(Array.isArray(t[cat]) && t[cat].length >= 6, `${k}.${cat} : trop peu de cartes`);
    }
  }
});

test('cartes bien formées et sans doublon dans une ambiance', () => {
  for (const [k, t] of Object.entries(THEMES)) {
    for (const cat of ['action', 'verite']) {
      const seen = new Set();
      for (const c of t[cat]) {
        assert.equal(typeof c, 'string', `${k}.${cat} : carte non textuelle`);
        assert.ok(c.trim().length > 5, `${k}.${cat} : carte vide`);
        assert.ok(!seen.has(c), `${k}.${cat} : doublon « ${c} »`);
        seen.add(c);
      }
    }
    const qs = new Set();
    for (const c of t.prefer) {
      assert.ok(c.q && c.a && c.b, `${k}.prefer : q/a/b requis`);
      assert.ok(!qs.has(c.q), `${k}.prefer : doublon « ${c.q} »`);
      qs.add(c.q);
    }
  }
});

test('clés de suivi « déjà vu » uniques sur toute l\'app (g.seen est partagé entre ambiances)', () => {
  const keys = [];
  for (const t of Object.values(THEMES)) keys.push(...t.action, ...t.verite, ...t.prefer.map((c) => c.q));
  keys.push(...QUIZ_BANK);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepEqual([...new Set(dup)], [], 'clés en double : une carte masque les autres');
});

test('gages et quiz non vides, sans doublon', () => {
  assert.ok(GAGES.length >= 5);
  assert.equal(new Set(GAGES).size, GAGES.length);
  assert.ok(QUIZ_BANK.length >= 20);
  assert.equal(new Set(QUIZ_BANK).size, QUIZ_BANK.length);
});
