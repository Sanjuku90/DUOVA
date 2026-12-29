// Suite E2E mobile (Playwright) — scénarios réels sur 390x844
// Exécution : npm run test:e2e
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function loadPlaywright() {
  const candidates = [
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.js',
  ];
  for (const c of candidates) {
    try {
      const mod = c.startsWith('/') ? await import(pathToFileURL(c).href) : await import(c);
      if (mod?.chromium || mod?.default?.chromium) return mod.chromium || mod.default.chromium;
    } catch {}
  }
  return null;
}

function findChromiumExecutable() {
  const base = '/ms-playwright';
  if (!fs.existsSync(base)) return undefined;
  const dirs = fs.readdirSync(base).sort().reverse();
  for (const d of dirs) {
    for (const rel of [
      'chrome-headless-shell-linux64/chrome-headless-shell',
      'chrome-linux/chrome-headless-shell',
      'chrome-linux/chrome',
    ]) {
      const p = path.join(base, d, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${url}/healthz`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Serveur E2E non prêt dans le délai imparti.');
}

async function run() {
  const chromium = await loadPlaywright();
  if (!chromium) {
    console.log('↷ E2E ignoré : playwright-core introuvable dans cet environnement.');
    return;
  }

  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'duova-e2e-'));
  const port = 3400 + Math.floor(Math.random() * 400);
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: tmpData, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    await waitForServer(baseUrl);

    // 1. Vérifie que /sw.js lie automatiquement son cache à APP_BUILD_ID
    const htmlRes = await fetch(`${baseUrl}/`);
    const htmlText = await htmlRes.text();
    const buildId = htmlText.match(/name="duova-build" content="([^"]+)"/)?.[1];
    assert.ok(buildId && buildId.length >= 8, 'meta duova-build présent');

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    const swText = await swRes.text();
    assert.ok(swText.includes(`duova-shell-${buildId}`), `/sw.js doit utiliser duova-shell-${buildId}`);
    console.log(`✓ [1/5] Cache PWA automatique lié au build (${buildId})`);

    const execPath = findChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      executablePath: execPath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      colorScheme: 'dark',
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!/fonts\.g(oogleapis|static)\.com|favicon|service worker|ERR_CONNECTION_REFUSED|404/i.test(txt)) {
          consoleErrors.push(txt);
        }
      }
    });

    // 2. Chargement mobile + vérification du découpage lazy (fx-watch pas encore chargé)
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#app', { timeout: 8000 });
    await page.waitForTimeout(450);

    const lazyBefore = await page.evaluate(() => ({
      hasLoader: Boolean(window.DUOVA_FEATS),
      watchLoaded: Boolean(window.__DUOVA_FX_MODS__?.watch),
      stickersLoaded: Boolean(window.__DUOVA_FX_MODS__?.stickers),
      callsLoaded: Boolean(window.__DUOVA_FX_MODS__?.calls),
    }));
    assert.equal(lazyBefore.hasLoader, true, 'Noyau DUOVA_FEATS présent');
    assert.equal(lazyBefore.watchLoaded, false, 'fx-watch ne doit pas être chargé au démarrage');
    assert.equal(lazyBefore.stickersLoaded, false, 'fx-stickers ne doit pas être chargé au démarrage');
    assert.equal(lazyBefore.callsLoaded, false, 'fx-calls ne doit pas être chargé au démarrage');
    console.log('✓ [2/5] Chargement mobile léger (Watch Party, Stickers et Appels lazy-loadés)');

    // 3. Thème Clair/Sombre unifié + sync meta theme-color + page /download
    await page.evaluate(() => {
      localStorage.setItem('aov_theme', 'light');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    const lightState = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      bodySelect: getComputedStyle(document.body).webkitUserSelect || getComputedStyle(document.body).userSelect,
    }));
    assert.equal(lightState.theme, 'light', 'Thème clair appliqué sur /');
    assert.equal(lightState.themeColor, '#f1f2f5', 'theme-color synchronisé en mode clair');
    assert.equal(lightState.bodySelect, 'none', 'Sélection native désactivée sur le body');

    await page.goto(`${baseUrl}/download`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    const dlLight = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    }));
    assert.equal(dlLight.theme, 'light', 'Page /download suit le choix manuel clair');
    assert.equal(dlLight.themeColor, '#f8f7f4', 'theme-color /download clair synchronisé');

    // Bascule vers sombre sur /download
    await page.click('#theme-toggle-btn');
    await page.waitForTimeout(150);
    const dlDark = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      saved: localStorage.getItem('aov_theme'),
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    }));
    assert.equal(dlDark.theme, 'dark');
    assert.equal(dlDark.saved, 'dark');
    assert.equal(dlDark.themeColor, '#060608');
    console.log('✓ [3/5] Thème Clair/Sombre unifié (/ + /download) & meta theme-color synchronisé');

    // 4. Retour sur /, onboarding mobile, création d'un vrai salon + envoi message E2EE + bouton Copier
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#nm, [data-a="create"]', { timeout: 8000 });
    if (await page.$('#nm')) {
      await page.fill('#nm', 'Alex');
      await page.click('#nm-btn');
    }
    await page.waitForSelector('[data-a="create"]', { timeout: 8000 });
    await page.click('[data-a="create"]');
    await page.waitForSelector('[data-a="confirmcreate"], #msg', { timeout: 8000 });
    if (await page.$('[data-a="confirmcreate"]')) {
      await page.click('[data-a="confirmcreate"]');
    }
    await page.waitForSelector('#msg', { timeout: 8000 });
    const msgSel = await page.evaluate(() => getComputedStyle(document.querySelector('#msg')).webkitUserSelect || getComputedStyle(document.querySelector('#msg')).userSelect);
    assert.equal(msgSel, 'text', 'Le champ de saisie reste sélectionnable');

    await page.fill('#msg', 'Salut E2EE mobile https://duova.app');
    await page.press('#msg', 'Enter');
    await page.waitForSelector('[data-a^="selmsg:"]', { timeout: 6000 });
    await page.waitForTimeout(350);

    // Ouvre le menu d'actions du message et vérifie la présence du bouton Copier
    const msgEl = await page.$('[data-a^="selmsg:"]');
    assert.ok(msgEl, 'Bulle cliquable pour ouvrir le menu message');
    await msgEl.click();
    await page.waitForSelector('[data-a^="copymsg:"]', { timeout: 4000 });
    console.log('✓ [4/5] Création de salon, chat E2EE et action Copier dans le menu message');

    // 5. Ouverture Watch Party (charge fx-watch.js à la demande), persistance en quittant la salle + réduction
    await page.evaluate(() => window.DUOVA_FEATS.openWatchParty());
    await page.waitForSelector('#duova-wp-box', { timeout: 6000 });
    const wpState = await page.evaluate(() => ({
      watchLoaded: Boolean(window.__DUOVA_FX_MODS__?.watch),
      hasInp: Boolean(document.getElementById('wp-inp')),
    }));
    assert.equal(wpState.watchLoaded, true, 'fx-watch.js chargé à la demande');
    assert.equal(wpState.hasInp, true, 'Champ lien Watch Party affiché');

    // Quitter la salle : la Watch Party doit rester ouverte
    await page.click('[data-a="leave"]');
    await page.waitForSelector('[data-a="create"]', { timeout: 6000 });
    await page.waitForTimeout(200);
    const afterLeave = await page.evaluate(() => ({
      stillOpen: Boolean(document.getElementById('duova-wp-box')),
      viewersTxt: document.getElementById('wp-viewers')?.textContent || '',
    }));
    assert.equal(afterLeave.stillOpen, true, 'Watch Party reste ouverte après avoir quitté la salle');
    assert.match(afterLeave.viewersTxt, /Salon [A-Z0-9]{5}/, 'Indicateur du salon détaché affiché');

    await page.click('[data-fx="wp-min"]');
    await page.waitForTimeout(150);
    const isMin = await page.evaluate(() => document.getElementById('duova-wp-box')?.classList.contains('is-min'));
    assert.equal(isMin, true, 'Dock Watch Party réduit correctement');

    await page.click('.wp-hd [data-fx="wp-close"]');
    await page.waitForTimeout(150);
    const afterClose = await page.evaluate(() => Boolean(document.getElementById('duova-wp-box')));
    assert.equal(afterClose, false, 'Watch Party fermée proprement avec la croix');
    console.log('✓ [5/5] Watch Party lazy-loadée, maintenue après sortie de salle, réduite puis fermée');

    assert.equal(pageErrors.length, 0, `Erreurs JS page : ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Erreurs console : ${consoleErrors.join(' | ')}`);
    console.log('\n✓ Suite E2E mobile complète : 5/5 scénarios réussis');
  } finally {
    await browser?.close?.().catch(() => {});
    if (server.exitCode === null) {
      const exited = new Promise((r) => server.once('exit', r));
      server.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
    }
    try { fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
}

run().catch((err) => {
  console.error('✗ E2E mobile échoué :', err?.stack || err);
  process.exit(1);
});
