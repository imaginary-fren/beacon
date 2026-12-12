import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChoresView } from './ChoresView';
import { STAR_CURRENCY, type Chore, type FamilyMember } from '../types/family';

const ari: FamilyMember = { id: 'ari', name: 'Ari', avatar: '🧒', color: '#22c55e', role: 'child' };
const sam: FamilyMember = { ...ari, id: 'sam', name: 'Sam' };
const chores: Chore[] = [
  { id: 'read', name: 'Read a book', assigned_to: [ari.id], frequency: 'daily', value_cents: 100, time_of_day: 'evening' },
  { id: 'shoes', name: 'Put shoes away', assigned_to: [ari.id, sam.id], frequency: 'daily', value_cents: 200, time_of_day: 'afternoon' },
  { id: 'bed', name: 'Make the bed', assigned_to: [ari.id], frequency: 'daily', value_cents: 100 },
];

describe('Chores dashboard routines', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('groups assignments by time, tracks rewards per member, and moves a chore when its time changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12));
    localStorage.setItem('beacon_family_members', JSON.stringify([ari, sam]));
    localStorage.setItem('beacon_chores', JSON.stringify(chores));
    localStorage.setItem('beacon-settings', JSON.stringify({ currencySymbol: STAR_CURRENCY }));
    render(<ChoresView />);

    const ariBoard = within(screen.getByRole('region', { name: ari.name }));
    const samBoard = within(screen.getByRole('region', { name: sam.name }));
    expect(ariBoard.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['☀️Morning', '🌤️Afternoon', '🌙Evening']);
    expect(within(ariBoard.getByRole('region', { name: 'Morning' })).getByRole('button', { name: 'Complete Make the bed' }))
      .toBeInTheDocument();
    expect(within(ariBoard.getByRole('region', { name: 'Evening' })).getByRole('button', { name: 'Complete Read a book' }))
      .toBeInTheDocument();

    await ariBoard.findByText('0 ⭐');
    const shoes = within(ariBoard.getByRole('region', { name: 'Afternoon' })).getByRole('button', { name: 'Complete Put shoes away' });
    expect(shoes).toHaveAccessibleDescription('+2 ⭐');
    fireEvent.click(shoes);
    await ariBoard.findByRole('button', { name: 'Undo Put shoes away' });
    expect(ariBoard.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    expect(ariBoard.getByText('2 ⭐')).toBeInTheDocument();
    expect(samBoard.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    expect(samBoard.getByText('0 ⭐')).toBeInTheDocument();

    fireEvent.click(ariBoard.getByRole('button', { name: 'Edit Put shoes away' }));
    fireEvent.change(screen.getByLabelText('Time of Day'), { target: { value: 'evening' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const evening = within(ariBoard.getByRole('region', { name: 'Evening' }));
    fireEvent.click(await evening.findByRole('button', { name: 'Undo Put shoes away' }));
    expect(await evening.findByRole('button', { name: 'Complete Put shoes away' })).toBeInTheDocument();
    expect(ariBoard.getByText('0 ⭐')).toBeInTheDocument();
  });
});
