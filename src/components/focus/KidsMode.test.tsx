import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChores } from '../../hooks/useChores';
import type { ChoreCompletion, ChoreOffer, FamilyMember } from '../../types/family';
import { RewardSessionProvider } from '../rewards/RewardSession';
import { KidsMode, KidsModeButton } from './KidsMode';

const members: FamilyMember[] = [
  { id: 'sam', name: 'Sam', avatar: '🐻', color: '#445588', role: 'child' },
  { id: 'lou', name: 'Lou', avatar: '🌵', color: '#118866', role: 'child' },
  { id: 'parent', name: 'Parent', avatar: '🐝', color: '#335577', role: 'parent' },
];

function Display({ onExit }: { onExit: () => void }) {
  const choresApi = useChores();
  return <KidsMode members={members} choresApi={choresApi} onExit={onExit}
    settings={{ currencySymbol: '⭐', payoutSchedule: 'weekly', adventureShortcutAnimations: false }} />;
}

afterEach(() => vi.unstubAllGlobals());

describe('Kids Mode', () => {
  it('shows each child’s catalogue work without a PIN and separates a future slot from today’s task', async () => {
    vi.stubGlobal('__BEACON_CONFIG__', {});
    const catalogue = { eligibility: 'child', earlyDays: 1, repeatDays: 0, allowReassignment: true };
    const chores = [
      { id: 'feed', name: 'Feed dog', assigned_to: ['sam'], frequency: 'daily', value_cents: 200, catalogue },
      { id: 'open', name: 'Dishes', assigned_to: [], frequency: 'once', value_cents: 100, catalogue },
    ];
    let board: ChoreOffer[] = [
      { id: 'tomorrow', choreId: 'feed', status: 'claimed', memberId: 'sam', ownerId: 'sam', scheduledFor: '2099-01-01' },
      { id: 'extra', choreId: 'open', status: 'claimed', memberId: 'lou', ownerId: '' },
    ];
    const writes: object[] = [];
    const completions: ChoreCompletion[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/access')) return Response.json({ managed: true, kidsMode: true, actor: null,
        revision: completions.length, choreBoard: board });
      if (url.endsWith('/beacon_chores')) return Response.json(chores);
      if (url.endsWith('/beacon_completions')) return Response.json(completions);
      if (url.endsWith('/kids-chore')) {
        const body = JSON.parse(String(init?.body));
        writes.push(body);
        const completion = { member_id: body.memberId, chore_id: body.choreId, catalogue_id: body.catalogueId,
          completed_at: new Date().toISOString(), value_at_completion_cents: 200 };
        completions.push(completion);
        board = board.map((row) => row.id === body.catalogueId ? { ...row, status: 'completed' } : row);
        return Response.json({ completion });
      }
      return Response.json([]);
    });
    render(<RewardSessionProvider enabled><Display onExit={vi.fn()} /></RewardSessionProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Sam' }));
    const early = await screen.findByRole('button', { name: 'Feed dog · Catalogue · Sam · 2099-01-01' });
    expect(early).toHaveAccessibleDescription('2 ⭐');
    expect(screen.queryByText(/Dishes/)).toBeNull();
    fireEvent.click(early);
    fireEvent.click(early);
    await waitFor(() => expect(early).toBeDisabled());
    expect(early).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Feed dog' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '1');
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '2');
    expect(writes).toEqual([{ key: expect.any(String), memberId: 'sam', choreId: 'feed', catalogueId: 'tomorrow' }]);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Switch profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lou' }));
    expect(screen.queryByText(/Feed dog/)).toBeNull();
    const extra = screen.getByRole('button', { name: 'Dishes · Catalogue' });
    expect(extra).toHaveAccessibleDescription('1 ⭐');
    expect(screen.queryByLabelText('Profile PIN')).toBeNull();
    board = [];
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(extra).not.toBeInTheDocument());
    expect(writes).toHaveLength(1);
  });

  it('waits for server lock and stays on the dashboard when locking fails', async () => {
    const enter = vi.fn();
    let fail = true;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/lock') && fail) return Response.json({ error: 'Offline' }, { status: 503 });
      return Response.json({ actor: null, managed: true, kidsMode: true });
    });
    render(<RewardSessionProvider enabled><KidsModeButton onEnter={enter} /></RewardSessionProvider>);
    const start = screen.getByRole('button', { name: 'Kids Mode' });
    fireEvent.click(start);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t lock');
    expect(enter).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(start);
    await waitFor(() => expect(enter).toHaveBeenCalledOnce());
  });

  it('shows only children and their chores, blocks double taps and picks up another device’s revision', async () => {
    vi.stubGlobal('__BEACON_CONFIG__', {});
    const onExit = vi.fn();
    const completions: ChoreCompletion[] = [];
    const writes: object[] = [];
    const chores = [
      { id: 'feed', name: 'Feed dog', assigned_to: ['sam'], frequency: 'daily', value_cents: 200 },
      { id: 'bed', name: 'Make bed', assigned_to: ['lou'], frequency: 'daily', value_cents: 100 },
      { id: 'open', name: 'Dishes', assigned_to: [], frequency: 'daily', value_cents: 100 },
    ];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/kids-chore')) {
        const body = JSON.parse(String(init?.body));
        writes.push(body);
        const completion = { member_id: body.memberId, chore_id: body.choreId, completed_at: new Date().toISOString() };
        completions.push(completion);
        return Response.json({ completion });
      }
      if (url.endsWith('/access')) return Response.json({ managed: true, kidsMode: true, actor: null, revision: completions.length });
      if (url.endsWith('/beacon_chores')) return Response.json(chores);
      if (url.endsWith('/beacon_completions')) return Response.json(completions);
      return Response.json([]);
    });
    render(<RewardSessionProvider enabled><Display onExit={onExit} /></RewardSessionProvider>);
    expect(screen.queryByText('Parent')).toBeNull();
    expect(screen.queryByLabelText('Profile PIN')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sam' }));
    const feed = await screen.findByRole('button', { name: 'Feed dog' });
    expect(feed).toHaveAccessibleDescription('2 ⭐');
    expect(screen.queryByText('Make bed')).toBeNull();
    expect(screen.queryByText('Dishes')).toBeNull();
    fireEvent.click(feed);
    fireEvent.click(feed);
    await waitFor(() => expect(feed).toBeDisabled());
    expect(feed).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toEqual([{ choreId: 'feed', memberId: 'sam', key: expect.any(String) }]);
    fireEvent.click(screen.getByRole('button', { name: 'Switch profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lou' }));
    const bed = screen.getByRole('button', { name: 'Make bed' });
    expect(bed).toHaveAttribute('aria-pressed', 'false');
    completions.push({ member_id: 'lou', chore_id: 'bed', completed_at: new Date().toISOString() });
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(bed).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByText('1 ⭐', { selector: 'strong' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to dashboard' }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});
