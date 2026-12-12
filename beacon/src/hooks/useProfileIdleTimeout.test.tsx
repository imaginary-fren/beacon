import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProfileIdleTimeout } from './useProfileIdleTimeout';

describe('useProfileIdleTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for five minutes without touch, scrolling or keyboard activity', () => {
    const onIdle = vi.fn();
    renderHook(() => useProfileIdleTimeout('adventure:kit', 5, onIdle));

    for (const activity of ['pointerdown', 'scroll', 'keydown']) {
      act(() => {
        vi.advanceTimersByTime(4 * 60_000);
        window.dispatchEvent(new Event(activity));
      });
    }
    act(() => vi.advanceTimersByTime(299_999));
    expect(onIdle).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('detects an overdue session on visibility change after timers were suspended', () => {
    const onIdle = vi.fn();
    renderHook(() => useProfileIdleTimeout('parent:taylor', 5, onIdle));

    vi.setSystemTime(Date.now() + 5 * 60_000);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('cleans up the timer on return to the dashboard and starts fresh on re-entry', () => {
    const onIdle = vi.fn();
    const { rerender } = renderHook((key: string | null) => useProfileIdleTimeout(key, 5, onIdle), {
      initialProps: 'parent:taylor' as string | null,
    });
    act(() => vi.advanceTimersByTime(4 * 60_000));
    rerender(null);
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(onIdle).not.toHaveBeenCalled();

    rerender('parent:taylor');
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('uses the selected duration and stops the timer when idle return is switched off', () => {
    const onIdle = vi.fn();
    const { rerender } = renderHook(({ enabled, minutes }) => useProfileIdleTimeout(enabled ? 'parent:taylor' : null, minutes, onIdle), {
      initialProps: { enabled: true, minutes: 2 },
    });

    act(() => vi.advanceTimersByTime(60_000));
    rerender({ enabled: false, minutes: 2 });
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(onIdle).not.toHaveBeenCalled();

    rerender({ enabled: true, minutes: 3 });
    act(() => vi.advanceTimersByTime(179_999));
    expect(onIdle).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});
