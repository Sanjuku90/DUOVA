# DUOVA Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants (Master Source of Truth)
1. **Default Deny**: All unspecified paths (`match /{document=**}`) deny read and write.
2. **Authenticated Identity**: Every write operation requires a signed-in Firebase user who is either email-verified (`request.auth.token.email_verified == true`) or using Firebase Anonymous Auth (`request.auth.token.firebase.sign_in_provider == 'anonymous'`). Unauthenticated access and unverified email accounts remain denied.
3. **Private Sync Isolation**: `/users/{userId}/private/sync` is readable and writable **only** when `request.auth.uid == userId`. No `list` is allowed.
4. **Master Gate Membership**: `/rooms/{roomId}` and `/rooms/{roomId}/messages/{messageId}` are readable only by users who have an active member document at `/rooms/{roomId}/members/$(request.auth.uid)`. Revoking/deleting a member doc immediately removes access.
5. **Atomic Owner Registration**: Creating `/rooms/{roomId}` requires `ownerId == request.auth.uid` AND atomically creating `/rooms/{roomId}/members/$(request.auth.uid)` with `role == 'owner'` (`getAfter()` / `existsAfter()`).
6. **Secret-Proof Room Join**: Joining `/rooms/{roomId}/members/{memberUid}` as `'member'` requires proving knowledge of the room's SHA-256 `joinHash` matching the parent room document. Roles are immutable after creation (cannot escalate `'member'` -> `'owner'`).
7. **Message Author & Immutability**: A message in `/rooms/{roomId}/messages/{messageId}` can only be created with `byUid == request.auth.uid`, valid room membership, bounded `cipher` (`8..24000` chars, no raw media blobs), and `deleted == false`. Only the author (`byUid == request.auth.uid`) can update it, strictly to transition `deleted: false -> true` (terminal state lock). Hard deletes are denied.
8. **Temporal & Path Integrity**: All IDs match strict regex + length bounds (`^[a-zA-Z0-9_\-]+$`, `roomId` is `^[A-Z0-9]{5}$`). All `createdAt` / `updatedAt` fields must equal `request.time`.
9. **No Blanket Lists**: `list` is denied on `/users`, `/rooms`, and `/rooms/{roomId}/members`. `list` on `/rooms/{roomId}/messages` requires `isRoomMember(roomId)` (single constant-path `exists()` lookup).

## 2. The "Dirty Dozen" Attack Payloads (All MUST return `PERMISSION_DENIED`)
1. **Unauthenticated read of private sync**: `GET /users/alice/private/sync` with `auth = null`.
2. **Cross-user private sync read**: `GET /users/alice/private/sync` signed in as `bob`.
3. **Email-unverified write**: `CREATE /users/bob/private/sync` with `email_verified = false`.
4. **Identity spoofing on message**: `CREATE /rooms/AB12C/messages/m1` signed in as `bob` with `{ byUid: "alice", ... }`.
5. **Shadow / ghost field injection**: `CREATE /rooms/AB12C` with extra field `{ isAdmin: true }`.
6. **Room creation without atomic owner member**: `CREATE /rooms/AB12C` alone (no batched member doc).
7. **Self-promotion to owner on join**: `CREATE /rooms/AB12C/members/bob` with `{ role: "owner", joinHash: "..." }`.
8. **Joining room with wrong `joinHash`**: `CREATE /rooms/AB12C/members/bob` with random 64-hex `joinHash`.
9. **Non-member message read/list**: `LIST /rooms/AB12C/messages` signed in as `mallory` (not in `members`).
10. **Resurrecting a deleted message**: `UPDATE /rooms/AB12C/messages/m1` setting `{ deleted: false, updatedAt: serverTimestamp() }` when existing `deleted == true`.
11. **Value poisoning / 1MB cipher**: `CREATE /rooms/AB12C/messages/m2` with `cipher` length `30000` (> `24000` cap) or invalid `roomId` length `1500`.
12. **Client timestamp forgery**: `CREATE /rooms/AB12C/messages/m3` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
