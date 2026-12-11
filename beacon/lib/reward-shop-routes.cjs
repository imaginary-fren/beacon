'use strict';

const { readList, readJson, readRewardState, transact } = require('./reward-store.cjs');
const { checkOff } = require('./chore-mutations.cjs');
const { demand, requireInt, initializeWallet, previewOpening, adjustWallet } = require('./reward-wallet.cjs');
const { childView, changeRequest, requestReward } = require('./reward-shop.cjs');

const PREFIX = '/beacon-api/reward-shop/';
const SETTINGS = 'beacon-settings.json';

function publicState(state) {
  return { managed: !!state, enabled: Boolean(state?.enabled), revision: state?.revision ?? 0 };
}

function requireActor(profiles, req, auth, state, role) {
  const actor = profiles.actor(req, auth, state, true);
  demand(actor && (!role || actor.role === role), role === 'parent' ? 'Unlock Parent Mode to continue.' : 'Unlock a family profile to continue.', 403);
  return actor;
}

function requireChild(dataDir, id) {
  demand(readList(dataDir, 'beacon_family_members.json').some((member) => member.id === id && member.role === 'child'),
    'Choose a child profile.', 400);
}

function once(state, actor, action, input, run) {
  demand(typeof input.key === 'string' && /^[A-Za-z0-9_-]{12,90}$/.test(input.key), 'An operation identifier is required.', 400);
  const key = JSON.stringify([actor.id, action, input.key]);
  const fingerprint = JSON.stringify(input);
  const previous = state.operations[key];
  if (previous) {
    demand(previous.fingerprint === fingerprint, 'That operation identifier has already been used.');
    return { value: previous.value, changed: false };
  }
  const value = run();
  state.operations[key] = { fingerprint, value };
  return { value, changed: true };
}

function createRewardRoutes(deps) {
  const { dataDir, profiles, authenticate, collectBody, send, postChoreEffects } = deps;
  return async (req, res, pathname) => {
    const reply = (status, body, headers) => send(res, status, body, headers);
    try {
      const action = pathname.slice(PREFIX.length);
      const auth = authenticate(req);
      demand(auth.ok, 'Pair this display first.', 401);
      if (req.method === 'GET' && action === 'access') {
        const state = readRewardState(dataDir);
        reply(200, { ...publicState(state), actor: profiles.actor(req, auth, state) });
        return;
      }
      if (req.method === 'GET' && action === 'view') {
        const state = readRewardState(dataDir);
        demand(state?.enabled, 'The Reward Shop is closed.', 403);
        const actor = profiles.actor(req, auth, state);
        demand(actor?.role === 'child', 'Unlock a child profile to see its wallet.', 403);
        reply(200, childView(state, actor.id, new Date()));
        return;
      }
      demand(req.method === 'POST', 'Method not allowed.', 405);
      demand(/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '')),
        'Expected JSON.', 415);
      let input;
      try { input = JSON.parse((await collectBody(req, 1024 * 1024)).toString('utf8')); }
      catch { demand(false, 'Invalid request body.', 400); }
      demand(input && typeof input === 'object' && !Array.isArray(input), 'Expected a request object.', 400);
      if (action === 'unlock') {
        await profiles.unlock(req, auth, input, readRewardState(dataDir), reply);
        return;
      }
      if (action === 'lock') {
        reply(200, { actor: null }, { 'Set-Cookie': profiles.lock(req) });
        return;
      }
      if (action === 'activity') {
        const state = readRewardState(dataDir);
        reply(200, { actor: profiles.actor(req, auth, state, true) });
        return;
      }

      const value = await transact(dataDir, (state) => {
        if (action === 'chore' && !state) return { value: { managed: false }, changed: false };
        demand(state, 'Reward Shop has not been set up.', 404);
        const now = new Date();
        if (action === 'chore') {
          const actor = requireActor(profiles, req, auth, state);
          const { choreId, memberId } = input;
          demand(typeof choreId === 'string' && typeof memberId === 'string', 'Choose a valid chore and member.', 400);
          const chores = readList(dataDir, 'beacon_chores.json');
          const members = readList(dataDir, 'beacon_family_members.json');
          const chore = chores.find((entry) => entry.id === choreId);
          demand(actor.role === 'parent' || (actor.id === memberId && chore?.assigned_to.includes(actor.id)),
            'This chore is assigned to a different profile.', 403);
          const result = once(state, actor, action, input, () => {
            const mutation = checkOff(state, { chores, members, settings: readJson(dataDir, SETTINGS, {}),
              choreId, memberId, undo: input.undo === true, by: input.by === 'guest' ? 'guest' : undefined, now, actorId: actor.id });
            return { managed: true, ...mutation };
          });
          return { ...result, value: { ...result.value, repeat: !result.changed } };
        }

        if (action === 'request' || action === 'transition') {
          demand(state.enabled, 'The Reward Shop is closed.', 403);
          const actor = requireActor(profiles, req, auth, state);
          return once(state, actor, action, input, () => action === 'request'
            ? requestReward(state, { ...input, actor, now })
            : changeRequest(state, { ...input, actor, now }));
        }
        const actor = requireActor(profiles, req, auth, state, 'parent');
        if (action === 'configure') {
          return once(state, actor, action, input, () => {
            if (input.parentTimeoutMinutes !== undefined) state.parentTimeoutMinutes = requireInt(input.parentTimeoutMinutes, 1, 60);
            if (typeof input.enabled === 'boolean') state.enabled = input.enabled;
            if (typeof input.hideUnaffordable === 'boolean') state.hideUnaffordable = input.hideUnaffordable;
            if (typeof input.notifications === 'boolean') state.notifications = input.notifications;
            if (input.timeZone !== undefined) {
              demand(typeof input.timeZone === 'string' && input.timeZone.length <= 100, 'Enter an IANA timezone.', 400);
              try { new Intl.DateTimeFormat('en', { timeZone: input.timeZone }); }
              catch { demand(false, 'Enter a valid IANA timezone.', 400); }
              state.timeZone = input.timeZone;
            }
            return publicState(state);
          });
        }
        if (action === 'opening-preview') {
          requireChild(dataDir, input.childId);
          const preview = previewOpening(state, input.childId, readList(dataDir, 'beacon_payouts.json'));
          const { amounts, ...summary } = preview;
          return { value: summary, changed: false };
        }
        if (action === 'opening' || action === 'adjust') {
          requireChild(dataDir, input.childId);
          return once(state, actor, action, input, () => action === 'opening'
            ? initializeWallet(state, { ...input, actorId: actor.id, now, payouts: readList(dataDir, 'beacon_payouts.json') })
            : adjustWallet(state, { ...input, actorId: actor.id, now, bonus: input.bonus === true }));
        }
        demand(false, 'Unknown Reward Shop action.', 404);
      }, { create: action === 'configure' });

      if (action === 'chore' && value.managed) {
        if (!value.repeat) void postChoreEffects(value);
        reply(200, { managed: true, changed: value.changed, completion: value.completion });
      } else {
        reply(200, value);
      }
    } catch (error) {
      if (!res.headersSent) reply(error.status || 500, { error: error.status ? error.message : 'Beacon could not save Reward Shop data.' });
    }
  };
}

module.exports = { PREFIX, createRewardRoutes, requireActor, once };
