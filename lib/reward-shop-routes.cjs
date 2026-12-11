'use strict';

const { createHash } = require('node:crypto');
const { readList, readJson, readRewardState, transact } = require('./reward-store.cjs');
const { checkOff } = require('./chore-mutations.cjs');
const { demand, requireInt, initializeWallet, previewOpening, adjustWallet, walletFor } = require('./reward-wallet.cjs');
const { childView, changeRequest, requestReward, saveReward, setGoal, goalEvent, requestEvent } = require('./reward-shop.cjs');

const PREFIX = '/beacon-api/reward-shop/';
const SETTINGS = 'beacon-settings.json';

function publicState(state) {
  return { managed: !!state, enabled: Boolean(state?.enabled), revision: state?.revision ?? 0, timeZone: state?.timeZone ?? null };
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
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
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
  const { dataDir, profiles, authenticate, collectBody, send, postChoreEffects, postRewardEvents } = deps;
  return async (req, res, pathname) => {
    const reply = (status, body, headers) => send(res, status, body, headers);
    try {
      const action = pathname.slice(PREFIX.length);
      const auth = authenticate(req);
      demand(auth.ok, 'Pair this display first.', 401);
      if (req.method === 'GET' && action === 'access') {
        const state = readRewardState(dataDir);
        const actor = profiles.actor(req, auth, state);
        const pendingCount = actor?.role === 'parent' ? state?.requests.filter((entry) => entry.status === 'pending').length ?? 0 : undefined;
        reply(200, { ...publicState(state), actor, pendingCount });
        return;
      }
      if (req.method === 'GET' && action === 'view') {
        const state = readRewardState(dataDir);
        demand(state?.enabled, 'The Reward Shop is closed.', 403);
        const actor = profiles.actor(req, auth, state);
        demand(actor?.role === 'child', 'Unlock a child profile to see its wallet.', 403);
        reply(200, { ...childView(state, actor.id, new Date()), hideUnaffordable: state.hideUnaffordable });
        return;
      }
      if (req.method === 'GET' && action === 'admin') {
        const state = readRewardState(dataDir);
        demand(profiles.actor(req, auth, state)?.role === 'parent', 'Unlock Parent Mode to continue.', 403);
        if (!state) return reply(200, { ...publicState(null) });
        const children = readList(dataDir, 'beacon_family_members.json').filter((member) => member.role === 'child')
          .map(({ id, name, avatar }) => ({ id, name, avatar, ...childView(state, id, new Date()) }));
        reply(200, {
          ...publicState(state), parentTimeoutMinutes: state.parentTimeoutMinutes, hideUnaffordable: state.hideUnaffordable,
          notifications: state.notifications, categories: state.categories, catalogue: state.catalogue, requests: state.requests,
          children,
        });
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

      const notices = [];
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

        if (action === 'request' || action === 'transition' || action === 'goal') {
          demand(state.enabled, 'The Reward Shop is closed.', 403);
          const actor = requireActor(profiles, req, auth, state);
          return once(state, actor, action, input, () => {
            if (action === 'goal') return setGoal(state, actor, input.rewardId);
            const target = state.requests.find((entry) => entry.id === input.id)?.childId ?? actor.id;
            const before = walletFor(state, target).available;
            const request = action === 'request' ? requestReward(state, { ...input, actor, now })
              : changeRequest(state, { ...input, actor, now });
            if (state.notifications) {
              if (action === 'request') notices.push(requestEvent(request, 'requested'));
              if (['approved', 'declined', 'fulfilled'].includes(request.status)) notices.push(requestEvent(request, request.status));
              const achieved = goalEvent(state, request.childId, before, now);
              if (achieved) notices.push(achieved);
            }
            return request;
          });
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
          return once(state, actor, action, input, () => {
            const before = walletFor(state, input.childId).available;
            const wallet = action === 'opening'
              ? initializeWallet(state, { ...input, actorId: actor.id, now, payouts: readList(dataDir, 'beacon_payouts.json') })
              : adjustWallet(state, { ...input, actorId: actor.id, now, bonus: input.bonus === true });
            const achieved = goalEvent(state, input.childId, before, now);
            if (achieved) notices.push(achieved);
            return wallet;
          });
        }
        if (action === 'catalogue') {
          const children = readList(dataDir, 'beacon_family_members.json').filter((member) => member.role === 'child');
          return once(state, actor, action, input, () => saveReward(state, input, children.map((member) => member.id), now));
        }
        if (action === 'categories') {
          return once(state, actor, action, input, () => {
            demand(Array.isArray(input.categories) && input.categories.length > 0 && input.categories.length <= 24
              && input.categories.every((name) => typeof name === 'string' && name.trim() && name.length <= 40),
            'Enter 1–24 short category names.', 400);
            state.categories = Array.from(new Set(input.categories.map((name) => name.trim())));
            return state.categories;
          });
        }
        demand(false, 'Unknown Reward Shop action.', 404);
      }, { create: action === 'configure' });

      if (action === 'chore' && value.managed) {
        if (!value.repeat) void postChoreEffects(value);
        reply(200, { managed: true, changed: value.changed, completion: value.completion });
      } else {
        reply(200, value);
        if (notices.length) void postRewardEvents(notices);
      }
    } catch (error) {
      if (!res.headersSent) reply(error.status || 500, { error: error.status ? error.message : 'Beacon could not save Reward Shop data.' });
    }
  };
}

module.exports = { PREFIX, createRewardRoutes, requireActor, once };
