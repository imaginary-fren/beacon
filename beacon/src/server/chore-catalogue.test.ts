// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { catalogueFor, changeClaim, choreViews, validateCatalogue } from '../../lib/chore-catalogue.cjs';
import { checkOff } from '../../lib/chore-mutations.cjs';
import { choreIsDue } from '../../lib/chore-occurrences.cjs';
import { memberProgress } from '../../lib/chore-privileges.cjs';
import { walletFor } from '../../lib/reward-wallet.cjs';
import { choreEarnings } from '../api/chore-earnings';

const members = [{ id: 'a', role: 'child' }, { id: 'b', role: 'child' }, { id: 'p', role: 'parent' }];
const settings = { currencySymbol: '⭐', choresResetTime: '04:00' };
const config = { eligibility: 'both', earlyDays: 1, repeatDays: 0, allowReassignment: false };
const weekly = { id: 'bins', name: 'Bins', assigned_to: ['a'], value_cents: 300, frequency: 'weekly', weekday: 4, catalogue: config };
const wednesday = new Date('2026-12-09T10:00:00Z');
function fixture(chore = weekly) {
  const state = { timeZone: 'Australia/Melbourne', completions: [], streaks: [], occurrences: {}, ledger: [],
    opened: { '"a"': true, '"b"': true }, goals: {}, requests: [] };
  const chores = [chore];
  const offers = (actor = members[0], now = wednesday) => catalogueFor(state, { chores, members, actor, settings, now });
  function act(operation: string, id: string, actor = members[0], now = wednesday) {
    return changeClaim(state, { chores, members, actor, settings, now }, { id, operation });
  }
  const due = (day: string, memberId = 'a') => choreIsDue(chore, memberId, state.completions, day, state.timeZone, settings.choresResetTime);
  function normal(now: Date, undo = false) {
    return checkOff(state, { chores, members, settings, memberId: 'a', actorId: 'a', choreId: chore.id, now, undo });
  }
  return { state, offers, act, due, normal };
}

describe('Chore Catalogue scheduling', () => {
  it('does not turn a legacy check-off into a claimed task when a chore is listed later', () => {
    const chore = { ...weekly, assigned_to: [] };
    const { state } = fixture(chore);
    const completions = [{ chore_id: chore.id, member_id: 'a', completed_at: wednesday.toISOString() }];
    const views = choreViews({ ...state, completions }, { chores: [chore], members, actor: members[0], settings, now: wednesday });
    expect(views.choreCatalogue).toMatchObject([{ status: 'completed' }]);
    expect(views.choreBoard).toEqual([]);
  });

  it('retires completed cards at household reset without reopening the catalogue or moving the next recurrence', () => {
    const chore = { ...weekly, weekday: 5, catalogue: { ...config, earlyDays: 2 } };
    const { state, offers, act, due } = fixture(chore);
    const [{ id }] = offers();
    const board = (now: Date) => choreViews(state, { chores: [chore], members, actor: null, kidsMode: true, settings, now }).choreBoard;
    act('claim', id);
    expect(board(wednesday)).toMatchObject([{ id, status: 'claimed', scheduledFor: '2026-12-11' }]);
    act('complete', id);
    expect(board(new Date('2026-12-09T16:59:59Z'))).toMatchObject([{ id, status: 'completed' }]);
    const reset = new Date('2026-12-09T17:00:00Z');
    expect(board(reset)).toEqual([]);
    expect(offers(members[0], reset)).toMatchObject([{ id, status: 'completed' }]);
    expect(due('2026-12-11')).toBe(false);
    expect(due('2026-12-18')).toBe(true);
  });

  it('satisfies only the scheduled Thursday and records the actual volunteer, reward and streak on Wednesday', () => {
    const chore = { ...weekly, catalogue: { ...config, allowReassignment: true } };
    const { state, offers, act, due, normal } = fixture(chore);
    const b = members[1];
    expect(offers(b, new Date('2026-12-08T16:59:59Z'))).toEqual([]); // before Wednesday reset
    const [offer] = offers(b);
    expect(offer).toMatchObject({ ownerId: 'a', scheduledFor: '2026-12-10', status: 'available' });
    expect(due('2026-12-09')).toBe(false);
    expect(due('2026-12-10')).toBe(true);
    act('claim', offer.id, b);
    expect(() => act('complete', offer.id)).toThrow('claimant');
    act('complete', offer.id, b);
    expect(offers()[0].status).toBe('completed');
    expect(() => act('claim', offer.id)).toThrow('already');
    expect(due('2026-12-10')).toBe(false);
    expect(() => normal(new Date('2026-12-10T01:00:00Z'))).toThrow('schedule');
    expect(due('2026-12-11')).toBe(false);
    expect(due('2026-12-17')).toBe(true);
    expect(state.completions).toEqual([expect.objectContaining({ scheduled_for: '2026-12-10', scheduled_member_id: 'a',
      completed_at: wednesday.toISOString(), member_id: 'b', earned_stars: 3 })]);
    expect(state.streaks).toMatchObject([{ member_id: 'b', current: 1, last_chore_day: '2026-12-09' }]);
    expect(walletFor(state, 'b').available).toBe(3);
    expect(walletFor(state, 'a').available).toBe(0);
    expect(choreEarnings([chore], state.completions, '2026-12-09', '2026-12-09')).toEqual([
      { member_id: 'b', total_cents: 300, chore_count: 1 },
    ]);
  });

  it('separates a daily early completion from normal progress and undo, even with multiple assignees', () => {
    const chore = { ...weekly, frequency: 'daily', weekday: null, assigned_to: ['a', 'b'] };
    const { offers, act, state, due, normal } = fixture(chore);
    const [{ id }] = offers();
    expect(offers(members[1])[0].id).not.toBe(id);
    act('claim', id);
    act('complete', id);
    expect(memberProgress('a', [chore], state.completions, '2026-12-09', state.timeZone, '04:00')).toEqual({ completed: 0, total: 1 });
    normal(wednesday);
    expect(walletFor(state, 'a').available).toBe(6);
    normal(wednesday, true);
    expect(walletFor(state, 'a').available).toBe(3);
    expect(due('2026-12-10')).toBe(false);
    expect(due('2026-12-10', 'b')).toBe(true);
    expect(due('2026-12-11')).toBe(true);
    const nextDay = new Date('2026-12-10T10:00:00Z');
    const [next] = offers(members[0], nextDay);
    expect(next.scheduledFor).toBe('2026-12-11');
    act('claim', next.id, members[0], nextDay);
    act('complete', next.id, members[0], nextDay);
    expect(offers(members[0], nextDay)).toMatchObject([{ status: 'completed', scheduledFor: '2026-12-11' }]);
    expect(walletFor(state, 'a').available).toBe(6);
  });

  it('returns unfinished early claims to the regular assignment at the scheduled reset', () => {
    const { offers, act, normal } = fixture();
    const [{ id }] = offers();
    act('claim', id);
    const thursday = new Date('2026-12-09T17:00:00Z');
    expect(() => act('complete', id, members[0], thursday)).toThrow('unavailable');
    expect(normal(thursday).completion.earned_stars).toBe(3);
  });

  it('counts an early Sunday toward the following flexible weekly quota', () => {
    const { offers, act, due, normal } = fixture({ ...weekly, weekday: null, max_completions: 2,
      catalogue: { ...config, earlyDays: 4 } });
    const [{ id }] = offers();
    act('claim', id);
    act('complete', id);
    expect(due('2026-12-10')).toBe(true);
    expect(due('2026-12-13')).toBe(false);
    expect(due('2026-12-14')).toBe(true);
    normal(new Date('2026-12-14T01:00:00Z'));
    expect(due('2026-12-15')).toBe(false);
    expect(due('2026-12-20')).toBe(true);
  });

  it('prevents early access outside the window or without reassignment permission', () => {
    const { offers, act } = fixture();
    expect(offers(members[1])).toEqual([]);
    expect(() => act('claim', offers()[0].id, members[1])).toThrow('unavailable');
    expect(fixture({ ...weekly, catalogue: { ...config, earlyDays: 0 } }).offers()).toEqual([]);
    expect(fixture({ ...weekly, catalogue: null }).offers()).toEqual([]);
    for (const patch of [{ earlyDays: 366 }, { eligibility: 'any' }, { repeatDays: -1 }, { repeatDays: 0.5 }]) {
      expect(() => validateCatalogue({ ...weekly, catalogue: { ...config, ...patch } })).toThrow();
    }
  });

  it('respects one-time dates and suppresses all subsequent offers', () => {
    const { offers, act, due } = fixture({ ...weekly, weekday: null, frequency: 'once', due_date: '2026-12-10' });
    const [{ id }] = offers();
    act('claim', id);
    act('complete', id);
    expect(due('2026-12-10')).toBe(false);
    expect(due('2026-12-11')).toBe(false);
    expect(offers(members[0], new Date('2026-12-12T01:00Z'))).toEqual([]);
  });

  it('credits an eligible adult in earnings and keeps the one-time offer closed', () => {
    const { offers, act, state } = fixture({ ...weekly, assigned_to: [], catalogue: { ...config, eligibility: 'adult' } });
    const parent = members[2];
    expect(offers()).toEqual([]);
    const [{ id }] = offers(parent);
    act('claim', id, parent);
    act('complete', id, parent);
    expect(state.completions).toMatchObject([{ member_id: 'p', value_at_completion_cents: 300 }]);
    expect(offers(parent, new Date('2027-01-25T01:00:00Z'))[0].status).toBe('completed');
  });

  it('uses a household-wide cooldown across profiles and a fresh occurrence on reopening', () => {
    const { offers, act } = fixture({ ...weekly, assigned_to: [], catalogue: { ...config, repeatDays: 2 } });
    const [{ id }] = offers();
    act('claim', id);
    act('complete', id);
    expect(offers(members[1], new Date('2026-12-10T16:59:59Z'))[0]).toMatchObject({ status: 'completed', availableOn: '2026-12-11' });
    const reset = new Date('2026-12-10T17:00:00Z');
    const [next] = offers(members[1], reset);
    expect(next.status).toBe('available');
    expect(next.id).not.toBe(id);
    expect(() => act('claim', id, members[1], reset)).toThrow('unavailable');
    act('claim', next.id, members[1], reset);
    expect(act('complete', next.id, members[1], reset).completion.earned_stars).toBe(3);
  });
});
