'use strict';

const { randomUUID } = require('node:crypto');

function demand(condition, message, status = 409) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

function requireInt(value, min = 0, max = 1_000_000) {
  demand(Number.isSafeInteger(value) && value >= min && value <= max, 'Enter a valid whole number.', 400);
  return value;
}

function objectKey(id) {
  return JSON.stringify(String(id));
}

function walletFor(state, childId) {
  const balance = { initialized: Object.hasOwn(state.opened, objectKey(childId)), available: 0, reserved: 0, earned: 0, spent: 0, refunded: 0 };
  for (const entry of state.ledger) {
    if (entry.childId !== childId) continue;
    const n = entry.amount;
    switch (entry.type) {
      case 'opening': case 'adjustment': case 'bonus': balance.available += n; break;
      case 'earned': balance.earned += n; balance.available += n; break;
      case 'reversal': balance.earned -= n; balance.available -= n; break;
      case 'reserve': balance.available -= n; balance.reserved += n; break;
      case 'release': balance.available += n; balance.reserved -= n; break;
      case 'spend': balance.reserved -= n; balance.spent += n; break;
      case 'refund': balance.available += n; balance.refunded += n; break;
    }
  }
  return balance;
}

function append(state, { childId, type, amount, source, actorId, reason, now }) {
  demand(Number.isSafeInteger(amount), 'Invalid star amount.', 400);
  const entry = { id: randomUUID(), childId, type, amount, source, timestamp: now.toISOString(), actorId };
  if (reason) entry.reason = reason;
  state.ledger.push(entry);
  const wallet = walletFor(state, childId);
  demand(Number.isSafeInteger(wallet.available) && wallet.available >= 0 && wallet.reserved >= 0,
    'Those stars are reserved or already spent. A parent can resolve the balance before undoing this check-off.');
  return entry.id;
}

function previewOpening(state, childId, payouts) {
  const amounts = new Map();
  let ambiguous = 0;
  const historical = state.completions.slice().sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)));
  for (const completion of historical) {
    if (completion.member_id !== childId) continue;
    if (completion.reward_unit === 'stars' && Number.isSafeInteger(completion.earned_stars)
      && completion.earned_stars > 0 && typeof completion.star_occurrence === 'string') {
      amounts.set(completion.star_occurrence, completion.earned_stars);
    } else {
      ambiguous += 1;
    }
  }
  const previous = payouts.filter((payout) => payout.member_id === childId);
  const knownPayouts = previous.filter((payout) => payout.reward_unit === 'stars'
    && Number.isSafeInteger(payout.amount_stars) && payout.amount_stars >= 0);
  const paidStars = knownPayouts.reduce((sum, payout) => sum + payout.amount_stars, 0);
  const ambiguousPayouts = previous.length - knownPayouts.length;
  return {
    amounts,
    ambiguous,
    ambiguousPayouts,
    paidStars,
    knownEarned: Array.from(amounts.values()).reduce((sum, stars) => sum + stars, 0),
    payouts: previous.map(({ amount_cents, amount_stars, reward_unit, paid_at }) => ({ amount_cents, amount_stars, reward_unit, paid_at })),
  };
}

function initializeWallet(state, { childId, mode, amount, actorId, now, payouts }) {
  demand(!walletFor(state, childId).initialized, 'This wallet is already set up.');
  demand(['zero', 'import', 'custom'].includes(mode), 'Choose an opening balance option.', 400);
  let stars = 0;
  if (mode === 'custom') stars = requireInt(amount);
  if (mode === 'import') {
    const preview = previewOpening(state, childId, payouts);
    demand(preview.ambiguousPayouts === 0, 'An earlier payout has no star unit. Review it before entering a custom opening balance.');
    demand(preview.knownEarned > 0, 'No historical check-offs record a verified star amount. Choose zero or enter a custom opening balance.');
    stars = Math.max(0, preview.knownEarned - preview.paidStars);
    let paid = preview.paidStars;
    for (const [key, earned] of preview.amounts) {
      const settled = Math.min(paid, earned);
      paid -= settled;
      state.occurrences[key] = { ...state.occurrences[key], amount: earned - settled, active: true, imported: true };
    }
  }
  state.opened[objectKey(childId)] = now.toISOString();
  append(state, { childId, type: 'opening', amount: stars, source: mode, actorId, reason: 'Opening balance', now });
  return walletFor(state, childId);
}

function adjustWallet(state, { childId, amount, reason, actorId, now, bonus = false }) {
  demand(walletFor(state, childId).initialized, 'Set up this wallet first.');
  requireInt(amount, bonus ? 1 : -1_000_000);
  demand(amount !== 0 && typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 240,
    'Enter a nonzero adjustment and a reason.', 400);
  append(state, { childId, type: bonus ? 'bonus' : 'adjustment', amount, source: randomUUID(), actorId, reason: reason.trim(), now });
  return walletFor(state, childId);
}

module.exports = { demand, requireInt, objectKey, walletFor, append, previewOpening, initializeWallet, adjustWallet };
