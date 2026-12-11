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
});
