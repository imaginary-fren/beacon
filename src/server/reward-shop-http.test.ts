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
    { id: 'other-parent', name: 'Other parent', role: 'parent', pin: '7318' },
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
  it('keeps historical chores and streaks when a parent sets up Kids Mode with the Shop closed', async () => {
    const { url, data } = await fixture();
    const device = await pair(url);
    const parent = await unlock(url, device, 'parent', '1346');
    const history = [{ chore_id: 'once', member_id: 'alex', completed_at: '2020-01-15T12:00:00Z' }];
    const streaks = [{ member_id: 'alex', current: 3, longest: 5, last_completed: history[0].completed_at }];
    await writeFile(join(data, 'beacon_completions.json'), JSON.stringify(history));
    await writeFile(join(data, 'beacon_streaks.json'), JSON.stringify(streaks));
    await writeFile(join(data, 'beacon_chores.json'), JSON.stringify([
      { id: 'once', name: 'Already done', assigned_to: ['alex'], frequency: 'once', value_cents: 200 },
    ]));
    const setup = { setup: true, enabled: true, timeZone: 'Australia/Melbourne' };
    expect((await call(url, shop + 'kids-mode', setup, device)).status).toBe(403);
    expect((await call(url, shop + 'kids-mode', { ...setup, timeZone: 'invalid' }, device, parent)).status).toBe(400);
    expect(await (await call(url, shop + 'access', undefined, device)).json()).toMatchObject({ managed: false, kidsMode: false });
    const enable = await call(url, shop + 'kids-mode', setup, device, parent);
    const kids = enable.headers.getSetCookie()[0].split(';')[0];
    await call(url, shop + 'lock', {}, device, parent);
    expect(await (await call(url, shop + 'access', undefined, device, kids)).json()).toMatchObject({
      managed: true, kidsMode: true, enabled: false, timeZone: setup.timeZone,
    });
    const denied = await call(url, shop + 'kids-chore', keyed({ choreId: 'once', memberId: 'alex' }), device, kids);
    expect(denied.status).toBe(409);
    expect(await (await call(url, '/beacon-data/beacon_completions', undefined, device)).json()).toEqual(history);
    expect(await (await call(url, '/beacon-data/beacon_streaks', undefined, device)).json()).toEqual(streaks);
  });

  it('limits Kids Mode to the authorised browser and child assignments, and revokes it server-side', async () => {
    const { url } = await fixture();
    const device = await pair(url);
    const other = await pair(url);
    const parent = await unlock(url, device, 'parent', '1346');
    const child = await unlock(url, other, 'alex', '8961');
    const post = (action: string, body: object, cookie?: string, token = device) =>
      call(url, shop + action, keyed(body), token, cookie);
    expect((await post('configure', { enabled: true }, parent)).ok).toBe(true);
    const task = { memberId: 'alex', choreId: 'books' };
    expect((await post('kids-chore', task)).status).toBe(403);
    expect((await post('kids-mode', { enabled: true })).status).toBe(403);
    expect((await post('kids-mode', { enabled: true }, child, other)).status).toBe(403);
    expect((await post('chore-edit', { operation: 'create', id: 'adult', changes: {
      name: 'Adult task', assigned_to: ['parent'], value_cents: 100, frequency: 'daily',
    } }, parent)).ok).toBe(true);
    const enable = await post('kids-mode', { enabled: true }, parent);
    expect(enable.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Strict');
    const kids = enable.headers.getSetCookie()[0].split(';')[0];
    const both = parent + '; ' + kids;
    expect((await post('kids-chore', task, both)).status).toBe(403);
    expect((await post('lock', {}, both)).ok).toBe(true);
    expect(await (await call(url, shop + 'access', undefined, device, both)).json()).toMatchObject({ kidsMode: true, actor: null });
    expect((await call(url, shop + 'kids-chore', keyed(task), undefined, kids)).status).toBe(401);
    expect((await post('kids-chore', task, kids, other)).status).toBe(403);
    expect((await post('kids-chore', task)).status).toBe(403);
    for (const invalid of [{ ...task, memberId: 'jules' }, { ...task, undo: true }, { ...task, by: 'guest' },
      { choreId: 'adult', memberId: 'parent' }, { ...task, memberId: '' }]) {
      expect((await post('kids-chore', invalid, kids)).status).toBe(403);
    }
    for (const action of ['chore', 'chore-edit', 'configure', 'kids-mode', 'adjust', 'transition', 'request', 'goal']) {
      expect((await post(action, task, both)).status).toBe(403);
    }
    for (const path of [shop + 'admin', shop + 'view', '/beacon-auth/devices', '/beacon-data/device-sessions']) {
      expect((await call(url, path, undefined, device, both)).status).toBe(403);
    }
    for (const key of ['beacon-settings', 'beacon_chores', 'beacon_family_members', 'beacon_completions', 'device-sessions']) {
      expect((await call(url, '/beacon-data/' + key, {}, device, kids, 'PUT')).status).toBe(403);
    }
    const newParent = await unlock(url, device, 'parent', '1346');
    expect((await post('kids-mode', { enabled: false }, newParent + '; ' + kids)).ok).toBe(true);
    expect((await post('kids-chore', task, kids)).status).toBe(403);
    expect((await post('chore', task, child, other)).ok).toBe(true);
  });

  it('requires an enabled, locked display and a current child for every PIN-free route', async () => {
    const { url } = await fixture();
    const display = await pair(url);
    const other = await pair(url);
    const parent = await unlock(url, display, 'parent', '1346');
    const post = (action: string, body: object, cookie = '', token = display) =>
      call(url, shop + action, keyed(body), token, cookie);
    await post('configure', { enabled: true }, parent);
    const grant = await post('kids-mode', { enabled: true }, parent);
    const kids = grant.headers.getSetCookie()[0].split(';')[0];
    const routes = ['kids-view', 'kids-catalogue', 'kids-chore-claim', 'kids-request', 'kids-transition', 'kids-goal'];
    const selection = { memberId: 'alex' };
    const signedIn = await unlock(url, display, 'alex', '8961');
    for (const route of routes) {
      expect((await post(route, selection, parent + '; ' + kids)).status).toBe(403);
      expect((await post(route, selection, signedIn + '; ' + kids)).status).toBe(403);
      expect((await post(route, selection, kids, other)).status).toBe(403);
      expect((await post(route, selection)).status).toBe(403);
      expect((await call(url, shop + route, selection, undefined, kids)).status).toBe(401);
    }
    await post('lock', {}, signedIn);
    await post('lock', {}, parent);
    for (const route of routes) {
      for (const memberId of ['parent', 'unknown', undefined]) {
        expect((await post(route, { memberId, role: 'child' }, kids)).status).toBe(403);
      }
    }
    expect((await post('kids-view', selection, kids)).ok).toBe(true);
    expect((await call(url, shop + 'admin?memberId=parent', undefined, display, parent + '; ' + kids)).status).toBe(403);
    for (const action of ['catalogue', 'adjust', 'configure', 'chore-claim', 'kids-mode', 'kids-adjust']) {
      expect((await post(action, { ...selection, actor: { role: 'parent' } }, kids)).status).toBe(403);
    }
    expect((await post('unlock', { memberId: 'parent', pin: '8961' }, kids)).status).toBe(403);
    const fresh = await unlock(url, display, 'parent', '1346');
    expect((await post('kids-mode', { enabled: false }, fresh + '; ' + kids)).ok).toBe(true);
    expect((await call(url, shop + 'admin', undefined, display, fresh)).status).toBe(403);
    for (const route of routes) expect((await post(route, selection, kids)).status).toBe(403);
    expect(await (await call(url, shop + 'access', undefined, display, kids)).json()).toMatchObject({ actor: null, kidsMode: false });
  });

  it('reserves only the selected child’s stars, keeps approvals with parents and shares status across devices', async () => {
    const { url } = await fixture();
    const display = await pair(url);
    const phone = await pair(url);
    const parent = await unlock(url, display, 'parent', '1346');
    const admin = (action: string, body: object) => call(url, shop + action, keyed(body), display, parent);
    await admin('configure', { enabled: true });
    await admin('opening', { childId: 'alex', mode: 'custom', amount: 5 });
    await admin('opening', { childId: 'jules', mode: 'custom', amount: 10 });
    const reward = { category: 'Treats', cost: 4, eligibleIds: ['alex'], requiresApproval: true };
    const pizza = await (await admin('catalogue', { ...reward, name: 'Pizza' })).json();
    const cake = await (await admin('catalogue', { ...reward, name: 'Cake' })).json();
    const kids = (await admin('kids-mode', { enabled: true })).headers.getSetCookie()[0].split(';')[0];
    await admin('lock', {});
    const post = (action: string, body = {}, memberId = 'alex') =>
      call(url, shop + 'kids-' + action, keyed({ ...body, memberId }), display, kids);
    const view = async (id?: string) => (await post('view', {}, id)).json();
    expect(await view()).toMatchObject({ wallet: { available: 5 }, offers: [{ id: pizza.id }, { id: cake.id }] });
    expect((await post('request', { rewardId: pizza.id }, 'jules')).status).toBe(404);
    expect((await post('goal', { rewardId: cake.id })).ok).toBe(true);
    const tap = keyed({ rewardId: pizza.id, childId: 'jules', price: 0, requiresApproval: false });
    const [first, retry] = await Promise.all([post('request', tap), post('request', tap)]);
    const pending = await first.json();
    expect(pending).toMatchObject({ childId: 'alex', price: 4, status: 'pending' });
    expect(await retry.json()).toEqual(pending);
    expect((await post('request', { rewardId: cake.id })).status).toBe(409);
    expect(await view()).toMatchObject({ wallet: { available: 1, reserved: 4 }, requests: [pending], goal: { id: cake.id } });
    expect(await view('jules')).toMatchObject({ wallet: { available: 10 }, requests: [], goal: null, offers: [] });
    const approve = { id: pending.id, status: 'approved' };
    expect((await post('transition', { ...approve, actor: { role: 'parent' } })).status).toBe(403);
    expect((await post('transition', { id: pending.id, status: 'cancelled' }, 'jules')).status).toBe(404);
    const adult = await unlock(url, phone, 'parent', '1346');
    expect((await call(url, shop + 'transition', keyed(approve), phone, adult)).ok).toBe(true);
    expect(await view()).toMatchObject({ wallet: { available: 1, reserved: 0, spent: 4 }, requests: [{ status: 'approved' }] });
    expect((await call(url, shop + 'view', undefined, display, kids)).status).toBe(403);
  });

  it('lets Kids Mode claim eligible chores with the shop closed and credits a recurring occurrence once', async () => {
    const { url } = await fixture();
    const display = await pair(url);
    const phone = await pair(url);
    const parent = await unlock(url, display, 'parent', '1346');
    const admin = (action: string, body: object) => call(url, shop + action, keyed(body), display, parent);
    await admin('configure', { enabled: false, timeZone: 'UTC' });
    await admin('opening', { childId: 'alex', mode: 'zero' });
    for (const eligibility of ['child', 'adult']) {
      expect((await admin('chore-edit', { operation: 'create', id: eligibility, changes: {
        name: eligibility, assigned_to: [], value_cents: 300, frequency: 'daily',
        catalogue: { eligibility, earlyDays: 0, repeatDays: 3, allowReassignment: false },
      } })).ok).toBe(true);
    }
    const kids = (await admin('kids-mode', { enabled: true })).headers.getSetCookie()[0].split(';')[0];
    const adult = (await (await call(url, shop + 'access', undefined, display, parent)).json()).choreCatalogue[0];
    await admin('lock', {});
    const alex = await unlock(url, phone, 'alex', '8961');
    const remote = async () => (await call(url, shop + 'access', undefined, phone, alex)).json();
    const offers = async () => (await call(url, shop + 'kids-catalogue', { memberId: 'alex' }, display, kids)).json();
    expect((await call(url, shop + 'kids-view', { memberId: 'alex' }, display, kids)).status).toBe(403);
    const rows = await offers();
    expect(rows).toMatchObject([{ choreId: 'child', status: 'available' }]);
    const act = (operation: string, memberId = 'alex', id = rows[0].id, key = randomUUID()) =>
      call(url, shop + 'kids-chore-claim', { operation, memberId, id, key }, display, kids);
    expect((await act('claim', 'alex', adult.id)).status).toBe(403);
    expect((await act('complete')).status).toBe(403);
    expect((await act('claim')).ok).toBe(true);
    expect((await remote()).choreBoard).toMatchObject([{ memberId: 'alex', status: 'claimed' }]);
    expect((await act('complete', 'jules')).status).toBe(403);
    expect((await act('claim', 'jules')).status).toBe(409);
    expect((await act('release')).ok).toBe(true);
    expect((await act('claim')).ok).toBe(true);
    const key = randomUUID();
    const complete = () => act('complete', 'alex', rows[0].id, key);
    const replies = await Promise.all([complete(), complete()]);
    for (const reply of replies) expect(await reply.json()).toMatchObject({ completion: { member_id: 'alex', earned_stars: 3 } });
    expect((await act('complete')).status).toBe(403);
    expect((await act('claim')).status).toBe(409);
    expect(await offers()).toMatchObject([{ status: 'completed', memberId: 'alex', availableOn: expect.any(String) }]);
    expect((await remote()).wallets).toMatchObject([{ memberId: 'alex', available: 3 }]);
  });

  it('shares one scheduled completion, streak and reward across simultaneous Kids Mode taps, devices and restarts', async () => {
    const { url, data } = await fixture();
    const device = await pair(url);
    const other = await pair(url);
    const parent = await unlock(url, device, 'parent', '1346');
    const configure = (action: string, body: object) => call(url, shop + action, keyed(body), device, parent);
    expect((await configure('configure', { enabled: false })).ok).toBe(true);
    expect((await configure('opening', { childId: 'alex', mode: 'zero' })).ok).toBe(true);
    const enabled = await configure('kids-mode', { enabled: true });
    const kids = enabled.headers.getSetCookie()[0].split(';')[0];
    await configure('lock', {});
    const alex = await unlock(url, other, 'alex', '8961');
    const before = await (await call(url, shop + 'access', undefined, other, alex)).json();
    expect(before.kidsMode).toBe(false);
    const task = { memberId: 'alex', choreId: 'books' };
    const tap = keyed(task);
    const complete = (body: object) => call(url, shop + 'kids-chore', body, device, kids);
    const results = await Promise.all([complete(tap), complete(keyed(task)), complete(keyed(task))]);
    const saved = await Promise.all(results.map((response) => response.json()));
    expect(saved.filter((entry) => entry.changed)).toHaveLength(1);
    expect(saved[0].completion).toMatchObject({ member_id: 'alex', earned_stars: 2 });
    expect((await complete(tap)).ok).toBe(true);
    const after = await (await call(url, shop + 'access', undefined, other, alex)).json();
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.wallets).toEqual([{ memberId: 'alex', available: 2, initialized: true }]);
    const read = async (key: string) => (await call(url, '/beacon-data/' + key, undefined, other)).json();
    expect(await read('beacon_completions')).toEqual([expect.objectContaining({ member_id: 'alex', value_at_completion_cents: 200 })]);
    expect(await read('beacon_streaks')).toEqual([expect.objectContaining({ member_id: 'alex', current: 1 })]);
    expect((await complete(keyed({ ...task, undo: true }))).status).toBe(403);

    await stop();
    const restarted = await boot(data);
    expect(await (await call(restarted, shop + 'access', undefined, device, kids)).json()).toMatchObject({ kidsMode: true, actor: null });
    expect(await (await call(restarted, shop + 'kids-chore', keyed(task), device, kids)).json()).toMatchObject({ changed: false });
    const profile = await unlock(restarted, other, 'alex', '8961');
    const access = await (await call(restarted, shop + 'access', undefined, other, profile)).json();
    expect(access.wallets[0].available).toBe(2);
    expect((await call(restarted, shop + 'chore', keyed({ ...task, undo: true }), other, profile)).ok).toBe(true);
    const undone = await (await call(restarted, shop + 'access', undefined, other, profile)).json();
    expect(undone.wallets[0].available).toBe(0);
  });

  it('authorises guest check-offs without granting family profile permissions', async () => {
    const { url } = await fixture();
    const parentDevice = await pair(url);
    const parent = await unlock(url, parentDevice, 'parent', '1346');
    const parentPost = (action: string, payload: object) => call(url, shop + action, keyed(payload), parentDevice, parent);
    expect((await parentPost('configure', { enabled: true })).ok).toBe(true);
    expect((await parentPost('opening', { childId: 'alex', mode: 'zero' })).ok).toBe(true);
    expect((await call(url, '/beacon-data/beacon-settings',
      { currencySymbol: '⭐', guestPin: '2784', guestTimeoutHours: 4 }, parentDevice, parent, 'PUT')).ok).toBe(true);
    expect((await call(url, '/beacon-data/beacon-settings',
      { currencySymbol: '⭐', guestTimeoutHours: 2, profileIdleReturnMinutes: 6 }, parentDevice, parent, 'PUT')).ok).toBe(true);
    expect((await parentPost('chore-edit', { operation: 'create', id: 'open', changes: {
      name: 'Tidy the table', frequency: 'daily', assigned_to: [], value_cents: 200,
    } })).ok).toBe(true);

    const device = await pair(url);
    const check = (choreId: string, memberId: string, undo = false, cookie?: string) =>
      call(url, shop + 'chore', keyed({ choreId, memberId, by: 'guest', undo }), device, cookie);
    expect((await check('books', 'alex')).status).toBe(403);
    const unlocked = await call(url, '/beacon-auth/verify-pin', { pin: '2784', allowGuest: true }, device);
    expect(await unlocked.json()).toMatchObject({ ok: true, guest: true });
    const guest = unlocked.headers.getSetCookie().find((value) => value.startsWith('beacon_profile='))!.split(';')[0];
    const displayParent = await unlock(url, device, 'parent', '1346');
    const grant = await call(url, shop + 'kids-mode', { enabled: true }, device, displayParent);
    const kids = grant.headers.getSetCookie()[0].split(';')[0];
    for (const route of ['kids-view', 'kids-catalogue', 'kids-chore-claim', 'kids-request']) {
      expect((await call(url, shop + route, keyed({ memberId: 'alex' }), device, guest + '; ' + kids)).status).toBe(403);
    }
    const guestAccess = await (await call(url, shop + 'access', undefined, device, guest)).json();
    expect(guestAccess).not.toHaveProperty('sharedChoreBoard');
    expect(guestAccess).toMatchObject({
      actor: null, guestConfigured: true, guest: { id: 'guest' },
    });
    expect((await call(url, shop + 'admin', undefined, device, guest)).status).toBe(403);
    expect((await call(url, shop + 'view', undefined, device, guest)).status).toBe(403);
    expect((await check('books', 'jules', false, guest)).status).toBe(403);
    expect(await (await check('books', 'alex', false, guest)).json()).toMatchObject({ completion: { member_id: 'alex', by: 'guest' } });
    expect(await (await check('open', '', false, guest)).json()).toMatchObject({ completion: { member_id: '', by: 'guest' } });
    expect((await check('open', '', true, guest)).ok).toBe(true);
    const access = await (await call(url, shop + 'access', undefined, parentDevice, parent)).json();
    expect(access.wallets).toContainEqual({ memberId: 'alex', available: 2, initialized: true });
    expect((await parentPost('chore', { choreId: 'bed', memberId: 'jules' })).ok).toBe(true);
    expect((await check('bed', 'jules', true, guest)).status).toBe(403);
  });

  it('merges edits to different chores and rejects stale edits to the same chore', async () => {
    const { url } = await fixture();
    const token = await pair(url);
    const parent = await unlock(url, token, 'parent', '1346');
    const otherToken = await pair(url);
    const otherParent = await unlock(url, otherToken, 'other-parent', '7318');
    const read = async () => (await call(url, '/beacon-data/beacon_chores', undefined, token)).json();
    const [books, bed] = await read();
    const edit = (expected: { id: string }, name: string, device = token, profile = parent) =>
      call(url, shop + 'chore-edit', { operation: 'update', id: expected.id, expected, changes: { name } }, device, profile);
    expect((await call(url, shop + 'configure', keyed({ enabled: true }), token, parent)).ok).toBe(true);
    const responses = await Promise.all([edit(books, 'Shelve books'), edit(bed, 'Straighten the bed', otherToken, otherParent)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect((await read()).map(({ name }: { name: string }) => name)).toEqual(['Shelve books', 'Straighten the bed']);
    expect((await edit(books, 'Older draft', otherToken, otherParent)).status).toBe(409);
    expect((await read())[0].name).toBe('Shelve books');
  });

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

  it('gives all parents one approval task per pending request and clears it after resolution', async () => {
    const { url } = await fixture();
    const token = await pair(url);
    const parent = await unlock(url, token, 'parent', '1346');
    const familyDevice = await pair(url);
    const otherParent = await unlock(url, familyDevice, 'other-parent', '7318');
    const kidDevice = await pair(url);
    const childProfile = await unlock(url, kidDevice, 'alex', '8961');
    const parentPost = (action: string, body: object) => call(url, shop + action, keyed(body), token, parent);
    const parentAccess = async (device = token, cookie = parent) =>
      (await call(url, shop + 'access', undefined, device, cookie)).json();

    await parentPost('configure', { enabled: true });
    await parentPost('opening', { childId: 'alex', mode: 'custom', amount: 20 });
    const offer = await (await parentPost('catalogue', { name: 'Pizza night', category: 'Treats', cost: 8, eligibleIds: [] })).json();
    const confirm = keyed({ rewardId: offer.id });
    const pending = await (await call(url, shop + 'request', confirm, kidDevice, childProfile)).json();
    expect((await call(url, shop + 'request', confirm, kidDevice, childProfile)).ok).toBe(true);

    const approvalTasks = {
      assignedParentIds: ['parent', 'other-parent'],
      requests: [{ id: pending.id, childId: 'alex', rewardName: 'Pizza night', price: 8 }],
    };
    expect(await parentAccess()).toMatchObject({ pendingCount: 1, approvalTasks });
    expect(await parentAccess(familyDevice, otherParent)).toMatchObject({ pendingCount: 1, approvalTasks });
    expect(await parentAccess(kidDevice, childProfile)).not.toHaveProperty('approvalTasks');
    expect(await (await call(url, shop + 'access', undefined, token)).json()).not.toHaveProperty('approvalTasks');

    expect((await call(url, shop + 'transition', keyed({ id: pending.id, status: 'cancelled' }), kidDevice, childProfile)).ok).toBe(true);
    expect(await parentAccess()).not.toHaveProperty('approvalTasks');
    const next = await (await call(url, shop + 'request', keyed({ rewardId: offer.id }), kidDevice, childProfile)).json();
    expect((await parentPost('transition', { id: next.id, status: 'approved' })).ok).toBe(true);
    expect(await parentAccess(familyDevice, otherParent)).not.toHaveProperty('approvalTasks');

    const automatic = await (await parentPost('catalogue', {
      name: 'Sticker', category: 'Toys', cost: 1, eligibleIds: [], requiresApproval: false,
    })).json();
    const approved = await (await call(url, shop + 'request', keyed({ rewardId: automatic.id }), kidDevice, childProfile)).json();
    expect(approved.status).toBe('approved');
    expect(await parentAccess()).not.toHaveProperty('approvalTasks');
  });

  it('uses the configured currency for shared wallet balances and preserves fractional prices through a settings change', async () => {
    const { url } = await fixture();
    const parentToken = await pair(url);
    const parent = await unlock(url, parentToken, 'parent', '1346');
    const childToken = await pair(url);
    const alex = await unlock(url, childToken, 'alex', '8961');
    const parentPost = (action: string, body: object) => call(url, shop + action, keyed(body), parentToken, parent);
    const childPost = (action: string, body: object) => call(url, shop + action, keyed(body), childToken, alex);
    const view = async () => (await call(url, shop + 'view', undefined, childToken, alex)).json();
    const setCurrency = (currencySymbol: string) => call(url, '/beacon-data/beacon-settings',
      { currencySymbol, choresResetTime: '00:00' }, parentToken, parent, 'PUT');

    expect((await call(url, '/beacon-data/beacon_chores',
      [{ id: 'books', name: 'Put books away', assigned_to: ['alex'], value_cents: 175, frequency: 'daily' }],
      parentToken, parent, 'PUT')).ok).toBe(true);
    expect((await parentPost('configure', { enabled: true })).ok).toBe(true);
    expect((await parentPost('opening', { childId: 'alex', mode: 'custom', amount: 2 })).ok).toBe(true);
    expect((await setCurrency('$')).ok).toBe(true);
    expect(await view()).toMatchObject({ currencySymbol: '$', wallet: { available: 2 } });
    expect((await childPost('chore', { choreId: 'books', memberId: 'alex' })).ok).toBe(true);
    const visible = await (await call(url, '/beacon-data/beacon_completions', undefined, childToken, alex)).json();
    expect(visible[0]).not.toHaveProperty('earned_cents');

    const reward = { name: 'Movie night', category: 'Activities', eligibleIds: [] };
    expect((await parentPost('catalogue', { ...reward, cost: 1.123 })).status).toBe(400);
    const offer = await (await parentPost('catalogue', { ...reward, cost: 1.35 })).json();
    const request = await (await childPost('request', { rewardId: offer.id })).json();
    expect(request).toMatchObject({ price: 1.35, status: 'pending' });
    expect(await view()).toMatchObject({ currencySymbol: '$', wallet: { available: 2.4, reserved: 1.35 } });

    expect((await setCurrency('€')).ok).toBe(true);
    const access = await (await call(url, shop + 'access', undefined, parentToken, parent)).json();
    expect(access).toMatchObject({ currencySymbol: '€', approvalTasks: { requests: [{ id: request.id, price: 1.35 }] } });
    expect(await view()).toMatchObject({ currencySymbol: '€', wallet: { available: 2.4, reserved: 1.35 } });
    expect((await parentPost('transition', { id: request.id, status: 'approved' })).ok).toBe(true);
    expect((await parentPost('transition', { id: request.id, status: 'refunded' })).ok).toBe(true);
    expect(await view()).toMatchObject({ wallet: { available: 3.75, reserved: 0, spent: 1.35, refunded: 1.35 } });

    expect((await setCurrency('⭐')).ok).toBe(true);
    expect((await childPost('chore', { choreId: 'books', memberId: 'alex', undo: true })).ok).toBe(true);
    expect(await view()).toMatchObject({ currencySymbol: '⭐', wallet: { available: 2, reserved: 0 } });
  });
});

describe('Chore Catalogue HTTP', () => {
  it('keeps pending and completed work on a paired display after lock without granting profile permissions', async () => {
    const { url } = await fixture();
    const display = await pair(url);
    const parent = await unlock(url, display, 'parent', '1346');
    const read = async (cookie?: string) => (await call(url, shop + 'access', undefined, display, cookie)).json();
    const post = (action: string, body: object, cookie?: string) => call(url, shop + action, keyed(body), display, cookie);
    await post('configure', { enabled: true, timeZone: 'UTC' }, parent);
    await post('opening', { childId: 'alex', mode: 'zero' }, parent);
    for (const id of ['dishes', 'bins', 'unclaimed']) {
      expect((await post('chore-edit', { operation: 'create', id, changes: {
        name: id, assigned_to: [], frequency: 'daily', value_cents: 200,
        catalogue: { eligibility: 'adult', earlyDays: 0, repeatDays: 1, allowReassignment: false },
      } }, parent)).ok).toBe(true);
    }
    const [dishes, bins] = (await read(parent)).choreCatalogue;
    for (const { id } of [dishes, bins]) {
      expect((await post('chore-claim', { id, operation: 'claim' }, parent)).ok).toBe(true);
    }
    expect((await post('chore-claim', { id: dishes.id, operation: 'complete' }, parent)).ok).toBe(true);
    const unlocked = await read(parent);
    expect(unlocked.sharedChoreBoard).toMatchObject([
      { id: dishes.id, status: 'completed', memberId: 'parent' },
      { id: bins.id, status: 'claimed', memberId: 'parent' },
    ]);
    const token = await call(url, '/beacon-auth/access-tokens', { label: 'Test automation' }, display, parent);
    expect(token.ok).toBe(true);
    const automation = await call(url, shop + 'access', undefined, (await token.json()).token);
    expect(automation.ok).toBe(true);
    expect(await automation.json()).not.toHaveProperty('sharedChoreBoard');
    expect((await post('lock', {}, parent)).ok).toBe(true);
    for (const cookie of [parent, undefined]) {
      const locked = await read(cookie);
      expect(locked).toMatchObject({ actor: null, kidsMode: false, sharedChoreBoard: unlocked.sharedChoreBoard });
      for (const field of ['choreCatalogue', 'wallets', 'approvalTasks', 'pendingCount']) {
        expect(locked).not.toHaveProperty(field);
      }
      for (const operation of ['release', 'complete']) {
        expect((await post('chore-claim', { id: bins.id, operation }, cookie)).status).toBe(403);
      }
    }
    expect((await call(url, shop + 'access')).status).toBe(401);
    for (const path of ['view', 'admin']) {
      expect((await call(url, shop + path, undefined, display)).status).toBe(403);
    }
    const child = await unlock(url, display, 'alex', '8961');
    const switched = await read(child);
    expect(switched.sharedChoreBoard).toEqual(unlocked.sharedChoreBoard);
    expect(switched.choreCatalogue).toEqual([]);
    expect(switched.wallets).toEqual([{ memberId: 'alex', initialized: true, available: 0 }]);
    expect((await post('chore-claim', { id: bins.id, operation: 'complete' }, child)).status).toBe(403);
    const history = await (await call(url, '/beacon-data/beacon_completions', undefined, display)).json();
    expect(history).toMatchObject([{ member_id: 'parent', catalogue_id: dishes.id, value_at_completion_cents: 200 }]);
  });

  it('shares claims with authorised Kids Mode and serializes completion against the profile on another device', async () => {
    const { url, data } = await fixture();
    const display = await pair(url);
    const phone = await pair(url);
    const parent = await unlock(url, display, 'parent', '1346');
    const admin = (action: string, body: object) => call(url, shop + action, keyed(body), display, parent);
    await admin('configure', { enabled: false, timeZone: 'UTC' });
    await admin('opening', { childId: 'alex', mode: 'zero' });
    for (const [id, assigned_to, eligibility] of [
      ['plants', [], 'child'], ['bins', ['jules'], 'both'], ['prune', [], 'adult'],
    ] as const) {
      expect((await admin('chore-edit', { operation: 'create', id, changes: {
        name: id, assigned_to, frequency: 'daily', value_cents: 300,
        catalogue: { eligibility, earlyDays: 1, repeatDays: 0, allowReassignment: true },
      } })).ok).toBe(true);
    }
    const kids = (await admin('kids-mode', { enabled: true })).headers.getSetCookie()[0].split(';')[0];
    const read = async (device: string, cookie?: string) =>
      (await call(url, shop + 'access', undefined, device, cookie)).json();
    const [adult] = (await read(display, parent)).choreCatalogue.filter((row: { choreId: string }) => row.choreId === 'prune');
    await admin('chore-claim', { operation: 'claim', id: adult.id });
    const alex = await unlock(url, phone, 'alex', '8961');
    const profile = () => read(phone, alex);
    const [plants, bins] = (await profile()).choreCatalogue;
    const act = (id: string, operation: string) =>
      call(url, shop + 'chore-claim', keyed({ id, operation }), phone, alex);
    const board = async () => (await read(display, kids)).choreBoard;
    const task = { memberId: 'alex', choreId: 'plants', catalogueId: plants.id };
    const tap = (body: object, cookie = kids) => call(url, shop + 'kids-chore', keyed(body), display, cookie);
    expect((await act(plants.id, 'claim')).ok).toBe(true);
    expect((await read(display, parent)).choreBoard).toMatchObject([
      { id: plants.id, memberId: 'alex' }, { id: adult.id, memberId: 'parent' },
    ]);
    expect((await tap(task, parent + '; ' + kids)).status).toBe(403);
    await admin('lock', {});
    expect((await read(display)).choreBoard).toBeUndefined();
    const locked = await read(display, kids);
    expect(locked.choreCatalogue).toBeUndefined();
    expect(locked.wallets).toBeUndefined();
    expect(locked.sharedChoreBoard).toMatchObject([
      { id: plants.id, memberId: 'alex' }, { id: adult.id, memberId: 'parent' },
    ]);
    expect(locked.choreBoard).toMatchObject([{ id: plants.id, memberId: 'alex', status: 'claimed' }]);
    expect((await tap(task, '')).status).toBe(403);
    for (const invalid of [{ memberId: 'jules' }, { undo: true }, { by: 'guest' }, { choreId: 'books' },
      { choreId: 'prune', memberId: 'parent', catalogueId: adult.id }, { choreId: 'prune', catalogueId: adult.id }]) {
      expect((await tap({ ...task, ...invalid })).status).toBe(403);
    }
    expect((await act(plants.id, 'release')).ok).toBe(true);
    expect(await board()).toEqual([]);
    expect((await tap(task)).status).toBe(403);
    expect((await act(plants.id, 'claim')).ok).toBe(true);
    expect((await act(bins.id, 'claim')).ok).toBe(true);
    expect(await board()).toMatchObject([{ id: plants.id }, { id: bins.id, ownerId: 'jules', memberId: 'alex', scheduledFor: bins.scheduledFor }]);
    const early = keyed({ memberId: 'alex', choreId: 'bins', catalogueId: bins.id });
    expect(await (await tap(early)).json()).toMatchObject({ completion: { earned_stars: 3, catalogue_id: bins.id } });
    expect((await tap(early)).ok).toBe(true);
    expect((await act(bins.id, 'complete')).status).toBe(403);
    expect((await profile()).choreCatalogue[1].status).toBe('completed');
    const race = await Promise.all([tap(task), act(plants.id, 'complete'), tap(task)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 403, 403]);
    expect((await profile()).wallets[0].available).toBe(6);
    const saved = await board();
    expect(saved).toMatchObject([{ id: plants.id, status: 'completed' }, { id: bins.id, status: 'completed' }]);
    expect((await profile()).choreBoard).toEqual(saved);
    await stop();
    const restarted = await boot(data);
    expect((await (await call(restarted, shop + 'access', undefined, display, kids)).json()).choreBoard).toEqual(saved);
    const history = await (await call(restarted, '/beacon-data/beacon_completions', undefined, phone)).json();
    expect(history).toMatchObject([
      { catalogue_id: bins.id, member_id: 'alex', scheduled_member_id: 'jules', scheduled_for: bins.scheduledFor, value_at_completion_cents: 300 },
      { catalogue_id: plants.id, member_id: 'alex', value_at_completion_cents: 300 },
    ]);
  });

  it('enforces role, visibility and claim ownership on the server, including regular check-off attempts', async () => {
    const { url } = await fixture();
    const device = await pair(url);
    const parent = await unlock(url, device, 'parent', '1346');
    const child = await unlock(url, device, 'alex', '8961');
    const post = (action: string, body: object, profile = parent) => call(url, shop + action, keyed(body), device, profile);
    const offers = async (profile: string) => (await (await call(url, shop + 'access', undefined, device, profile)).json()).choreCatalogue;
    expect((await post('configure', { enabled: false })).ok).toBe(true);
    const catalogue = { eligibility: 'adult', earlyDays: 0, repeatDays: 0, allowReassignment: false };
    const changes = { name: 'Prune', assigned_to: [], frequency: 'once', value_cents: 400, catalogue };
    const create = { operation: 'create', id: 'prune', changes };
    expect((await post('chore-edit', create, child)).status).toBe(403);
    const { chore } = await (await post('chore-edit', create)).json();
    const [{ id }] = await offers(parent);
    expect(await offers(child)).toEqual([]);
    const claim = { operation: 'claim', id };
    expect((await post('chore-claim', claim, child)).status).toBe(403);
    expect((await post('chore-claim', { ...claim, memberId: 'parent', role: 'parent' }, child)).status).toBe(403);
    for (const profile of [child, parent]) {
      expect((await post('chore', { choreId: 'prune', memberId: 'alex' }, profile)).status).toBe(403);
    }
    expect((await post('chore-claim', claim)).ok).toBe(true);
    const edit = { operation: 'update', id: chore.id, expected: chore, changes: { catalogue: { ...catalogue, eligibility: 'child' } } };
    const updated = await (await post('chore-edit', edit)).json();
    expect(await offers(parent)).toEqual([]);
    expect((await post('chore-claim', { operation: 'complete', id })).status).toBe(403);
    expect((await post('chore-claim', claim, child)).ok).toBe(true);
    expect((await post('chore-edit', { ...edit, expected: updated.chore, changes: { catalogue: null } })).ok).toBe(true);
    expect(await offers(child)).toEqual([]);
    expect((await post('chore-claim', claim, child)).status).toBe(403);
  });

  it('serializes two devices, persists the winning claim, credits once and retains approval on spending', async () => {
    const { url, data } = await fixture();
    const devices = [await pair(url), await pair(url)];
    const parent = await unlock(url, devices[0], 'parent', '1346');
    const admin = (action: string, body: object) => call(url, shop + action, keyed(body), devices[0], parent);
    await admin('configure', { enabled: true });
    const users = ['alex', 'jules'];
    const pins = ['8961', '5723'];
    for (const childId of users) await admin('opening', { childId, mode: 'zero' });
    const reward = await (await admin('catalogue', { name: 'Treat', cost: 2, category: 'Treats', eligibleIds: [], requiresApproval: true })).json();
    expect((await admin('chore-edit', { operation: 'create', id: 'plants', changes: {
      name: 'Plants', assigned_to: [], frequency: 'daily', value_cents: 300,
      catalogue: { eligibility: 'both', earlyDays: 0, repeatDays: 0, allowReassignment: false },
    } })).ok).toBe(true);
    let origin = url;
    const profiles = await Promise.all(users.map((id, i) => unlock(origin, devices[i], id, pins[i])));
    const read = async (i: number) => (await call(origin, shop + 'access', undefined, devices[i], profiles[i])).json();
    const [{ id }] = (await read(0)).choreCatalogue;
    const post = (i: number, operation: string, key = randomUUID()) =>
      call(origin, shop + 'chore-claim', { id, operation, key }, devices[i], profiles[i]);
    const attempts = await Promise.all([post(0, 'claim'), post(1, 'claim')]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = attempts.findIndex((r) => r.ok);
    const other = 1 - winner;
    expect((await read(other)).choreCatalogue[0]).toMatchObject({ status: 'claimed', memberId: users[winner] });
    expect((await post(other, 'release')).status).toBe(403);
    expect((await post(other, 'complete')).status).toBe(403);
    expect((await post(winner, 'release')).ok).toBe(true);
    expect((await post(other, 'claim')).ok).toBe(true);
    await stop();
    origin = await boot(data);
    profiles[other] = await unlock(origin, devices[other], users[other], pins[other]);
    expect((await read(other)).choreCatalogue[0].status).toBe('claimed');
    const key = randomUUID();
    const repeated = await Promise.all([post(other, 'complete', key), post(other, 'complete', key)]);
    expect(repeated.every((r) => r.ok)).toBe(true);
    expect((await post(other, 'complete')).status).toBe(403);
    expect((await post(other, 'claim')).status).toBe(409);
    const access = await read(other);
    expect(access.wallets[0].available).toBe(3);
    expect(access.choreCatalogue[0].status).toBe('completed');
    const history = await (await call(origin, '/beacon-data/beacon_completions', undefined, devices[other])).json();
    expect(history).toEqual([expect.objectContaining({ catalogue_id: id, member_id: users[other], value_at_completion_cents: 300 })]);
    const request = await call(origin, shop + 'request', keyed({ rewardId: reward.id }), devices[other], profiles[other]);
    expect(await request.json()).toMatchObject({ status: 'pending', price: 2 });
  });
});
