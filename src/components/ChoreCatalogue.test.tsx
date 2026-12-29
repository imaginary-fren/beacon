import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

  it('keeps the shared columns, progress and stars through unlock, lock, refresh and a child profile switch', async () => {
    const parent = { ...member, id: 'pat', name: 'Pat', role: 'parent', hasPin: true };
    localStorage.setItem('beacon_family_members', JSON.stringify([parent, { ...member, hasPin: true }]));
    localStorage.setItem('beacon_chores', JSON.stringify([
      { ...chore, name: 'Empty dishwasher' },
      { ...chore, id: 'bins', name: 'Bins', frequency: 'daily', assigned_to: ['alex'] },
    ]));
    localStorage.setItem('beacon_completions', JSON.stringify([{
      chore_id: 'plants', member_id: 'pat', catalogue_id: 'plants-1',
      completed_at: new Date().toISOString(), value_at_completion_cents: 200,
    }]));
    const sharedChoreBoard: ChoreOffer[] = [
      { ...offers[0], memberId: 'pat', status: 'completed' },
      { ...offers[1], memberId: 'alex', status: 'claimed' },
    ];
    access = { ...access, actor: null, choreCatalogue: undefined, sharedChoreBoard };
    vi.mocked(rewardApi).mockImplementation(async (action, body) => {
      if (action === 'unlock') {
        const id = (body as { memberId: string }).memberId;
        access = { ...access, actor: { id, role: id === 'pat' ? 'parent' : 'child', expiresAt: Date.now() + 60_000 } };
      }
      if (action === 'lock') access = { ...access, actor: null };
      return access;
    });
    const unlock = async (id: string) => {
      fireEvent.click(button('Unlock profile'));
      fireEvent.change(screen.getByLabelText('Family member'), { target: { value: id } });
      fireEvent.change(screen.getByLabelText('Profile PIN'), { target: { value: '1234' } });
      fireEvent.click(button('Unlock'));
      await screen.findByRole('button', { name: 'Switch profile' });
    };
    const checkBoard = async (actor?: string) => {
      const pat = within(screen.getByRole('region', { name: 'Pat' }));
      const alex = within(screen.getByRole('region', { name: 'Alex' }));
      expect(await pat.findByText(actor === 'pat' ? 'Completed by you' : 'Completed by Pat')).toBeInTheDocument();
      expect(pat.getByText('1 / 1')).toBeInTheDocument();
      expect(pat.getByText('2 ⭐', { selector: 'strong' })).toBeInTheDocument();
      expect(pat.queryByText('No chores assigned')).toBeNull();
      expect(alex.getByText(actor === 'alex' ? 'Claimed by you' : 'Claimed by Alex')).toBeInTheDocument();
      expect(alex.getByText('0 / 2')).toBeInTheDocument();
      expect(alex.queryByText('Empty dishwasher')).toBeNull();
      const assigned = alex.getByRole('button', { name: 'Complete Bins' });
      if (actor) expect(assigned).toBeEnabled();
      else expect(assigned).toBeDisabled();
      if (actor !== 'alex') {
        expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
      }
    };
    const first = open();
    await checkBoard();
    await unlock('pat');
    await checkBoard('pat');
    fireEvent.click(button('Lock Parent Mode'));
    await checkBoard();
    expect(screen.queryByRole('button', { name: 'Add Chore' })).toBeNull();
    first.unmount();
    open();
    await checkBoard();
    await unlock('alex');
    await checkBoard('alex');
    expect(button('Complete')).toBeEnabled();
    expect(button('Release')).toBeEnabled();
  });

  it('adds an adult’s early claim to progress immediately, keeps the assigned slot separate and persists completion', async () => {
    const parent = { ...member, id: 'pat', name: 'Pat', role: 'parent' };
    localStorage.setItem('beacon_family_members', JSON.stringify([member, parent]));
    const daily = { ...chore, id: 'bins', name: 'Bins', assigned_to: ['pat'], frequency: 'daily',
      catalogue: { ...chore.catalogue, earlyDays: 1 } };
    localStorage.setItem('beacon_chores', JSON.stringify([daily]));
    const upcoming = { ...offers[1], ownerId: 'pat', scheduledFor: '2099-01-01' };
    access = { ...access, actor: { id: 'pat', role: 'parent', expiresAt: Date.now() + 60_000 },
      choreCatalogue: [upcoming], choreBoard: [] };
    vi.mocked(rewardOperation).mockImplementation(async (_action, body) => {
      const status = (body as { operation: string }).operation === 'claim' ? 'claimed' : 'completed';
      const row: ChoreOffer = { ...upcoming, status, memberId: 'pat' };
      access = { ...access, revision: access.revision + 1, choreCatalogue: [row], choreBoard: [row] };
    });
    const view = open();
    fireEvent.click(button('Chore Catalogue'));
    fireEvent.click(await screen.findByRole('button', { name: 'Claim' }));
    await screen.findByText('Claimed · Bins');
    fireEvent.click(button('Back to chores'));
    const pat = within(screen.getByRole('region', { name: 'Pat' }));
    expect(pat.getByText('0 / 2')).toBeInTheDocument();
    expect(pat.getByText('Scheduled for Pat · 2099-01-01')).toBeInTheDocument();
    expect(pat.getByText('2 ⭐')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Alex' })).queryByText('Bins')).toBeNull();
    fireEvent.click(pat.getByRole('button', { name: 'Complete' }));
    expect(await pat.findByText('Completed by you')).toBeInTheDocument();
    expect(rewardOperation).toHaveBeenLastCalledWith('chore-claim', { id: upcoming.id, memberId: 'pat', operation: 'complete' });
    expect(pat.getByText('1 / 2')).toBeInTheDocument();
    expect(button('Complete Bins')).toBeEnabled();
    expect(pat.queryByRole('button', { name: 'Release' })).toBeNull();
    fireEvent.click(button('Chore Catalogue'));
    expect(screen.getByText('Completed by you')).toBeInTheDocument();
    view.unmount();
    open();
    expect(await screen.findByText('Completed by you')).toBeInTheDocument();
  });

  it('reflects release and completion from other views without allowing a parent to act as the claimant', async () => {
    const parent = { ...member, id: 'pat', name: 'Pat', role: 'parent' };
    localStorage.setItem('beacon_family_members', JSON.stringify([member, parent]));
    const claim: ChoreOffer = { ...offers[0], memberId: member.id, status: 'claimed' };
    access = { ...access, actor: { id: 'pat', role: 'parent', expiresAt: Date.now() + 60_000 }, choreBoard: [claim] };
    open();
    expect(await screen.findByText('Claimed by Alex')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
    access = { ...access, revision: 2, choreBoard: [] };
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByText('Water plants')).toBeNull());
    access = { ...access, revision: 4, choreBoard: [{ ...claim, status: 'completed' }] };
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText('Completed by Alex')).toBeInTheDocument();
  });
});
