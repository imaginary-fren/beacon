// @vitest-environment node
import { expect, it } from 'vitest';
import { kidsGrant, setKidsMode } from '../../lib/kids-mode.cjs';

it('isolates browsers on the same trusted ingress and excludes access tokens', () => {
  const state = {};
  const ingress = { ok: true, via: 'ingress' };
  const browser = (cookie = '') => ({ headers: { cookie }, socket: { encrypted: true } });
  const enable = () => setKidsMode(browser(), ingress, state, true);
  const header = enable();
  expect(header).toContain('; Secure');
  const one = browser(header.split(';')[0]);
  const two = browser(enable().split(';')[0]);
  expect(kidsGrant(browser(), ingress, state)).toBeNull();
  expect(kidsGrant(one, ingress, state)).toBeTruthy();
  expect(kidsGrant(one, { ok: false }, state)).toBeNull();
  expect(kidsGrant(one, { ok: true, via: 'session', session: { kind: 'token', id: 'ingress' } }, state)).toBeNull();
  expect(kidsGrant(one, ingress, state)).not.toBe(kidsGrant(two, ingress, state));
  setKidsMode(one, ingress, state, false);
  expect(kidsGrant(one, ingress, state)).toBeNull();
  expect(kidsGrant(two, ingress, state)).toBeTruthy();
});
