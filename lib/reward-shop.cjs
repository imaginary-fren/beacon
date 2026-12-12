'use strict';

const { randomUUID } = require('node:crypto');
const { append, demand, objectKey, requireInt, requireAmount, walletFor, STAR_CURRENCY } = require('./reward-wallet.cjs');

const DAY_MS = 86_400_000;
const consumesStock = (request) => ['pending', 'approved', 'fulfilled'].includes(request.status)
  || (request.status === 'refunded' && Boolean(request.fulfilledAt));

function eligible(reward, childId) {
  return reward.eligibleIds.length === 0 || reward.eligibleIds.includes(childId);
}

function unavailableReason(state, reward, childId, now) {
  if (reward.archived || !eligible(reward, childId)) return 'This reward is no longer available.';
  if (reward.startsAt && now < new Date(reward.startsAt)) return 'This reward is coming soon.';
  if (reward.endsAt && now >= new Date(reward.endsAt)) return 'This reward has ended.';
  const active = state.requests.filter((entry) => entry.rewardId === reward.id && consumesStock(entry));
  const own = active.filter((entry) => entry.childId === childId);
  if (own.some((entry) => entry.status === 'pending')) return 'You already have a pending request.';
  if (reward.stock !== undefined && active.length >= reward.stock) return 'Out of stock.';
  if (reward.globalLimit !== undefined && active.length >= reward.globalLimit) return 'All available rewards have been claimed.';
  if (reward.childLimit !== undefined && own.length >= reward.childLimit) return 'You have reached the limit for this reward.';
  if (reward.cooldownDays && own.some((entry) => now - Date.parse(entry.createdAt) < reward.cooldownDays * DAY_MS)) {
    return 'This reward will be available again after its cooldown.';
  }
  return undefined;
}

function requestReward(state, { actor, rewardId, now }) {
  demand(state.enabled, 'The Reward Shop is closed.', 403);
  demand(actor.role === 'child', 'Choose a child profile to request a reward.', 403);
  const reward = state.catalogue.find((item) => item.id === rewardId);
  demand(reward && eligible(reward, actor.id), 'That reward is unavailable.', 404);
  const unavailable = unavailableReason(state, reward, actor.id, now);
  demand(!unavailable, unavailable);
  const wallet = walletFor(state, actor.id);
  demand(wallet.initialized, 'Ask a parent to set up your reward wallet.');
  demand(wallet.available >= reward.cost, 'Keep saving. Your available balance is too low.');

  const request = {
    id: randomUUID(), childId: actor.id, rewardId, rewardName: reward.name, price: reward.cost,
    status: 'pending', createdAt: now.toISOString(), updatedAt: now.toISOString(), transactions: [],
  };
  request.transactions.push(append(state, { childId: actor.id, type: 'reserve', amount: request.price,
    source: request.id, actorId: actor.id, reason: request.rewardName, now }));
  state.requests.push(request);
  if (!reward.requiresApproval) changeRequest(state, { actor: { id: 'system', role: 'parent' }, id: request.id, status: 'approved', now });
  return request;
}

const TRANSITIONS = {
  pending: ['approved', 'declined', 'cancelled'],
  approved: ['fulfilled', 'refunded'],
  fulfilled: ['refunded'],
  declined: [],
  cancelled: [],
  refunded: [],
};

function changeRequest(state, { actor, id, status, note = '', correction = false, now }) {
  const request = state.requests.find((entry) => entry.id === id);
  demand(request && (actor.role === 'parent' || request.childId === actor.id), 'Reward request not found.', 404);
  demand(actor.role === 'parent' || status === 'cancelled', 'A parent must update that request.', 403);
  demand(TRANSITIONS[request.status].includes(status), 'That request has already moved on.');
  demand(typeof note === 'string' && note.length <= 240, 'Use a shorter note.', 400);
  demand(request.status !== 'fulfilled' || (correction === true && note.trim()),
    'A fulfilled reward needs an explicit correction and a reason.');

  const audit = { childId: request.childId, amount: request.price, source: request.id, actorId: actor.id,
    reason: request.rewardName, now };
  const stamp = now.toISOString();
  if (status === 'approved') {
    request.transactions.push(append(state, { ...audit, type: 'spend' }));
    request.approvedAt = stamp;
    if (actor.id !== 'system') request.parentId = actor.id;
  } else if (status === 'declined' || status === 'cancelled') {
    request.transactions.push(append(state, { ...audit, type: 'release' }));
    if (status === 'declined') {
      request.declinedAt = stamp;
      request.declinedBy = actor.id;
    } else {
      request.cancelledAt = stamp;
      request.cancelledBy = actor.id;
    }
  } else if (status === 'fulfilled') {
    request.fulfilledAt = stamp;
    request.fulfilledBy = actor.id;
  } else if (status === 'refunded') {
    request.transactions.push(append(state, { ...audit, type: 'refund', reason: note.trim() || audit.reason }));
    request.refundedAt = stamp;
    request.refundedBy = actor.id;
  }
  if (note.trim()) request.note = note.trim();
  request.status = status;
  request.updatedAt = stamp;
  return request;
}

function childView(state, id, now) {
  const offers = state.catalogue.filter((reward) => !reward.archived && eligible(reward, id))
    .map((reward) => ({ ...reward, unavailable: unavailableReason(state, reward, id, now) }));
  const goalId = state.goals[objectKey(id)];
  const goal = goalId ? state.catalogue.find((reward) => reward.id === goalId) : null;
  return {
    wallet: walletFor(state, id),
    offers,
    requests: state.requests.filter((request) => request.childId === id),
    transactions: state.ledger.filter((entry) => entry.childId === id),
    goal: goal ? { ...goal, unavailable: unavailableReason(state, goal, id, now) } : null,
  };
}

function saveReward(state, input, childIds, now) {
  const previous = input.id ? state.catalogue.find((reward) => reward.id === input.id) : null;
  demand(!input.id || previous, 'That reward no longer exists.', 404);
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const name = text(input.name, 100);
  demand(name && state.categories.includes(input.category), 'Choose a reward name and category.', 400);
  const date = (value) => {
    if (!value) return undefined;
    demand(typeof value === 'string' && Number.isFinite(Date.parse(value)), 'Enter a valid availability date.', 400);
    return new Date(value).toISOString();
  };
  const startsAt = date(input.startsAt);
  const endsAt = date(input.endsAt);
  demand(!(startsAt && endsAt && startsAt >= endsAt), 'The end must be after the start.', 400);
  demand(Array.isArray(input.eligibleIds) && input.eligibleIds.every((id) => childIds.includes(id)), 'Choose valid child profiles.', 400);
  const cap = (value, max) => value == null ? undefined : requireInt(value, 1, max);
  let image;
  if (input.image) {
    const match = typeof input.image === 'string' && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(input.image);
    demand(match && match[2].length <= 470_000, 'Use a PNG, JPEG or WebP image under 350 KB.', 400);
    image = input.image;
  }
  const stock = cap(input.stock, 100_000);
  const globalLimit = cap(input.globalLimit, 100_000);
  const childLimit = cap(input.childLimit, 100_000);
  if (previous && input.archived !== true) {
    const claims = state.requests.filter((entry) => entry.rewardId === previous.id && consumesStock(entry));
    demand(stock === undefined || stock >= claims.length, 'Stock must cover existing claims.');
    demand(globalLimit === undefined || globalLimit >= claims.length, 'The global limit must cover existing claims.');
    demand(childLimit === undefined || !childIds.some((id) => claims.filter((entry) => entry.childId === id).length > childLimit),
      'The child limit must cover existing claims.');
  }
  const reward = {
    id: previous?.id ?? randomUUID(), name, description: text(input.description, 480), icon: text(input.icon, 20) || '🎁',
    image, category: input.category, cost: requireAmount(input.cost, 0.01),
    eligibleIds: Array.from(new Set(input.eligibleIds)), archived: input.archived === true,
    featured: input.featured === true, requiresApproval: input.requiresApproval !== false,
    startsAt, endsAt, stock, globalLimit, childLimit, cooldownDays: cap(input.cooldownDays, 365),
    createdAt: previous?.createdAt ?? now.toISOString(), updatedAt: now.toISOString(),
  };
  if (previous) state.catalogue[state.catalogue.indexOf(previous)] = reward;
  else state.catalogue.push(reward);
  return reward;
}

function setGoal(state, actor, rewardId) {
  demand(actor.role === 'child', 'Choose a child profile to set a goal.', 403);
  const key = objectKey(actor.id);
  if (rewardId === null) {
    delete state.goals[key];
    return { goal: null };
  }
  const reward = state.catalogue.find((entry) => entry.id === rewardId && !entry.archived && eligible(entry, actor.id));
  demand(reward, 'Choose an available savings goal.', 400);
  state.goals[key] = reward.id;
  return { goal: reward.id };
}

function eventAmount(amount, currency) {
  return { amount, currency_symbol: currency, ...(currency === STAR_CURRENCY && { stars: amount }) };
}

function goalEvent(state, childId, before, now, currency) {
  if (!state.enabled || !state.notifications) return null;
  const goalId = state.goals[objectKey(childId)];
  const reward = goalId && state.catalogue.find((item) => item.id === goalId);
  if (!reward || unavailableReason(state, reward, childId, now) || before >= reward.cost
    || walletFor(state, childId).available < reward.cost) return null;
  return { event: 'beacon_reward_goal_reached', data: { member_id: childId, reward_id: reward.id, ...eventAmount(reward.cost, currency) } };
}

function requestEvent(request, event, currency) {
  return { event: `beacon_reward_${event}`, data: {
    request_id: request.id, member_id: request.childId, reward_id: request.rewardId, ...eventAmount(request.price, currency),
  } };
}

module.exports = { requestReward, changeRequest, childView, unavailableReason, eligible, saveReward, setGoal, goalEvent, requestEvent };
