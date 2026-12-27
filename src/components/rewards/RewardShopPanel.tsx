import { useCallback, useEffect, useRef, useState } from 'react';
import { rewardApi, rewardOperation, newRewardKey } from '../../api/reward-shop';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import type { RewardShopView } from '../../types/rewards';
import { RewardShop } from './RewardShop';
import { useRewardSession } from './RewardSession';
import { ProfileUnlock } from './ProfileUnlock';

export function RewardShopPanel({ members, memberId, animations, onClose, kids }: {
  members: FamilyMember[]; memberId?: string; animations?: boolean; onClose: () => void;
  kids?: { child: FamilyMember; onSwitch: () => void };
}) {
  const { access, refresh } = useRewardSession();
  const kidsId = kids?.child.id;
  const member = kids?.child ?? members.find((entry) => entry.id === access.actor?.id && access.actor?.role === 'child');
  const actorId = member?.id;
  const [selecting, setSelecting] = useState(!member);
  const [loaded, setLoaded] = useState<{ id: string; view: RewardShopView } | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<{ action: string; input: string; key: string } | null>(null);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!actorId || !access.enabled || selecting) return;
    const serial = ++generation.current;
    try {
      const view = kidsId ? await rewardApi<RewardShopView>('kids-view', { memberId: kidsId })
        : await rewardApi<RewardShopView>('view');
      if (serial !== generation.current) return;
      setLoaded({ id: actorId, view });
      setError('');
    } catch (problem) {
      if (serial !== generation.current) return;
      if (kidsId) setLoaded(null);
      setError(problem instanceof Error ? problem.message : 'Could not load your rewards.');
    }
  }, [actorId, kidsId, access.enabled, selecting]);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, 6000);
    const visible = () => { if (!document.hidden) void reload(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      generation.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [reload, access.revision]);

  const act = async (action: 'request' | 'transition' | 'goal', input: object) => {
    const serialized = JSON.stringify(input);
    const key = retry?.action === action && retry.input === serialized ? retry.key : newRewardKey();
    setRetry({ action, input: serialized, key });
    if (kidsId) await rewardOperation('kids-' + action, { ...input, memberId: kidsId }, key);
    else await rewardOperation(action, input, key);
    setRetry(null);
    await reload();
    await refresh();
  };

  if (selecting || !member || !loaded || loaded.id !== member.id) {
    return (
      <div className="reward-shop reward-gate" aria-label="Reward Shop">
        {selecting || !member ? <ProfileUnlock members={members} memberId={memberId} role="child" onClose={onClose}
          onUnlocked={() => setSelecting(false)} /> : <>
            {kids && <strong>{kids.child.name}</strong>}
            <button onClick={onClose}>Back</button>
            <p role={error ? 'alert' : 'status'}>{error || 'Opening your Reward Shop…'}</p>
          </>}
      </div>
    );
  }

  return <RewardShop key={member.id} member={member} view={loaded.view} currencySymbol={loaded.view.currencySymbol ?? access.currencySymbol ?? STAR_CURRENCY}
    hideUnaffordable={loaded.view.hideUnaffordable} animations={animations}
    onClose={onClose} onSwitch={kids?.onSwitch ?? (() => setSelecting(true))}
    onRequest={(rewardId) => act('request', { rewardId })}
    onCancel={(id) => act('transition', { id, status: 'cancelled' })}
    onGoal={(rewardId) => act('goal', { rewardId })}
  />;
}
