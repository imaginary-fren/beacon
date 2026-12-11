'use strict';

const { addCalendarDays } = require('./local-day-key.cjs');
const { advanceStreak, choreDayKey } = require('./chore-day.cjs');
const { eventsForChoreChange, memberProgress, privilegeDecision } = require('./chore-privileges.cjs');
const { append, demand, walletFor } = require('./reward-wallet.cjs');
const { goalEvent } = require('./reward-shop.cjs');

function occurrenceFor(chore, memberId, day) {
  let period = day;
  let slot = day;
  if (chore.frequency === 'once') period = slot = 'once';
  if (chore.frequency === 'weekly') {
    period = addCalendarDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
    if (!(chore.max_completions > 1)) slot = period;
  }
  return { key: JSON.stringify([memberId, chore.id, chore.frequency, slot]),
    group: JSON.stringify([memberId, chore.id, chore.frequency, period]) };
}

function choreStars(chore, settings) {
  if (settings.currencySymbol !== '⭐' || !Number.isSafeInteger(chore.value_cents)
    || chore.value_cents <= 0 || chore.value_cents % 100 !== 0) return 0;
  return chore.value_cents / 100;
}

function checkOff(state, { chores, members, settings, choreId, memberId, by, undo, now, actorId }) {
  const chore = chores.find((entry) => entry.id === choreId);
  demand(chore, 'That chore no longer exists.', 404);
  const creditedId = by === 'guest' && !chore.assigned_to.includes(memberId) ? '' : memberId;
  const member = members.find((entry) => entry.id === creditedId);
  demand(creditedId === '' ? by === 'guest' || undo : member, 'Choose a valid family member.', 400);
  const zone = state.timeZone;
  const reset = settings.choresResetTime;
  const day = choreDayKey(now, zone, reset);
  const index = state.completions.findIndex((entry) => entry.chore_id === choreId
    && entry.member_id === creditedId && choreDayKey(entry.completed_at, zone, reset) === day);
  if ((undo && index < 0) || (!undo && index >= 0)) {
    return { changed: false, completion: undo ? null : state.completions[index], events: [], decision: null };
  }
  const before = memberProgress(creditedId, chores, state.completions, day, zone, reset);
  const starsBefore = member?.role === 'child' ? walletFor(state, creditedId).available : 0;
  let completion = undo ? state.completions[index] : {
    chore_id: choreId, member_id: creditedId, completed_at: now.toISOString(), ...(by === 'guest' && { by }),
  };
  const occurrence = occurrenceFor(chore, creditedId, day);
  if (undo) {
    const earned = state.occurrences[completion.star_occurrence];
    if (earned?.active && earned.amount) {
      if (completion.star_transaction || earned.imported) {
        append(state, { childId: creditedId, type: 'reversal', amount: earned.amount,
          source: completion.star_occurrence, actorId, reason: chore.name, now });
      }
      earned.active = false;
    }
    state.completions.splice(index, 1);
    completion = null;
  } else {
    if (member?.role === 'child' && chore.assigned_to.includes(creditedId)) {
      const old = state.occurrences[occurrence.key];
      const amount = old ? old.amount : choreStars(chore, settings);
      const limitReached = !old && chore.frequency === 'weekly' && chore.max_completions > 1
        && Object.values(state.occurrences).filter((entry) => entry.group === occurrence.group).length >= chore.max_completions;
      if (amount > 0 && !old?.active && !limitReached) {
        completion = { ...completion, reward_unit: 'stars', earned_stars: amount, star_occurrence: occurrence.key };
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
      const offset = state.streaks.findIndex((streak) => streak.member_id === member.id);
      const previous = state.streaks[offset] ?? { member_id: member.id, current: 0, longest: 0, last_completed: '' };
      const streak = advanceStreak(previous, now, zone, reset);
      if (offset < 0) state.streaks.push(streak);
      else state.streaks[offset] = streak;
    }
  }
  const after = memberProgress(creditedId, chores, state.completions, day, zone, reset);
  const events = member ? eventsForChoreChange({ member, chore, completed: !undo, localDate: day, progressBefore: before, progressAfter: after }) : [];
  const achieved = member?.role === 'child' ? goalEvent(state, creditedId, starsBefore, now) : null;
  if (achieved) events.push(achieved);
  return {
    changed: true,
    completion,
    events,
    decision: member ? privilegeDecision(member, chores, state.completions, day, zone, reset) : null,
  };
}

module.exports = { checkOff, occurrenceFor };
