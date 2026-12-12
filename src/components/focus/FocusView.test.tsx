import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { FocusView } from './FocusView';
import { useChores } from '../../hooks/useChores';
import { useFamily } from '../../hooks/useFamily';
import type { BeaconSettings } from '../../hooks/useSettings';
import { publishChoreResetTime } from '../../api/chore-reset-time';
import { FamilyStore } from '../../api/family';
import { STAR_CURRENCY, type Chore, type ChoreCompletion, type FamilyMember } from '../../types/family';

const settings = {
  timeFormat: '12h',
  screenSaverEnabled: false,
  dimTimeout: 5,
  screenSaverTimeout: 10,
  currencySymbol: '$',
  sidebarPosition: 'left',
  choresEnabled: true,
  payoutSchedule: 'weekly',
} as BeaconSettings;

function member(pin?: string): FamilyMember {
  return {
    id: 'kid-1',
    name: 'Sam',
    avatar: '👦',
    color: '#3b82f6',
    role: 'child',
    pin,
  };
}

function seed(pin?: string) {
  localStorage.setItem('beacon_family_members', JSON.stringify([member(pin)]));
}

function Display({
  onExit = () => {},
  adventure = false,
  completionAnimations = true,
  guestActive = false,
  displaySettings = settings,
}) {
  const { members } = useFamily();
  const choresApi = useChores();
  return (
    <FocusView
      memberId="kid-1"
      members={members}
      choresApi={choresApi}
      settings={displaySettings}
      onExit={onExit}
      adventure={adventure}
      completionAnimations={completionAnimations}
      guestActive={guestActive}
    />
  );
}

describe('FocusView exit', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { pin?: string };
      const ok = body.pin === '2468';
      return new Response(JSON.stringify({ ok }), { status: 200 });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks to confirm before leaving Kid Display when no PIN is set', () => {
    seed();
    const onExit = vi.fn();
    render(<Display onExit={onExit} />);
    const clock = screen.getByRole('button', { name: 'Clock' });
    for (let i = 0; i < 5; i += 1) fireEvent.click(clock);
    expect(screen.getByRole('dialog')).toHaveTextContent('Sam');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onExit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    for (let i = 0; i < 5; i += 1) fireEvent.click(clock);
    fireEvent.click(screen.getByRole('button', { name: 'Exit' }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('requires a family PIN before the corner gesture can leave Kid Display', async () => {
    vi.useFakeTimers();
    try {
      seed('2468');
      const onExit = vi.fn();
      render(<Display onExit={onExit} adventure />);
      const zone = screen.getByRole('button', { name: 'Hidden controls' });
      fireEvent.pointerDown(zone, { button: 0, clientX: 6, clientY: 6, pointerId: 1 });
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onExit).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toHaveTextContent('family PIN');
      fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '0000' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Exit' }));
      });
      expect(onExit).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '2468' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Exit' }));
      });
      expect(onExit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

const chores: Chore[] = [
  { id: 'bed', name: 'Make the bed', assigned_to: ['kid-1'], frequency: 'daily', value_cents: 100, icon: '🛏️' },
  { id: 'dog', name: 'Feed the dog', assigned_to: ['kid-1', 'kid-2'], frequency: 'daily', value_cents: 200, time_of_day: 'evening' },
  { id: 'books', name: 'Put books away', assigned_to: ['kid-1'], frequency: 'daily', value_cents: 0, time_of_day: 'afternoon' },
  { id: 'shoes', name: 'Put shoes away', assigned_to: ['kid-2'], frequency: 'daily', value_cents: 100 },
];

const localTime = (day: number, hour: number, minute = 0, second = 0) => new Date(2026, 11, day, hour, minute, second);
const localCompletion = (chore_id: string, member_id: string, completedAt: Date): ChoreCompletion => ({
  chore_id,
  member_id,
  completed_at: completedAt.toISOString(),
});

function seedChores(completions: ChoreCompletion[] = [], assignedChores = chores) {
  localStorage.setItem('beacon_chores', JSON.stringify(assignedChores));
  localStorage.setItem('beacon_completions', JSON.stringify(completions));
}

describe('Adventure Mode', () => {
  beforeEach(() => {
    seed();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(localTime(7, 10));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    publishChoreResetTime(null);
  });

  it('uses the standard Kid Display by default', async () => {
    seedChores();
    render(<Display />);
    expect(await screen.findByRole('button', { name: 'Complete Make the bed' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Adventure Mode' })).not.toBeInTheDocument();
  });

  it('groups the member’s chores and uses the shared completion history for progress and stars', async () => {
    seedChores([
      localCompletion('bed', 'kid-1', localTime(5, 10)),
      localCompletion('bed', 'kid-1', localTime(6, 10)),
      localCompletion('dog', 'kid-2', localTime(7, 9)),
      localCompletion('dog', '', localTime(7, 9)),
    ]);
    localStorage.setItem('beacon_routines', JSON.stringify([{
      id: 'get-ready',
      member_id: 'kid-1',
      name: 'Get ready',
      time_of_day: 'morning',
      tasks: [{ id: 'brush', name: 'Brush teeth', order: 0 }],
    }]));
    render(<Display adventure guestActive displaySettings={{ ...settings, currencySymbol: STAR_CURRENCY }} />);

    const morning = await screen.findByRole('region', { name: 'Morning' });
    const bed = within(morning).getByRole('button', { name: 'Make the bed' });
    const evening = screen.getByRole('region', { name: 'Evening' });
    expect(within(evening).getByRole('button', { name: 'Feed the dog' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(screen.getByRole('region', { name: 'Afternoon' })).getByRole('button', { name: 'Put books away' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put shoes away' })).not.toBeInTheDocument();
    expect(await screen.findByText('0 of 3 complete')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete Brush teeth' })).toBeInTheDocument();
    const balance = screen.getByText('Stars earned').parentElement!;
    expect(balance).toHaveTextContent('1 ⭐');
    expect(balance).toHaveTextContent('This Week');

    fireEvent.click(bed);
    await waitFor(() => expect(bed).toHaveAttribute('aria-pressed', 'true'));
    expect(bed).toHaveClass('adventure-mission--celebrate');
    expect(screen.getByText('1 of 3 complete')).toBeInTheDocument();
    expect(balance).toHaveTextContent('2 ⭐');

    const store = new FamilyStore();
    expect(await store.getCompletionsToday()).toContainEqual(
      expect.objectContaining({ chore_id: 'bed', member_id: 'kid-1', by: 'guest' }),
    );
    expect(await store.getStreakForMember('kid-1')).toMatchObject({ current: 1 });

    fireEvent.click(bed);
    await waitFor(() => expect(bed).toHaveAttribute('aria-pressed', 'false'));
    expect(balance).toHaveTextContent('1 ⭐');
    expect(await store.getCompletionsToday()).toHaveLength(2);
  });

  it('supports a still celebration, monthly earnings, and undo after every mission is complete', async () => {
    seedChores([localCompletion('bed', 'kid-1', localTime(5, 10))], [chores[0]]);
    render(<Display adventure completionAnimations={false} displaySettings={{ ...settings, payoutSchedule: 'monthly' }} />);
    const bed = await screen.findByRole('button', { name: 'Make the bed' });
    const balance = screen.getByText('Rewards earned').parentElement!;
    await waitFor(() => expect(balance).toHaveTextContent('$1.00'));
    expect(balance).toHaveTextContent('This Month');
    fireEvent.click(bed);
    expect(await screen.findByText('All missions complete. Great job!')).toBeInTheDocument();
    expect(bed).toHaveAttribute('aria-pressed', 'true');
    expect(bed).not.toHaveClass('adventure-mission--celebrate');
    expect(balance).toHaveTextContent('$2.00');

    fireEvent.click(bed);
    await waitFor(() => expect(bed).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByText('All missions complete. Great job!')).not.toBeInTheDocument();
  });

  it('clears mission progress at the configured reset while keeping payout-period earnings', async () => {
    vi.setSystemTime(localTime(7, 3, 59, 59));
    publishChoreResetTime('04:00');
    seedChores([localCompletion('bed', 'kid-1', localTime(6, 23, 30))], [chores[0]]);
    render(<Display adventure />);
    expect(await screen.findByText('1 of 1 complete')).toBeInTheDocument();
    const balance = screen.getByText('Rewards earned').parentElement!;
    expect(balance).toHaveTextContent('$1.00');

    act(() => { vi.advanceTimersByTime(1000); });

    expect(screen.getByText('0 of 1 complete')).toBeInTheDocument();
    expect(balance).toHaveTextContent('$1.00');
  });

  it('keeps a completed one-time chore available for undo today and removes it after reset', async () => {
    vi.setSystemTime(localTime(7, 3, 59, 59));
    publishChoreResetTime('04:00');
    seedChores([localCompletion('bed', 'kid-1', localTime(6, 23, 30))], [{ ...chores[0], frequency: 'once' }]);
    render(<Display adventure />);
    const mission = await screen.findByRole('button', { name: 'Make the bed' });
    expect(mission).toHaveAttribute('aria-pressed', 'true');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByRole('button', { name: 'Make the bed' })).not.toBeInTheDocument();
    expect(screen.getByText('0 of 0 complete')).toBeInTheDocument();
  });

  it('waits for the add-on write before refreshing and blocks overlapping mission taps', async () => {
    seedChores();
    vi.stubGlobal('__BEACON_CONFIG__', {});
    let releaseWrite!: () => void;
    const pendingWrite = new Promise<void>((resolve) => { releaseWrite = resolve; });
    let storedCompletions: ChoreCompletion[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const key = url.split('/').pop();
      if (init?.method === 'PUT') {
        if (key === 'beacon_completions') {
          await pendingWrite;
          storedCompletions = JSON.parse(String(init.body));
        }
        return Response.json({});
      }
      if (key === 'beacon_completions') return Response.json(storedCompletions);
      if (key === 'beacon_chores') return Response.json(chores);
      if (key === 'beacon_family_members') return Response.json([member()]);
      return Response.json(null);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Display adventure />);
    await screen.findByText('0 of 3 complete');
    const bed = screen.getByRole('button', { name: 'Make the bed' });
    const dog = screen.getByRole('button', { name: 'Feed the dog' });
    await act(async () => { fireEvent.click(bed); });
    expect(bed).toHaveAttribute('aria-busy', 'true');
    expect(dog).toHaveAttribute('aria-disabled', 'true');
    await act(async () => { fireEvent.click(dog); });
    expect(fetchMock.mock.calls.filter(([url, init]) =>
      url.endsWith('/beacon_completions') && init?.method === 'PUT'
    )).toHaveLength(1);
    expect(screen.getByText('0 of 3 complete')).toBeInTheDocument();

    await act(async () => { releaseWrite(); });
    expect(await screen.findByText('1 of 3 complete')).toBeInTheDocument();
    expect(dog).not.toHaveAttribute('aria-disabled');
    expect(storedCompletions).toEqual([expect.objectContaining({ chore_id: 'bed', member_id: 'kid-1' })]);
  });
});
