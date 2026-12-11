import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { rewardApi, type RewardAccess, type RewardActor } from '../../api/reward-shop';
import { publishChoreTimeZone } from '../../api/chore-reset-time';

const initialAccess: RewardAccess = { managed: false, enabled: false, revision: 0, timeZone: null, actor: null };

interface Session {
  supported: boolean;
  access: RewardAccess;
  refresh: () => Promise<void>;
  unlock: (memberId: string, pin: string) => Promise<void>;
  lock: () => Promise<void>;
}

const Context = createContext<Session>({
  supported: false, access: initialAccess,
  refresh: async () => {}, unlock: async () => {}, lock: async () => {},
});

export function RewardSessionProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [access, setAccess] = useState(initialAccess);
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const serial = ++latest.current;
    try {
      const next = await rewardApi<RewardAccess>('access');
      if (serial === latest.current) setAccess(next);
    } catch {
      // Keep the last catalogue setting while offline, but drop privileged UI.
      if (serial === latest.current) setAccess((current) => ({ ...current, actor: null }));
    }
  }, [enabled]);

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

  const expiresAt = access.actor?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(() => void refresh(), Math.max(0, expiresAt - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [expiresAt, refresh]);

  const parent = access.actor?.role === 'parent';
  useEffect(() => {
    if (!parent) return;
    let last = 0;
    const touch = () => {
      if (Date.now() - last < 15000) return;
      last = Date.now();
      const serial = ++latest.current;
      void rewardApi<{ actor: RewardActor | null }>('activity', {}).then(({ actor }) => {
        if (serial === latest.current) setAccess((current) => ({ ...current, actor }));
      }).catch(() => {
        if (serial === latest.current) setAccess((current) => ({ ...current, actor: null }));
      });
    };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [parent]);

  const unlock = useCallback(async (memberId: string, pin: string) => {
    const { actor } = await rewardApi<{ actor: RewardActor }>('unlock', { memberId, pin });
    latest.current += 1;
    setAccess((current) => ({ ...current, actor }));
    await refresh();
  }, [refresh]);
  const lock = useCallback(async () => {
    await rewardApi('lock', {});
    latest.current += 1;
    setAccess((current) => ({ ...current, actor: null }));
  }, []);

  return <Context.Provider value={{ supported: enabled, access, refresh, unlock, lock }}>{children}</Context.Provider>;
}

export function useRewardSession() {
  return useContext(Context);
}
