# Security Summary

### Reviewed Files
- `/index.html`
- `/ludo.html`
- `/console/index.html`
- `/console/admin.js`
- `/console/admin.css`
- `/public/ludo/main.js`
- `/public/ludo/board2d.js`
- `/public/ludo/duo-bridge.js`
- `/public/styles.css`
- `/public/sw.js`
- `/public/duova-crypto.js`
- `/public/duova-export.js`
- `/public/duova-telemetry.js`
- `/server.js`
- `/server/security.mjs`
- `/server/telemetry.mjs`
- `/scripts/check.mjs`

### Issues Resolved
1. **Unescaped HTML interpolation in `/public/ludo/main.js`** (`renderScores`, `renderModeOptions`): Added `escHtml()` and escaped `p.name` (sourced from `localStorage.getItem('aov_name')`) as well as mode metadata before `innerHTML` assignment, preventing DOM-based HTML/script injection inside the Ludo scoreboard and mode selector.
2. **Unvalidated peer media URLs in `/index.html`** (bet proof preview `b.proofImg` and daily quest submission `sb.img`): Enforced `safeMediaSrc(..., 'img')` on both peer-supplied image sinks so arbitrary remote `https://` tracking URLs or unsafe schemes cannot load external pixels; only safe local image data URLs and relative `/public` paths are permitted.
3. **Prototype-key lookup and plain-object aggregation in `/server/telemetry.mjs`**: Replaced plain `{}` aggregation maps (`routes`, `designs`, `themes`, `displayModes`, `browsers`, `osList`, `categories`, `eventNames`, `clientEndpointMap`, `modelStats`) with null-prototype `Object.create(null)` maps keyed through `safeLabel()`, and added explicit `Object.hasOwn(telemetryStore.issues, id)` checks on `GET /issues/:id` and `PATCH /issues/:id` so reserved prototype keys (`__proto__`, `constructor`, `toString`) cannot match or crash route handlers.

### Safeguards Verified
| Domain | Implemented Control |
| --- | --- |
| **Content Security Policy & Inline Scripts** | Per-request cryptographic CSP nonces (`script-src 'self' 'nonce-...'`), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, single non-inline script enforcement verified by `scripts/check.mjs`. |
| **DOM Output & Media Hygiene** | Context-aware escaping (`esc`, `escHtml`, `escJs`) across main SPA, Admin Console (`console/admin.js`), and Ludo (`public/ludo/main.js`), plus `safeMediaSrc()` scheme/type validation on all peer images and audio. |
| **SSRF Protection** | Server-side push subscription validation (`isSafePushUrl` in `server/security.mjs`) enforces HTTPS, port 443, and blocks localhost, loopback, private IP ranges, and IP literals. |
| **Authentication & Brute-Force Defense** | `scrypt` salted passcode hashing with `crypto.timingSafeEqual`, HMAC-SHA256 admin bearer tokens with expiration and IP lockout after repeated failed attempts, and per-player HMAC/secret room headers (`x-duova-pid`, `x-duova-secret`). |
| **Origin & Request Integrity** | `verifySameOrigin` enforced on mutating `/api/*` endpoints; single-use, short-lived SSE tickets for admin live streams; timing-safe comparisons on administrative secrets. |
| **Privacy & Export Safety** | Client telemetry redacts secret/token/PIN/ciphertext keys; Admin Console CSV exports neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`). |

---

## PoC Verification

### 1. Ludo Scoreboard & Mode Selector DOM Escaping (`/public/ludo/main.js`)
- **Action**: Set `localStorage.setItem('aov_name', '<img src=x onerror=alert(1)>')`, load `/ludo`, and render the player scoreboard (`renderScores`) and game mode list (`renderModeOptions`).
- **Expected & Observed Result**: `escHtml(p.name)` converts `<`, `>`, `"`, `'`, and `&` into HTML entities before writing to `innerHTML`, so the scoreboard renders the literal text without creating an `<img>` element or executing any event handler (further blocked by CSP).

### 2. Peer Bet Proof & Quest Submission Image Filtering (`/index.html`)
- **Action**: Inspect room state payloads where a peer sets `b.proofImg` or quest `sb.img` to `https://tracker.example/pixel.png` or `javascript:alert(1)`.
- **Expected & Observed Result**: `safeMediaSrc(val, 'img')` returns an empty string for non-`data:image/*` external URLs and unsafe schemes; the `<img class="bet-proof-img">` / `<img class="quest-sub-img">` element is omitted cleanly instead of initiating a remote request.

### 3. Telemetry Issue Prototype-Key Guard (`/server/telemetry.mjs`)
- **Action**: With an authenticated admin bearer token, request `GET /api/_duova-studio-7k9x/issues/__proto__` and `GET /api/_duova-studio-7k9x/issues/constructor`, and run the server test suite.
- **Expected & Observed Result**: Because `Object.hasOwn(telemetryStore.issues, id)` returns `false` for inherited prototype keys, the endpoint responds with HTTP `404` (`{ error: 'Incident introuvable' }`) rather than treating `Object.prototype` methods as an issue record.
