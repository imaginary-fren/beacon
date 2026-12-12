import type { Chore, ChoreCompletion } from '../src/types/family';

export function weekStart(day: string): string;
export function weeklyLimit(chore: Chore): number;
export function choreIsDue(chore: Chore, memberId: string, completions: readonly ChoreCompletion[], day: string,
  timeZone?: string | null, resetTime?: string | null): boolean;
export function dueChoresForMember(chores: readonly Chore[], memberId: string, completions: readonly ChoreCompletion[],
  day: string, timeZone?: string | null, resetTime?: string | null): Chore[];
