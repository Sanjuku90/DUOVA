// Security rules test suite specification for DUOVA Firestore rules.
// Requires @firebase/rules-unit-testing + Firestore Emulator to execute locally.
// Verifies all 12 "Dirty Dozen" attack payloads return PERMISSION_DENIED.

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read of private sync', op: 'GET', path: '/users/alice/private/sync', auth: null, expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-user private sync read', op: 'GET', path: '/users/alice/private/sync', auth: { uid: 'bob', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Email-unverified write', op: 'CREATE', path: '/users/bob/private/sync', auth: { uid: 'bob', email_verified: false }, expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Identity spoofing on message', op: 'CREATE', path: '/rooms/AB12C/messages/m1', payload: { byUid: 'alice' }, auth: { uid: 'bob', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection on room', op: 'CREATE', path: '/rooms/AB12C', payload: { isAdmin: true }, auth: { uid: 'alice', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Room creation without atomic owner member', op: 'CREATE', path: '/rooms/AB12C', auth: { uid: 'alice', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Self-promotion to owner on join', op: 'CREATE', path: '/rooms/AB12C/members/bob', payload: { role: 'owner' }, auth: { uid: 'bob', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Joining room with wrong joinHash', op: 'CREATE', path: '/rooms/AB12C/members/bob', payload: { role: 'member', joinHash: '0'.repeat(64) }, auth: { uid: 'bob', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Non-member message list', op: 'LIST', path: '/rooms/AB12C/messages', auth: { uid: 'mallory', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Resurrecting a deleted message', op: 'UPDATE', path: '/rooms/AB12C/messages/m1', payload: { deleted: false }, auth: { uid: 'alice', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning oversized cipher', op: 'CREATE', path: '/rooms/AB12C/messages/m2', payload: { cipher: { v: 1, iv: 'a'.repeat(16), ct: 'x'.repeat(30000) } }, auth: { uid: 'alice', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Client timestamp forgery', op: 'CREATE', path: '/rooms/AB12C/messages/m3', payload: { createdAt: '2020-01-01T00:00:00Z' }, auth: { uid: 'alice', email_verified: true }, expected: 'PERMISSION_DENIED' },
];
