import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RewardShopDemo } from './RewardShopDemo';

describe('Reward Shop demo', () => {
  it('shows goal percentage and lets the demo parent approve and fulfil a request', async () => {
    render(<RewardShopDemo member={{ id: 'child', role: 'child', name: 'Alex', avatar: '🐻', color: '#16598b' }} onClose={() => {}} />);
    expect(screen.getByText('35 ⭐ of 50 ⭐ · 70%')).toBeInTheDocument();
    const card = screen.getByText('Family movie night').closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Get reward' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm request' }));
    await screen.findByText('20 ⭐ reserved');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Parent Mode' }));
    const row = screen.getByRole('article', { name: 'Review Family movie night request from Alex' });
    expect(within(row).getByText('🐻')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    expect(within(row).getByText(/^Approved /)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Mark fulfilled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Reward Shop' }));
    fireEvent.click(screen.getByRole('button', { name: 'My Rewards' }));
    expect(screen.getByText('Reward received · 20 ⭐')).toBeInTheDocument();
    expect(screen.getByText('15 ⭐ available · 0 ⭐ reserved · 20 ⭐ spent · 0 ⭐ returned')).toBeInTheDocument();
  });

  it('filters rewards, asks for confirmation, and shows the reservation in My Rewards', async () => {
    render(<RewardShopDemo member={{ id: 'child', role: 'child', name: 'Alex', avatar: '🐻', color: '#16598b' }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Activities' }));
    expect(screen.queryByText('Choose dinner')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByText('Family movie night').closest('article')!).getByRole('button', { name: 'Get reward' }));
    const confirmation = screen.getByRole('dialog');
    expect(within(confirmation).getByText('15 ⭐')).toBeInTheDocument();
    expect(within(confirmation).getByText('35 ⭐')).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Confirm request' }));
    await screen.findByText('20 ⭐ reserved');
    fireEvent.click(screen.getByRole('button', { name: 'My Rewards' }));
    await screen.findByText('Waiting for a parent · 20 ⭐');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText('Request cancelled · 20 ⭐');
    expect(screen.getByText('35 ⭐', { exact: true })).toBeInTheDocument();
  });

  it.each(['$', '€', '£'])('shows the selected %s currency in the catalogue, confirmation and history', async (currencySymbol) => {
    render(<RewardShopDemo member={{ id: 'child', role: 'child', name: 'Alex', avatar: '🐻', color: '#16598b' }}
      currencySymbol={currencySymbol} onClose={() => {}} />);
    expect(screen.getByText(`${currencySymbol}35.00`)).toBeInTheDocument();
    const offer = screen.getByText('Family movie night').closest('article')!;
    expect(within(offer).getByText(`${currencySymbol}20.00`)).toBeInTheDocument();
    fireEvent.click(within(offer).getByRole('button', { name: 'Get reward' }));
    expect(within(screen.getByRole('dialog')).getByText(`${currencySymbol}15.00`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm request' }));
    await screen.findByText(`${currencySymbol}20.00 reserved`);
    fireEvent.click(screen.getByRole('button', { name: 'My Rewards' }));
    expect(await screen.findByText(`Waiting for a parent · ${currencySymbol}20.00`)).toBeInTheDocument();
  });
});
