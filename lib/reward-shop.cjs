'use strict';

const { randomUUID } = require('node:crypto');
const { append, demand, objectKey, walletFor } = require('./reward-wallet.cjs');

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
  demand(wallet.initialized, 'Ask a parent to set up your star wallet.');
  demand(wallet.available >= reward.cost, 'Keep saving. You need more available stars.');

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

module.exports = { requestReward, changeRequest, childView, unavailableReason, eligible };
