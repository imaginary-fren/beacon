'use strict';

const { randomBytes } = require('node:crypto');
const { readCookie } = require('./device-auth.cjs');
const { hashToken, requestIsSecure, SESSION_MAX_AGE_SEC } = require('./device-sessions.cjs');
const { demand } = require('./reward-wallet.cjs');

const COOKIE = 'beacon_kids';

// Ingress has no per-device session ID. Bind a separate browser secret to
// the verified transport in both cases, never to a client-supplied device ID.
function grantId(auth, secret) {
  const device = auth.via === 'ingress' ? 'ingress' : auth.session?.kind !== 'token' && auth.session?.id;
  return auth.ok && device && secret ? hashToken(device + ':' + secret) : null;
}

function kidsGrant(req, auth, state) {
  const id = grantId(auth, readCookie(req, COOKIE));
  return id && state?.kidsDevices?.[id] > Date.now() ? id : null;
}

function setKidsMode(req, auth, state, enabled) {
  demand(typeof enabled === 'boolean', 'Choose whether to enable Kids Mode.', 400);
  const secret = enabled ? randomBytes(32).toString('base64url') : '';
  const id = grantId(auth, secret);
  demand(!enabled || id, 'Choose a shared display.', 403);
  const previous = kidsGrant(req, auth, state);
  const now = Date.now();
  const devices = state.kidsDevices ??= {};
  for (const [key, expiry] of Object.entries(devices)) {
    if (key === previous || expiry <= now) delete devices[key];
  }
  if (enabled) devices[id] = now + SESSION_MAX_AGE_SEC * 1000;
  return `${COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${enabled ? SESSION_MAX_AGE_SEC : 0}`
    + (requestIsSecure(req) ? '; Secure' : '');
}

module.exports = { kidsGrant, setKidsMode };
