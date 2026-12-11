// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import store from '../../lib/reward-store.cjs';
import wallet from '../../lib/reward-wallet.cjs';
import chores from '../../lib/chore-mutations.cjs';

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
      await complete({ choreId, now: new Date('2026-05-12T02:00:00Z') });
    }
    expect(balance().available).toBe(11);
  });

  it('keeps historical monetary data unclassified and opens the wallet only once', async () => {
    writeFileSync(path.join(dir, 'beacon_completions.json'), JSON.stringify([
      { member_id: 'a', chore_id: 'daily', completed_at: '2026-05-09T02:00:00Z' },
    ]));
    await setup();
    await expect(open('a', 'import')).rejects.toThrow('No historical check-offs');
    await open();
    await expect(open()).rejects.toThrow('already set up');
    await complete({ settings: { currencySymbol: '$' } });
    expect(balance().available).toBe(0);
    expect(store.readList(dir, 'beacon_completions.json')).toHaveLength(1);
  });

  it('serializes concurrent commits from independent processes', async () => {
    await setup();
    await open();
    const script = "const s=require('./lib/reward-store.cjs');const w=require('./lib/reward-wallet.cjs');s.transact(process.argv[1],state=>{w.adjustWallet(state,{childId:'a',amount:1,reason:'Test',actorId:'p',now:new Date()});return {changed:true}}).catch(e=>{console.error(e);process.exitCode=1})";
    await Promise.all(Array.from({ length: 5 }, () => run(process.execPath, ['-e', script, dir])));
    expect(balance().available).toBe(5);
    expect(store.readRewardState(dir).ledger).toHaveLength(6);
  });
});
