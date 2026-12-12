import { useEffect, useRef } from 'react';
import type { RewardRequest, RewardStatus } from '../../types/rewards';
import { formatRewardAmount } from '../../utils/reward-amount';

export interface RewardTransition {
  id: string;
  status: RewardStatus;
  note: string;
  correction: boolean;
}

export function RewardApprovalRow({ request, name, avatar, onTransition, review = false, currencySymbol, disabled = false }: {
  request: RewardRequest;
  name: string;
  avatar?: string;
  onTransition: (input: RewardTransition) => void;
  review?: boolean;
  currencySymbol: string;
  disabled?: boolean;
}) {
  const note = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!review || request.status !== 'pending') return;
    row.current?.focus({ preventScroll: true });
    row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [review, request.status]);
  const change = (status: RewardStatus, correction = false) => onTransition({
    id: request.id, status, note: note.current?.value || '', correction,
  });

  return (
    <article ref={row} className={`reward-admin-row${review ? ' reward-admin-row--review' : ''}`}
      tabIndex={review ? -1 : undefined} aria-label={`Review ${request.rewardName} request from ${name}`}>
      <div className="reward-approval-profile">
        {avatar && (
          <span aria-hidden="true">
            {/^(https?:\/\/|data:image\/)/i.test(avatar) ? <img src={avatar} alt="" /> : avatar}
          </span>
        )}
        <div>
          <strong>{request.rewardName}</strong>
          <p>{name} · {formatRewardAmount(request.price, currencySymbol)} · {new Date(request.createdAt).toLocaleDateString()} · {request.status}</p>
          {request.approvedAt && <p>Approved {new Date(request.approvedAt).toLocaleDateString()}</p>}
        </div>
      </div>
      {!disabled && <div className="reward-admin-actions">
        <input ref={note} aria-label="Parent note" maxLength={240} placeholder={request.status === 'fulfilled' ? 'Correction reason' : 'Optional note'} />
        {request.status === 'pending' && <><button onClick={() => change('approved')}>Approve</button><button onClick={() => change('declined')}>Decline</button></>}
        {request.status === 'approved' && <><button onClick={() => change('fulfilled')}>Mark fulfilled</button><button onClick={() => change('refunded')}>Refund</button></>}
        {request.status === 'fulfilled' && <button onClick={() => {
          if (note.current?.value.trim() && window.confirm('Refund this fulfilled reward?')) change('refunded', true);
        }}>Refund as correction</button>}
      </div>}
    </article>
  );
}
