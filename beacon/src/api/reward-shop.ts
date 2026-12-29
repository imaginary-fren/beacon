import { getIngressBasePath, isAddOn } from '../utils/ha-env';
import type { Chore, ChoreCompletion, ChoreOffer } from '../types/family';
import type { RewardRequest } from '../types/rewards';

export interface RewardActor {
  id: string;
  role: 'child' | 'parent';
  expiresAt: number;
}

export interface RewardAccess {
  managed: boolean;
  enabled: boolean;
  revision: number;
  timeZone: string | null;
  currencySymbol?: string;
  actor: RewardActor | null;
  choreCatalogue?: ChoreOffer[];
  /** Active claims and catalogue completions for this household chore day. */
  choreBoard?: ChoreOffer[];
  /** Read-only family board on an authorised display, retained across profile changes. */
  sharedChoreBoard?: ChoreOffer[];
  wallets?: { memberId: string; initialized: boolean; available: number }[];
  guest?: { id: 'guest'; expiresAt: number | null } | null;
  guestConfigured?: boolean;
  kidsMode?: boolean;
  pendingCount?: number;
  approvalTasks?: {
    assignedParentIds: string[];
    requests: Pick<RewardRequest, 'id' | 'childId' | 'rewardName' | 'price'>[];
  };
}

export class RewardApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function rewardApi<T>(action: string, body?: object): Promise<T> {
  const response = await fetch(`${getIngressBasePath()}/beacon-api/reward-shop/${action}`, {
    cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new RewardApiError(data?.error || 'Could not reach the Reward Shop.', response.status);
  return data as T;
}

export function newRewardKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function rewardOperation<T>(action: string, body: object, key = newRewardKey()) {
  return rewardApi<T>(action, { ...body, key });
}

export async function managedCheckOff(choreId: string, memberId: string, undo: boolean, by?: 'guest') {
  if (!isAddOn() || import.meta.env.VITE_DEMO === 'true') return null;
  const result = await rewardOperation<{ managed: boolean; changed: boolean; completion: ChoreCompletion | null }>(
    'chore', { choreId, memberId, undo, by },
  );
  return result?.managed ? result : null;
}

export function editServerChore(operation: 'create' | 'update' | 'delete', id: string, changes?: Partial<Chore>, expected?: Chore) {
  if (!isAddOn() || import.meta.env.VITE_DEMO === 'true') return null;
  return rewardApi<{ chore: Chore | null }>('chore-edit', { operation, id, changes, expected });
}
