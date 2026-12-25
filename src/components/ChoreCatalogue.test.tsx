import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rewardApi, rewardOperation, type RewardAccess } from '../api/reward-shop';
import { type Chore, type ChoreOffer } from '../types/family';
import { RewardSessionProvider } from './rewards/RewardSession';
import { ChoresView } from './ChoresView';

vi.mock('../api/reward-shop', async (original) => ({
  ...await original<typeof import('../api/reward-shop')>(),
  rewardApi: vi.fn(), rewardOperation: vi.fn(),
}));

const member = { id: 'alex', role: 'child', name: 'Alex', avatar: '🦉', color: '#118866' };
const chore: Chore = { id: 'plants', name: 'Water plants', description: 'Just the pots on the deck', assigned_to: [],
  frequency: 'once', value_cents: 200, catalogue: { eligibility: 'both', allowReassignment: false, earlyDays: 0, repeatDays: 3 } };
const offers: ChoreOffer[] = [
  { id: 'plants-1', choreId: 'plants', ownerId: '', status: 'available' },
  { id: 'bins-1', choreId: 'bins', ownerId: 'alex', scheduledFor: '2026-12-10', status: 'available' },
];
const button = (name: string) => screen.getByRole('button', { name });
const open = () => render(<RewardSessionProvider enabled><ChoresView /></RewardSessionProvider>);

describe('Chore Catalogue board', () => {
  let access: RewardAccess;
  beforeEach(() => {
    localStorage.setItem('beacon_family_members', JSON.stringify([member]));
    localStorage.setItem('beacon_chores', JSON.stringify([chore, { ...chore, name: 'Bins', id: 'bins', description: '', assigned_to: ['alex'] }]));
    localStorage.setItem('beacon-settings', JSON.stringify({ currencySymbol: '⭐' }));
    access = { managed: true, enabled: false, revision: 1, timeZone: 'UTC', choreCatalogue: offers,
      actor: { id: member.id, role: 'child', expiresAt: Date.now() + 60_000 } };
    vi.mocked(rewardApi).mockImplementation(async () => access);
    vi.mocked(rewardOperation).mockImplementation(async (_action, body) => {
      const { id, operation } = body as { id: string; operation: string };
      const status = operation === 'claim' ? 'claimed' : operation === 'release' ? 'available' : 'completed';
      access = { ...access, revision: access.revision + 1, choreCatalogue: offers.map((row) =>
        row.id === id ? { ...row, status, memberId: status === 'available' ? undefined : 'alex' } : row) };
    });
  });

  it('filters, confirms, shows the active claim in the claimant’s column and removes completed actions', async () => {
    open();
    fireEvent.click(button('Chore Catalogue'));
    await screen.findByText('Just the pots on the deck');
    expect(screen.queryByRole('button', { name: 'Add Chore' })).toBeNull();
    fireEvent.click(button('Upcoming'));
    expect(screen.getByText(/Scheduled for Alex · 2026-12-10/)).toBeInTheDocument();
    expect(screen.queryByText('Water plants')).toBeNull();
    fireEvent.click(button('Unassigned'));
    expect(screen.getByText('Child and Adult · Every 3 days')).toBeInTheDocument();
    expect(screen.getByText('2 ⭐')).toBeInTheDocument();
    fireEvent.click(button('Claim'));
    await screen.findByText('Claimed · Water plants');
    fireEvent.click(button('Back to chores'));
    const board = within(screen.getByRole('region', { name: 'Alex' }));
    fireEvent.click(await board.findByRole('button', { name: 'Release' }));
    await screen.findByText('Released · Water plants');
    fireEvent.click(button('Chore Catalogue'));
    fireEvent.click(button('Unassigned'));
    fireEvent.click(button('Claim'));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    await screen.findByText('Completed · Water plants');
    expect(await screen.findByText('Completed by you')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
  });

  it('shows concurrent claim failures and refreshes the winning status', async () => {
    vi.mocked(rewardOperation).mockImplementationOnce(async () => {
      access = { ...access, choreCatalogue: [{ ...offers[0], status: 'claimed', memberId: 'other' }] };
      throw new Error('Already claimed');
    });
    open();
    fireEvent.click(button('Chore Catalogue'));
    fireEvent.click(await screen.findByRole('button', { name: 'Unassigned' }));
    fireEvent.click(button('Claim'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already claimed');
    expect(await screen.findByText('Claimed by a family member')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
  });
});
