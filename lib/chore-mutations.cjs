'use strict';

const { advanceStreak, choreDayKey, rewindStreak } = require('./chore-day.cjs');
const { choreIsDue, weeklyLimit, weekStart } = require('./chore-occurrences.cjs');
const { eventsForChoreChange, memberProgress, privilegeDecision } = require('./chore-privileges.cjs');
const { append, demand, walletFor, rewardCurrency, STAR_CURRENCY, minorUnits } = require('./reward-wallet.cjs');
const { goalEvent } = require('./reward-shop.cjs');

function occurrenceFor(chore, memberId, day) {
  let period = day;
  let slot = day;
  if (chore.frequency === 'once') period = slot = 'once';
  if (chore.frequency === 'weekly') {
    period = weekStart(day);
    if (weeklyLimit(chore) === 1) slot = period;
  }
  return { key: JSON.stringify([memberId, chore.id, chore.frequency, slot]),
    group: JSON.stringify([memberId, chore.id, chore.frequency, period]) };
}

function choreAmount(chore, currency) {
  const cents = chore.value_cents;
  if (!Number.isSafeInteger(cents) || cents <= 0) return 0;
  return currency === STAR_CURRENCY ? Math.round(cents / 100) : cents / 100;
}

function checkOff(state, { chores, members, settings, choreId, memberId, by, undo, now, actorId, catalogue }) {
  const chore = chores.find((entry) => entry.id === choreId);
  demand(chore, 'That chore no longer exists.', 404);
  const creditedId = by === 'guest' && !chore.assigned_to.includes(memberId) ? '' : memberId;
  const member = members.find((entry) => entry.id === creditedId);
  demand(creditedId === '' ? by === 'guest' || undo : member, 'Choose a valid family member.', 400);
  const zone = state.timeZone;
  const currency = rewardCurrency(settings);
  const reset = settings.choresResetTime;
  const day = choreDayKey(now, zone, reset);
  if (chore.catalogue && !catalogue) {
    demand(chore.assigned_to.includes(creditedId), 'Claim this chore in the catalogue first.', 403);
  }
  const index = state.completions.findIndex((entry) => !entry.catalogue_id && entry.chore_id === choreId
    && entry.member_id === creditedId && choreDayKey(entry.completed_at, zone, reset) === day);
  if (!catalogue && ((undo && index < 0) || (!undo && index >= 0))) {
    return { changed: false, completion: undo ? null : state.completions[index], events: [], decision: null };
  }
  demand(catalogue || undo || choreIsDue(chore, creditedId, state.completions, day, zone, reset), 'This chore has already been completed for its schedule.');
  const before = memberProgress(creditedId, chores, state.completions, day, zone, reset);
  const streakIndex = state.streaks.findIndex((streak) => streak.member_id === creditedId);
  const balanceBefore = member?.role === 'child' ? walletFor(state, creditedId).available : 0;
  let completion = undo ? state.completions[index] : {
    chore_id: choreId, member_id: creditedId, completed_at: now.toISOString(), ...(by === 'guest' && { by }),
    ...(catalogue && { catalogue_id: catalogue.id, scheduled_for: catalogue.scheduledFor, scheduled_member_id: catalogue.ownerId }),
    value_at_completion_cents: member?.role === 'child' || !member ? 0
      : catalogue ? minorUnits(choreAmount(chore, currency)) : chore.value_cents,
  };
  const occurrence = catalogue
    ? { key: catalogue.id, group: catalogue.scheduledFor
      ? occurrenceFor(chore, catalogue.ownerId, catalogue.scheduledFor).group : catalogue.id }
    : occurrenceFor(chore, creditedId, day);
  if (undo) {
    demand(by !== 'guest' || completion.by === 'guest', 'Guests can only undo guest check-offs.', 403);
    const earned = state.occurrences[completion.star_occurrence];
    if (earned?.active && earned.amount) {
      if (completion.star_transaction || earned.imported) {
        append(state, { childId: creditedId, type: 'reversal', amount: earned.amount,
          source: completion.star_occurrence, actorId, reason: chore.name, now });
      }
      earned.active = false;
    }
    state.completions.splice(index, 1);
    if (streakIndex >= 0) {
      state.streaks[streakIndex] = rewindStreak(state.streaks[streakIndex], state.completions, creditedId, now, zone, reset);
    }
    completion = null;
  } else {
    if (member?.role === 'child' && (catalogue || chore.assigned_to.includes(creditedId))) {
      const old = state.occurrences[occurrence.key];
      const amount = old ? old.amount : choreAmount(chore, currency);
      const limitReached = !old && chore.frequency === 'weekly' && chore.max_completions > 1
        && Object.values(state.occurrences).filter((entry) => entry.group === occurrence.group && entry.active).length >= chore.max_completions;
      if (amount > 0 && !old?.active && !limitReached) {
        const reward = currency === STAR_CURRENCY && Number.isInteger(amount)
          ? { reward_unit: 'stars', earned_stars: amount }
          : { reward_unit: 'currency', earned_cents: minorUnits(amount) };
        completion = { ...completion, ...reward, star_occurrence: occurrence.key, value_at_completion_cents: minorUnits(amount) };
        const initialized = walletFor(state, creditedId).initialized;
        if (initialized) {
          completion.star_transaction = append(state, { childId: creditedId, type: 'earned', amount,
            source: occurrence.key, actorId, reason: chore.name, now });
        }
        state.occurrences[occurrence.key] = { amount, group: occurrence.group, active: true };
      }
    }
    state.completions.push(completion);
    if (member) {
      const previous = state.streaks[streakIndex] ?? { member_id: member.id, current: 0, longest: 0, last_completed: '' };
      const streak = advanceStreak(previous, now, zone, reset);
      if (streakIndex < 0) state.streaks.push(streak);
      else state.streaks[streakIndex] = streak;
    }
  }
  const after = memberProgress(creditedId, chores, state.completions, day, zone, reset);
  const events = member ? eventsForChoreChange({ member, chore, completed: !undo, localDate: day, progressBefore: before, progressAfter: after }) : [];
  const achieved = member?.role === 'child' ? goalEvent(state, creditedId, balanceBefore, now, currency) : null;
  if (achieved) events.push(achieved);
  return {
    changed: true,
    completion,
    events,
    decision: member ? privilegeDecision(member, chores, state.completions, day, zone, reset) : null,
  };
}

module.exports = { checkOff, occurrenceFor };
