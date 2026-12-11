import { getIngressBasePath, isAddOn } from '../utils/ha-env';
import type { ChoreCompletion } from '../types/family';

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
  actor: RewardActor | null;
  pendingCount?: number;
}

export async function rewardApi<T>(action: string, body?: object): Promise<T> {
  const response = await fetch(`${getIngressBasePath()}/beacon-api/reward-shop/${action}`, {
    cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || 'Could not reach the Reward Shop.');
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
