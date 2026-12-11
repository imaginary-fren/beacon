import { endOfMonth, endOfWeek, startOfMonth, startOfWeek } from 'date-fns';
import { localDayKey } from './date-keys';
import { UNCREDITED_MEMBER_ID, type Chore, type ChoreCompletion, type MemberEarnings } from '../types/family';

export function chorePayoutRange(now: Date, schedule: 'weekly' | 'monthly'): [string, string] {
  if (schedule === 'monthly') {
    return [localDayKey(startOfMonth(now)), localDayKey(endOfMonth(now))];
  }
  return [localDayKey(startOfWeek(now, { weekStartsOn: 0 })), localDayKey(endOfWeek(now, { weekStartsOn: 0 }))];
}

/** Sum credited check-offs at their current chore values, as shown on the leaderboard. */
export function choreEarnings(
  chores: readonly Chore[],
  completions: readonly ChoreCompletion[],
  startDate: string,
  endDate: string,
): MemberEarnings[] {
  const choresById = new Map(chores.map((chore) => [chore.id, chore]));
  const earningsByMember = new Map<string, MemberEarnings>();

  for (const completion of completions) {
    if (completion.member_id === UNCREDITED_MEMBER_ID) continue;
    const date = localDayKey(completion.completed_at);
    if (date < startDate || date > endDate) continue;
    const chore = choresById.get(completion.chore_id);
    if (!chore) continue;

    const earnings = earningsByMember.get(completion.member_id) ?? {
      member_id: completion.member_id,
      total_cents: 0,
      chore_count: 0,
    };
    earnings.total_cents += chore.value_cents;
    earnings.chore_count += 1;
    earningsByMember.set(completion.member_id, earnings);
  }

  return Array.from(earningsByMember.values()).sort((a, b) => b.total_cents - a.total_cents);
}
