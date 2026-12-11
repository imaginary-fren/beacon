// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

const root = resolve(import.meta.dirname, '../..');
let home: string;
let child: ChildProcess | undefined;

async function boot(dataDir: string) {
  child = spawn(process.execPath, ['server.js'], {
    cwd: home, env: {
      ...process.env, NODE_PATH: join(root, 'node_modules'),
      BEACON_DATA: dataDir, BEACON_DIST: join(home, 'dist'), BEACON_PORT: '0', BEACON_DISABLE_JOBS: '1',
      SUPERVISOR_TOKEN: '', HA_URL: '', HA_TOKEN: '', HA_API_BASE_OVERRIDE: '', HA_WS_URL_OVERRIDE: '',
      BEACON_SECRETS_PATH: join(home, 'unused-secrets.yaml'),
    },
  });
  const processHandle = child;
  return new Promise<string>((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error('Test server did not start')), 6000);
    let logs = '';
    processHandle.stderr?.on('data', (chunk) => { logs += String(chunk); });
    processHandle.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
    processHandle.stdout?.on('data', (chunk) => {
      logs += String(chunk);
      const port = /Beacon server listening on port (\d+)/.exec(logs)?.[1];
      if (port) { clearTimeout(timer); resolvePort(`http://127.0.0.1:${port}`); }
    });
  });
}

async function stop() {
  if (!child || child.exitCode !== null) return;
  const ended = once(child, 'exit');
  child.kill('SIGTERM');
  await ended;
  child = undefined;
}

async function fixture() {
  home = await mkdtemp(join(tmpdir(), 'beacon-reward-http-'));
  const data = join(home, 'data');
  await mkdir(data);
  await mkdir(join(home, 'dist'));
  await writeFile(join(home, 'dist', 'index.html'), '<!doctype html><title>Beacon</title>');
  await cp(join(root, 'server.js'), join(home, 'server.js'));
  await cp(join(root, 'lib'), join(home, 'lib'), { recursive: true });
  const members = [
    { id: 'parent', name: 'Parent', role: 'parent', pin: '1346' },
    { id: 'alex', name: 'Alex', role: 'child', pin: '8961' },
    { id: 'jules', name: 'Jules', role: 'child', pin: '5723' },
  ];
  await writeFile(join(data, 'beacon_family_members.json'), JSON.stringify(members));
  await writeFile(join(data, 'beacon_chores.json'), JSON.stringify([
    { id: 'books', name: 'Put books away', assigned_to: ['alex'], value_cents: 200, frequency: 'daily' },
    { id: 'bed', name: 'Make the bed', assigned_to: ['jules'], value_cents: 400, frequency: 'daily' },
  ]));
  await writeFile(join(data, 'beacon-settings.json'), JSON.stringify({ currencySymbol: '⭐', choresResetTime: '00:00' }));
  return { url: await boot(data), data };
}

function call(url: string, route: string, body?: unknown, token?: string, cookie?: string, method?: string) {
  return fetch(url + route, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(cookie && { Cookie: cookie }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

const shop = '/beacon-api/reward-shop/';
async function pair(url: string) {
  const response = await call(url, '/beacon-auth/pair', { secret: '1346', label: 'Synthetic test tablet' });
  expect(response.status).toBe(200);
  return (await response.json()).token as string;
}
async function unlock(url: string, token: string, memberId: string, pin: string) {
  const response = await call(url, shop + 'unlock', { memberId, pin }, token);
  expect(response.status).toBe(200);
  return response.headers.getSetCookie().find((value) => value.startsWith('beacon_profile='))!.split(';')[0];
}
const keyed = (input: object) => ({ key: randomUUID(), ...input });
afterEach(async () => { await stop(); if (home) await rm(home, { recursive: true, force: true }); });

describe('Reward Shop HTTP permissions and persistence', () => {
  it('separates device pairing from profile permissions and preserves managed data across restart', async () => {
    const { url, data } = await fixture();
    expect(await (await call(url, '/?display=alex&adventure=1')).text()).toContain('<title>Beacon</title>');
    const token = await pair(url);
    expect((await call(url, shop + 'configure', keyed({ enabled: true }), token)).status).toBe(403);
    const parent = await unlock(url, token, 'parent', '1346');
    expect((await call(url, shop + 'configure', keyed({ enabled: true, timeZone: 'Australia/Melbourne' }), token, parent)).status).toBe(200);
    expect((await call(url, shop + 'opening', keyed({ childId: 'alex', mode: 'custom', amount: 20 }), token, parent)).status).toBe(200);
    const otherToken = await pair(url);
    const alex = await unlock(url, otherToken, 'alex', '8961');
    expect((await call(url, shop + 'configure', keyed({ enabled: false }), otherToken, alex)).status).toBe(403);
    expect((await call(url, shop + 'adjust', keyed({ childId: 'alex', amount: 20, reason: 'bad' }), otherToken, alex)).status).toBe(403);
    for (const key of ['beacon_family_members', 'beacon-settings', 'beacon_chores', 'beacon_completions', 'beacon_payouts', 'beacon-reward-shop']) {
      expect((await call(url, '/beacon-data/' + key, [], otherToken, alex, 'PUT')).status).toBe(403);
    }
    expect((await call(url, '/beacon-data/beacon-reward-shop', undefined, otherToken, alex)).status).toBe(403);
    expect((await call(url, shop + 'chore', keyed({ choreId: 'bed', memberId: 'jules' }), otherToken, alex)).status).toBe(403);
    const check = keyed({ choreId: 'books', memberId: 'alex' });
    expect((await call(url, shop + 'chore', check, otherToken, alex)).status).toBe(200);
    expect((await call(url, shop + 'chore', check, otherToken, alex)).status).toBe(200);
    const visible = await (await call(url, '/beacon-data/beacon_completions', undefined, otherToken, alex)).json();
    expect(visible).toHaveLength(1);
    expect(visible[0]).not.toHaveProperty('earned_stars');

    await stop();
    const restarted = await boot(data);
    const access = await (await call(restarted, shop + 'access', undefined, token, parent)).json();
    expect(access).toMatchObject({ managed: true, enabled: true, actor: null });
    const newParent = await unlock(restarted, token, 'parent', '1346');
    expect((await call(restarted, shop + 'opening', keyed({ childId: 'alex', mode: 'zero' }), token, newParent)).status).toBe(409);
  });

  it('reserves stars and stock under concurrent requests and books each transition once', async () => {
    const { url } = await fixture();
    const token = await pair(url);
    const parent = await unlock(url, token, 'parent', '1346');
    const request = (action: string, body: unknown, session = parent, device = token) => call(url, shop + action, body, device, session);
    await request('configure', keyed({ enabled: true }));
    await request('opening', keyed({ childId: 'alex', mode: 'custom', amount: 10 }));
    await request('opening', keyed({ childId: 'jules', mode: 'custom', amount: 50 }));
    const pizza = await (await request('catalogue', keyed({ name: 'Pizza', category: 'Treats', cost: 8, eligibleIds: ['alex'], stock: 1 }))).json();
    const movie = await (await request('catalogue', keyed({ name: 'Movie', category: 'Activities', cost: 8, eligibleIds: [], stock: 1 }))).json();
    const kidDevice = await pair(url);
    const alex = await unlock(url, kidDevice, 'alex', '8961');
    const kid = (action: string, body: unknown) => request(action, body, alex, kidDevice);
    const picks = [keyed({ rewardId: pizza.id }), keyed({ rewardId: movie.id })];
    const responses = await Promise.all(picks.map((pick) => kid('request', pick)));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const won = responses.findIndex((response) => response.ok);
    const pending = await responses[won].json();
    const replay = await (await kid('request', picks[won])).json();
    expect(replay.id).toBe(pending.id);
    const restricted = await (await call(url, shop + 'view?childId=jules', undefined, kidDevice, alex)).json();
    expect(restricted.wallet).toMatchObject({ available: 2, reserved: 8 });
    expect(restricted.requests.map((entry) => entry.childId)).toEqual(['alex']);
    expect((await kid('transition', keyed({ id: pending.id, status: 'approved' }))).status).toBe(403);

    const release = await request('transition', keyed({ id: pending.id, status: 'declined', note: 'Later' }));
    expect(release.status).toBe(200);
    const later = await (await kid('request', keyed({ rewardId: pending.rewardId }))).json();
    expect(later.status).toBe('pending');
    const original = later.rewardId === pizza.id ? pizza : movie;
    await request('catalogue', keyed({ ...original, name: 'Edited', cost: 100 }));
    const approval = keyed({ id: later.id, status: 'approved' });
    expect((await (await request('transition', approval)).json()).price).toBe(8);
    expect((await request('transition', approval)).status).toBe(200);
    expect((await request('transition', keyed({ id: later.id, status: 'approved' }))).status).toBe(409);
    expect((await request('transition', keyed({ id: later.id, status: 'fulfilled' }))).status).toBe(200);
    expect((await request('transition', keyed({ id: later.id, status: 'refunded' }))).status).toBe(409);
    expect((await request('transition', keyed({ id: later.id, status: 'refunded', correction: true, note: 'Parent correction' }))).status).toBe(200);
    expect((await request('transition', keyed({ id: later.id, status: 'refunded', correction: true, note: 'Again' }))).status).toBe(409);
    const final = await (await call(url, shop + 'view', undefined, kidDevice, alex)).json();
    expect(final.wallet).toMatchObject({ available: 10, reserved: 0, spent: 8, refunded: 8 });
    expect(final.requests.find((entry) => entry.id === later.id).rewardName).toBe(pending.rewardName);
    expect((await kid('catalogue', keyed({ ...movie, cost: 1 }))).status).toBe(403);
    expect((await kid('goal', keyed({ rewardId: original.id }))).status).toBe(200);
    const nextDevice = await pair(url);
    const nextAlex = await unlock(url, nextDevice, 'alex', '8961');
    const remote = await (await call(url, shop + 'view', undefined, nextDevice, nextAlex)).json();
    expect(remote.goal.id).toBe(original.id);
    expect((await request('catalogue', keyed({ ...original, archived: true }))).status).toBe(200);
    const archived = await (await call(url, shop + 'view', undefined, nextDevice, nextAlex)).json();
    expect(archived.goal.unavailable).toMatch(/no longer available/);
    expect(archived.offers.some((offer) => offer.id === original.id)).toBe(false);
    expect((await request('configure', keyed({ enabled: false }))).status).toBe(200);
    expect((await call(url, shop + 'view', undefined, nextDevice, nextAlex)).status).toBe(403);
    expect((await request('configure', keyed({ enabled: true }))).status).toBe(200);
    expect((await (await call(url, shop + 'view', undefined, nextDevice, nextAlex)).json()).wallet.available).toBe(10);
  });
});
