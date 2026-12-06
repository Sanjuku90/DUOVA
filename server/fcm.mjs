import crypto from 'crypto';

let cachedCredsRaw = null;
let cachedCreds = null;
let cachedToken = '';
let cachedTokenExpMs = 0;

function parseServiceAccount() {
  const rawJson = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const projectIdEnv = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmailEnv = String(process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyEnv = String(process.env.FIREBASE_PRIVATE_KEY || '').trim();
  const cacheKey = `${rawJson}|${projectIdEnv}|${clientEmailEnv}|${privateKeyEnv}`;
  if (cacheKey === cachedCredsRaw && cachedCreds !== undefined) {
    return cachedCreds;
  }
  cachedCredsRaw = cacheKey;
  cachedToken = '';
  cachedTokenExpMs = 0;

  let creds = null;
  if (rawJson) {
    let text = rawJson;
    if (!text.startsWith('{')) {
      try {
        text = Buffer.from(rawJson, 'base64').toString('utf8').trim();
      } catch {
        text = '';
      }
    }
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        const projectId = String(parsed.project_id || '').trim();
        const clientEmail = String(parsed.client_email || '').trim();
        const privateKey = String(parsed.private_key || '').replace(/\\n/g, '\n').trim();
        if (projectId && clientEmail && privateKey.includes('BEGIN PRIVATE KEY')) {
          creds = { projectId, clientEmail, privateKey };
        }
      }
    } catch {
      creds = null;
    }
  } else if (projectIdEnv && clientEmailEnv && privateKeyEnv) {
    const privateKey = privateKeyEnv.replace(/\\n/g, '\n').trim();
    if (privateKey.includes('BEGIN PRIVATE KEY')) {
      creds = { projectId: projectIdEnv, clientEmail: clientEmailEnv, privateKey };
    }
  }

  cachedCreds = creds;
  return cachedCreds;
}

export function isFcmConfigured() {
  return Boolean(parseServiceAccount());
}

async function getAccessToken(creds) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedToken && Date.now() < cachedTokenExpMs - 120_000) {
    return cachedToken;
  }
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  const unsigned = `${header}.${claim}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(creds.privateKey, 'base64url');
  const assertion = `${unsigned}.${sig}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`FCM OAuth HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error('FCM OAuth token absent');
  }
  cachedToken = String(data.access_token);
  const ttlSec = Number.isFinite(Number(data.expires_in)) ? Number(data.expires_in) : 3600;
  cachedTokenExpMs = Date.now() + ttlSec * 1000;
  return cachedToken;
}

function sanitizeDataMap(data) {
  const out = {};
  if (!data || typeof data !== 'object') return out;
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined && v !== null) {
      out[String(k)] = String(v);
    }
  }
  return out;
}

export async function sendFcmMessages(deliveries) {
  const creds = parseServiceAccount();
  if (!creds || !Array.isArray(deliveries) || deliveries.length === 0) {
    return [];
  }
  const accessToken = await getAccessToken(creds);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.projectId)}/messages:send`;

  const results = await Promise.all(
    deliveries.map(async (d) => {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token: d.token,
              data: sanitizeDataMap(d.data),
              android: {
                priority: 'HIGH',
                ttl: '86400s',
              },
            },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          return { ok: true, unregistered: false, delivery: d };
        }
        let errText = '';
        try {
          errText = await res.text();
        } catch {}
        const unregistered =
          res.status === 404 ||
          errText.includes('UNREGISTERED') ||
          errText.includes('Requested entity was not found') ||
          (res.status === 400 && errText.includes('registration token'));
        return { ok: false, unregistered, delivery: d };
      } catch {
        return { ok: false, unregistered: false, delivery: d };
      }
    })
  );

  return results;
}
