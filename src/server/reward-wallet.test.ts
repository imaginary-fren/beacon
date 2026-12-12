// @vitest-environment node
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import store from '../../lib/reward-store.cjs';
import wallet from '../../lib/reward-wallet.cjs';
import chores from '../../lib/chore-mutations.cjs';
import rewards from '../../lib/reward-shop.cjs';
import pins from '../../lib/family-pins.cjs';
import profile from '../../lib/profile-sessions.cjs';
import rateLimit from '../../lib/pairing-rate-limit.cjs';

const run = promisify(execFile);
const now = new Date('2026-05-11T02:00:00Z');
const members = [
  { id: 'a', name: 'A', role: 'child' }, { id: 'b', name: 'B', role: 'child' },
];
const chart = [
  { id: 'daily', name: 'Feed the dog', assigned_to: ['a', 'b'], value_cents: 200, frequency: 'daily' },
  { id: 'weekly', name: 'Water the plants', assigned_to: ['a'], value_cents: 300, frequency: 'weekly' },
  { id: 'once', name: 'Build the shelf', assigned_to: ['a'], value_cents: 400, frequency: 'once' },
];
let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'beacon-wallet-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

async function setup() {
  await store.transact(dir, (state) => {
    state.enabled = true;
    state.timeZone = 'Australia/Melbourne';
    return { changed: true };
  }, { create: true });
}
async function open(childId = 'a', mode = 'zero') {
  return store.transact(dir, (state) => ({
    value: wallet.initializeWallet(state, { childId, mode, payouts: [], actorId: 'parent', now }),
    changed: true,
  }));
}
function complete(options: Record<string, unknown> = {}) {
  return store.transact(dir, (state) => {
    const result = chores.checkOff(state, {
      chores: chart, members, settings: { currencySymbol: '⭐', choresResetTime: '04:00' },
      choreId: 'daily', memberId: 'a', actorId: 'a', now, ...options,
    });
    return { changed: result.changed, value: result };
  });
}
function balance(childId = 'a') {
  return wallet.walletFor(store.readRewardState(dir), childId);
}

describe('authoritative star wallet', () => {
  it('preserves earned value and prevents duplicates across editing, undo, recompletion and shared chores', async () => {
    await setup();
    await open();
    await open('b');
    await complete();
    await complete();
    expect(balance().available).toBe(2);
    const changed = [{ ...chart[0], value_cents: 900 }];
    await complete({ chores: changed, undo: true });
    expect(balance().available).toBe(0);
    await complete({ chores: changed });
    expect(balance().available).toBe(2);
    await complete({ memberId: 'b', actorId: 'b' });
    expect(balance('b').available).toBe(2);
    expect(balance().available).toBe(2);
  });

  it('respects the chore-day timezone and weekly and single-occurrence limits', async () => {
    await setup();
    await open();
    await complete({ now: new Date('2026-05-10T17:59:00Z') });
    await complete({ now: new Date('2026-05-10T18:00:00Z') });
    for (const choreId of ['weekly', 'once']) {
      await complete({ choreId });
      await expect(complete({ choreId, now: new Date('2026-05-12T02:00:00Z') })).rejects.toThrow('already been completed for its schedule');
    }
    expect(balance().available).toBe(11);
  });

  it('allows a weekly quota to reopen next week and restores the streak after the last check-off is undone', async () => {
    await setup();
    await open();
    const weekly = [{ ...chart[1], max_completions: 2 }];
    const first = new Date('2026-05-11T02:00:00Z');
    const second = new Date('2026-05-12T02:00:00Z');
    const third = new Date('2026-05-13T02:00:00Z');
    await complete({ chores: weekly, choreId: 'weekly', now: first });
    await complete({ chores: weekly, choreId: 'weekly', now: second });
    await expect(complete({ chores: weekly, choreId: 'weekly', now: third })).rejects.toThrow('schedule');
    expect(store.readRewardState(dir).streaks[0]).toMatchObject({ current: 2, longest: 2 });
    await complete({ chores: weekly, choreId: 'weekly', now: second, undo: true });
    expect(store.readRewardState(dir).streaks[0]).toMatchObject({ current: 1, longest: 1 });
    await complete({ chores: weekly, choreId: 'weekly', now: third });
    await complete({ chores: weekly, choreId: 'weekly', now: new Date('2026-05-17T02:00:00Z') });
    expect(balance().available).toBe(9);
  });

  it('keeps unmarked historical check-offs unclassified and opens the wallet only once', async () => {
    writeFileSync(path.join(dir, 'beacon_completions.json'), JSON.stringify([
      { member_id: 'a', chore_id: 'daily', completed_at: '2026-05-09T02:00:00Z' },
    ]));
    await setup();
    await expect(open('a', 'import')).rejects.toThrow('No historical check-offs');
    await open();
    await expect(open()).rejects.toThrow('already set up');
    await complete({ settings: { currencySymbol: '$' } });
    expect(balance().available).toBe(2);
    expect(store.readList(dir, 'beacon_completions.json')).toHaveLength(1);
  });

  it('imports verified fractional credits and reverses the recorded value after a currency change', async () => {
    await setup();
    await complete({ chores: [{ ...chart[0], value_cents: 175 }], settings: { currencySymbol: '£' } });
    await open('a', 'import');
    expect(balance().available).toBe(1.75);

    await complete({ undo: true });
    expect(balance().available).toBe(0);
    await complete({ chores: [{ ...chart[0], value_cents: 900 }] });
    expect(balance()).toMatchObject({ available: 1.75, earned: 0 });
  });

  it('serializes concurrent commits from independent processes', async () => {
    await setup();
    await open();
    const script = "const s=require('./lib/reward-store.cjs');const w=require('./lib/reward-wallet.cjs');s.transact(process.argv[1],state=>{w.adjustWallet(state,{childId:'a',amount:1,reason:'Test',actorId:'p',now:new Date()});return {changed:true}}).catch(e=>{console.error(e);process.exitCode=1})";
    await Promise.all(Array.from({ length: 5 }, () => run(process.execPath, ['-e', script, dir])));
    expect(balance().available).toBe(5);
    expect(store.readRewardState(dir).ledger).toHaveLength(6);
  });

  it('releases the kernel lock if a writer is killed before it commits', async () => {
    await setup();
    await open();
    const script = "require('./lib/reward-store.cjs').transact(process.argv[1],state=>{state.ledger.length=0;console.log('locked');return new Promise(()=>{})})";
    const doomed = spawn(process.execPath, ['-e', script, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      await once(doomed.stdout!, 'data');
      const stopped = once(doomed, 'exit');
      doomed.kill('SIGKILL');
      await stopped;
      await complete();
      expect(balance().available).toBe(2);
    } finally {
      if (doomed.exitCode === null && doomed.signalCode === null) doomed.kill('SIGKILL');
    }
  });

  it('blocks undo while the earned stars are reserved or spent and keeps approved rewards intact', async () => {
    await setup();
    await open();
    await complete();
    const child = { id: 'a', role: 'child' };
    const parent = { id: 'p', role: 'parent' };
    const request = await store.transact(dir, (state) => {
      state.catalogue.push({ id: 'story', name: 'Choose a story', cost: 2, eligibleIds: [], requiresApproval: true });
      return { changed: true, value: rewards.requestReward(state, { rewardId: 'story', actor: child, now }) };
    });
    await expect(complete({ undo: true })).rejects.toThrow('reserved or already spent');
    expect(balance()).toMatchObject({ reserved: 2, available: 0, spent: 0 });
    await store.transact(dir, (state) => ({ changed: true, value: rewards.changeRequest(state, { id: request.id, actor: parent, status: 'approved', now }) }));
    await expect(complete({ undo: true })).rejects.toThrow('reserved or already spent');
    expect(store.readRewardState(dir).requests[0].status).toBe('approved');
    await store.transact(dir, (state) => ({ changed: true, value: rewards.changeRequest(state, { id: request.id, actor: parent, status: 'refunded', now }) }));
    await complete({ undo: true });
    expect(balance()).toMatchObject({ available: 0, reserved: 0, spent: 2, refunded: 2 });
  });

  it('expires a parent profile after inactivity and treats another paired device as a different session', async () => {
    const pinHash = await pins.hashPin('4829');
    writeFileSync(path.join(dir, 'beacon_family_members.json'), JSON.stringify([{ id: 'parent', role: 'parent', pinHash }]));
    let clock = Date.now();
    const sessions = profile.createProfileSessions({ dataDir: dir, limiter: rateLimit.createPairingLimiter(), now: () => clock });
    const auth = { ok: true, via: 'session', session: { id: 'tablet', kind: 'device' } };
    const request = { headers: { cookie: '' }, socket: { remoteAddress: '127.0.0.1' } };
    await sessions.unlock(request, auth, { memberId: 'parent', pin: '4829' }, null, (status: number, _: unknown, headers: Record<string, string[]>) => {
      expect(status).toBe(200);
      request.headers.cookie = headers['Set-Cookie'][1].split(';')[0];
      expect(headers['Set-Cookie'][1]).toContain('HttpOnly');
    });
    expect(sessions.actor(request, { ...auth, session: { id: 'other', kind: 'device' } }, null)).toBeNull();
    clock += 4 * 60_000;
    expect(sessions.actor(request, auth, null, true)?.role).toBe('parent');
    clock += 5 * 60_000;
    expect(sessions.actor(request, auth, null)).toBeNull();
  });
});
