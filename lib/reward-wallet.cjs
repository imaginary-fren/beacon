'use strict';

const { randomUUID } = require('node:crypto');

const STAR_CURRENCY = '⭐';
const minorUnits = (amount) => Math.round(amount * 100);

function rewardCurrency(settings) {
  return typeof settings?.currencySymbol === 'string' && settings.currencySymbol.trim() ? settings.currencySymbol : '$';
}

function demand(condition, message, status = 409) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

function requireInt(value, min = 0, max = 1_000_000) {
  demand(Number.isSafeInteger(value) && value >= min && value <= max, 'Enter a valid whole number.', 400);
  return value;
}

function requireAmount(value, min = 0, max = 1_000_000) {
  const units = typeof value === 'number' ? minorUnits(value) : NaN;
  demand(Number.isSafeInteger(units) && units / 100 === value && value >= min && value <= max,
    'Enter a valid amount with up to two decimal places.', 400);
  return value;
}

function objectKey(id) {
  return JSON.stringify(String(id));
}

function walletFor(state, childId) {
  const balance = { available: 0, reserved: 0, earned: 0, spent: 0, refunded: 0 };
  for (const entry of state.ledger) {
    if (entry.childId !== childId) continue;
    const n = minorUnits(entry.amount);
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
  return { initialized: Object.hasOwn(state.opened, objectKey(childId)),
    available: balance.available / 100, reserved: balance.reserved / 100, earned: balance.earned / 100,
    spent: balance.spent / 100, refunded: balance.refunded / 100 };
}

function append(state, { childId, type, amount, source, actorId, reason, now }) {
  requireAmount(amount, -Number.MAX_SAFE_INTEGER / 100, Number.MAX_SAFE_INTEGER / 100);
  const entry = { id: randomUUID(), childId, type, amount, source, timestamp: now.toISOString(), actorId };
  if (reason) entry.reason = reason;
  state.ledger.push(entry);
  const wallet = walletFor(state, childId);
  demand(Number.isSafeInteger(minorUnits(wallet.available)) && wallet.available >= 0 && wallet.reserved >= 0,
    'That amount is reserved or already spent. A parent can resolve the balance before undoing this check-off.');
  return entry.id;
}

function previewOpening(state, childId, payouts) {
  const amounts = new Map();
  let ambiguous = 0;
  const historical = state.completions.slice().sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)));
  for (const completion of historical) {
    if (completion.member_id !== childId) continue;
    const units = completion.reward_unit === 'stars' && Number.isSafeInteger(completion.earned_stars) ? minorUnits(completion.earned_stars)
      : completion.reward_unit === 'currency' ? completion.earned_cents : undefined;
    if (Number.isSafeInteger(units) && units > 0 && typeof completion.star_occurrence === 'string') {
      amounts.set(completion.star_occurrence, units);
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
    knownEarned: Array.from(amounts.values()).reduce((sum, units) => sum + units, 0) / 100,
    payouts: previous.map(({ amount_cents, amount_stars, reward_unit, paid_at }) => ({ amount_cents, amount_stars, reward_unit, paid_at })),
  };
}

function initializeWallet(state, { childId, mode, amount, actorId, now, payouts }) {
  demand(!walletFor(state, childId).initialized, 'This wallet is already set up.');
  demand(['zero', 'import', 'custom'].includes(mode), 'Choose an opening balance option.', 400);
  let openingAmount = 0;
  if (mode === 'custom') openingAmount = requireAmount(amount);
  if (mode === 'import') {
    const preview = previewOpening(state, childId, payouts);
    demand(preview.ambiguousPayouts === 0, 'An earlier payout has no verified unit. Review it before entering a custom opening balance.');
    demand(preview.knownEarned > 0, 'No historical check-offs record a verified amount. Choose zero or enter a custom opening balance.');
    let paid = minorUnits(preview.paidStars);
    openingAmount = Math.max(0, minorUnits(preview.knownEarned) - paid) / 100;
    for (const [key, earned] of preview.amounts) {
      const settled = Math.min(paid, earned);
      paid -= settled;
      state.occurrences[key] = { ...state.occurrences[key], amount: (earned - settled) / 100, active: true, imported: true };
    }
  }
  state.opened[objectKey(childId)] = now.toISOString();
  append(state, { childId, type: 'opening', amount: openingAmount, source: mode, actorId, reason: 'Opening balance', now });
  return walletFor(state, childId);
}

function adjustWallet(state, { childId, amount, reason, actorId, now, bonus = false }) {
  demand(walletFor(state, childId).initialized, 'Set up this wallet first.');
  requireAmount(amount, bonus ? 0.01 : -1_000_000);
  demand(amount !== 0 && typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 240,
    'Enter a nonzero adjustment and a reason.', 400);
  append(state, { childId, type: bonus ? 'bonus' : 'adjustment', amount, source: randomUUID(), actorId, reason: reason.trim(), now });
  return walletFor(state, childId);
}

module.exports = { STAR_CURRENCY, rewardCurrency, minorUnits, demand, requireInt, requireAmount, objectKey,
  walletFor, append, previewOpening, initializeWallet, adjustWallet };
