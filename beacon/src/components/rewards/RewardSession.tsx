import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { rewardApi, type RewardAccess, type RewardActor } from '../../api/reward-shop';
import { publishChoreTimeZone } from '../../api/chore-reset-time';
import { subscribeToProfileActivity } from '../../hooks/useProfileIdleTimeout';

const initialAccess: RewardAccess = { managed: false, enabled: false, revision: 0, timeZone: null, actor: null };
const ACTIVITY_INTERVAL_MS = 15_000;

function withActor(access: RewardAccess, actor: RewardActor | null): RewardAccess {
  const wallets = actor?.id === access.actor?.id && actor ? access.wallets : undefined;
  if (!actor || actor.id !== access.actor?.id) access = { ...access, choreCatalogue: undefined, choreBoard: undefined };
  if (actor?.role === 'parent') return { ...access, actor, wallets, guest: null };
  return { ...access, actor, wallets, guest: actor ? null : access.guest, pendingCount: undefined, approvalTasks: undefined };
}

interface Session {
  supported: boolean;
  access: RewardAccess;
  parentModeId: string | null;
  refresh: () => Promise<void>;
  unlock: (memberId: string, pin: string) => Promise<void>;
  lock: () => Promise<void>;
}

const Context = createContext<Session>({
  supported: false, access: initialAccess, parentModeId: null,
  refresh: async () => {}, unlock: async () => {}, lock: async () => {},
});

export function RewardSessionProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [access, setAccess] = useState(initialAccess);
  const [parentModeId, setParentModeId] = useState<string | null>(null);
  const latest = useRef(0);
  const authVersion = useRef(0);
  const authQueue = useRef<Promise<unknown>>(Promise.resolve());
  const needsLock = useRef(false);
  const locking = useRef<Promise<void> | null>(null);

  useEffect(() => {
    // The screen's idle timer can outlast the server's PIN session.
    if (access.actor || access.guest) setParentModeId(access.actor?.role === 'parent' ? access.actor.id : null);
  }, [access.actor, access.guest]);

  const revoke = useCallback(() => {
    if (!locking.current) {
      const request = authQueue.current.then(async () => {
        await rewardApi('lock', {});
        needsLock.current = false;
      });
      authQueue.current = request.catch(() => {});
      locking.current = request.finally(() => { locking.current = null; });
    }
    return locking.current;
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const serial = ++latest.current;
    try {
      if (needsLock.current) await revoke();
      const next = await rewardApi<RewardAccess>('access');
      if (serial === latest.current) setAccess(next);
    } catch {
      // Keep the last catalogue setting while offline, but drop privileged UI.
      if (serial === latest.current) setAccess((current) => withActor(current, null));
    }
  }, [enabled, revoke]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const tick = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(tick, 8000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      latest.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    publishChoreTimeZone(access.timeZone);
    return () => publishChoreTimeZone(null);
  }, [access.timeZone]);

  const expiresAt = access.actor?.expiresAt ?? access.guest?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(() => void refresh(), Math.max(0, expiresAt - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [expiresAt, refresh]);

  const parent = access.actor?.role === 'parent';
  useEffect(() => {
    if (!parent) return;
    let last = 0;
    let timer: number | undefined;
    const sendActivity = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (needsLock.current) return;
      last = Date.now();
      const serial = ++latest.current;
      void rewardApi<{ actor: RewardActor | null }>('activity', {}).then(({ actor }) => {
        if (serial === latest.current) setAccess((current) => withActor(current, actor));
      }).catch(() => {
        if (serial === latest.current) setAccess((current) => withActor(current, null));
      });
    };
    const unsubscribe = subscribeToProfileActivity(() => {
      const remaining = ACTIVITY_INTERVAL_MS - (Date.now() - last);
      if (remaining <= 0) sendActivity();
      else if (timer === undefined) timer = window.setTimeout(sendActivity, remaining);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [parent]);

  const unlock = useCallback(async (memberId: string, pin: string) => {
    const version = ++authVersion.current;
    if (needsLock.current) await revoke();
    const request = authQueue.current.then(async () => {
      if (version !== authVersion.current) throw new Error('This profile unlock has ended.');
      return rewardApi<{ actor: RewardActor }>('unlock', { memberId, pin });
    });
    authQueue.current = request.catch(() => {});
    const { actor } = await request;
    if (version !== authVersion.current) throw new Error('This profile unlock has ended.');
    latest.current += 1;
    setAccess((current) => withActor(current, actor));
    await refresh();
    if (version !== authVersion.current) throw new Error('This profile unlock has ended.');
  }, [refresh, revoke]);
  const lock = useCallback(async () => {
    authVersion.current += 1;
    latest.current += 1;
    needsLock.current = true;
    setAccess((current) => ({ ...withActor(current, null), guest: null }));
    setParentModeId(null);
    await revoke();
  }, [revoke]);

  return <Context.Provider value={{ supported: enabled, access, parentModeId, refresh, unlock, lock }}>{children}</Context.Provider>;
}

export function useRewardSession() {
  return useContext(Context);
}
