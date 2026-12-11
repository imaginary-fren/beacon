import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RewardShopDemo } from './RewardShopDemo';

describe('Reward Shop demo', () => {
  it('filters rewards, asks for confirmation, and shows the reservation in My Rewards', async () => {
    render(<RewardShopDemo member={{ id: 'child', role: 'child', name: 'Alex', avatar: '🐻', color: '#16598b' }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Activities' }));
    expect(screen.queryByText('Choose dinner')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByText('Family movie night').closest('article')!).getByRole('button', { name: 'Get reward' }));
    const confirmation = screen.getByRole('dialog');
    expect(within(confirmation).getByText('15 stars')).toBeInTheDocument();
    expect(screen.getByText('35', { exact: true })).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Confirm request' }));
    await screen.findByText('20 reserved');
    fireEvent.click(screen.getByRole('button', { name: 'My Rewards' }));
    await screen.findByText('Waiting for a parent · 20 stars');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText('Request cancelled · 20 stars');
    expect(screen.getByText('35', { exact: true })).toBeInTheDocument();
  });
});
