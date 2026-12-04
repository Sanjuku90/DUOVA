# Security Summary

**Reviewed Files**: 4
**Issues Resolved**: 12

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Zero-Knowledge Room Encryption | `index.html`, `server.js` | 487–505, 250–266 | Messages, media, challenges, and game state were stored and synced in plaintext on the server. | High | Fixed | Added browser-side AES-256-GCM encryption (`encryptRoomState` / `decryptRoomState`) with keys derived from the URL-fragment secret (`#CODE.KEY`), ensuring zero plaintext leaves the browser. |
| Per-Player & Invite Authentication | `server.js`, `index.html` | 124–163, 471–486 | Room reads, updates, SSE streams, presence, and push registration lacked cryptographic caller verification. | High | Fixed | Enforced SHA-256-hashed 256-bit device secrets (`X-Duova-Pid` + `X-Duova-Secret`) checked in constant time, single-use invite token (`X-Duova-Join`) revoked once both partners join, and 30s single-use SSE tickets. |
| Inline Script CSP Hardening | `server.js`, `index.html` | 328–339, 1344–1348 | CSP allowed `'unsafe-inline'` scripts and modals used inline `onclick` attributes. | High | Fixed | Replaced `'unsafe-inline'` in `script-src` with a fresh cryptographic per-request CSP nonce injected into `<script>` and migrated modal clicks to delegated `data-stop` handling. |
| Web Push Endpoint SSRF Defense | `server.js` | 217–230 | Push registration only checked `https:` without rejecting private, loopback, or metadata IP addresses. | Medium | Fixed | Added `isSafePushUrl` blocking IP literals (`net.isIP`), `localhost`, `.local`, `.internal`, and `.arpa` domains, plus strict VAPID key validation. |
| Cross-Origin Request Guard | `server.js` | 296–307 | Mutating API endpoints lacked explicit same-origin `Origin` vs `Host` enforcement. | Medium | Fixed | Added `verifySameOrigin` middleware blocking cross-origin `POST`/`PUT`/`PATCH`/`DELETE` API calls with `403`, alongside `Cache-Control: no-store` on `/api/*`. |
| Prototype-Safe State Sanitization | `server.js` | 232–294 | Room state updates accepted arbitrary object shapes directly. | Medium | Fixed | Replaced validator with `sanitizeRoomState`, reconstructing plain objects with strict allowlisted fields, integer bounds, and MIME allowlists. |
| Zero-Knowledge Device Transfer | `index.html`, `server.js` | 964–994, 521–561 | Transfer codes transmitted player ID, name, and room list in plaintext without transferring E2EE keys. | Medium | Fixed | Encrypted the full transfer bundle (`id`, `name`, `psec`, `rooms`, `rkeys`) client-side with `PBKDF2` + `AES-256-GCM` before `POST /api/transfer`, keeping codes single-use. |
| PIN Lockout, DOM Redaction & Panic Wipe | `index.html` | 540–558, 902–929 | Locked screens kept DOM behind overlay without failed-PIN throttling. | Medium | Fixed | Cleared `#app` DOM and pending media immediately on lock, added persistent exponential cooldowns after 3+ failed PINs, and added an optional 10-failure auto-wipe toggle. |
| Media Data URL Validation | `server.js`, `index.html` | 209–215, 1397–1409, 1076 | Media fields needed strict MIME checks across server and browser renderers. | High | Fixed | Enforced strict base64 image/video/audio allowlists (excluding SVG/active types) on both server and client (`safeMediaSrc`). |
| Service Worker Navigation Guard | `public/sw.js` | 11–20, 62–99 | Notification clicks and cache rules needed origin and basic-response checks. | Low | Fixed | Restricted SW caching to same-origin `basic` `200` responses and normalized push/click URLs to safe local paths. |
| Salted PBKDF2 PIN Hashing | `index.html` | 513–530 | Local PIN verification previously used a fast unsalted hash. | Low | Fixed | Upgraded PIN storage to random-salt `PBKDF2` (`SHA-256`, 100,000 iterations) with automatic upgrade. |
| Cryptographic Codes & Fragment Links | `index.html` | 577, 875 | Room codes used `Math.random()` and invite links could leak codes via query parameters. | Low | Fixed | Used `crypto.getRandomValues` for room codes and placed invite secrets in URL fragments (`/#CODE.KEY`) never sent to servers. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| End-to-End Encryption | `index.html` | Messages, photos, video capsules, voice notes, challenges, and history are encrypted locally with `AES-256-GCM` using a 256-bit key carried only in URL fragments. |
| Dependency Security | `package.json` | Audited 79 installed packages via `bun audit` with 0 known vulnerabilities. |
| Private Server Secrets | `server.js` | VAPID private keys and room auth hashes remain strictly server-side with `0600` file permissions and are never returned in API responses. |
| Ephemeral Media Lifecycle | `server.js`, `index.html` | Opening a view-once photo or video purges the plaintext media and re-encrypts a fresh ciphertext on the server without the media payload. |

## PoC Verification

### Zero-Knowledge Room E2EE & Invite Token Auto-Revocation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unauthenticated Room Access & Plaintext Server Storage |
| Impact | High |
| Affected File | `server.js:390–470`, `index.html:487–505` |
| Test Scenario | Create room `E2E01` with encrypted payload, test anonymous `GET`/`SSE` access, join with `X-Duova-Join`, then replay the invite token and spoof player 1 |

#### How It Was Fixed
Room payloads are encrypted client-side with `AES-256-GCM`, server routes enforce constant-time SHA-256 verification of `X-Duova-Secret` (or `X-Duova-Join` only while `< 2` players), and `joinHash` is wiped as soon as partner 2 joins.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/rooms` creates `E2E01` with `cipher` payload and `X-Duova-Join` (`server.js:407–428`) | Returns `201`; server response contains zero plaintext (`zeroServerPlaintext: true`) |
| 2 | Unauthenticated `GET /api/rooms/E2E01` and `GET /api/rooms/E2E01/events` (`server.js:390–405, 509–518`) | Blocked with `403` and `401` |
| 3 | Partner 2 joins via `PUT /api/rooms/E2E01` with `X-Duova-Join` (`server.js:450–467`) | Succeeds (`200`), clears `joinHash`, and decrypts all messages locally |
| 4 | Replaying old `X-Duova-Join` on `GET /api/rooms/E2E01` or spoofing `X-Duova-Secret` on `PUT` | Both blocked with `403` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Neither unauthenticated callers, old invite links after pairing, nor server disk inspection can read or tamper with a duo.

---

### Per-Request CSP Nonce & Cross-Origin Request Blocking
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive Inline Script Policy & Cross-Site Mutation |
| Impact | High |
| Affected File | `server.js:296–339` |
| Test Scenario | Compare two `GET /` responses for unique CSP nonces without `'unsafe-inline'`, and send `POST /api/transfer` with `Origin: https://evil.example` |

#### How It Was Fixed
Each HTML response receives a fresh 128-bit `nonce` applied to `<script>` and `Content-Security-Policy`, and mutating `/api/*` routes reject mismatched `Origin` headers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Sequential `GET /` requests run `serveApp` (`server.js:328–339`) | Distinct nonces generated (`n1 !== n2`), matching `<script nonce="...">`, no `'unsafe-inline'` in `script-src` |
| 2 | `POST /api/transfer` with `Origin: https://evil.example` reaches `verifySameOrigin` (`server.js:296–307`) | Rejected with HTTP `403` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Injected inline scripts without the per-response cryptographic nonce and cross-site API mutations are blocked.

---

### SSRF Push Filtering, One-Time SSE Tickets & Zero-Knowledge Transfer
#### Summary
| Field | Value |
|---|---|
| Issue Type | Push Webhook SSRF, SSE Replay & Plaintext Transfer |
| Impact | Medium |
| Affected File | `server.js:217–230, 488–561`, `index.html:964–994` |
| Test Scenario | Submit `https://169.254.169.254/latest/meta-data` and `https://localhost/hook` to push registration, replay an SSE ticket twice, and redeem a transfer code twice |

#### How It Was Fixed
Push URLs reject IP literals and local/internal hostnames, SSE tickets expire after 30 seconds or 1 connection, and transfer entries hold only client-encrypted `AES-GCM` blobs deleted on first retrieval.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/rooms/E2E01/push` tests metadata/localhost URLs against `isSafePushUrl` (`server.js:217–230`) | Both rejected with HTTP `400` |
| 2 | `POST /api/rooms/E2E01/sse-token` issues 1-time ticket; 1st `GET .../events?t=...` connects (`200`), 2nd replay hits `sseTickets.delete(ticket)` (`server.js:515`) | Replay rejected with `401` |
| 3 | `POST /api/transfer` stores encrypted `blob` (`201`); 1st `GET` returns `200` and deletes entry (`server.js:557`); 2nd `GET` misses | Replay returns `404` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Push SSRF targets, SSE ticket replays, and transfer code replays are all deterministically blocked.
