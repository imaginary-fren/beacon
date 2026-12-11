import { useState } from 'react';
import type { FamilyMember } from '../../types/family';
import { demoRewardShop } from '../../demo/reward-shop';
import { newRewardKey } from '../../api/reward-shop';
import { RewardShop } from './RewardShop';

export function RewardShopDemo({ member, onClose, animations }: { member: FamilyMember; onClose: () => void; animations?: boolean }) {
  const [view, setView] = useState(() => demoRewardShop(35));
  return (
    <RewardShop member={member} view={view} onClose={onClose} animations={animations}
      onGoal={async (id) => setView((current) => ({ ...current, goal: current.offers.find((offer) => offer.id === id) ?? null }))}
      onRequest={async (id) => {
        const offer = view.offers.find((item) => item.id === id);
        if (!offer || offer.cost > view.wallet.available) throw new Error('Keep saving for this reward.');
        setView((current) => ({
          ...current,
          wallet: { ...current.wallet, available: current.wallet.available - offer.cost, reserved: current.wallet.reserved + offer.cost },
          requests: [...current.requests, {
            id: newRewardKey(), childId: member.id, rewardId: offer.id, rewardName: offer.name, price: offer.cost,
            status: 'pending', createdAt: new Date().toISOString(), transactions: [],
          }],
        }));
      }}
      onCancel={async (id) => {
        const entry = view.requests.find((request) => request.id === id && request.status === 'pending');
        if (!entry) return;
        setView((current) => ({
          ...current,
          wallet: { ...current.wallet, available: current.wallet.available + entry.price, reserved: current.wallet.reserved - entry.price },
          requests: current.requests.map((request) => request.id === id ? { ...request, status: 'cancelled' } : request),
        }));
      }}
    />
  );
}
