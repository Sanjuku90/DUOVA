// Module ES — Intégration Firebase Auth (anonyme automatique + Google optionnel) & Firestore Cloud Sync pour DUOVA.
// Charge le SDK modulaire via CDN ESM (sans bundler) et la config publique depuis /firebase-applet-config.json.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  linkWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  query,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;
const VALID_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const VALID_KINDS = new Set(['m', 'img', 'video', 'audio']);
const MAX_CIPHER_CT = 24000;
const MAX_STATE_CIPHER_CT = 260000;
const MAX_SIGNAL_CT = 32768;
const SIGNAL_TTL_MS = 45000;
const MAX_ROOM_CODES = 50;

let app = null;
let auth = null;
let db = null;
let googleProvider = null;
let initDone = false;
let authReady = false;
let currentUser = null;
let anonAttempted = false;
let anonUnavailable = false;
let syncing = false;
let lastError = '';
let activeUnsub = null;
let activeSignalUnsub = null;
let activeRoomCode = '';
let activeJoinToken = '';
let activeHandlers = null;
const ensuredRooms = new Set();
const stateListeners = new Set();

function notifyListeners() {
  const snap = getPublicState();
  for (const cb of stateListeners) {
    try { cb(snap); } catch {}
  }
}

function isCloudAuthorizedUser(user) {
  return Boolean(user && (user.emailVerified || user.isAnonymous));
}

function getPublicState() {
  const active = isCloudAuthorizedUser(currentUser);
  return {
    ready: initDone && authReady,
    configured: Boolean(db),
    signedIn: active,
    isAnonymous: Boolean(currentUser?.isAnonymous),
    hasGoogle: Boolean(currentUser && !currentUser.isAnonymous && currentUser.emailVerified),
    anonUnavailable,
    uid: currentUser?.uid || '',
    email: currentUser?.email || '',
    displayName: currentUser?.displayName || '',
    photoURL: currentUser?.photoURL || '',
    emailVerified: Boolean(currentUser?.emailVerified),
    syncing,
    lastError,
  };
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid ?? null,
      email: auth?.currentUser?.email ?? null,
      emailVerified: auth?.currentUser?.emailVerified ?? null,
      isAnonymous: auth?.currentUser?.isAnonymous ?? null,
      tenantId: auth?.currentUser?.tenantId ?? null,
      providerInfo: (auth?.currentUser?.providerData || []).map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })),
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isQuotaError(err) {
  const msg = String(err?.message || err || '');
  return /quota exceeded/i.test(msg);
}

function formatFriendlyError(err) {
  if (isQuotaError(err)) {
    return 'Quota cloud quotidien atteint (réinitialisation à minuit PT).';
  }
  const code = String(err?.code || '');
  if (code === 'auth/popup-closed-by-user') return '';
  if (code === 'auth/popup-blocked') return 'Autorise la fenêtre popup pour te connecter.';
  if (code === 'auth/network-request-failed') return 'Connexion réseau indisponible.';
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Active la connexion anonyme dans Firebase Console.';
  }
  return 'Synchronisation cloud temporairement indisponible.';
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      lastError = 'Configuration cloud hors-ligne.';
      notifyListeners();
    }
  }
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isSafeRoomCode(code) {
  return typeof code === 'string' && ROOM_CODE_RE.test(code);
}

function isSafeMsgId(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= 64 && VALID_ID_RE.test(id);
}

function isSafePid(pid) {
  return typeof pid === 'string' && pid.length >= 1 && pid.length <= 64 && VALID_ID_RE.test(pid);
}

function sanitizeCipherMap(cipher, maxCt = MAX_CIPHER_CT) {
  if (!cipher || typeof cipher !== 'object') return null;
  const v = Number(cipher.v);
  const iv = typeof cipher.iv === 'string' ? cipher.iv : '';
  const ct = typeof cipher.ct === 'string' ? cipher.ct : '';
  if (v !== 1 || iv.length < 8 || iv.length > 64 || ct.length < 4 || ct.length > maxCt) {
    return null;
  }
  return { v: 1, iv, ct };
}

function canUseCloud() {
  return Boolean(initDone && authReady && db && isCloudAuthorizedUser(currentUser));
}

async function ensureAnonymousSession() {
  if (!auth || currentUser || anonAttempted) return;
  anonAttempted = true;
  try {
    const cred = await signInAnonymously(auth);
    currentUser = cred.user || auth.currentUser;
    anonUnavailable = false;
    lastError = '';
  } catch (err) {
    const code = String(err?.code || '');
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      anonUnavailable = true;
      lastError = 'Active la connexion anonyme dans Firebase Console.';
      console.warn('[DUOVA Cloud] Anonymous Auth non activée dans Firebase Console:', code);
    } else if (code === 'auth/network-request-failed') {
      // Allow retry once network comes back
      anonAttempted = false;
    } else {
      console.warn('[DUOVA Cloud] Anonymous Auth échouée:', code || err);
    }
  }
  notifyListeners();
}

async function recordRoomInUserSync(roomCode) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode)) return;
  const uid = currentUser.uid;
  const path = `users/${uid}/private/sync`;
  const ref = doc(db, 'users', uid, 'private', 'sync');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        roomCodes: [roomCode],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    const prev = Array.isArray(snap.data()?.roomCodes)
      ? snap.data().roomCodes.filter((c) => isSafeRoomCode(c))
      : [];
    if (prev.includes(roomCode)) return;
    const next = [roomCode, ...prev].slice(0, MAX_ROOM_CODES);
    await updateDoc(ref, {
      roomCodes: next,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function ensureRoomMembership(roomCode, joinToken) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !joinToken) return false;
  const cacheKey = `${currentUser.uid}:${roomCode}`;
  if (ensuredRooms.has(cacheKey)) return true;

  const uid = currentUser.uid;
  const memberRef = doc(db, 'rooms', roomCode, 'members', uid);
  const memberPath = `rooms/${roomCode}/members/${uid}`;

  try {
    const memberSnap = await getDoc(memberRef);
    if (memberSnap.exists()) {
      ensuredRooms.add(cacheKey);
      return true;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, memberPath);
  }

  const joinHash = await sha256Hex(joinToken);
  const roomRef = doc(db, 'rooms', roomCode);

  // 1. Atomic room + owner member creation if the room is not yet registered in Firestore.
  try {
    const batch = writeBatch(db);
    batch.set(roomRef, {
      code: roomCode,
      ownerId: uid,
      joinHash,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(memberRef, {
      uid,
      roomId: roomCode,
      role: 'owner',
      joinHash,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    ensuredRooms.add(cacheKey);
    await recordRoomInUserSync(roomCode).catch(() => {});
    return true;
  } catch {
    // Expected when room already exists in Firestore: join as member using joinHash proof.
  }

  // 2. Join existing room by proving knowledge of joinHash.
  try {
    await setDoc(memberRef, {
      uid,
      roomId: roomCode,
      role: 'member',
      joinHash,
      createdAt: serverTimestamp(),
    });
    ensuredRooms.add(cacheKey);
    await recordRoomInUserSync(roomCode).catch(() => {});
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, memberPath);
  }
}

async function pushMessage(roomCode, joinToken, payload, serverSeq = 0, byPid = '') {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !payload) return false;
  const msgId = String(payload.id || '');
  const kind = VALID_KINDS.has(payload.kind) ? payload.kind : 'm';
  const safeCipher = sanitizeCipherMap(payload.cipher);
  const safePid = isSafePid(byPid) ? byPid : 'unknown';
  if (!isSafeMsgId(msgId) || !safeCipher) return false;

  const clientTs = Math.max(1, Math.floor(Number(payload.ts) || Date.now()));
  const seq = Math.max(0, Math.floor(Number(serverSeq) || 0));
  const msgPath = `rooms/${roomCode}/messages/${msgId}`;

  try {
    await ensureRoomMembership(roomCode, joinToken);
    const ref = doc(db, 'rooms', roomCode, 'messages', msgId);
    await setDoc(ref, {
      id: msgId,
      roomId: roomCode,
      byUid: currentUser.uid,
      byPid: safePid,
      kind,
      cipher: safeCipher,
      clientTs,
      serverSeq: seq,
      deleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    lastError = formatFriendlyError(error);
    notifyListeners();
    try {
      handleFirestoreError(error, OperationType.CREATE, msgPath);
    } catch {
      return false;
    }
  }
  return false;
}

async function markDeleted(roomCode, joinToken, msgId) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !isSafeMsgId(msgId)) return false;
  const msgPath = `rooms/${roomCode}/messages/${msgId}`;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    const ref = doc(db, 'rooms', roomCode, 'messages', msgId);
    await updateDoc(ref, {
      deleted: true,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'not-found') return true;
    try {
      handleFirestoreError(error, OperationType.UPDATE, msgPath);
    } catch {
      return false;
    }
  }
  return false;
}

async function pushRoomState(roomCode, joinToken, rev, cipher, clientTs = Date.now()) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !joinToken) return false;
  const safeCipher = sanitizeCipherMap(cipher, MAX_STATE_CIPHER_CT);
  const safeRev = Math.floor(Number(rev) || 0);
  if (!safeCipher || safeCipher.ct.length < 16 || safeRev < 0 || safeRev > 10000000) return false;
  const safeTs = Math.max(1, Math.floor(Number(clientTs) || Date.now()));
  const statePath = `rooms/${roomCode}/state/current`;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    const ref = doc(db, 'rooms', roomCode, 'state', 'current');
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        roomId: roomCode,
        byUid: currentUser.uid,
        rev: safeRev,
        cipher: safeCipher,
        clientTs: safeTs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    }
    const existingRev = Math.floor(Number(existingSnap.data()?.rev) || 0);
    if (safeRev < existingRev) return false;
    await updateDoc(ref, {
      byUid: currentUser.uid,
      rev: safeRev,
      cipher: safeCipher,
      clientTs: safeTs,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    lastError = formatFriendlyError(error);
    try {
      handleFirestoreError(error, OperationType.WRITE, statePath);
    } catch {
      return false;
    }
  }
  return false;
}

async function pullRoomState(roomCode, joinToken) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !joinToken) return null;
  const statePath = `rooms/${roomCode}/state/current`;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    const snap = await getDoc(doc(db, 'rooms', roomCode, 'state', 'current'));
    if (!snap.exists()) return null;
    const data = snap.data();
    const safeCipher = sanitizeCipherMap(data?.cipher, MAX_STATE_CIPHER_CT);
    if (!safeCipher) return null;
    return {
      roomId: roomCode,
      rev: Math.floor(Number(data?.rev) || 0),
      cipher: safeCipher,
      clientTs: Number(data?.clientTs) || 0,
    };
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, statePath);
    } catch {
      return null;
    }
  }
  return null;
}

async function pullMessages(roomCode, joinToken, handlers = {}) {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !joinToken) return 0;
  const colPath = `rooms/${roomCode}/messages`;
  syncing = true;
  lastError = '';
  notifyListeners();
  let processed = 0;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    const q = query(
      collection(db, 'rooms', roomCode, 'messages'),
      orderBy('clientTs', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data()).reverse();
    for (const data of items) {
      if (!data || !data.id) continue;
      if (data.deleted) {
        if (typeof handlers.onDeleted === 'function') handlers.onDeleted(data.id);
        processed++;
      } else if (data.cipher && typeof handlers.onEntry === 'function') {
        await handlers.onEntry({
          id: data.id,
          by: data.byPid || '',
          ts: Number(data.clientTs) || Date.now(),
          seq: Number(data.serverSeq) || 0,
          cipher: data.cipher,
          fromCloud: true,
          fromInitial: true,
        });
        processed++;
      }
    }
    return processed;
  } catch (error) {
    lastError = formatFriendlyError(error);
    try {
      handleFirestoreError(error, OperationType.LIST, colPath);
    } catch {
      return 0;
    }
  } finally {
    syncing = false;
    notifyListeners();
  }
  return processed;
}

async function pushSignal(roomCode, joinToken, signalId, kind, env, byPid = '') {
  if (!canUseCloud() || !isSafeRoomCode(roomCode) || !isSafeMsgId(signalId)) return false;
  if (!['call', 'watch', 'react'].includes(kind)) return false;
  const safeCipher = sanitizeCipherMap(env, MAX_SIGNAL_CT);
  const safePid = isSafePid(byPid) ? byPid : 'unknown';
  if (!safeCipher) return false;
  const sigPath = `rooms/${roomCode}/signals/${signalId}`;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    await setDoc(doc(db, 'rooms', roomCode, 'signals', signalId), {
      id: signalId,
      roomId: roomCode,
      byUid: currentUser.uid,
      byPid: safePid,
      kind,
      cipher: safeCipher,
      clientTs: Math.max(1, Date.now()),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, sigPath);
    } catch {
      return false;
    }
  }
  return false;
}

function detachRoom() {
  if (activeUnsub) {
    try { activeUnsub(); } catch {}
    activeUnsub = null;
  }
  if (activeSignalUnsub) {
    try { activeSignalUnsub(); } catch {}
    activeSignalUnsub = null;
  }
  activeRoomCode = '';
  activeJoinToken = '';
  activeHandlers = null;
}

async function attachRoom(roomCode, joinToken, handlers = {}) {
  if (!isSafeRoomCode(roomCode) || !joinToken) {
    detachRoom();
    return;
  }
  if (activeRoomCode === roomCode && activeUnsub && canUseCloud()) {
    return;
  }
  detachRoom();
  activeRoomCode = roomCode;
  activeJoinToken = joinToken;
  activeHandlers = handlers;
  if (!canUseCloud()) return;

  const colPath = `rooms/${roomCode}/messages`;
  let isInitialSnap = true;
  try {
    await ensureRoomMembership(roomCode, joinToken);
    if (activeRoomCode !== roomCode) return;
    const q = query(
      collection(db, 'rooms', roomCode, 'messages'),
      orderBy('clientTs', 'desc'),
      limit(100)
    );
    activeUnsub = onSnapshot(
      q,
      (snapshot) => {
        if (activeRoomCode !== roomCode) return;
        const fromInitial = isInitialSnap;
        isInitialSnap = false;
        for (const change of snapshot.docChanges()) {
          const data = change.doc.data();
          if (!data || !data.id) continue;
          if (data.deleted) {
            if (typeof handlers.onDeleted === 'function') handlers.onDeleted(data.id);
          } else if (data.cipher && typeof handlers.onEntry === 'function') {
            handlers.onEntry({
              id: data.id,
              by: data.byPid || '',
              ts: Number(data.clientTs) || Date.now(),
              seq: Number(data.serverSeq) || 0,
              cipher: data.cipher,
              fromCloud: true,
              fromInitial,
            });
          }
        }
      },
      (error) => {
        lastError = formatFriendlyError(error);
        notifyListeners();
        try {
          handleFirestoreError(error, OperationType.LIST, colPath);
        } catch {}
      }
    );
    if (typeof handlers.onSignal === 'function') {
      const sigColPath = `rooms/${roomCode}/signals`;
      const sq = query(
        collection(db, 'rooms', roomCode, 'signals'),
        orderBy('clientTs', 'desc'),
        limit(30)
      );
      activeSignalUnsub = onSnapshot(
        sq,
        (snapshot) => {
          if (activeRoomCode !== roomCode) return;
          const now = Date.now();
          for (const change of snapshot.docChanges()) {
            if (change.type !== 'added') continue;
            const data = change.doc.data();
            if (!data || !data.id || !data.cipher || data.kind !== 'call') continue;
            const ts = Number(data.clientTs) || 0;
            if (!ts || now - ts > SIGNAL_TTL_MS) continue;
            handlers.onSignal({
              type: 'signal',
              sid: data.id,
              kind: data.kind,
              from: data.byPid || '',
              env: data.cipher,
              ts,
              fromCloud: true,
            });
          }
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, sigColPath);
          } catch {}
        }
      );
    }
  } catch (error) {
    lastError = formatFriendlyError(error);
    notifyListeners();
    try {
      handleFirestoreError(error, OperationType.GET, colPath);
    } catch {}
  }
}

async function getSavedRoomCodes() {
  if (!canUseCloud()) return [];
  const uid = currentUser.uid;
  const path = `users/${uid}/private/sync`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'sync'));
    if (!snap.exists()) return [];
    const list = snap.data()?.roomCodes;
    return Array.isArray(list) ? list.filter((c) => isSafeRoomCode(c)) : [];
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, path);
    } catch {
      return [];
    }
  }
  return [];
}

async function signInWithGoogle() {
  if (!auth || !googleProvider) return { ok: false, error: 'Cloud non initialisé.' };
  lastError = '';
  try {
    let cred;
    if (currentUser?.isAnonymous) {
      try {
        cred = await linkWithPopup(currentUser, googleProvider);
      } catch (linkErr) {
        if (linkErr?.code === 'auth/credential-already-in-use') {
          cred = await signInWithPopup(auth, googleProvider);
        } else {
          throw linkErr;
        }
      }
    } else {
      cred = await signInWithPopup(auth, googleProvider);
    }
    currentUser = cred.user || auth.currentUser;
    ensuredRooms.clear();
    notifyListeners();
    if (activeRoomCode && activeJoinToken && activeHandlers) {
      attachRoom(activeRoomCode, activeJoinToken, activeHandlers);
    }
    return { ok: true, user: getPublicState() };
  } catch (err) {
    const msg = formatFriendlyError(err);
    lastError = msg;
    notifyListeners();
    return { ok: false, error: msg };
  }
}

async function logOut() {
  detachRoom();
  ensuredRooms.clear();
  if (!auth) return;
  try {
    await signOut(auth);
  } finally {
    currentUser = null;
    lastError = '';
    anonAttempted = false;
    notifyListeners();
    if (!anonUnavailable) {
      ensureAnonymousSession();
    }
  }
}

async function boot() {
  try {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) return;
    const cfg = await res.json();
    if (!cfg?.projectId || !cfg?.apiKey || !cfg?.firestoreDatabaseId) return;

    app = initializeApp(cfg);
    auth = getAuth(app);
    // CRITICAL: Always pass cfg.firestoreDatabaseId explicitly (never default to '(default)')
    db = getFirestore(app, cfg.firestoreDatabaseId);
    googleProvider = new GoogleAuthProvider();
    initDone = true;

    testConnection();

    onAuthStateChanged(auth, async (user) => {
      currentUser = user || null;
      authReady = true;
      if (!user) {
        ensuredRooms.clear();
        detachRoom();
        notifyListeners();
        await ensureAnonymousSession();
        return;
      }
      notifyListeners();
      if (activeRoomCode && activeJoinToken && activeHandlers && !activeUnsub) {
        attachRoom(activeRoomCode, activeJoinToken, activeHandlers);
      }
    });
  } catch (err) {
    console.error('Firebase init failed:', err);
  }
}

window.DUOVA_CLOUD = {
  getState: getPublicState,
  onStateChange(cb) {
    if (typeof cb !== 'function') return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  },
  signIn: signInWithGoogle,
  signOut: logOut,
  ensureRoomMembership,
  pushMessage,
  pushRoomState,
  pullRoomState,
  pushSignal,
  markDeleted,
  pullMessages,
  attachRoom,
  detachRoom,
  getSavedRoomCodes,
};

boot();
