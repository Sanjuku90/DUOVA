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

  const poolHtml = fs.readFileSync(path.join(root, 'pool.html'), 'utf8');
  const poolJs = fs.readFileSync(path.join(root, 'public/pool/main.js'), 'utf8');
  assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(poolHtml));
  assert.ok(poolHtml.includes('id="table-stage"'));
  assert.ok(poolHtml.includes('id="players-bar"'));
  assert.ok(poolJs.includes('function escHtml('));
  assert.ok(html.includes('function poolView('));
});

test('moteur 8-Ball Pool : casse déterministe, placement bille blanche et tir IA valide', async () => {
  const { createPoolGame, applyShot, placeCueBall, chooseAIShot } = await import('../public/pool/rules.js');
  const g1 = createPoolGame({ mode: 'ai', aiLevel: 'club', playerNames: ['Alice', 'IA'] });
  const g2 = structuredClone(g1);
  assert.equal(g1.balls.length, 16);
  assert.equal(g1.phase, 'place');

  const breakShot = { angle: 0, power: 0.92, spinX: 0, spinY: 0.2 };
  const r1 = applyShot(g1, breakShot);
  const r2 = applyShot(g2, breakShot);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.deepEqual(g1.balls, g2.balls);

  if (g1.phase === 'place') {
    const placed = placeCueBall(g1, 450, 500);
    assert.equal(typeof placed, 'boolean');
  }
  const aiShot = chooseAIShot(g1);
  assert.equal(typeof aiShot.angle, 'number');
  assert.ok(aiShot.power > 0 && aiShot.power <= 1);
  const r3 = applyShot(g1, aiShot);
  assert.equal(r3.ok, true);
});

test('application native Android Kotlin + notifications FCM/SSE + workflow APK prêts', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/android-apk.yml'), 'utf8');
  const gradleApp = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
  const cryptoKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/crypto/DuovaCrypto.kt'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const apiKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/store/DuovaApi.kt'), 'utf8');
  const prefsKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/store/DuovaPrefs.kt'), 'utf8');
  const repoKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/store/DuovaRepository.kt'), 'utf8');
  const fcmKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/notifications/DuovaFirebaseMessagingService.kt'), 'utf8');
  const liveKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/notifications/DuovaLiveService.kt'), 'utf8');
  const regKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/notifications/DuovaPushRegistrar.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/duova/app/MainActivity.kt'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(root, 'public/duova-native.js'), 'utf8');
  const serverFcm = fs.readFileSync(path.join(root, 'server/fcm.mjs'), 'utf8');

  assert.ok(workflow.includes('gradle assembleRelease'));
  assert.ok(workflow.includes('GOOGLE_SERVICES_JSON_BASE64'));
  assert.ok(workflow.includes('DUOVA.apk'));
  assert.ok(gradleApp.includes('applicationId = "com.duova.app"'));
  assert.ok(gradleApp.includes('firebase-messaging-ktx'));
  assert.ok(gradleApp.includes('syncDuovaAssets'));
  assert.ok(gradleApp.includes('androidx.fragment:fragment-ktx:'));
  assert.ok(gradleApp.includes('androidx.compose.material:material-icons-extended'));
  const gradleRoot = fs.readFileSync(path.join(root, 'android/build.gradle.kts'), 'utf8');
  assert.ok(gradleRoot.includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(cryptoKt.includes('duova-join:'));
  assert.ok(cryptoKt.includes('duova-e2ee:'));
  assert.ok(cryptoKt.includes('AES/GCM/NoPadding'));
  assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'));
  assert.ok(manifest.includes('android.permission.RECORD_AUDIO'));
  assert.ok(manifest.includes('android.permission.CAMERA'));
  assert.ok(manifest.includes('DuovaFirebaseMessagingService'));
  assert.ok(manifest.includes('DuovaLiveService'));
  assert.ok(apiKt.includes('/fcm'));
  assert.ok(prefsKt.includes('getFcmToken'));
  assert.ok(repoKt.includes('syncFcmForAllRooms'));
  assert.ok(fcmKt.includes('onMessageReceived'));
  assert.ok(liveKt.includes('FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING'));
  assert.ok(regKt.includes('FirebaseMessaging'));
  assert.ok(mainKt.includes('addJavascriptInterface(DuovaJsBridge(), "DuovaNative")'));
  assert.ok(mainKt.includes('duova/index.html'));
  assert.ok(mainKt.includes('getServerUrl'));
  assert.ok(mainKt.includes('setServerUrl'));
  assert.ok(mainKt.includes('__duovaHandleInviteUrl'));
  assert.ok(mainKt.includes('checkAndSyncOtaBundle'));
  assert.ok(mainKt.includes('ota_cache'));
  assert.ok(mainKt.includes('getAppVersionJson'));
  assert.ok(workflow.includes('tag_name: latest'));
  assert.ok(repoKt.includes('$base/#$clean.$rkey'));
  assert.equal(fs.existsSync(path.join(root, 'android/app/src/main/java/com/duova/app/ui/ChatScreen.kt')), false);
  assert.ok(nativeJs.includes('window.DuovaNative'));
  assert.ok(serverFcm.includes('fcm.googleapis.com/v1/projects/'));
});

test('parseInviteInput accepte tous les formats APK, Web et PWA (#CODE.KEY, ?join=CODE#KEY, duova://, message partagé)', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const match = html.match(/function parseInviteInput\(raw\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'Fonction parseInviteInput introuvable dans index.html');
  assert.ok(html.includes('window.__duovaHandleInviteUrl=raw=>{'));
  assert.ok(html.includes('setserverurl(){'));

  const ctx = vm.createContext({
    URL,
    location: { origin: 'https://duova.onrender.com' },
  });
  vm.runInContext(match[0], ctx);
  const parse = (v) => JSON.parse(JSON.stringify(ctx.parseInviteInput(v)));

  assert.deepEqual(
    parse('https://duova.onrender.com/#ab12c.SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: 'https://duova.onrender.com' }
  );
  assert.deepEqual(
    parse('https://duova.onrender.com/?join=ab12c#SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: 'https://duova.onrender.com' }
  );
  assert.deepEqual(
    parse('https://duova.onrender.com/join/ab12c#SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: 'https://duova.onrender.com' }
  );
  assert.deepEqual(
    parse('https://other-host.run.app/?join=ab12c&key=SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: 'https://other-host.run.app' }
  );
  assert.deepEqual(
    parse('duova://join?code=ab12c#SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: '' }
  );
  assert.deepEqual(
    parse('duova://join/#ab12c.SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: '' }
  );
  assert.deepEqual(
    parse('Samir t’invite sur DUOVA (code AB12C)\nhttps://duova.onrender.com/#AB12C.SecretKey_123456.'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: 'https://duova.onrender.com' }
  );
  assert.deepEqual(
    parse('#ab12c.SecretKey_123456'),
    { code: 'AB12C', key: 'SecretKey_123456', origin: '' }
  );
  assert.deepEqual(
    parse('ab12c'),
    { code: 'AB12C', key: '', origin: '' }
  );
});

test('iPhone uniquement : design Classique retiré sur PC et Android (Glass forcé)', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(root, 'public/duova-native.js'), 'utf8');
  const ludoJs = fs.readFileSync(path.join(root, 'public/ludo/main.js'), 'utf8');
  const poolJs = fs.readFileSync(path.join(root, 'public/pool/main.js'), 'utf8');
  const telJs = fs.readFileSync(path.join(root, 'public/duova-telemetry.js'), 'utf8');

  // index.html : ALLOW_CLASSIC = IS_IOS && !IS_ANDROID_APK force glass sur PC & Android et masque le choix Classique
  assert.ok(html.includes('const IS_ANDROID_APK=Boolean(window.DuovaNative);'));
  assert.ok(html.includes("const IS_IOS=/iphone|ipad|ipod/i.test(navigator.userAgent||'');"));
  assert.ok(html.includes('const ALLOW_CLASSIC=IS_IOS&&!IS_ANDROID_APK;'));
  assert.ok(html.includes("let DESIGN_MODE=!ALLOW_CLASSIC?'glass':(LS.getItem('aov_design')==='classic'?'classic':'glass');"));
  assert.ok(html.includes("DESIGN_MODE=!ALLOW_CLASSIC?'glass':(mode==='classic'?'classic':'glass');"));
  assert.ok(html.includes('setdesign(d){if(!ALLOW_CLASSIC)return;'));
  assert.ok(html.includes("${ALLOW_CLASSIC?`<div class=\"row\" style=\"gap:10px\">${icoWrap(svgLayers)}<span class=\"nm\">Interface</span>"));

  // Ludo & Pool : Classique uniquement sur iPhone/iOS web (Glass forcé sur PC & APK)
  assert.ok(ludoJs.includes('const IS_ANDROID_APK = Boolean(window.DuovaNative);'));
  assert.ok(ludoJs.includes('const ALLOW_CLASSIC = IS_IOS && !IS_ANDROID_APK;'));
  assert.ok(ludoJs.includes("if (!ALLOW_CLASSIC) return 'glass';"));
  assert.ok(poolJs.includes('const IS_ANDROID_APK = Boolean(window.DuovaNative);'));
  assert.ok(poolJs.includes('const ALLOW_CLASSIC = IS_IOS && !IS_ANDROID_APK;'));
  assert.ok(poolJs.includes("if (!ALLOW_CLASSIC) return 'glass';"));
  assert.ok(telJs.includes("window.DuovaNative ? 'apk'"));
  assert.ok(telJs.includes("window.DuovaNative ? 'glass'"));

  // Simulation d'exécution du bridge natif : aov_design='classic' est nettoyé vers 'glass' en APK uniquement
  const makeStorage = (initial) => {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); },
    };
  };

  const apkStorage = makeStorage({ aov_design: 'classic' });
  const apkDoc = { documentElement: { dataset: {} }, addEventListener: () => {} };
  const apkWin = {
    localStorage: apkStorage,
    DuovaNative: {
      getBootstrapStateJson: () => '{}',
      syncState: () => {},
      getPlatformInfo: () => JSON.stringify({ isNative: true, os: 'Android 14', model: 'Pixel' }),
    },
    addEventListener: () => {},
  };
  apkWin.window = apkWin;
  vm.runInContext(nativeJs, vm.createContext({
    window: apkWin,
    document: apkDoc,
    setTimeout,
    clearTimeout,
    JSON,
  }));
  assert.equal(apkStorage.getItem('aov_design'), 'glass');
  assert.equal(apkDoc.documentElement.dataset.design, 'glass');

  // Hors APK (iOS PWA), duova-native.js ne force pas la réécriture
  const pwaStorage = makeStorage({ aov_design: 'classic' });
  const pwaDoc = { documentElement: { dataset: {} } };
  const pwaWin = { localStorage: pwaStorage };
  vm.runInContext(nativeJs, vm.createContext({
    window: pwaWin,
    document: pwaDoc,
    setTimeout,
    clearTimeout,
    JSON,
  }));
  assert.equal(pwaStorage.getItem('aov_design'), 'classic');
});
