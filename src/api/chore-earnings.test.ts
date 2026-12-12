import { expect, it } from 'vitest';
import { choreEarnings } from './chore-earnings';
import type { Chore, ChoreCompletion } from '../types/family';

it('uses the earned value after a chore is repriced or deleted, with a fallback for legacy completions', () => {
  const chore: Chore = { id: 'books', name: 'Put books away', assigned_to: ['alex'], frequency: 'daily', value_cents: 300 };
  const completion: ChoreCompletion = { chore_id: chore.id, member_id: 'alex', completed_at: '2026-12-13', value_at_completion_cents: 100 };
  const oldCompletion = { ...completion, completed_at: '2026-12-12', value_at_completion_cents: undefined };
  expect(choreEarnings([chore], [completion, oldCompletion], '2026-12-10', '2026-12-14')[0].total_cents).toBe(400);
  expect(choreEarnings([], [completion], '2026-12-10', '2026-12-14')[0].total_cents).toBe(100);
});
