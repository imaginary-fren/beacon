import { useState, useCallback, useMemo, useEffect, useRef, useSyncExternalStore } from 'react';
import { FamilyStore, completionsForChoreDay } from '../api/family';
import { getChoreResetTime, getChoreTimeZone, subscribeChoreResetTime } from '../api/chore-reset-time';
import { choreDayKey } from '../api/date-keys';
import { choreEarnings } from '../api/chore-earnings';
import { Chore, ChoreCompletion, Streak, MemberEarnings } from '../types/family';
import { useRewardSession } from '../components/rewards/RewardSession';
import { choreIsDue, dueChoresForMember } from '../../lib/chore-occurrences.cjs';

export function useChores() {
  const resetTime = useSyncExternalStore(subscribeChoreResetTime, getChoreResetTime, getChoreResetTime);
  const timeZone = useSyncExternalStore(subscribeChoreResetTime, getChoreTimeZone, getChoreTimeZone);
  const { access, refresh: refreshRewardAccess } = useRewardSession();
  const store = useMemo(() => new FamilyStore(), []);
  // Initialize with localStorage data immediately
  const [chores, setChores] = useState<Chore[]>(() => store.getChoresSync());
  const [completions, setCompletions] = useState<ChoreCompletion[]>([]);
  const [streaks, setStreaks] = useState<Streak[]>([]);
  const [loaded, setLoaded] = useState(false);
  const latestRefresh = useRef(0);
  const day = choreDayKey(undefined, timeZone, resetTime);
  const completionsToday = useMemo(
    () => completionsForChoreDay(completions, day, resetTime, timeZone),
    [completions, day, resetTime, timeZone],
  );

  const refresh = useCallback(async () => {
    const request = ++latestRefresh.current;
    const [nextChores, nextCompletions, nextStreaks] = await Promise.all([
      store.getChores(),
      store.getCompletions(),
      store.getStreaks(),
    ]);
    if (request === latestRefresh.current) {
      setChores(nextChores);
      setCompletions(nextCompletions);
      setStreaks(nextStreaks);
    }
    return nextCompletions;
  }, [store]);

  useEffect(() => {
    let cancelled = false;
    refresh().finally(() => {
      if (!cancelled) setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [refresh, access.revision]);

  const addChore = useCallback(
    async (chore: Omit<Chore, 'id'>) => {
      await store.addChore(chore);
      await refresh();
    },
    [store, refresh]
  );

  const updateChore = useCallback(
    async (id: string, data: Partial<Omit<Chore, 'id'>>, expected?: Chore) => {
      try {
        await store.updateChore(id, data, expected);
      } finally {
        await refresh();
      }
    },
    [store, refresh]
  );

  const removeChore = useCallback(
    async (id: string, expected?: Chore) => {
      try {
        await store.removeChore(id, expected);
      } finally {
        await refresh();
      }
    },
    [store, refresh]
  );

  const completeChore = useCallback(
    async (choreId: string, memberId: string, by?: 'guest') => {
      await store.completeChore(choreId, memberId, undefined, resetTime, by);
      const updated = await refresh();
      if (access.managed) void refreshRewardAccess();
      return completionsForChoreDay(updated, choreDayKey(undefined, timeZone, resetTime), resetTime, timeZone);
    },
    [store, refresh, resetTime, timeZone, access.managed, refreshRewardAccess]
  );

  const uncompleteChore = useCallback(
    async (choreId: string, memberId: string, by?: 'guest') => {
      await store.uncompleteChore(choreId, memberId, resetTime, by);
      const updated = await refresh();
      if (access.managed) void refreshRewardAccess();
      return completionsForChoreDay(updated, choreDayKey(undefined, timeZone, resetTime), resetTime, timeZone);
    },
    [store, refresh, resetTime, timeZone, access.managed, refreshRewardAccess]
  );

  const isChoreCompletedToday = useCallback(
    (choreId: string, memberId: string): boolean => {
      return completionsToday.some(
        (c) => c.chore_id === choreId && c.member_id === memberId
      );
    },
    [completionsToday]
  );

  const getStreakForMember = useCallback(
    (memberId: string): Streak => {
      return (
        streaks.find((s) => s.member_id === memberId) ?? {
          member_id: memberId,
          current: 0,
          longest: 0,
          last_completed: '',
        }
      );
    },
    [streaks]
  );

  const getChoresForMember = useCallback(
    (memberId: string): Chore[] => dueChoresForMember(chores, memberId, completions, day, timeZone, resetTime),
    [chores, completions, day, timeZone, resetTime]
  );

  // Dashboard and calendar share a single checkbox. Keep legacy lists
  // intact and hide catalogue slots that are not due on this chore day.
  const checklistChores = useMemo(() => {
    const early = new Set(completions.filter((entry) => entry.scheduled_for).map((entry) => entry.chore_id));
    return chores.flatMap((chore) => {
      if (!chore.catalogue && chore.weekday == null && !chore.due_date && !early.has(chore.id)) return [chore];
      const assigned_to = chore.assigned_to.filter((id) => choreIsDue(chore, id, completions, day, timeZone, resetTime));
      return assigned_to.length ? [{ ...chore, assigned_to }] : [];
    });
  }, [chores, completions, day, timeZone, resetTime]);

  const getMemberProgress = useCallback(
    (memberId: string): { completed: number; total: number } => {
      const memberChores = getChoresForMember(memberId);
      const completed = memberChores.filter((c) =>
        completionsToday.some(
          (comp) => comp.chore_id === c.id && comp.member_id === memberId
        )
      ).length;
      return { completed, total: memberChores.length };
    },
    [getChoresForMember, completionsToday]
  );

  const getEarningsForPeriod = useCallback(
    async (startDate: string, endDate: string): Promise<MemberEarnings[]> => {
      return choreEarnings(chores, await store.getCompletions(), startDate, endDate);
    },
    [chores, store]
  );

  return {
    chores,
    checklistChores,
    completions,
    completionsToday,
    resetTime,
    timeZone,
    streaks,
    loaded,
    addChore,
    updateChore,
    removeChore,
    completeChore,
    uncompleteChore,
    isChoreCompletedToday,
    getStreakForMember,
    getChoresForMember,
    getMemberProgress,
    getEarningsForPeriod,
    refresh,
  };
}
