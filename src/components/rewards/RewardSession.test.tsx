import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rewardApi, type RewardAccess, type RewardActor } from '../../api/reward-shop';
import { RewardSessionProvider, useRewardSession } from './RewardSession';

vi.mock('../../api/reward-shop', () => ({ rewardApi: vi.fn() }));
const api = vi.mocked(rewardApi);
const parent: RewardActor = { id: 'parent', role: 'parent', expiresAt: Date.now() + 60_000 };
const access: RewardAccess = { managed: true, enabled: true, revision: 1, timeZone: null, actor: parent };
const wrapper = ({ children }: { children: ReactNode }) => (
  <RewardSessionProvider enabled>{children}</RewardSessionProvider>
);

describe('RewardSession profile lock', () => {
  beforeEach(() => api.mockReset());

  it('keeps the Parent Mode screen active after a PIN session expires until it is explicitly locked', async () => {
    api.mockResolvedValue(access);
    const { result } = renderHook(useRewardSession, { wrapper });
    await waitFor(() => expect(result.current.parentModeId).toBe(parent.id));

    api.mockResolvedValue({ ...access, actor: null });
    await act(() => result.current.refresh());
    expect(result.current.access.actor).toBeNull();
    expect(result.current.parentModeId).toBe(parent.id);

    await act(() => result.current.lock());
    expect(result.current.parentModeId).toBeNull();
  });

  it('clears parent access immediately and retries a failed lock before refreshing', async () => {
    api.mockImplementation(async (action) => {
      if (action === 'lock') throw new Error('Offline');
      return access;
    });
    const { result } = renderHook(useRewardSession, { wrapper });
    await waitFor(() => expect(result.current.access.actor).toEqual(parent));

    await act(async () => {
      await expect(result.current.lock()).rejects.toThrow('Offline');
      await result.current.refresh();
    });

    expect(result.current.access.actor).toBeNull();
    expect(api.mock.calls.map(([action]) => action)).toEqual(['access', 'lock', 'lock']);
    api.mockImplementation(async () => ({ ...access, actor: null }));
    await act(() => result.current.refresh());
    expect(api.mock.calls.map(([action]) => action).slice(-2)).toEqual(['lock', 'access']);
  });

  it('revokes a PIN session that finishes unlocking after the user leaves the mode', async () => {
    let finishUnlock: (value: { actor: RewardActor }) => void = () => {};
    const pendingUnlock = new Promise<{ actor: RewardActor }>((resolve) => { finishUnlock = resolve; });
    api.mockImplementation(async (action) => action === 'unlock' ? pendingUnlock : { ...access, actor: null });
    const { result } = renderHook(useRewardSession, { wrapper });
    await waitFor(() => expect(result.current.access.managed).toBe(true));

    await act(async () => {
      const unlocking = expect(result.current.unlock('parent', '8642')).rejects.toThrow('This profile unlock has ended.');
      await Promise.resolve();
      const locking = result.current.lock();
      finishUnlock({ actor: parent });
      await Promise.all([locking, unlocking]);
    });

    expect(result.current.access.actor).toBeNull();
    expect(api.mock.calls.map(([action]) => action)).toEqual(['access', 'unlock', 'lock']);
  });
});
