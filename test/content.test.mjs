import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cardsCode = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'cards.js'), 'utf8');
const ctx = {};
vm.runInNewContext(
  `${cardsCode};this.RELATIONS=RELATIONS;this.ALL_RELS=ALL_RELS;this.AMBIANCES=AMBIANCES;this.ENTITY_TYPES=ENTITY_TYPES;this.SEASON_THEMES=SEASON_THEMES;this.CARD_POOL=CARD_POOL;this.QUIZ_KNOW_ME=QUIZ_KNOW_ME;this.MIRROR_AXES=MIRROR_AXES;this.BLACK_CARDS=BLACK_CARDS;this.IRL_QUESTS=IRL_QUESTS;this.GAGES=GAGES;`,
  ctx
);
const { RELATIONS, ALL_RELS, AMBIANCES, ENTITY_TYPES, SEASON_THEMES, CARD_POOL, QUIZ_KNOW_ME, MIRROR_AXES, BLACK_CARDS, IRL_QUESTS, GAGES } = JSON.parse(JSON.stringify(ctx));

test('6 types de relations et 4 ambiances configurés', () => {
  assert.deepEqual(Object.keys(RELATIONS).sort(), ['colocs', 'couple', 'decouverte', 'distance', 'famille', 'potes']);
  assert.deepEqual(ALL_RELS.slice().sort(), ['colocs', 'couple', 'decouverte', 'distance', 'famille', 'potes']);
  for (const [k, r] of Object.entries(RELATIONS)) {
    assert.ok(r.label && r.desc && r.emoji && r.otherWord && r.piggyLabel && r.datesLabel && r.accent, `${k} incomplet`);
    assert.equal(r.levels.length, 4, `${k} doit avoir 4 niveaux`);
  }
  assert.deepEqual(Object.keys(AMBIANCES).sort(), ['fou', 'leger', 'piquant', 'profond']);
  assert.deepEqual(Object.keys(ENTITY_TYPES).sort(), ['flamme', 'monstre', 'plante']);
  assert.ok(Array.isArray(SEASON_THEMES) && SEASON_THEMES.length >= 3);
});

test('pool de cartes unifié bien formé, IDs uniques, Piquant réservé au couple', () => {
  const ids = new Set();
  for (const c of CARD_POOL) {
    assert.ok(c.id && !ids.has(c.id), `ID en double ou manquant : ${c.id}`);
    ids.add(c.id);
    assert.ok(['action', 'verite', 'prefer'].includes(c.type), `type invalide : ${c.type}`);
    assert.ok(Array.isArray(c.rel) && c.rel.length > 0, `rel manquant sur ${c.id}`);
    assert.ok(AMBIANCES[c.niveau], `ambiance invalide sur ${c.id}`);
    assert.ok(Array.isArray(c.tags), `tags manquants sur ${c.id}`);
    if (c.niveau === 'piquant') {
      assert.deepEqual(c.rel, ['couple'], `Piquant doit être réservé au couple (${c.id})`);
    }
    const txt = c.type === 'prefer' ? `${c.q} ${c.a} ${c.b}` : c.text;
    assert.ok(txt && txt.trim().length > 5, `texte vide sur ${c.id}`);
    assert.ok(!/ton partenaire|ta partenaire/i.test(txt), `utiliser {autre} au lieu de partenaire (${c.id})`);
  }
});

test('couverture par relation et filtrage confort & limites', () => {
  for (const rel of ALL_RELS) {
    for (const niv of ['leger', 'profond', 'fou']) {
      const n = CARD_POOL.filter((c) => c.rel.includes(rel) && c.niveau === niv).length;
      assert.ok(n >= 4, `Trop peu de cartes pour ${rel} / ${niv} (${n})`);
    }
    const safeCards = CARD_POOL.filter(
      (c) => c.rel.includes(rel) && c.niveau !== 'piquant' && !c.tags.includes('photo') && !c.tags.includes('vocal') && !c.tags.includes('perso')
    );
    assert.ok(safeCards.length >= 5, `Trop peu de cartes avec toutes limites actives pour ${rel}`);
  }
});

test('Qui me connaît, Le Miroir, Carte Noire, Quêtes IRL et Gages valides', () => {
  assert.ok(QUIZ_KNOW_ME.length >= 8);
  assert.equal(new Set(QUIZ_KNOW_ME.map((q) => q.id)).size, QUIZ_KNOW_ME.length);
  for (const q of QUIZ_KNOW_ME) {
    assert.ok(q.q && Array.isArray(q.opts) && q.opts.length === 3);
  }
  assert.ok(MIRROR_AXES.length >= 4);
  assert.equal(new Set(MIRROR_AXES.map((a) => a.id)).size, MIRROR_AXES.length);
  assert.ok(BLACK_CARDS.length >= 4);
  assert.equal(new Set(BLACK_CARDS.map((b) => b.id)).size, BLACK_CARDS.length);
  assert.ok(IRL_QUESTS.some((q) => !q.tags.includes('photo')), 'Une quête IRL sans photo requise pour les limites');
  assert.ok(GAGES.length >= 5);
  assert.equal(new Set(GAGES).size, GAGES.length);
});
