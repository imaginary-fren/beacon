import { useState } from 'react';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import { ProfileUnlock } from './ProfileUnlock';
import { RewardShopPanel } from './RewardShopPanel';
import { RewardShopDemo } from './RewardShopDemo';
import { useRewardSession } from './RewardSession';

export function RewardEntry({ members, memberId, animations, demoEnabled = false, demoCurrency = STAR_CURRENCY }: {
  members: FamilyMember[]; memberId?: string; animations?: boolean; demoEnabled?: boolean; demoCurrency?: string;
}) {
  const { access, lock } = useRewardSession();
  const [open, setOpen] = useState<'profile' | 'shop' | null>(null);
  const [error, setError] = useState('');
  const demoMember = import.meta.env.VITE_DEMO === 'true' && demoEnabled
    ? members.find((member) => member.id === memberId && member.role === 'child') : undefined;
  const currency = demoMember ? demoCurrency : access.currencySymbol ?? STAR_CURRENCY;

  if (!demoMember && !access.managed) return null;
  return (
    <div className="reward-entry-actions">
      {(demoMember || access.enabled) && <button type="button" className="reward-entry" onClick={() => setOpen('shop')}>{currency === STAR_CURRENCY ? STAR_CURRENCY : '🎁'} Reward Shop</button>}
      {access.managed && <button type="button" className="reward-entry" onClick={() => setOpen('profile')}>{access.actor ? 'Switch profile' : 'Unlock profile'}</button>}
      {access.actor?.role === 'parent' && <button type="button" className="reward-entry" onClick={() => void lock().catch(() => setError('Could not lock Parent Mode.'))}>Lock Parent Mode</button>}
      {error && <p role="alert">{error}</p>}
      {open === 'profile' && <div className="reward-shop reward-gate"><ProfileUnlock members={members} memberId={memberId} onClose={() => setOpen(null)} onUnlocked={() => setOpen(null)} /></div>}
      {open === 'shop' && (demoMember ? <RewardShopDemo member={demoMember} currencySymbol={demoCurrency} animations={animations} onClose={() => setOpen(null)} />
        : access.enabled && <RewardShopPanel members={members} memberId={memberId} animations={animations} onClose={() => setOpen(null)} />)}
    </div>
  );
}
