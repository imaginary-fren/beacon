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
  if (chore.catalogue && !chore.assigned_to.length) return false;
  if (chore.frequency === 'weekly' && chore.weekday != null
    && day !== addCalendarDays(weekStart(day), chore.weekday)) return false;
  if (chore.frequency === 'once' && chore.due_date && day < chore.due_date) return false;
  const start = chore.frequency === 'weekly' ? weekStart(day) : '';
  const priorDays = new Set();
  for (const completion of completions) {
    if (completion?.chore_id !== chore.id) continue;
    if (completion.catalogue_id) {
      // The original assignment is satisfied. The volunteer's own chores
      // and their actual completion day are independent of that schedule.
      if (completion.scheduled_member_id !== memberId || !completion.scheduled_for) continue;
      if (completion.scheduled_for === day || chore.frequency === 'once') return false;
      if (completion.scheduled_for >= start && completion.scheduled_for < day) priorDays.add(completion.scheduled_for);
      continue;
    }
    if (chore.frequency !== 'once' && chore.frequency !== 'weekly') continue;
    if (completion.member_id !== memberId) continue;
    const completed = choreDayKey(completion.completed_at, timeZone, resetTime);
    if (completed === day) return true; // Keep today's completed card available for undo.
    if (completed && completed >= start && completed < day) priorDays.add(completed);
  }
  if (chore.frequency !== 'once' && chore.frequency !== 'weekly') return true;
  return priorDays.size < (chore.frequency === 'weekly' ? weeklyLimit(chore) : 1);
}

function dueChoresForMember(chores, memberId, completions, day, timeZone, resetTime) {
  return chores.filter((chore) => chore?.assigned_to?.includes(memberId)
    && choreIsDue(chore, memberId, completions, day, timeZone, resetTime));
}

module.exports = { weekStart, weeklyLimit, choreIsDue, dueChoresForMember };
