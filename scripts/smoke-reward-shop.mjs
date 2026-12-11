import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'beacon-reward-browser-'));
const output = resolve(process.env.REWARD_SCREENSHOTS_DIR || tmpdir());
let backend;
let demo;
let browser;
const PIN = '8642';
const CHILD_PIN = '3975';

async function startBuiltBeacon() {
  const data = join(temp, 'data');
  const dist = join(temp, 'dist');
  await mkdir(data);
  await cp(join(root, 'dist'), dist, { recursive: true });
  const index = join(dist, 'index.html');
  await writeFile(index, (await readFile(index, 'utf8')).replace('</head>', '<script src="./runtime-config.js"></script></head>'));
  await cp(join(root, 'server.js'), join(temp, 'server.js'));
  await cp(join(root, 'lib'), join(temp, 'lib'), { recursive: true });
  const family = [
    { id: 'parent', name: 'Taylor', avatar: '🧑', role: 'parent', color: '#495ca6', pin: PIN },
    { id: 'child', name: 'Kit', avatar: '🦊', role: 'child', color: '#229669', pin: CHILD_PIN },
  ];
  await writeFile(join(data, 'beacon_family_members.json'), JSON.stringify(family));
  await writeFile(join(data, 'beacon-settings.json'), JSON.stringify({
    currencySymbol: '⭐', themeId: 'skylight', screenSaverEnabled: false, voiceButton: false,
  }));
  await writeFile(join(data, 'beacon_chores.json'), JSON.stringify([
    { id: 'books', name: 'Put books away', assigned_to: ['child'], value_cents: 300, frequency: 'daily', icon: '📚' },
  ]));
  backend = spawn(process.execPath, ['server.js'], {
    cwd: temp, env: {
      ...process.env, NODE_PATH: join(root, 'node_modules'), BEACON_DATA: data, BEACON_DIST: dist,
      BEACON_PORT: '0', BEACON_DISABLE_JOBS: '1', BEACON_SECRETS_PATH: join(temp, 'unused-secrets.yaml'),
      HA_URL: '', HA_TOKEN: '', SUPERVISOR_TOKEN: '', HA_API_BASE_OVERRIDE: '', HA_WS_URL_OVERRIDE: '',
    },
  });
  return new Promise((done, fail) => {
    let logs = '';
    const timer = setTimeout(() => fail(new Error('The test server did not start.')), 10000);
    backend.once('error', fail);
    backend.once('exit', () => { clearTimeout(timer); fail(new Error(logs)); });
    backend.stderr.on('data', (chunk) => { logs += String(chunk); });
    backend.stdout.on('data', (chunk) => {
      logs += String(chunk);
      const port = /Beacon server listening on port (\d+)/.exec(logs)?.[1];
      if (port) { clearTimeout(timer); done(`http://127.0.0.1:${port}`); }
    });
  });
}

async function screen(origin, viewport, mobile = true) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, timezoneId: 'Australia/Melbourne', reducedMotion: 'reduce',
  });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  return { page, context, errors };
}

async function tap(page, text) {
  await page.getByRole('button', { name: text, exact: true }).tap();
}

try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--disable-background-networking'],
  });
  const origin = await startBuiltBeacon();
  const { page, context, errors } = await screen(origin, { width: 1024, height: 600 });
  const paired = await context.request.post(origin + '/beacon-auth/pair', { data: { secret: PIN, label: 'Disposable browser' } });
  assert.equal(paired.status(), 200);
  await page.goto(origin);
  await page.locator('.sidebar--desktop').getByRole('button', { name: 'Settings' }).click();
  await page.locator('.settings-nav').getByRole('button', { name: 'Chores' }).click();
  await tap(page, 'Manage Reward Shop');
  await page.getByLabel('Profile PIN').fill(PIN);
  await tap(page, 'Unlock');
  await tap(page, 'Enable Reward Shop');
  await tap(page, 'Star wallets');
  await page.getByLabel('Opening balance').selectOption('custom');
  await page.getByLabel('Custom amount').fill('22');
  await tap(page, 'Set up wallet');
  await page.getByText(/Kit · 22 available/).waitFor();
  await tap(page, 'Catalogue');
  await tap(page, 'New reward');
  await page.getByLabel('Name', { exact: true }).fill('Family movie');
  await page.getByLabel('Star price').fill('12');
  await tap(page, 'Save reward');
  await page.getByText('🎁 Family movie', { exact: true }).waitFor();
  await tap(page, 'Lock Parent Mode');

  await page.goto(origin + '/?display=child&adventure=1');
  await tap(page, '⭐ Reward Shop');
  await page.getByLabel('Profile PIN').fill(CHILD_PIN);
  await tap(page, 'Unlock');
  await page.getByRole('heading', { name: 'Reward Shop', exact: true }).waitFor();
  await tap(page, 'Get reward');
  await page.getByText('22 stars', { exact: true }).waitFor();
  await tap(page, 'Confirm request');
  await page.getByText('12 reserved').waitFor();
  await tap(page, 'My Rewards');
  await page.getByText('Waiting for a parent · 12 stars').waitFor();
  await tap(page, 'Cancel');
  await page.getByText('Request cancelled · 12 stars').waitFor();
  await page.locator('.reward-shop-nav').getByRole('button', { name: 'Back' }).tap();
  const mission = page.getByRole('button', { name: 'Put books away' });
  await mission.tap();
  await page.waitForFunction(() => document.querySelector('.adventure-mission')?.getAttribute('aria-pressed') === 'true');
  await tap(page, '⭐ Reward Shop');
  await page.locator('.reward-wallet').getByText('25', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();

  demo = await createServer({
    root, mode: 'demo', server: { host: '127.0.0.1', port: 0 },
  });
  await demo.listen();
  const demoOrigin = new URL(demo.resolvedUrls.local[0]).origin;
  for (const [device, viewport, theme] of [
    ['tablet', { width: 1024, height: 600 }, 'skylight'],
    ['phone', { width: 390, height: 844 }, 'midnight'],
  ]) {
    const test = await screen(demoOrigin, viewport);
    await test.page.goto(demoOrigin + '/?display=sam-rivera&adventure=1&theme=' + theme);
    await tap(test.page, '⭐ Reward Shop');
    await test.page.getByRole('heading', { name: 'Reward Shop', exact: true }).waitFor();
    assert.equal(await test.page.getByRole('button', { name: 'Sound' }).getAttribute('aria-pressed'), 'false');
    await tap(test.page, 'Activities');
    assert.equal(await test.page.getByRole('heading', { name: 'Choose dinner', exact: true }).count(), 0);
    await tap(test.page, 'All rewards');
    const layout = await test.page.locator('.reward-grid').first().evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    assert.equal(layout, device === 'tablet' ? 4 : 2);
    assert.ok(await test.page.locator('.reward-shop').evaluate((shop) => shop.scrollWidth <= shop.clientWidth));
    await test.page.screenshot({ path: join(output, `beacon-reward-shop-${device}.png`), scale: 'css' });
    assert.deepEqual(test.errors, []);
    await test.context.close();
  }
  console.log(`Verified the built app and both demo layouts. Screenshots saved to ${output}.`);
} finally {
  await browser?.close();
  await demo?.close();
  if (backend && backend.exitCode === null) {
    const stopped = once(backend, 'exit');
    backend.kill('SIGTERM');
    await stopped;
  }
  await rm(temp, { recursive: true, force: true });
}
