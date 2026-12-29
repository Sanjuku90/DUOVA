// Test de fumée : lance le vrai serveur sur un port libre avec un dossier de données temporaire.
// Ignoré tant que les dépendances ne sont pas installées (npm install).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PATH: '/_duova-test-console' }, stdio: 'ignore' });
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

test('la page d\'accueil porte un nonce CSP unique par requête et un identifiant de build', { skip: !hasDeps }, async () => {
  const a = await fetch(base), b = await fetch(base);
  const nonce = (r) => /nonce-([^']+)'/.exec(r.headers.get('content-security-policy'))?.[1];
  assert.ok(nonce(a) && nonce(b));
  assert.notEqual(nonce(a), nonce(b));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(a.headers.get('content-security-policy')));
  const verRes = await fetch(`${base}/api/version`);
  assert.equal(verRes.status, 200);
  const ver = await verRes.json();
  assert.match(ver.build, /^[a-f0-9]{12}$/);
  const html = await a.text();
  assert.ok(html.includes(`<meta name="duova-build" content="${ver.build}">`));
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

test('/pool répond 200 avec nonce CSP et modules physiques 2D accessibles', { skip: !hasDeps }, async () => {
  const r = await fetch(`${base}/pool`);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy') || '';
  assert.ok(/nonce-[^']+/.test(csp));
  const body = await r.text();
  assert.ok(body.includes('<script type="module" nonce="'));
  assert.ok(!body.includes('importmap'));
  for (const mod of ['/pool/physics.js', '/pool/rules.js', '/pool/board2d.js', '/pool/duo-bridge.js']) {
    const mRes = await fetch(`${base}${mod}`);
    assert.equal(mRes.status, 200, `${mod} devrait répondre 200`);
  }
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

test('console privée & Crashlytics : chemins /admin masqués, ingestion télémétrie, modèle de téléphone et auth', { skip: !hasDeps }, async () => {
  const adminPath = '/_duova-test-console';
  const adminApi = `/api${adminPath}`;

  // Les routes évidentes /admin et /api/admin/* ne doivent pas exposer la console
  assert.equal((await fetch(`${base}/api/admin/overview`)).status, 404);
  const publicAdminPage = await fetch(`${base}/admin`).then((r) => r.text());
  assert.ok(!publicAdminPage.includes('duova-console'));
  const leakedJs = await fetch(`${base}/admin.js`).then((r) => r.text());
  assert.ok(!leakedJs.includes('DUOVA Console'));

  const pageRes = await fetch(`${base}${adminPath}`);
  assert.equal(pageRes.status, 200);
  const csp = pageRes.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("script-src 'self'"));
  assert.equal(pageRes.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  const pageHtml = await pageRes.text();
  assert.ok(pageHtml.includes(`data-api-base="${adminApi}"`));

  const assetRes = await fetch(`${base}${adminPath}/admin.js`);
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');

  assert.equal((await fetch(`${base}${adminApi}/overview`)).status, 401);
  assert.equal((await fetch(`${base}${adminApi}/issues`)).status, 401);
  assert.equal((await fetch(`${base}${adminApi}/events`)).status, 401);
  assert.equal((await fetch(`${base}${adminApi}/devices`)).status, 401);

  const stRes = await fetch(`${base}${adminApi}/status`);
  assert.equal(stRes.status, 200);
  const stData = await stRes.json();
  assert.equal(stData.configured, false);

  const telRes = await fetch(`${base}/api/telemetry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'sess-s23-1',
      pid: 'player-tel-1',
      device: {
        model: 'SM-S918B',
        brand: 'Samsung',
        os: 'Android 14',
        browser: 'Chrome 124',
        displayMode: 'pwa',
        screen: '1440x3088 @3x',
        viewport: '412x915',
        cores: 8,
        memory: 8,
        battery: '82%',
        perms: { notif: 'granted', mic: 'granted', cam: 'prompt' },
        network: '4g',
        online: true,
      },
      app: { view: 'chat', design: 'glass', theme: 'dark', roomCode: 'TESTR' },
      items: [
        { kind: 'event', ts: Date.now() - 1000, category: 'room', name: 'room_join', severity: 'info', meta: { ok: true } },
        { kind: 'vitals', ts: Date.now() - 500, ttfbMs: 95, fcpMs: 420, lcpMs: 890, cls: 0.02, loadMs: 1150, longTasks: 0 },
        { kind: 'perf', ts: Date.now() - 200, path: '/api/rooms/TESTR', method: 'GET', status: 200, durationMs: 48 },
        {
          kind: 'crash',
          ts: Date.now(),
          crashKind: 'error',
          severity: 'fatal',
          title: 'TypeError',
          message: 'Cannot read properties of undefined (reading id)',
          source: 'index.html:1420:12',
          stack: 'TypeError: Cannot read properties of undefined\n    at renderChat (index.html:1420:12)',
          breadcrumbs: [{ ts: Date.now() - 500, type: 'ui', label: 'tap:open' }],
        },
      ],
    }),
  });
  assert.equal(telRes.status, 202);
  const telBody = await telRes.json();
  assert.equal(telBody.accepted, 4);

  const shortClaim = await fetch(`${base}${adminApi}/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: '123456' }),
  });
  assert.equal(shortClaim.status, 400);

  const claimRes = await fetch(`${base}${adminApi}/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'secret-admin-2026' }),
  });
  assert.equal(claimRes.status, 201);
  const claimBody = await claimRes.json();
  assert.ok(claimBody.token);

  const loginRes = await fetch(`${base}${adminApi}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'secret-admin-2026' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();
  const hdrs = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  const ov = await fetch(`${base}${adminApi}/overview`, { headers: hdrs }).then((r) => r.json());
  assert.equal(ov.kpis.openIssues, 1);
  assert.ok(ov.topModels.some((m) => m.model === 'SM-S918B' && m.crashes === 1));
  assert.ok(ov.profiler.totalRequests >= 1);

  const issuesBody = await fetch(`${base}${adminApi}/issues?model=SM-S918B`, { headers: hdrs }).then((r) => r.json());
  assert.equal(issuesBody.issues.length, 1);
  const issueId = issuesBody.issues[0].id;
  assert.equal(issuesBody.issues[0].samples[0].device.model, 'SM-S918B');
  assert.equal(issuesBody.issues[0].samples[0].breadcrumbs[0].label, 'tap:open');

  // Sauvegarde d'une note développeur + résolution, puis test de régression
  const patchRes = await fetch(`${base}${adminApi}/issues/${issueId}`, {
    method: 'PATCH',
    headers: hdrs,
    body: JSON.stringify({ status: 'resolved', note: 'Correctif prévu v2' }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.issue.status, 'resolved');
  assert.equal(patched.issue.note, 'Correctif prévu v2');

  // Récurrence -> doit marquer l'incident comme régression
  await fetch(`${base}/api/telemetry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'sess-s23-2',
      pid: 'player-tel-2',
      device: { model: 'SM-S918B', os: 'Android 14', browser: 'Chrome 124', displayMode: 'pwa' },
      items: [{
        kind: 'crash',
        ts: Date.now(),
        crashKind: 'error',
        severity: 'fatal',
        title: 'TypeError',
        message: 'Cannot read properties of undefined (reading id)',
        source: 'index.html:1420:12',
        stack: 'TypeError: Cannot read properties of undefined\n    at renderChat (index.html:1420:12)',
      }],
    }),
  });
  const regressedIssue = await fetch(`${base}${adminApi}/issues/${issueId}`, { headers: hdrs }).then((r) => r.json());
  assert.equal(regressedIssue.issue.status, 'open');
  assert.equal(regressedIssue.issue.regressed, true);

  // Analytique & Perf
  const anBody = await fetch(`${base}${adminApi}/analytics`, { headers: hdrs }).then((r) => r.json());
  assert.equal(anBody.vitalsSummary.samplesCount, 1);
  assert.equal(anBody.vitalsSummary.lcp.p75, 890);
  assert.ok(anBody.clientApiStats.some((r) => r.route.includes('/api/rooms/TESTR')));

  // Sessions & Timeline
  const sessList = await fetch(`${base}${adminApi}/sessions`, { headers: hdrs }).then((r) => r.json());
  assert.ok(sessList.sessions.some((s) => s.sessionId === 'sess-s23-1'));
  const sessDetail = await fetch(`${base}${adminApi}/sessions/sess-s23-1`, { headers: hdrs }).then((r) => r.json());
  assert.ok(sessDetail.session.timeline.length >= 2);
  assert.equal(sessDetail.session.vitals.lcpMs, 890);

  // Appareils & Permissions
  const devsBody = await fetch(`${base}${adminApi}/devices`, { headers: hdrs }).then((r) => r.json());
  assert.ok(devsBody.devices.some((d) => d.model === 'SM-S918B' && d.perms?.notif === 'granted'));

  const evBody = await fetch(`${base}${adminApi}/events?model=SM-S918B`, { headers: hdrs }).then((r) => r.json());
  assert.ok(evBody.events.length >= 2);

  // Salons, stockage & maintenance
  const roomsAdm = await fetch(`${base}${adminApi}/rooms`, { headers: hdrs }).then((r) => r.json());
  assert.ok(roomsAdm.rooms.some((r) => r.code === 'TESTR'));
  assert.ok(Array.isArray(roomsAdm.storage?.files));

  const maintRes = await fetch(`${base}${adminApi}/maintenance/purge-rooms`, { method: 'POST', headers: hdrs, body: '{}' });
  assert.equal(maintRes.status, 200);
  const kickRes = await fetch(`${base}${adminApi}/rooms/TESTR/kick-sse`, { method: 'POST', headers: hdrs, body: '{}' });
  assert.equal(kickRes.status, 200);
  const delRoomRes = await fetch(`${base}${adminApi}/rooms/TESTR`, { method: 'DELETE', headers: hdrs });
  assert.equal(delRoomRes.status, 200);

  // Rotation du mot de passe administrateur
  const pwRes = await fetch(`${base}${adminApi}/password`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ currentPasscode: 'secret-admin-2026', newPasscode: 'nouveau-secret-2026' }),
  });
  assert.equal(pwRes.status, 200);
  const reloginRes = await fetch(`${base}${adminApi}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'nouveau-secret-2026' }),
  });
  assert.equal(reloginRes.status, 200);

  // Vérifie le rejet des clés Object.prototype sur la consultation d'incidents
  assert.equal((await fetch(`${base}${adminApi}/issues/__proto__`, { headers: hdrs })).status, 404);
  assert.equal((await fetch(`${base}${adminApi}/issues/constructor`, { headers: hdrs })).status, 404);

  // Vérifie le blocage IP après 3 mauvais mots de passe
  assert.equal((await fetch(`${base}${adminApi}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: 'bad1' }) })).status, 403);
  assert.equal((await fetch(`${base}${adminApi}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: 'bad2' }) })).status, 403);
  assert.equal((await fetch(`${base}${adminApi}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: 'bad3' }) })).status, 429);
});

test('envoi de message PUT : réponse légère, conflit 409 et persistance', { skip: !hasDeps }, async () => {
  const code = 'FAST1';
  const pid = 'player-fast-1';
  const sec = 'player-fast-secret-1234567890';
  const hdrs = { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec };
  const createRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ code, state: { players: [{ id: pid, name: 'Camille' }], host: pid, rev: 1, msgs: [] } }),
  });
  assert.equal(createRes.status, 201);

  const nextState = {
    players: [{ id: pid, name: 'Camille' }],
    host: pid,
    rev: 2,
    msgs: [{ id: 'm1', k: 'm', by: pid, t: 'Coucou rapide', ts: Date.now() }],
  };
  const putRes = await fetch(`${base}/api/rooms/${code}`, {
    method: 'PUT',
    headers: hdrs,
    body: JSON.stringify({ rev: 1, state: nextState }),
  });
  assert.equal(putRes.status, 200);
  const putBody = await putRes.json();
  assert.equal(putBody.ok, true);
  assert.equal(putBody.rev, 2);
  assert.equal(putBody.state, undefined);
  assert.ok(putBody.expiration);

  const conflictRes = await fetch(`${base}/api/rooms/${code}`, {
    method: 'PUT',
    headers: hdrs,
    body: JSON.stringify({ rev: 1, state: { ...nextState, rev: 2 } }),
  });
  assert.equal(conflictRes.status, 409);

  const getRes = await fetch(`${base}/api/rooms/${code}`, { headers: hdrs });
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  assert.equal(getBody.state.rev, 2);
  assert.equal(getBody.state.msgs[0].t, 'Coucou rapide');
});

test('FCM Android : enregistrement, validation token, autorisation et suppression', { skip: !hasDeps }, async () => {
  const code = 'FCM01';
  const pid = 'player-fcm-1';
  const sec = 'player-fcm-secret-1234567890';
  const hdrs = { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec };

  const keyRes = await fetch(`${base}/api/push/key`);
  assert.equal(keyRes.status, 200);
  const keyBody = await keyRes.json();
  assert.equal(keyBody.fcmConfigured, false);

  const createRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ code, state: { players: [{ id: pid, name: 'Noah' }], host: pid, rev: 1, msgs: [] } }),
  });
  assert.equal(createRes.status, 201);

  // Sans auth -> 403
  const unauthRes = await fetch(`${base}/api/rooms/${code}/fcm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pid, token: 'fcm_valid_token_example_1234567890', discreet: false }),
  });
  assert.equal(unauthRes.status, 403);

  // Token invalide -> 400
  const badTokRes = await fetch(`${base}/api/rooms/${code}/fcm`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ pid, token: 'short', discreet: false }),
  });
  assert.equal(badTokRes.status, 400);

  // Token valide -> 200
  const tok = 'dF9xK2L8:APA91bExampleTokenForDuovaNativeAndroidApp12345';
  const okRes = await fetch(`${base}/api/rooms/${code}/fcm`, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify({ pid, token: tok, discreet: true }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);

  // Suppression -> 200
  const delRes = await fetch(`${base}/api/rooms/${code}/fcm`, {
    method: 'DELETE',
    headers: hdrs,
    body: JSON.stringify({ pid, token: tok }),
  });
  assert.equal(delRes.status, 200);
});

test('salons de groupe : capacité max 10 personnes, preview dynamique, refus au 11e membre et duo limité à 2', { skip: !hasDeps }, async () => {
  const joinToken = 'shared-group-join-token-abcdef123456';
  const code = 'GRP10';
  const creatorId = 'grp-p1';
  const creatorSec = 'grp-secret-1-abcdef1234567890';
  const creatorHdrs = {
    'content-type': 'application/json',
    'x-duova-pid': creatorId,
    'x-duova-secret': creatorSec,
    'x-duova-join': joinToken,
  };

  const createRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: creatorHdrs,
    body: JSON.stringify({
      code,
      state: {
        players: [{ id: creatorId, name: 'Membre1' }],
        maxPlayers: 10,
        host: creatorId,
        rev: 1,
        msgs: [],
      },
    }),
  });
  assert.equal(createRes.status, 201);

  let players = [{ id: creatorId, name: 'Membre1' }];
  let rev = 1;

  for (let i = 2; i <= 10; i++) {
    const pid = `grp-p${i}`;
    const sec = `grp-secret-${i}-abcdef1234567890`;
    const pvRes = await fetch(`${base}/api/rooms/${code}/preview`, {
      headers: { 'x-duova-pid': pid, 'x-duova-secret': sec, 'x-duova-join': joinToken },
    });
    assert.equal(pvRes.status, 200);
    const pv = await pvRes.json();
    assert.equal(pv.status, 'open');
    assert.equal(pv.isGroup, true);
    assert.equal(pv.maxPlayers, 10);
    assert.equal(pv.memberCount, i - 1);

    const nextPlayers = [...players, { id: pid, name: `Membre${i}` }];
    const putRes = await fetch(`${base}/api/rooms/${code}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-duova-pid': pid,
        'x-duova-secret': sec,
        'x-duova-join': joinToken,
      },
      body: JSON.stringify({
        rev,
        state: { players: nextPlayers, maxPlayers: 10, host: creatorId, rev: rev + 1, msgs: [] },
      }),
    });
    assert.equal(putRes.status, 200, `le membre ${i} devrait pouvoir rejoindre le groupe`);
    players = nextPlayers;
    rev += 1;
  }

  // Le 11e membre est refusé (preview 409 full, PUT 403)
  const p11 = 'grp-p11';
  const sec11 = 'grp-secret-11-abcdef1234567890';
  const pv11 = await fetch(`${base}/api/rooms/${code}/preview`, {
    headers: { 'x-duova-pid': p11, 'x-duova-secret': sec11, 'x-duova-join': joinToken },
  });
  assert.equal(pv11.status, 409);
  const pv11Body = await pv11.json();
  assert.equal(pv11Body.status, 'full');
  assert.equal(pv11Body.maxPlayers, 10);
  assert.equal(pv11Body.memberCount, 10);

  const get11 = await fetch(`${base}/api/rooms/${code}`, {
    headers: { 'x-duova-pid': p11, 'x-duova-secret': sec11, 'x-duova-join': joinToken },
  });
  assert.equal(get11.status, 403);

  const put11 = await fetch(`${base}/api/rooms/${code}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-duova-pid': p11,
      'x-duova-secret': sec11,
      'x-duova-join': joinToken,
    },
    body: JSON.stringify({
      rev,
      state: { players: [...players, { id: p11, name: 'Membre11' }], maxPlayers: 10, host: creatorId, rev: rev + 1, msgs: [] },
    }),
  });
  assert.equal(put11.status, 400);

  // Un duo classique (maxPlayers: 2) reste bloqué à 2 membres
  const duoCode = 'DUO02';
  const d1 = 'duo-p1';
  const d1Sec = 'duo-secret-1-abcdef1234567890';
  const dJoin = 'duo-join-token-abcdef12345678';
  assert.equal((await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': d1, 'x-duova-secret': d1Sec, 'x-duova-join': dJoin },
    body: JSON.stringify({ code: duoCode, state: { players: [{ id: d1, name: 'D1' }], maxPlayers: 2, host: d1, rev: 1, msgs: [] } }),
  })).status, 201);

  assert.equal((await fetch(`${base}/api/rooms/${duoCode}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'duo-p2', 'x-duova-secret': 'duo-secret-2-abcdef1234567890', 'x-duova-join': dJoin },
    body: JSON.stringify({ rev: 1, state: { players: [{ id: d1, name: 'D1' }, { id: 'duo-p2', name: 'D2' }], maxPlayers: 2, host: d1, rev: 2, msgs: [] } }),
  })).status, 200);

  const pvDuo3 = await fetch(`${base}/api/rooms/${duoCode}/preview`, {
    headers: { 'x-duova-pid': 'duo-p3', 'x-duova-secret': 'duo-secret-3-abcdef1234567890', 'x-duova-join': dJoin },
  });
  assert.equal(pvDuo3.status, 409);

  // Salon chiffré E2EE en groupe : préserve maxPlayers=10 et accepte un 3e membre
  const encCode = 'E2EGR';
  const eJoin = 'e2e-join-token-abcdef12345678';
  assert.equal((await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'ep1', 'x-duova-secret': 'esec1-abcdef123456789012345', 'x-duova-join': eJoin },
    body: JSON.stringify({ code: encCode, state: { rev: 1, players: [{ id: 'ep1', name: 'E1' }], maxPlayers: 10, host: 'ep1', cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwx' } } }),
  })).status, 201);

  assert.equal((await fetch(`${base}/api/rooms/${encCode}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'ep2', 'x-duova-secret': 'esec2-abcdef123456789012345', 'x-duova-join': eJoin },
    body: JSON.stringify({ rev: 1, state: { rev: 2, players: [{ id: 'ep1', name: 'E1' }, { id: 'ep2', name: 'E2' }], maxPlayers: 10, host: 'ep1', cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwy' } } }),
  })).status, 200);

  const pvE3 = await fetch(`${base}/api/rooms/${encCode}/preview`, {
    headers: { 'x-duova-pid': 'ep3', 'x-duova-secret': 'esec3-abcdef123456789012345', 'x-duova-join': eJoin },
  });
  assert.equal(pvE3.status, 200);
  const pvE3Body = await pvE3.json();
  assert.equal(pvE3Body.status, 'open');
  assert.equal(pvE3Body.maxPlayers, 10);
  assert.equal(pvE3Body.memberCount, 2);

  const putE3 = await fetch(`${base}/api/rooms/${encCode}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'ep3', 'x-duova-secret': 'esec3-abcdef123456789012345', 'x-duova-join': eJoin },
    body: JSON.stringify({ rev: 2, state: { rev: 3, players: [{ id: 'ep1', name: 'E1' }, { id: 'ep2', name: 'E2' }, { id: 'ep3', name: 'E3' }], maxPlayers: 10, host: 'ep1', cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwz' } } }),
  });
  assert.equal(putE3.status, 200);
});

test('pare-feu GeoIP, ban utilisateur, filtrage/ban pays, anti-VPN et anti-contournement', { skip: !hasDeps }, async () => {
  const geo = await import('../server/geo.mjs');
  assert.equal(geo.isValidIpOrCidr('185.220.101.0/24'), true);
  assert.equal(geo.isValidIpOrCidr('2001:db8::/32'), true);
  assert.equal(geo.isValidIpOrCidr('999.999.1.1'), false);
  assert.equal(geo.ipMatchesRule('185.220.101.42', '185.220.101.0/24'), true);
  assert.equal(geo.ipMatchesRule('185.220.102.42', '185.220.101.0/24'), false);
  assert.equal(geo.ipMatchesRule('2001:db8:0:1::5', '2001:db8::/32'), true);
  assert.equal(geo.isPrivateIp('127.0.0.1'), true);
  assert.equal(geo.isPrivateIp('198.51.100.10'), false);
  assert.equal(geo.classifyNetworkMetadata({ isp: 'NordVPN SAS' }).isVpn, true);
  assert.equal(geo.classifyNetworkMetadata({ countryCode: 'T1' }).isTor, true);

  const secPort = 3650 + Math.floor(Math.random() * 300);
  const secBase = `http://127.0.0.1:${secPort}`;
  const secDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duova-sec-'));
  const adminPass = 'admin-sec-control-2026';
  const adminApi = '/api/_duova-test-sec';
  const secProc = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(secPort),
      DATA_DIR: secDataDir,
      ADMIN_PATH: '/_duova-test-sec',
      ADMIN_PASSCODE: adminPass,
      DUOVA_ALLOW_TEST_GEO: '1',
    },
    stdio: 'ignore',
  });

  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${secBase}/healthz`)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const loginRes = await fetch(`${secBase}${adminApi}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: adminPass }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    const admHdrs = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // 1. Enregistrement de visiteurs de différents pays (FR, BR, DE/APK)
    const rFr = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-fr-1', 'x-test-ip': '198.51.100.10', 'x-test-country': 'FR', 'x-test-isp': 'Orange' },
    });
    assert.equal(rFr.status, 200);

    const rBr = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-br-1', 'x-test-ip': '177.10.20.30', 'x-test-country': 'BR', 'x-test-isp': 'Vivo' },
    });
    assert.equal(rBr.status, 200);

    const rApk = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-de-apk', 'x-duova-apk': '1', 'x-test-ip': '198.51.100.88', 'x-test-country': 'DE', 'x-test-isp': 'Telekom' },
    });
    assert.equal(rApk.status, 200);

    // 2. Filtrage admin par pays et mode APK
    const listFr = await fetch(`${secBase}${adminApi}/security?country=FR`, { headers: admHdrs }).then((r) => r.json());
    assert.equal(listFr.visitors.length, 1);
    assert.equal(listFr.visitors[0].pid, 'u-fr-1');
    assert.ok(listFr.countries.some((c) => c.code === 'FR') && listFr.countries.some((c) => c.code === 'BR'));

    const listApk = await fetch(`${secBase}${adminApi}/security?onlyApk=1`, { headers: admHdrs }).then((r) => r.json());
    assert.equal(listApk.visitors.length, 1);
    assert.equal(listApk.visitors[0].pid, 'u-de-apk');

    // 3. Ban utilisateur + révocation
    const banUserRes = await fetch(`${secBase}${adminApi}/security/users/ban`, {
      method: 'POST',
      headers: admHdrs,
      body: JSON.stringify({ pid: 'u-fr-1', name: 'Intrus', reason: 'Abus' }),
    });
    assert.equal(banUserRes.status, 201);

    const blockedApi = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-fr-1', 'x-test-ip': '198.51.100.10', 'x-test-country': 'FR' },
    });
    assert.equal(blockedApi.status, 403);
    const blockedBody = await blockedApi.json();
    assert.equal(blockedBody.accessBlocked, true);
    assert.equal(blockedBody.kind, 'banned_user');

    // Même utilisateur qui change d'IP -> auto-ban IP pour contournement
    const bypassBannedUser = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-fr-1', 'x-test-ip': '198.51.100.11', 'x-test-country': 'FR' },
    });
    assert.equal(bypassBannedUser.status, 403);
    const bypassBody = await bypassBannedUser.json();
    assert.equal(bypassBody.kind, 'bypass');
    assert.equal(bypassBody.autoBanned, true);

    await fetch(`${secBase}${adminApi}/security/users/ban/u-fr-1`, { method: 'DELETE', headers: admHdrs });
    await fetch(`${secBase}${adminApi}/security/ips/ban/${encodeURIComponent('198.51.100.11')}`, { method: 'DELETE', headers: admHdrs });

    const unbannedRes = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-fr-1', 'x-test-ip': '198.51.100.10', 'x-test-country': 'FR' },
    });
    assert.equal(unbannedRes.status, 200);

    // 4. Bannissement de tout un pays (BR) + anti-contournement géo
    const banBrRes = await fetch(`${secBase}${adminApi}/security/countries/ban`, {
      method: 'POST',
      headers: admHdrs,
      body: JSON.stringify({ code: 'BR', reason: 'Zone fermée' }),
    });
    assert.equal(banBrRes.status, 201);

    const brBlocked = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-br-evader', 'x-test-ip': '177.10.20.31', 'x-test-country': 'BR', 'x-test-isp': 'Claro' },
    });
    assert.equal(brBlocked.status, 403);

    // La console admin reste accessible même depuis un pays banni (anti-lockout)
    const adminSafe = await fetch(`${secBase}/_duova-test-sec`, {
      headers: { 'x-test-ip': '177.10.20.31', 'x-test-country': 'BR' },
    });
    assert.equal(adminSafe.status, 200);

    // Le visiteur bloqué au Brésil essaie de contourner en changeant d'IP/pays (US) -> auto-banni !
    const evaderTryUs = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-br-evader', 'x-test-ip': '203.0.113.99', 'x-test-country': 'US', 'x-test-isp': 'AT&T' },
    });
    assert.equal(evaderTryUs.status, 403);
    const evaderBody = await evaderTryUs.json();
    assert.equal(evaderBody.kind, 'bypass');
    assert.equal(evaderBody.autoBanned, true);

    // 5. Politique liste blanche par pays
    await fetch(`${secBase}${adminApi}/security/policy`, {
      method: 'POST',
      headers: admHdrs,
      body: JSON.stringify({ countryPolicy: { mode: 'allowlist', allowedCountries: ['FR'] } }),
    });
    assert.equal((await fetch(`${secBase}/`, { headers: { 'x-duova-pid': 'u-de-apk', 'x-test-ip': '198.51.100.88', 'x-test-country': 'DE' } })).status, 403);
    assert.equal((await fetch(`${secBase}/`, { headers: { 'x-duova-pid': 'u-fr-1', 'x-test-ip': '198.51.100.10', 'x-test-country': 'FR' } })).status, 200);
    await fetch(`${secBase}${adminApi}/security/policy`, {
      method: 'POST',
      headers: admHdrs,
      body: JSON.stringify({ countryPolicy: { mode: 'blocklist', allowedCountries: [] } }),
    });

    // 6. Anti-VPN / Proxy / Tor : blocage + auto-ban persistant de l'IP
    const vpnRes = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-vpn-1', 'x-test-ip': '203.0.113.55', 'x-test-country': 'NL', 'x-test-isp': 'NordVPN' },
    });
    assert.equal(vpnRes.status, 403);
    const vpnBody = await vpnRes.json();
    assert.equal(vpnBody.kind, 'vpn');
    assert.equal(vpnBody.autoBanned, true);

    // Même IP sans en-tête VPN -> toujours bannie !
    const vpnRetry = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-other', 'x-test-ip': '203.0.113.55', 'x-test-country': 'FR', 'x-test-isp': 'Orange' },
    });
    assert.equal(vpnRetry.status, 403);
    assert.equal((await vpnRetry.json()).kind, 'vpn');

    // En-tête Proxy suspect + sortie Tor (T1)
    const viaRes = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-proxy-1', 'x-test-ip': '203.0.113.66', 'x-test-country': 'FR', via: '1.1 privoxy' },
    });
    assert.equal(viaRes.status, 403);
    assert.equal((await viaRes.json()).kind, 'vpn');

    const torRes = await fetch(`${secBase}/api/rooms/ZZZZZ`, {
      headers: { 'x-duova-pid': 'u-tor-1', 'x-test-ip': '185.220.101.7', 'cf-ipcountry': 'T1', 'x-test-country': 'T1' },
    });
    assert.equal(torRes.status, 403);
    assert.equal((await torRes.json()).kind, 'vpn');

    // 7. Liste blanche IP : immunise l'admin contre les règles pays/VPN
    await fetch(`${secBase}${adminApi}/security/ips/whitelist`, {
      method: 'POST',
      headers: admHdrs,
      body: JSON.stringify({ target: '203.0.113.77', note: 'Admin VPN' }),
    });
    const wlRes = await fetch(`${secBase}/`, {
      headers: { 'x-duova-pid': 'u-admin-1', 'x-test-ip': '203.0.113.77', 'x-test-country': 'BR', 'x-test-vpn': '1' },
    });
    assert.equal(wlRes.status, 200);

    // Vérification finale de l'état consolidé côté console sécurité
    const secState = await fetch(`${secBase}${adminApi}/security`, { headers: admHdrs }).then((r) => r.json());
    assert.ok(secState.bannedUsers.some((u) => u.pid === 'u-br-evader' && u.kind === 'country_bypass'));
    assert.ok(secState.manualIpBans.some((b) => b.target === '203.0.113.55' && b.kind === 'vpn'));
    assert.ok(secState.blockedLog.length >= 6);
  } finally {
    if (secProc.exitCode === null) {
      await new Promise((resolve) => {
        secProc.once('exit', resolve);
        secProc.kill('SIGTERM');
        setTimeout(resolve, 4000).unref();
      });
    }
    fs.rmSync(secDataDir, { recursive: true, force: true });
  }
});

test('page de téléchargement APK /download, flux /api/apk/latest et manifeste OTA /api/ota/manifest', { skip: !hasDeps }, async () => {
  const dlPage = await fetch(`${base}/download`);
  assert.equal(dlPage.status, 200);
  const dlHtml = await dlPage.text();
  assert.ok(dlHtml.includes('Télécharger DUOVA.apk'));
  assert.ok(dlHtml.includes('download="DUOVA.apk"'));
  assert.ok(dlHtml.includes('id="dl-history-wrap"'));
  assert.ok(dlHtml.includes('/apk-dl/download.js'));
  assert.ok(!/github|sanjuku90/i.test(dlHtml));
  assert.ok((await fetch(`${base}/apk`)).status === 200);
  assert.ok((await fetch(`${base}/apk-dl/download.css`)).status === 200);
  const dlJsRes = await fetch(`${base}/apk-dl/download.js`);
  assert.equal(dlJsRes.status, 200);
  assert.ok(!/github|sanjuku90/i.test(await dlJsRes.text()));

  const apkRes = await fetch(`${base}/api/apk/latest`);
  assert.equal(apkRes.status, 200);
  const apkText = await apkRes.text();
  assert.ok(!/github|sanjuku90/i.test(apkText));
  const apkJson = JSON.parse(apkText);
  assert.equal(apkJson.directUrl, '/api/apk/download');
  assert.equal(apkJson.repo, undefined);
  assert.equal(apkJson.htmlUrl, undefined);
  assert.equal(apkJson.releases, undefined);
  assert.ok(Array.isArray(apkJson.history));
  for (const h of apkJson.history) {
    assert.equal(h.archived, true);
    assert.equal(h.downloadUrl, undefined);
    assert.equal(h.directUrl, undefined);
  }
  assert.match(apkJson.otaBuild, /^[a-f0-9]{12}$/);
  assert.ok(Number(apkJson.versionCode) >= 1);

  const otaRes = await fetch(`${base}/api/ota/manifest`);
  assert.equal(otaRes.status, 200);
  const otaJson = await otaRes.json();
  assert.equal(otaJson.build, apkJson.otaBuild);
  assert.ok(Array.isArray(otaJson.files));
  assert.ok(otaJson.files.includes('/'));
  assert.ok(otaJson.files.includes('/styles.css'));
  assert.ok(otaJson.files.includes('/duova-native.js'));

  const { extractApkFromZipBuffer } = await import('../server/apk.mjs');
  const buildStoredZip = (entries) => {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const { name, data } of entries) {
      const nameBuf = Buffer.from(name, 'utf8');
      const lfh = Buffer.alloc(30 + nameBuf.length);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4);
      lfh.writeUInt16LE(0, 8);
      lfh.writeUInt32LE(data.length, 18);
      lfh.writeUInt32LE(data.length, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(lfh, 30);
      parts.push(lfh, data);

      const cdh = Buffer.alloc(46 + nameBuf.length);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(20, 4);
      cdh.writeUInt16LE(20, 6);
      cdh.writeUInt16LE(0, 10);
      cdh.writeUInt32LE(data.length, 20);
      cdh.writeUInt32LE(data.length, 24);
      cdh.writeUInt16LE(nameBuf.length, 28);
      cdh.writeUInt32LE(offset, 42);
      nameBuf.copy(cdh, 46);
      central.push(cdh);

      offset += lfh.length + data.length;
    }
    const cdBuf = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cdBuf, eocd]);
  };

  const fakeApk = buildStoredZip([{ name: 'AndroidManifest.xml', data: Buffer.alloc(2048, 0x41) }]);
  const directRes = extractApkFromZipBuffer(fakeApk);
  assert.equal(directRes?.kind, 'apk');
  assert.equal(directRes?.buffer.equals(fakeApk), true);

  const wrappedZip = buildStoredZip([{ name: 'DUOVA.apk', data: fakeApk }]);
  const extractedRes = extractApkFromZipBuffer(wrappedZip);
  assert.equal(extractedRes?.kind, 'extracted');
  assert.equal(extractedRes?.fileName, 'DUOVA.apk');
  assert.equal(extractedRes?.buffer.equals(fakeApk), true);

  const { normalizeArtifacts } = await import('../server/apk.mjs');
  const normArts = normalizeArtifacts(
    [
      {
        id: 998877,
        name: 'DUOVA-Android-APK',
        size_in_bytes: 12582912,
        expired: false,
        archive_download_url: 'https://api.github.com/repos/Sanjuku90/DUOVA/actions/artifacts/998877/zip',
        updated_at: '2026-12-06T20:00:00Z',
        workflow_run: { head_sha: 'abcdef1234567' },
      },
      {
        id: 112233,
        name: 'DUOVA-Android-APK',
        size_in_bytes: 12000000,
        expired: true,
        archive_download_url: 'https://api.github.com/repos/Sanjuku90/DUOVA/actions/artifacts/112233/zip',
      },
    ],
    { versionCode: 2, versionName: '1.1.0' }
  );
  assert.equal(normArts.length, 1);
  assert.equal(normArts[0].tag, 'artifact-998877');
  assert.equal(normArts[0].assetName, 'DUOVA.apk');
  assert.equal(normArts[0].commitSha, 'abcdef1');
  assert.equal(normArts[0]._isArtifactZip, true);
});

test('rejoindre par code seul : codeWrap à la création, backfill code-wrap, claim-code et purge une fois complet', { skip: !hasDeps }, async () => {
  const code = 'CW123';
  const pid1 = 'cw-player-1';
  const sec1 = 'cw-secret-1-abcdef1234567890';
  const joinTok = 'cw-join-token-abcdef1234567890';
  const wrap1 = { v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'BBBBBBBBBBBBBBBBBBBBBBBB' };

  const cRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-duova-pid': pid1,
      'x-duova-secret': sec1,
      'x-duova-join': joinTok,
    },
    body: JSON.stringify({
      code,
      codeWrap: wrap1,
      state: { rev: 1, players: [{ id: pid1, name: 'A' }], maxPlayers: 2, host: pid1, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwx' } },
    }),
  });
  assert.equal(cRes.status, 201);

  const claimRes = await fetch(`${base}/api/rooms/${code}/claim-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'cw-player-2' },
  });
  assert.equal(claimRes.status, 200);
  const claimBody = await claimRes.json();
  assert.deepEqual(claimBody.codeWrap, wrap1);

  // Le 2e membre rejoint -> salon complet -> claim-code bloqué (409)
  const putRes = await fetch(`${base}/api/rooms/${code}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-duova-pid': 'cw-player-2',
      'x-duova-secret': 'cw-secret-2-abcdef1234567890',
      'x-duova-join': joinTok,
    },
    body: JSON.stringify({
      rev: 1,
      state: { rev: 2, players: [{ id: pid1, name: 'A' }, { id: 'cw-player-2', name: 'B' }], maxPlayers: 2, host: pid1, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwy' } },
    }),
  });
  assert.equal(putRes.status, 200);

  const claimFull = await fetch(`${base}/api/rooms/${code}/claim-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'cw-player-3' },
  });
  assert.equal(claimFull.status, 409);

  // Ancien salon créé sans codeWrap -> GET membre indique needsCodeWrap -> backfill via POST /code-wrap
  const legacyCode = 'CWLEG';
  const legacyCreate = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-duova-pid': pid1,
      'x-duova-secret': sec1,
      'x-duova-join': joinTok,
    },
    body: JSON.stringify({
      code: legacyCode,
      state: { rev: 1, players: [{ id: pid1, name: 'A' }], maxPlayers: 2, host: pid1, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwx' } },
    }),
  });
  assert.equal(legacyCreate.status, 201);

  const getLegacy = await fetch(`${base}/api/rooms/${legacyCode}`, {
    headers: { 'x-duova-pid': pid1, 'x-duova-secret': sec1 },
  });
  assert.equal(getLegacy.status, 200);
  const legacyBody = await getLegacy.json();
  assert.equal(legacyBody.needsCodeWrap, true);

  const backfillRes = await fetch(`${base}/api/rooms/${legacyCode}/code-wrap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': pid1, 'x-duova-secret': sec1 },
    body: JSON.stringify({ codeWrap: wrap1 }),
  });
  assert.equal(backfillRes.status, 200);

  const claimLegacy = await fetch(`${base}/api/rooms/${legacyCode}/claim-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'cw-player-2' },
  });
  assert.equal(claimLegacy.status, 200);
  assert.deepEqual((await claimLegacy.json()).codeWrap, wrap1);
});

test('PWA : raccourcis, share_target, badge monochrome et console désactivée en production sans ADMIN_PATH', { skip: !hasDeps }, async () => {
  const mRes = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(mRes.status, 200);
  const manifest = await mRes.json();
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3);
  assert.ok(manifest.shortcuts.some((s) => s.url === '/ludo'));
  assert.ok(manifest.shortcuts.some((s) => s.url === '/pool'));
  assert.equal(manifest.share_target?.action, '/share-target');
  assert.equal(manifest.share_target?.method, 'POST');

  const badgeRes = await fetch(`${base}/notif-badge.png`);
  assert.equal(badgeRes.status, 200);

  const prodPort = 3950 + Math.floor(Math.random() * 200);
  const prodBase = `http://127.0.0.1:${prodPort}`;
  const prodData = fs.mkdtempSync(path.join(os.tmpdir(), 'duova-prod-'));
  const prodProc = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(prodPort), DATA_DIR: prodData, NODE_ENV: 'production', ADMIN_PATH: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${prodBase}/healthz`)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal((await fetch(`${prodBase}/api/console/status`)).status, 404);
    assert.equal((await fetch(`${prodBase}/api/_duova-studio-7k9x/status`)).status, 404);
    const oldSlugHtml = await fetch(`${prodBase}/_duova-studio-7k9x`).then((r) => r.text());
    assert.ok(!oldSlugHtml.includes('duova-console'));
    const consoleHtml = await fetch(`${prodBase}/console`).then((r) => r.text());
    assert.ok(!consoleHtml.includes('duova-console'));
  } finally {
    if (prodProc.exitCode === null) {
      await new Promise((resolve) => {
        prodProc.once('exit', resolve);
        prodProc.kill('SIGTERM');
        setTimeout(resolve, 4000).unref();
      });
    }
    fs.rmSync(prodData, { recursive: true, force: true });
  }
});

function rawGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('compression HTTP Brotli et Gzip sur index.html et styles.css', { skip: !hasDeps }, async () => {
  for (const p of ['/', '/styles.css', '/sw.js']) {
    const raw = await rawGet(PORT, p, { 'Accept-Encoding': 'identity' });
    assert.equal(raw.status, 200);
    assert.equal(raw.headers['content-encoding'], undefined);

    const br = await rawGet(PORT, p, { 'Accept-Encoding': 'br, gzip' });
    assert.equal(br.status, 200);
    assert.equal(br.headers['content-encoding'], 'br');
    assert.match(String(br.headers['vary'] || ''), /accept-encoding/i);
    assert.ok(br.body.length < raw.body.length, `${p} br (${br.body.length}) doit être plus petit que brut (${raw.body.length})`);
    const brOut = zlib.brotliDecompressSync(br.body);
    assert.ok(brOut.length > 0);
    if (p !== '/') assert.deepEqual(brOut, raw.body);

    const gz = await rawGet(PORT, p, { 'Accept-Encoding': 'gzip' });
    assert.equal(gz.status, 200);
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.ok(gz.body.length < raw.body.length, `${p} gzip (${gz.body.length}) doit être plus petit que brut (${raw.body.length})`);
    const gzOut = zlib.gunzipSync(gz.body);
    assert.ok(gzOut.length > 0);
    if (p !== '/') assert.deepEqual(gzOut, raw.body);
  }
});

test('persistance par salon (rooms/ et blobs/) et migration auto de duova-rooms.json', { skip: !hasDeps }, async () => {
  const code = 'SPLT1';
  const pid = 'splt-player-1';
  const sec = 'splt-secret-1-abcdef1234567890';
  const joinTok = 'splt-join-token-abcdef1234567890';
  const bigCt = 'C'.repeat(6000);

  const createRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-duova-pid': pid,
      'x-duova-secret': sec,
      'x-duova-join': joinTok,
    },
    body: JSON.stringify({
      code,
      state: { rev: 1, players: [{ id: pid, name: 'A' }], maxPlayers: 2, host: pid, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: bigCt } },
    }),
  });
  assert.equal(createRes.status, 201);
  await new Promise((r) => setTimeout(r, 300));

  const metaPath = path.join(dataDir, 'rooms', `${code}.json`);
  const blobPath = path.join(dataDir, 'blobs', `${code}.ct`);
  assert.ok(fs.existsSync(metaPath), 'meta salon créé');
  assert.ok(fs.existsSync(blobPath), 'blob chiffré séparé créé');
  assert.equal(fs.existsSync(path.join(dataDir, 'duova-rooms.json')), false, 'pas de fichier monolithique');
  const metaJson = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  assert.equal(metaJson.cipher._blob, true);
  assert.equal(metaJson.cipher.ct, '');
  assert.equal(fs.readFileSync(blobPath, 'utf8'), bigCt);

  const delRes = await fetch(`${base}/api/rooms/${code}`, {
    method: 'DELETE',
    headers: { 'x-duova-pid': pid, 'x-duova-secret': sec },
  });
  assert.equal(delRes.status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fs.existsSync(metaPath), false, 'meta supprimé');
  assert.equal(fs.existsSync(blobPath), false, 'blob supprimé');

  // Migration automatique depuis un ancien duova-rooms.json
  const migPort = 4150 + Math.floor(Math.random() * 200);
  const migBase = `http://127.0.0.1:${migPort}`;
  const migData = fs.mkdtempSync(path.join(os.tmpdir(), 'duova-mig-'));
  const bigImg = 'data:image/jpeg;base64,' + 'A'.repeat(6000);
  const legacyRooms = {
    MIG1A: { rev: 2, players: [{ id: 'm1', name: 'M' }], maxPlayers: 2, host: 'm1', cipher: { v: 1, iv: '1234567890abcdef', ct: 'Z'.repeat(5000) } },
    MIG2B: { rev: 3, players: [{ id: 'm2', name: 'N' }], maxPlayers: 2, host: 'm2', msgs: [{ id: 'msg1', img: bigImg }] },
  };
  fs.writeFileSync(path.join(migData, 'duova-rooms.json'), JSON.stringify(legacyRooms));
  const migProc = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(migPort), DATA_DIR: migData, ADMIN_PATH: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${migBase}/healthz`)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(fs.existsSync(path.join(migData, 'duova-rooms.json')), false, 'ancien JSON supprimé après migration');
    assert.ok(fs.existsSync(path.join(migData, 'rooms', 'MIG1A.json')));
    assert.ok(fs.existsSync(path.join(migData, 'blobs', 'MIG1A.ct')));
    const mig2MetaRaw = fs.readFileSync(path.join(migData, 'rooms', 'MIG2B.json'), 'utf8');
    assert.ok(!mig2MetaRaw.includes(bigImg), 'image base64 extraite des métadonnées');
    assert.ok(fs.existsSync(path.join(migData, 'blobs', 'MIG2B-media.json')));
    const mig1Meta = JSON.parse(fs.readFileSync(path.join(migData, 'rooms', 'MIG1A.json'), 'utf8'));
    assert.equal(mig1Meta.cipher._blob, true);
    assert.equal(fs.readFileSync(path.join(migData, 'blobs', 'MIG1A.ct'), 'utf8'), 'Z'.repeat(5000));
  } finally {
    if (migProc.exitCode === null) {
      await new Promise((resolve) => {
        migProc.once('exit', resolve);
        migProc.kill('SIGTERM');
        setTimeout(resolve, 4000).unref();
      });
    }
    fs.rmSync(migData, { recursive: true, force: true });
  }
});

test('6 vrais packs de stickers téléchargés (166 stickers), signalisation E2EE et widget Android', { skip: !hasDeps }, async () => {
  // 1. Catalogue des 6 packs réels (anciens packs SVG retirés)
  const catRes = await fetch(`${base}/api/stickers/packs`);
  assert.equal(catRes.status, 200);
  const cat = await catRes.json();
  assert.deepEqual(
    cat.packs.map((p) => p.id),
    ['meme-pack-1', 'peppe', 'stickthing-2', 'meme-pack-3', 'kitties-2', 'funny-stickers-for-whatsapp-2025']
  );
  assert.equal(cat.packs.reduce((s, p) => s + p.count, 0), 166);
  assert.ok(cat.packs.every((p) => p.ready === true && p.previews.length >= 4));
  const packRes = await fetch(`${base}/api/stickers/packs/meme-pack-1`);
  assert.equal(packRes.status, 200);
  const pack = await packRes.json();
  assert.equal(pack.stickers.length, 30);
  assert.match(pack.stickers[0].dataUrl, /^\/sticker-packs\/meme-pack-1\/sticker_1\.(webp|png)$/);
  const imgRes = await fetch(`${base}${pack.stickers[0].dataUrl}`);
  assert.equal(imgRes.status, 200);
  assert.equal((await fetch(`${base}/api/stickers/packs/reactions`)).status, 404);
  assert.equal((await fetch(`${base}/api/stickers/packs/amour`)).status, 404);
  assert.equal((await fetch(`${base}/api/stickers/packs/soiree`)).status, 404);
  assert.equal((await fetch(`${base}/api/stickers/packs/kawaii`)).status, 404);
  assert.equal((await fetch(`${base}/api/stickers/packs/unknown_pack`)).status, 404);
  assert.equal((await fetch(`${base}/api/stickers/packs/..%2Fsecret`)).status, 400);

  // 2. CSP autorise Watch Party YouTube nocookie + media HTTPS
  const home = await fetch(base);
  const csp = home.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-src[^;]*youtube-nocookie\.com/);
  assert.match(csp, /media-src[^;]*https:/);

  // 3. Signalisation E2EE éphémère (appels vocaux & Watch Party)
  const code = 'SIG01';
  const pid = 'sig-player-1';
  const sec = 'sig-secret-1-abcdef1234567890';
  const joinTok = 'sig-join-token-abcdef1234567890';
  const cRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec, 'x-duova-join': joinTok },
    body: JSON.stringify({ code, state: { rev: 1, players: [{ id: pid, name: 'A' }], maxPlayers: 2, host: pid, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwx' } } }),
  });
  assert.equal(cRes.status, 201);

  const validEnv = { v: 1, iv: 'abcdefghijklmnop', ct: 'QUJDREVGR0hJSktMTU5PUA==' };
  assert.equal((await fetch(`${base}/api/rooms/${code}/signal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': 'intruder', 'x-duova-secret': 'wrong-secret-123456789012' },
    body: JSON.stringify({ kind: 'call', env: validEnv }),
  })).status, 403);

  assert.equal((await fetch(`${base}/api/rooms/${code}/signal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec },
    body: JSON.stringify({ kind: 'invalid', env: validEnv }),
  })).status, 400);

  assert.equal((await fetch(`${base}/api/rooms/${code}/signal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec },
    body: JSON.stringify({ kind: 'watch', env: validEnv }),
  })).status, 200);

  // 4. Widget Android déclaré et complet
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('.widget.DuovaWidgetProvider'));
  assert.ok(fs.existsSync(path.join(root, 'android/app/src/main/java/com/duova/app/widget/DuovaWidgetProvider.kt')));
  assert.ok(fs.existsSync(path.join(root, 'android/app/src/main/res/layout/widget_duova.xml')));
  assert.ok(fs.existsSync(path.join(root, 'android/app/src/main/res/xml/duova_widget_info.xml')));
});

test('modules ES lazy-loadés, notifications groupées discrètes, mode paysage jeux et diagnostic SSE', { skip: !hasDeps }, async () => {
  // 1. Modules ES servis avec MIME JavaScript et compression Brotli/Gzip
  for (const modPath of ['/modules/net-diag.js', '/modules/views-secondary.js', '/modules/views-account.js']) {
    const res = await fetch(`${base}${modPath}`, { headers: { 'accept-encoding': 'br, gzip' } });
    assert.equal(res.status, 200, `${modPath} doit répondre 200`);
    assert.match(res.headers.get('content-type') || '', /javascript/i);
    const enc = res.headers.get('content-encoding') || '';
    assert.ok(enc === 'br' || enc === 'gzip' || (await res.text()).length > 0);
  }

  // 2. Service worker : regroupement par salon et aperçu discret
  const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.ok(sw.includes('duova-notif-v1'));
  assert.ok(sw.includes('getRoomNotifGroup'));
  assert.ok(sw.includes('notificationclose'));
  assert.ok(sw.includes('NOTIF_CACHE'));

  // 3. Mode paysage optimisé pour Ludo, Pool et futurs mini-jeux
  const ludoCss = fs.readFileSync(path.join(root, 'public/ludo/ludo.css'), 'utf8');
  const poolCss = fs.readFileSync(path.join(root, 'public/pool/pool.css'), 'utf8');
  const mainCss = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  assert.match(ludoCss, /@media\s*\(orientation:\s*landscape\)/);
  assert.match(poolCss, /@media\s*\(orientation:\s*landscape\)/);
  assert.ok(mainCss.includes('.game-landscape-shell'));
  assert.ok(mainCss.includes('.net-pill'));

  // 4. Android natif : notifications groupées, marquage lu et visibilité privée écran verrouillé
  const notifierKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/notifications/DuovaNotifier.kt'), 'utf8');
  const replyKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/notifications/DuovaReplyReceiver.kt'), 'utf8');
  assert.ok(notifierKt.includes('GROUP_KEY_MESSAGES'));
  assert.ok(notifierKt.includes('VISIBILITY_PRIVATE'));
  assert.ok(notifierKt.includes('ACTION_MARK_READ'));
  assert.ok(notifierKt.includes('setPublicVersion'));
  assert.ok(replyKt.includes('ACTION_MARK_READ'));

  // 5. Diagnostic SSE et reconnexion réseau branchés dans index.html
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('opennetdiag'));
  assert.ok(html.includes('SSE_DIAG'));
  assert.ok(html.includes("import('/modules/views-secondary.js')"));
  assert.ok(html.includes("import('/modules/views-account.js')"));
  assert.ok(html.includes("import('/modules/net-diag.js')"));
});

test('Watch Party : Referrer-Policy YouTube, média local E2EE (upload/download/delete) et sélecteur téléphone', { skip: !hasDeps }, async () => {
  // 1. Referrer-Policy autorise l'origine pour éviter l'erreur YouTube 153
  const home = await fetch(base);
  assert.equal(home.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const csp = home.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-src[^;]*youtube-nocookie\.com/);
  assert.match(csp, /frame-src[^;]*www\.youtube\.com/);

  // 2. Endpoints /api/rooms/:code/watch-media (auth, MIME, round-trip octets chiffrés, suppression)
  const code = 'WPM01';
  const pid = 'wp-player-1';
  const sec = 'wp-secret-1-abcdef1234567890';
  const joinTok = 'wp-join-token-abcdef1234567890';
  const cRes = await fetch(`${base}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-duova-pid': pid, 'x-duova-secret': sec, 'x-duova-join': joinTok },
    body: JSON.stringify({ code, state: { rev: 1, players: [{ id: pid, name: 'A' }], maxPlayers: 2, host: pid, cipher: { v: 1, iv: 'abcdefghijklmnop', ct: 'abcdefghijklmnopqrstuvwx' } } }),
  });
  assert.equal(cRes.status, 201);

  const encPayload = Buffer.alloc(64);
  for (let i = 0; i < encPayload.length; i++) encPayload[i] = (i * 7 + 13) & 0xff;

  // Intrus refusé (403)
  const badAuth = await fetch(`${base}/api/rooms/${code}/watch-media`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-duova-mime': 'video/mp4', 'x-duova-pid': 'intruder', 'x-duova-secret': 'wrong-secret-123456789012' },
    body: encPayload,
  });
  assert.equal(badAuth.status, 403);

  // MIME non autorisé refusé (400)
  const badMime = await fetch(`${base}/api/rooms/${code}/watch-media`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-duova-mime': 'text/html', 'x-duova-pid': pid, 'x-duova-secret': sec },
    body: encPayload,
  });
  assert.equal(badMime.status, 400);

  // Upload chiffré (201)
  const upRes = await fetch(`${base}/api/rooms/${code}/watch-media`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-duova-mime': 'video/mp4', 'x-duova-pid': pid, 'x-duova-secret': sec },
    body: encPayload,
  });
  assert.equal(upRes.status, 201);
  const upJson = await upRes.json();
  assert.match(upJson.id, /^[a-f0-9]{24}$/);
  assert.equal(upJson.size, encPayload.length);
  assert.equal(upJson.mime, 'video/mp4');

  // Téléchargement membre (200) -> octets chiffrés identiques
  const dlRes = await fetch(`${base}/api/rooms/${code}/watch-media/${upJson.id}`, {
    headers: { 'x-duova-pid': pid, 'x-duova-secret': sec },
  });
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get('x-duova-mime'), 'video/mp4');
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  assert.deepEqual(dlBuf, encPayload);

  // Suppression immédiate (200) puis 404
  const delRes = await fetch(`${base}/api/rooms/${code}/watch-media/${upJson.id}`, {
    method: 'DELETE',
    headers: { 'x-duova-pid': pid, 'x-duova-secret': sec },
  });
  assert.equal(delRes.status, 200);
  const goneRes = await fetch(`${base}/api/rooms/${code}/watch-media/${upJson.id}`, {
    headers: { 'x-duova-pid': pid, 'x-duova-secret': sec },
  });
  assert.equal(goneRes.status, 404);

  // 3. Frontend Watch Party (découpé en modules chargés à la demande)
  const featsLoader = fs.readFileSync(path.join(root, 'public/duova-features.js'), 'utf8');
  const featsWatch = fs.readFileSync(path.join(root, 'public/modules/fx-watch.js'), 'utf8');
  const featsStickers = fs.readFileSync(path.join(root, 'public/modules/fx-stickers.js'), 'utf8');
  const feats = `${featsLoader}\n${featsWatch}\n${featsStickers}`;
  assert.ok(featsLoader.includes('/modules/fx-watch.js'));
  assert.ok(featsLoader.includes('/modules/fx-stickers.js'));
  assert.ok(featsLoader.includes('/modules/fx-calls.js'));
  assert.ok(feats.includes('referrerpolicy="strict-origin-when-cross-origin"'));
  assert.ok(feats.includes('id="wp-file"'));
  assert.ok(feats.includes('uploadWatchPartyFile'));
  assert.ok(feats.includes('wp-min'));
  assert.ok(feats.includes('wp-pos'));
  assert.ok(feats.includes('wp-land'));
  assert.ok(feats.includes('is-landscape'));
  assert.ok(feats.includes('wp-seek'));
  assert.ok(feats.includes('wp-rate'));
  assert.ok(feats.includes('wp-paste'));
  assert.ok(feats.includes('wp-pip'));
  assert.ok(feats.includes('wp-queue-toggle'));
  assert.ok(feats.includes('purgeLegacyStickerPacks'));
  assert.match(featsWatch, /document\.addEventListener\('change',[\s\S]*?'wp-file'[\s\S]*?uploadWatchPartyFile/);
  // Régression : les réactions live ne doivent JAMAIS recréer l'iframe/vidéo
  const spawnMatch = featsWatch.match(/function spawnWpReaction\([\s\S]*?\n  \}/);
  assert.ok(spawnMatch, 'spawnWpReaction trouvé');
  assert.ok(!spawnMatch[0].includes('renderWatchOverlay'), 'spawnWpReaction ne doit pas rappeler renderWatchOverlay');

  // 4. CSS fond noir anti-écran blanc + mode paysage + SSE retry/ping immédiat
  const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  assert.match(css, /\.wp-stage iframe,\.wp-stage video\{[^}]*background:#000/);
  assert.ok(css.includes('.wp-dock.is-landscape'));
  assert.match(css, /@media\s*\(orientation:\s*portrait\)[\s\S]*?\.wp-dock\.is-landscape[\s\S]*?rotate\(90deg\)/);
  assert.match(css, /@media\s*\(orientation:\s*landscape\)[\s\S]*?\.wp-dock\.is-landscape/);
  const roomsMjs = fs.readFileSync(path.join(root, 'server/rooms.mjs'), 'utf8');
  assert.ok(roomsMjs.includes('retry: 30000\\nevent: ping\\ndata: {}'));
});
