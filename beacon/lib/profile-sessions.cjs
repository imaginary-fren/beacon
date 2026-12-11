'use strict';

const { randomBytes } = require('node:crypto');
const { readCookie, clientIp, retryAfterSeconds } = require('./device-auth.cjs');
const { requestIsSecure } = require('./device-sessions.cjs');
const { verifyFamilyPin } = require('./family-pins.cjs');
const { buildPairAttemptCookie, newAttemptId, normalizeAttemptId, PAIR_ATTEMPT_COOKIE } = require('./pairing-rate-limit.cjs');
const { readList } = require('./reward-store.cjs');
const { demand } = require('./reward-wallet.cjs');

const PROFILE_COOKIE = 'beacon_profile';
const CHILD_IDLE_MS = 12 * 60 * 60 * 1000;

function createProfileSessions({ dataDir, limiter, now = Date.now }) {
  const sessions = new Map();
  const deviceKey = (auth) => auth?.ok && (auth.session?.kind !== 'token') && (auth.session?.id || auth.via);
  const idleTime = (session, state) => session.role === 'parent' ? (state?.parentTimeoutMinutes ?? 5) * 60_000 : CHILD_IDLE_MS;

  function actor(req, auth, state, touch = false) {
    const key = readCookie(req, PROFILE_COOKIE);
    const session = sessions.get(key);
    if (!session || !deviceKey(auth) || session.device !== deviceKey(auth)) return null;
    if (now() - session.lastActive >= idleTime(session, state)) {
      sessions.delete(key);
      return null;
    }
    const member = readList(dataDir, 'beacon_family_members.json').find((entry) => entry.id === session.id);
    if (!member || member.role !== session.role || member.pinHash !== session.pinHash) {
      sessions.delete(key);
      return null;
    }
    if (touch) session.lastActive = now();
    return { id: session.id, role: session.role, expiresAt: session.lastActive + idleTime(session, state) };
  }

  function cookie(req, token = '') {
    return `${PROFILE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict`
      + (token ? '' : '; Max-Age=0') + (requestIsSecure(req) ? '; Secure' : '');
  }

  async function unlock(req, auth, input, state, reply) {
    demand(deviceKey(auth), 'Pair this display before choosing a profile.', 401);
    const ip = clientIp(req);
    const attemptId = normalizeAttemptId(readCookie(req, PAIR_ATTEMPT_COOKIE)) || newAttemptId();
    const attemptCookie = buildPairAttemptCookie(attemptId, { secure: requestIsSecure(req) });
    const gate = limiter.check(ip, attemptId);
    if (!gate.ok) {
      const wait = retryAfterSeconds(gate.retryAfterMs);
      return reply(429, { error: 'Too many attempts. Try again shortly.' }, { 'Retry-After': String(wait), 'Set-Cookie': attemptCookie });
    }
    const id = typeof input.memberId === 'string' ? input.memberId : '';
    const pin = typeof input.pin === 'string' && /^\d{4,6}$/.test(input.pin) ? input.pin : '';
    const before = readList(dataDir, 'beacon_family_members.json').find((entry) => entry.id === id);
    const verified = id && pin ? await verifyFamilyPin(dataDir, pin, id, { unique: true }) : null;
    const member = verified?.ok && readList(dataDir, 'beacon_family_members.json').find((entry) => entry.id === id);
    if (!member || member.pinHash !== before?.pinHash || !['child', 'parent'].includes(member.role)) {
      limiter.fail(ip, attemptId);
      return reply(403, { error: 'Enter the unique PIN for that profile.' }, { 'Set-Cookie': attemptCookie });
    }
    limiter.success(ip, attemptId);
    const token = randomBytes(32).toString('base64url');
    for (const [key, old] of sessions) {
      if (now() - old.lastActive >= idleTime(old, state)) sessions.delete(key);
    }
    sessions.delete(readCookie(req, PROFILE_COOKIE));
    const session = { id, role: member.role, pinHash: member.pinHash, device: deviceKey(auth), lastActive: now() };
    sessions.set(token, session);
    return reply(200, { actor: { id, role: member.role, expiresAt: session.lastActive + idleTime(session, state) } },
      { 'Set-Cookie': [attemptCookie, cookie(req, token)] });
  }

  function lock(req) {
    sessions.delete(readCookie(req, PROFILE_COOKIE));
    return cookie(req);
  }

  return { actor, unlock, lock };
}

module.exports = { createProfileSessions };
