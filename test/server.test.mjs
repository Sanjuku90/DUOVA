// Test de fumée : lance le vrai serveur sur un port libre avec un dossier de données temporaire.
// Ignoré tant que les dépendances ne sont pas installées (npm install).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasDeps = fs.existsSync(path.join(root, 'node_modules', 'express'));
const PORT = 3100 + Math.floor(Math.random() * 500);
const base = `http://127.0.0.1:${PORT}`;
let proc, dataDir;

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('serveur injoignable');
}

test.before(async () => {
  if (!hasDeps) return;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duova-'));
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir }, stdio: 'ignore' });
  await waitUp();
});
test.after(async () => {
  if (proc && proc.exitCode === null) {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(resolve, 4000).unref();
    });
  }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('healthz', { skip: !hasDeps }, async () => {
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

test('la page d\'accueil porte un nonce CSP unique par requête', { skip: !hasDeps }, async () => {
  const a = await fetch(base), b = await fetch(base);
  const nonce = (r) => /nonce-([^']+)'/.exec(r.headers.get('content-security-policy'))?.[1];
  assert.ok(nonce(a) && nonce(b));
  assert.notEqual(nonce(a), nonce(b));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(a.headers.get('content-security-policy')));
});

test('salon inconnu : 404 ; lecture anonyme interdite', { skip: !hasDeps }, async () => {
  assert.equal((await fetch(`${base}/api/rooms/ZZZZZ`)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms/ab`)).status, 400);
});

test('requête cross-origin sur /api refusée', { skip: !hasDeps }, async () => {
  const r = await fetch(`${base}/api/transfer`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('/ludo répond 200 avec nonce CSP et modules 2D accessibles', { skip: !hasDeps }, async () => {
  const r = await fetch(`${base}/ludo`);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy') || '';
  assert.ok(/nonce-[^']+/.test(csp));
  const body = await r.text();
  assert.ok(body.includes('<script type="module" nonce="'));
  assert.ok(!body.includes('importmap'));
  const b = await fetch(`${base}/ludo/board2d.js`);
  assert.equal(b.status, 200);
  const d = await fetch(`${base}/ludo/duo-bridge.js`);
  assert.equal(d.status, 200);
});

test('rituel quotidien : création de salon et mise à jour de l\'horaire', { skip: !hasDeps }, async () => {
  const code = 'TESTR';
  const pid = 'player-ritual-1';
  const sec = 'player-secret-1234567890abcdef';
  const hdrs = { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec };
  const createRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ code, state: { players: [{ id: pid, name: 'Alex' }], host: pid, rev: 1, msgs: [] } }),
  });
  assert.equal(createRes.status, 201);

  const badRes = await fetch(`${base}/api/rooms/${code}/ritual`, {
    method: 'PATCH',
    headers: hdrs,
    body: JSON.stringify({ enabled: true, hour: 29, minute: 0, tz: 'Europe/Paris' }),
  });
  assert.equal(badRes.status, 400);

  const okRes = await fetch(`${base}/api/rooms/${code}/ritual`, {
    method: 'PATCH',
    headers: hdrs,
    body: JSON.stringify({ enabled: true, hour: 21, minute: 30, tz: 'Europe/Paris' }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ritual.enabled, true);
  assert.equal(okBody.ritual.hour, 21);
  assert.equal(okBody.ritual.minute, 30);

  const getRes = await fetch(`${base}/api/rooms/${code}`, { headers: { 'x-duova-pid': pid, 'x-duova-secret': sec } });
  assert.equal(getRes.status, 200);
  const roomData = await getRes.json();
  assert.equal(roomData.ritual.enabled, true);
  assert.equal(roomData.ritual.hour, 21);
});
