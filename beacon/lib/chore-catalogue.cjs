'use strict';

const { choreDayKey } = require('./chore-day.cjs');
const { weekStart, weeklyLimit, choreIsDue } = require('./chore-occurrences.cjs');
const { addCalendarDays } = require('./local-day-key.cjs');
const { checkOff, occurrenceFor } = require('./chore-mutations.cjs');
const { demand, requireInt } = require('./reward-wallet.cjs');

function validateCatalogue(chore) {
  if (chore.weekday != null) {
    requireInt(chore.weekday, 0, 6);
    demand(chore.frequency === 'weekly' && weeklyLimit(chore) === 1, 'Choose one check-off per week for a fixed weekday.', 400);
  }
  if (chore.due_date) {
    demand(chore.frequency === 'once' && typeof chore.due_date === 'string'
      && addCalendarDays(chore.due_date, 0) === chore.due_date, 'Choose a valid one-time date.', 400);
  }
  const config = chore.catalogue;
  if (config == null) return;
  demand(['adult', 'child', 'both'].includes(config.eligibility) && typeof config.allowReassignment === 'boolean',
    'Choose who can claim this chore.', 400);
  requireInt(config.earlyDays, 0, 365);
  requireInt(config.repeatDays, 0, 365);
  demand(chore.description == null || (typeof chore.description === 'string' && chore.description.length <= 500),
    'Enter a description of up to 500 characters.', 400);
}

// Flexible weekly quotas open on Sunday. A fixed weekday remains anchored
// to its calendar week even when someone finishes it in the previous week.
function nextScheduledDay(chore, today) {
  if (chore.frequency === 'once') return chore.due_date;
  if (chore.frequency === 'daily') return addCalendarDays(today, 1);
  const date = addCalendarDays(weekStart(today), chore.weekday ?? 0);
  return date > today ? date : addCalendarDays(date, 7);
}

function eligible(chore, actor, ownerId) {
  const { eligibility, allowReassignment } = chore.catalogue;
  return (eligibility === 'both' || eligibility === (actor.role === 'parent' ? 'adult' : 'child'))
    && (!ownerId || ownerId === actor.id || allowReassignment);
}

function catalogueFor(state, { chores, members, actor, settings, now }) {
  const listed = chores.filter((chore) => chore.catalogue);
  if (!listed.length) return [];
  const zone = state.timeZone;
  const reset = settings.choresResetTime;
  const today = choreDayKey(now, zone, reset);
  const rows = [];
  const histories = new Map(listed.map((chore) => [chore.id, []]));
  for (const entry of state.completions) histories.get(entry.chore_id)?.push(entry);
  for (const chore of listed) {
    const config = chore.catalogue;
    const history = histories.get(chore.id);
    const offer = (id, ownerId, scheduledFor, completed, availableOn) => {
      if (!eligible(chore, actor, ownerId)) return;
      const claim = state.choreClaims?.find((entry) => entry.id === id);
      const claimant = claim && members.find((member) => member.id === claim.memberId);
      const claimed = claimant && eligible(chore, claimant, ownerId);
      rows.push({ id, choreId: chore.id, ownerId, scheduledFor, availableOn,
        status: completed ? 'completed' : claimed ? 'claimed' : 'available',
        memberId: completed?.member_id ?? (claimed ? claimant.id : undefined) });
    };

    if (!chore.assigned_to.length) {
      const last = history.findLast((entry) => !entry.scheduled_for);
      const next = last && config.repeatDays
        ? addCalendarDays(choreDayKey(last.completed_at, zone, reset), config.repeatDays) : undefined;
      if (last && (!next || next > today)) offer(last.catalogue_id ?? JSON.stringify(['closed', chore.id]), '', undefined, last, next);
      else offer(JSON.stringify(['open', chore.id, last?.completed_at ?? null]), '');
      continue;
    }

    if (!config.earlyDays) continue;
    const date = nextScheduledDay(chore, today);
    for (const ownerId of chore.assigned_to) {
      const completed = history.find((entry) => entry.scheduled_member_id === ownerId && entry.scheduled_for > today);
      if (completed) offer(completed.catalogue_id, ownerId, completed.scheduled_for, completed);
      if (!date || date <= today || date > addCalendarDays(today, config.earlyDays)
        || !choreIsDue(chore, ownerId, history, date, zone, reset)) continue;
      offer(occurrenceFor(chore, ownerId, date).key, ownerId, date);
    }
  }
  return rows;
}

// Called inside the same family transaction as checkOff. Never trust a
// client-provided member, schedule, price, or previously displayed offer.
function changeClaim(state, { chores, members, actor, settings, now }, input) {
  demand(input.memberId === undefined || input.memberId === actor.id, 'Refresh your profile before claiming.', 403);
  const row = catalogueFor(state, { chores, members, actor, settings, now }).find((entry) => entry.id === input.id);
  demand(row, 'This occurrence is unavailable for your profile.', 403);
  const claims = state.choreClaims ?? [];
  if (input.operation === 'claim') {
    demand(row.status === 'available', 'This chore has already been claimed or completed.');
    // An unfinished early claim returns to the ordinary chart at reset.
    const today = choreDayKey(now, state.timeZone, settings.choresResetTime);
    state.choreClaims = claims.filter((entry) => entry.id !== row.id && (!entry.scheduledFor || entry.scheduledFor > today));
    state.choreClaims.push({ id: row.id, choreId: row.choreId, memberId: actor.id, scheduledFor: row.scheduledFor });
    return { changed: true };
  }
  demand(row.status === 'claimed' && row.memberId === actor.id, 'Only the claimant can release or complete this chore.', 403);
  state.choreClaims = claims.filter((entry) => entry.id !== row.id);
  if (input.operation === 'release') return { changed: true };
  demand(input.operation === 'complete', 'Choose a valid catalogue action.', 400);
  return checkOff(state, { chores, members, settings, now, choreId: row.choreId,
    memberId: actor.id, actorId: actor.id, catalogue: row });
}

module.exports = { catalogueFor, changeClaim, validateCatalogue };
