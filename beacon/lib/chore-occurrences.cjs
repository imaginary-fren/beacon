'use strict';

const { choreDayKey } = require('./chore-day.cjs');
const { addCalendarDays } = require('./local-day-key.cjs');

function weekStart(day) {
  return addCalendarDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
}

function weeklyLimit(chore) {
  return Number.isSafeInteger(chore.max_completions) && chore.max_completions > 0 ? chore.max_completions : 1;
}

function choreIsDue(chore, memberId, completions, day, timeZone, resetTime) {
  if (chore.frequency !== 'once' && chore.frequency !== 'weekly') return true;
  const start = chore.frequency === 'weekly' ? weekStart(day) : '';
  const priorDays = new Set();
  for (const completion of completions) {
    if (completion?.chore_id !== chore.id || completion.member_id !== memberId) continue;
    const completed = choreDayKey(completion.completed_at, timeZone, resetTime);
    if (completed === day) return true; // Keep today's completed card available for undo.
    if (completed && completed >= start && completed < day) priorDays.add(completed);
  }
  return priorDays.size < (chore.frequency === 'weekly' ? weeklyLimit(chore) : 1);
}

function dueChoresForMember(chores, memberId, completions, day, timeZone, resetTime) {
  return chores.filter((chore) => chore?.assigned_to?.includes(memberId)
    && choreIsDue(chore, memberId, completions, day, timeZone, resetTime));
}

module.exports = { weekStart, weeklyLimit, choreIsDue, dueChoresForMember };
