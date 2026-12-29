'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { readList, readJson, readRewardState, transact } = require('./reward-store.cjs');
const { catalogueFor, choreViews, changeClaim, validateCatalogue } = require('./chore-catalogue.cjs');
const { checkOff } = require('./chore-mutations.cjs');
const { kidsGrant, setKidsMode } = require('./kids-mode.cjs');
const { demand, requireInt, initializeWallet, previewOpening, adjustWallet, walletFor, rewardCurrency } = require('./reward-wallet.cjs');
const { childView, changeRequest, requestReward, saveReward, setGoal, goalEvent, requestEvent } = require('./reward-shop.cjs');

const PREFIX = '/beacon-api/reward-shop/';
const SETTINGS = 'beacon-settings.json';

function publicState(state, currencySymbol) {
  return { managed: !!state, enabled: Boolean(state?.enabled), revision: state?.revision ?? 0, timeZone: state?.timeZone ?? null, currencySymbol };
}

function validateTimeZone(zone) {
  demand(typeof zone === 'string' && zone.length <= 100, 'Enter an IANA timezone.', 400);
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); }
  catch { demand(false, 'Enter a valid IANA timezone.', 400); }
  return zone;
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

function editChores(chores, { operation, id, changes, expected }) {
  demand(typeof id === 'string' && id.length > 0 && id.length <= 120, 'Choose a valid chore.', 400);
  const index = chores.findIndex((entry) => entry.id === id);
  const current = chores[index];
  if (operation === 'delete') {
    if (!current) return { chore: null, changed: false };
    demand(isDeepStrictEqual(current, expected), 'This chore changed on another device. Close and reopen it to review the latest details.');
    chores.splice(index, 1);
    return { chore: null, changed: true };
  }
  demand(['create', 'update'].includes(operation) && changes && typeof changes === 'object' && !Array.isArray(changes),
    'Enter a valid chore change.', 400);
  const chore = { ...(operation === 'update' ? current : undefined), ...changes, id };
  demand(typeof chore.name === 'string' && chore.name.trim() && ['daily', 'weekly', 'once'].includes(chore.frequency)
    && Number.isSafeInteger(chore.value_cents) && chore.value_cents >= 0 && Array.isArray(chore.assigned_to)
    && chore.assigned_to.every((entry) => typeof entry === 'string'), 'Enter a valid chore name, value, schedule and assignees.', 400);
  validateCatalogue(chore);
  if (isDeepStrictEqual(chore, current)) return { chore: current, changed: false };
  if (operation === 'create') {
    demand(!current, 'A chore with that ID already exists.');
    chores.push(chore);
  } else {
    demand(current && isDeepStrictEqual(current, expected), 'This chore changed on another device. Close and reopen it to review the latest details.');
    chores[index] = chore;
  }
  return { chore, changed: true };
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
  const { dataDir, profiles, authenticate, collectBody, send, postChoreEffects, postRewardEvents, writeChores, writeCompletions } = deps;
  const currentCurrency = () => rewardCurrency(readJson(dataDir, SETTINGS, {}));
  const shopView = (state, id) => ({
    ...childView(state, id, new Date()), hideUnaffordable: state.hideUnaffordable, currencySymbol: currentCurrency(),
  });

  // A selection is valid for one Kids Mode operation only. Never mint a
  // profile session or fall back to a PIN session on a shared display.
  function kidsChild(req, state, memberId, members) {
    const auth = authenticate(req);
    const device = kidsGrant(req, auth, state);
    demand(device && !profiles.actor(req, auth, state) && !profiles.guest(req, auth),
      'Enter Kids Mode on an authorised display.', 403);
    const child = members.find((member) => member.id === memberId);
    demand(typeof memberId === 'string' && memberId && child?.role === 'child', 'Choose a child profile.', 403);
    return { actor: { id: memberId, role: 'child' }, actorId: 'kids:' + device };
  }

  return async (req, res, pathname) => {
    const reply = (status, body, headers) => send(res, status, body, headers);
    try {
      const action = pathname.slice(PREFIX.length);
      const auth = authenticate(req);
      demand(auth.ok, 'Pair this display first.', 401);
      if (req.method === 'GET' && action === 'access') {
        const state = readRewardState(dataDir);
        const actor = profiles.actor(req, auth, state);
        const guest = state ? profiles.guest(req, auth) : null;
        const kidsMode = Boolean(kidsGrant(req, auth, state));
        // Paired displays and verified HA ingress may read the family board
        // even while locked. Guest sessions and automation tokens cannot.
        const showChores = state && !guest && (auth.via === 'ingress' || (auth.session?.id && auth.session.kind !== 'token'));
        const members = showChores ? readList(dataDir, 'beacon_family_members.json') : [];
        const wallets = state && actor
          ? members.filter((member) => member.role === 'child'
            && (actor.role === 'parent' || actor.id === member.id)).map(({ id }) => {
            const { available, initialized } = walletFor(state, id);
            return { memberId: id, available, initialized };
          }) : undefined;
        const pending = actor?.role === 'parent' ? state?.requests.filter((entry) => entry.status === 'pending') ?? [] : undefined;
        const approvalTasks = state?.enabled && pending?.length ? {
          assignedParentIds: members
            .filter((member) => member.role === 'parent')
            .map((member) => member.id),
          requests: pending.map(({ id, childId, rewardName, price }) => ({ id, childId, rewardName, price })),
        } : undefined;
        const settings = readJson(dataDir, SETTINGS, {});
        const views = showChores ? choreViews(state, {
          chores: readList(dataDir, 'beacon_chores.json'), members, actor, settings, kidsMode, now: new Date(),
        }) : {};
        reply(200, { ...publicState(state, rewardCurrency(settings)), actor, ...views, wallets, guest, kidsMode,
          guestConfigured: Boolean(state && profiles.guestConfigured()), pendingCount: pending?.length, approvalTasks });
        return;
      }
      if (req.method === 'GET' && action === 'view') {
        const state = readRewardState(dataDir);
        demand(state?.enabled, 'The Reward Shop is closed.', 403);
        const actor = profiles.actor(req, auth, state);
        demand(actor?.role === 'child', 'Unlock a child profile to see its wallet.', 403);
        reply(200, shopView(state, actor.id));
        return;
      }
      if (req.method === 'GET' && action === 'admin') {
        const state = readRewardState(dataDir);
        demand(profiles.actor(req, auth, state)?.role === 'parent', 'Unlock Parent Mode to continue.', 403);
        const currency = currentCurrency();
        if (!state) return reply(200, publicState(null, currency));
        const children = readList(dataDir, 'beacon_family_members.json').filter((member) => member.role === 'child')
          .map(({ id, name, avatar }) => ({ id, name, avatar, ...childView(state, id, new Date()) }));
        reply(200, {
          ...publicState(state, currency), parentTimeoutMinutes: state.parentTimeoutMinutes, hideUnaffordable: state.hideUnaffordable,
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
      if (action === 'kids-view' || action === 'kids-catalogue') {
        const state = readRewardState(dataDir);
        const members = readList(dataDir, 'beacon_family_members.json');
        const { actor } = kidsChild(req, state, input.memberId, members);
        if (action === 'kids-view') {
          demand(state.enabled, 'The Reward Shop is closed.', 403);
          return reply(200, shopView(state, actor.id));
        }
        return reply(200, catalogueFor(state, {
          actor, members, chores: readList(dataDir, 'beacon_chores.json'), settings: readJson(dataDir, SETTINGS, {}), now: new Date(),
        }));
      }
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
      const setupKidsMode = action === 'kids-mode' && input.enabled === true && input.setup === true;
      const value = await transact(dataDir, async (state) => {
        if (action === 'kids-mode') {
          requireActor(profiles, req, auth, state, 'parent');
          demand(state, 'Set up managed chores first.', 409);
          if (setupKidsMode && state.revision === 0) state.timeZone = validateTimeZone(input.timeZone);
          return { value: setKidsMode(req, auth, state, input.enabled), changed: true };
        }
        if (action === 'chore-edit') {
          if (state) requireActor(profiles, req, auth, state, 'parent');
          const chores = readList(dataDir, 'beacon_chores.json');
          const previous = chores.find((entry) => entry.id === input.id);
          const result = editChores(chores, input);
          demand(state || !result.chore?.catalogue, 'Set up managed chores first.', 403);
          const claimFields = ['catalogue', 'assigned_to', 'frequency', 'weekday', 'due_date', 'max_completions'];
          if (result.changed && state?.choreClaims && claimFields.some((field) =>
            !isDeepStrictEqual(previous?.[field], result.chore?.[field]))) {
            state.choreClaims = state.choreClaims.filter((entry) => entry.choreId !== input.id);
          }
          if (result.changed && previous && previous.value_cents !== result.chore?.value_cents) {
            const completions = state?.completions ?? readList(dataDir, 'beacon_completions.json');
            let captured = false;
            for (const completion of completions) {
              if (completion.chore_id !== previous.id || completion.value_at_completion_cents !== undefined
                || completion.earned_stars !== undefined || completion.earned_cents !== undefined) continue;
              completion.value_at_completion_cents = previous.value_cents;
              captured = true;
            }
            if (captured && !state) await writeCompletions(completions);
          }
          if (result.changed) await writeChores(chores);
          return { value: { chore: result.chore }, changed: result.changed };
        }
        if (action === 'chore' && !state) return { value: { managed: false }, changed: false };
        demand(state, 'Reward Shop has not been set up.', 404);
        const now = new Date();
        if (action === 'chore-claim' || action === 'kids-chore-claim') {
          const members = readList(dataDir, 'beacon_family_members.json');
          const context = action === 'kids-chore-claim'
            ? kidsChild(req, state, input.memberId, members)
            : { actor: requireActor(profiles, req, auth, state) };
          const result = once(state, context.actor, action, input, () => changeClaim(state, {
            chores: readList(dataDir, 'beacon_chores.json'), members, ...context,
            settings: readJson(dataDir, SETTINGS, {}), now,
          }, input));
          return { ...result, value: { ...result.value, managed: true, repeat: !result.changed } };
        }
        if (action === 'chore' || action === 'kids-chore') {
          const { choreId, memberId } = input;
          demand(typeof choreId === 'string' && typeof memberId === 'string', 'Choose a valid chore and member.', 400);
          const chores = readList(dataDir, 'beacon_chores.json');
          const members = readList(dataDir, 'beacon_family_members.json');
          const chore = chores.find((entry) => entry.id === choreId);
          const guest = input.by === 'guest' ? profiles.guest(req, auth) : null;
          let actor;
          if (action === 'kids-chore') {
            const context = kidsChild(req, state, memberId, members);
            demand(!input.undo && !input.by, 'Choose a chore assigned to this child.', 403);
            actor = { id: context.actorId };
            if (input.catalogueId !== undefined) {
              // The device can only finish an already claimed occurrence.
              // Retain the device as the audit actor and credit the child.
              const result = once(state, actor, action, input, () => changeClaim(state, {
                chores, members, settings: readJson(dataDir, SETTINGS, {}), ...context, now,
              }, { operation: 'complete', id: input.catalogueId, choreId, memberId }));
              return { ...result, value: { ...result.value, managed: true, repeat: !result.changed } };
            }
            demand(chore?.assigned_to.includes(memberId), 'Choose a chore assigned to this child.', 403);
          } else {
            actor = guest ?? requireActor(profiles, req, auth, state);
            demand(actor.role === 'parent' || (guest && (!chore?.assigned_to.length || chore.assigned_to.includes(memberId)))
              || (actor.id === memberId && chore?.assigned_to.includes(actor.id)),
              'This chore is assigned to a different profile.', 403);
          }
          const result = once(state, actor, action, input, () => {
            const mutation = checkOff(state, { chores, members, settings: readJson(dataDir, SETTINGS, {}),
              choreId, memberId, undo: input.undo === true, by: guest ? 'guest' : undefined, now, actorId: actor.id });
            return { managed: true, ...mutation };
          });
          return { ...result, value: { ...result.value, repeat: !result.changed } };
        }

        const kidsReward = ['kids-request', 'kids-transition', 'kids-goal'].includes(action);
        if (kidsReward || action === 'request' || action === 'transition' || action === 'goal') {
          demand(state.enabled, 'The Reward Shop is closed.', 403);
          const actor = kidsReward
            ? kidsChild(req, state, input.memberId, readList(dataDir, 'beacon_family_members.json')).actor
            : requireActor(profiles, req, auth, state);
          const operation = kidsReward ? action.slice('kids-'.length) : action;
          return once(state, actor, action, input, () => {
            if (operation === 'goal') return setGoal(state, actor, input.rewardId);
            const target = state.requests.find((entry) => entry.id === input.id)?.childId ?? actor.id;
            const before = walletFor(state, target).available;
            const request = operation === 'request' ? requestReward(state, { ...input, actor, now })
              : changeRequest(state, { ...input, actor, now });
            if (state.notifications) {
              const currency = currentCurrency();
              if (operation === 'request') notices.push(requestEvent(request, 'requested', currency));
              if (['approved', 'declined', 'fulfilled'].includes(request.status)) notices.push(requestEvent(request, request.status, currency));
              const achieved = goalEvent(state, request.childId, before, now, currency);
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
            if (input.timeZone !== undefined) state.timeZone = validateTimeZone(input.timeZone);
            return publicState(state, currentCurrency());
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
            const achieved = goalEvent(state, input.childId, before, now, currentCurrency());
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
      }, { create: action === 'configure' || setupKidsMode });

      if (action === 'kids-mode') {
        // Disabling the shared display must not leave Parent Mode unlocked.
        const cookies = input.enabled ? value : [value, profiles.lock(req)];
        reply(200, { kidsMode: input.enabled }, { 'Set-Cookie': cookies });
      } else if ((action === 'chore' || action === 'kids-chore'
        || ((action === 'chore-claim' || action === 'kids-chore-claim') && input.operation === 'complete')) && value.managed) {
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
