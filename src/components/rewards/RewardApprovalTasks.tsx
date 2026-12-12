import { useState } from 'react';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import { formatRewardAmount } from '../../utils/reward-amount';
import { TaskAssigneeBadges } from '../TaskChecklist';
import { ProfileUnlock } from './ProfileUnlock';
import { useRewardSession } from './RewardSession';

interface Props {
  members: FamilyMember[];
  onReview: (requestId: string) => void;
  allowUnlock?: boolean;
}

export function RewardApprovalTasks({ members, onReview, allowUnlock = false }: Props) {
  const { access } = useRewardSession();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const { actor, approvalTasks } = access;
  if (!access.enabled || actor?.role === 'child') return null;
  if (!actor) {
    if (!allowUnlock) return null;
    return (
      <section className="reward-approval-tasks" aria-label="Parent tasks">
        {unlockOpen ? (
          <ProfileUnlock members={members} role="parent"
            onClose={() => setUnlockOpen(false)} onUnlocked={() => setUnlockOpen(false)} />
        ) : (
          <button type="button" className="reward-entry" onClick={() => setUnlockOpen(true)}>
            Unlock Parent Mode to check reward approvals
          </button>
        )}
      </section>
    );
  }
  if (!approvalTasks?.requests.length || !approvalTasks.assignedParentIds.includes(actor.id)) return null;

  return (
    <section className="reward-approval-tasks" aria-label="Reward approvals">
      <p className="reward-approval-tasks-heading">Reward approvals</p>
      <ul>
        {approvalTasks.requests.map((request) => {
          const child = members.find((member) => member.id === request.childId)?.name ?? 'A child';
          return (
            <li key={request.id} className="reward-approval-task">
              <div className="reward-approval-task-detail">
                <strong>{child} requested {request.rewardName}</strong>
                <span>{formatRewardAmount(request.price, access.currencySymbol ?? STAR_CURRENCY)}</span>
                <TaskAssigneeBadges assignedIds={approvalTasks.assignedParentIds} members={members} />
              </div>
              <button type="button" className="reward-entry" onClick={() => onReview(request.id)}
                aria-label={`Review ${request.rewardName} request from ${child}`}>
                Review
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
