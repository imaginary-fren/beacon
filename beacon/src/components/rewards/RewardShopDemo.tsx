import { useState } from 'react';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import { demoRewardShop } from '../../demo/reward-shop';
import { newRewardKey } from '../../api/reward-shop';
import { RewardShop } from './RewardShop';
import { RewardApprovalRow, type RewardTransition } from './RewardApprovalRow';

export function RewardShopDemo({ member, onClose, animations, currencySymbol = STAR_CURRENCY }: {
  member: FamilyMember; onClose: () => void; animations?: boolean; currencySymbol?: string;
}) {
  const [view, setView] = useState(() => demoRewardShop(35));
  const [previewParent, setPreviewParent] = useState(false);

  function transition(input: RewardTransition) {
    setView((current) => {
      const request = current.requests.find((entry) => entry.id === input.id);
      if (!request) return current;
      const wallet = { ...current.wallet };
      const now = new Date().toISOString();
      const updated = { ...request, status: input.status, ...(input.note.trim() && { note: input.note.trim() }) };
      if (request.status === 'pending' && input.status === 'approved') {
        wallet.reserved -= request.price;
        wallet.spent += request.price;
        updated.approvedAt = now;
      } else if (request.status === 'pending' && input.status === 'declined') {
        wallet.reserved -= request.price;
        wallet.available += request.price;
        updated.declinedAt = now;
      } else if (request.status === 'approved' && input.status === 'fulfilled') {
        updated.fulfilledAt = now;
      } else if (input.status === 'refunded' && (request.status === 'approved' || (request.status === 'fulfilled' && input.correction && input.note.trim()))) {
        wallet.available += request.price;
        wallet.refunded += request.price;
        updated.refundedAt = now;
      } else {
        return current;
      }
      return { ...current, wallet, requests: current.requests.map((entry) => entry.id === input.id ? updated : entry) };
    });
  }

  if (previewParent) {
    const queue = view.requests.filter((request) => ['pending', 'approved', 'fulfilled'].includes(request.status));
    return (
      <section className="reward-shop" aria-label="Parent Mode demo">
        <header className="reward-shop-header">
          <div className="reward-shop-nav"><button type="button" onClick={() => setPreviewParent(false)}>Back to Reward Shop</button></div>
          <h1>Parent Mode demo</h1>
        </header>
        <div className="reward-shop-body reward-admin">
          <h2>Reward requests</h2>
          {queue.length === 0 && <p>Make a request in the demo shop to try approvals.</p>}
          {queue.map((request) => (
            <RewardApprovalRow key={request.id} request={request} name={member.name} avatar={member.avatar}
              currencySymbol={currencySymbol} onTransition={transition} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <RewardShop member={member} view={view} currencySymbol={currencySymbol} onClose={onClose} animations={animations}
      onPreviewParent={() => setPreviewParent(true)}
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
