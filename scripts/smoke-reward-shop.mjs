import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
const GUEST_PIN = '3158';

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
    guestPin: GUEST_PIN, guestTimeoutHours: 4,
  }));
  await writeFile(join(data, 'beacon_chores.json'), JSON.stringify([
    { id: 'books', name: 'Put books away', assigned_to: ['child'], value_cents: 325, frequency: 'daily', icon: '📚' },
    { id: 'shelf', name: 'Set up the shelf', assigned_to: ['child'], value_cents: 0, frequency: 'once' },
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

async function waitForDashboard(page) {
  await page.locator('.sidebar--desktop').getByRole('button', { name: 'Dashboard', exact: true })
    .and(page.locator('.sidebar-icon--active')).waitFor();
}

function waitForSavedSetting(page, key, value) {
  return page.waitForResponse((response) => response.url().endsWith('/beacon-data/beacon-settings')
    && response.request().method() === 'PUT' && response.ok() && response.request().postDataJSON()[key] === value);
}

function waitForShopToggle(page, enabled) {
  return page.waitForResponse((response) => response.url().endsWith('/reward-shop/configure')
    && response.request().postDataJSON().enabled === enabled && response.ok());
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
  await page.clock.install();
  await page.goto(origin);
  const choresMenu = page.locator('.sidebar--desktop').getByRole('button', { name: 'Chores', exact: true });
  await choresMenu.tap();
  await tap(page, 'Open Adventure Mode for Kit');
  await page.getByRole('button', { name: 'Put books away' }).waitFor();
  await tap(page, 'Back to dashboard');
  await waitForDashboard(page);
  assert.equal(new URL(page.url()).searchParams.has('display'), false);

  await page.locator('.sidebar--desktop').getByRole('button', { name: 'Settings', exact: true }).tap();
  await page.locator('.settings-nav').getByRole('button', { name: 'Chores', exact: true }).tap();
  assert.equal(await page.getByLabel('Enable Reward Shop').isChecked(), false);
  await page.getByText('Enable Reward Shop', { exact: true }).tap();
  const shopEnabled = waitForShopToggle(page, true);
  await page.getByLabel('Profile PIN').fill(PIN);
  await tap(page, 'Unlock');
  await shopEnabled;
  await page.getByRole('button', { name: 'Wallets', exact: true }).waitFor();
  await tap(page, 'Lock Parent Mode');
  await waitForDashboard(page);

  await choresMenu.tap();
  await tap(page, 'Open Parent Mode for Taylor');
  await page.getByRole('dialog', { name: 'Open Parent Mode for Taylor' }).waitFor();
  await page.getByLabel('Profile PIN').fill(CHILD_PIN);
  await tap(page, 'Unlock');
  await page.getByRole('alert').filter({ hasText: 'Enter the unique PIN for that profile.' }).waitFor();
  await delay(1100); // The server applies a one-second backoff after a wrong PIN.
  await page.getByLabel('Profile PIN').fill(PIN);
  const unlockedParent = page.waitForResponse((response) => response.url().endsWith('/reward-shop/unlock'));
  await tap(page, 'Unlock');
  assert.equal((await unlockedParent).status(), 200);
  const settingsSaved = waitForSavedSetting(page, 'currencySymbol', '$');
  await tap(page, '$');
  await settingsSaved;
  const animationSaved = waitForSavedSetting(page, 'adventureShortcutAnimations', false);
  await page.getByText('Completion animations', { exact: true }).tap();
  await animationSaved;
  await tap(page, 'Wallets');
  await page.getByLabel('Opening balance').selectOption('custom');
  await page.getByLabel('Custom amount ($)').fill('22.15');
  await tap(page, 'Set up wallet');
  await page.getByText(/Kit · \$22\.15 available/).waitFor();
  await tap(page, 'Catalogue');
  await tap(page, 'New reward');
  await page.getByLabel('Name', { exact: true }).fill('Family movie');
  await page.getByLabel('Price ($)').fill('12.40');
  await tap(page, 'Save reward');
  await page.getByText('🎁 Family movie', { exact: true }).waitFor();

  await choresMenu.tap();
  await tap(page, 'Edit Put books away');
  const choresResponse = await context.request.get(origin + '/beacon-data/beacon_chores');
  const currentBooks = (await choresResponse.json()).find((chore) => chore.id === 'books');
  assert.ok((await context.request.post(origin + '/beacon-api/reward-shop/chore-edit', {
    data: { operation: 'update', id: 'books', expected: currentBooks, changes: { time_of_day: 'afternoon' } },
  })).ok());
  await page.getByPlaceholder('e.g., Vacuum living room').fill('Put books on the shelf');
  await tap(page, 'Save Changes');
  await page.getByRole('alert').filter({ hasText: 'This chore changed on another device.' }).waitFor();
  await tap(page, 'Cancel');
  await tap(page, 'Lock Parent Mode');
  await waitForDashboard(page);

  await choresMenu.tap();
  await tap(page, 'Open Adventure Mode for Kit');
  const shelf = page.getByRole('button', { name: 'Set up the shelf', exact: true });
  await shelf.tap();
  const missionUnlock = page.getByRole('region', { name: 'Unlock to save your mission' });
  await missionUnlock.getByLabel('Profile PIN').fill(CHILD_PIN);
  await tap(page, 'Unlock');
  await page.locator('.adventure-mission[aria-pressed="true"]').filter({ hasText: 'Set up the shelf' }).waitFor();
  assert.equal(await shelf.evaluate((button) => button.classList.contains('adventure-mission--celebrate')), false);
  await page.locator('.adventure-balance').getByText('$22.15', { exact: true }).waitFor();
  await tap(page, '🎁 Reward Shop');
  await page.getByRole('heading', { name: 'Reward Shop', exact: true }).waitFor();
  await tap(page, 'Get reward');
  await page.getByRole('dialog').getByText('$22.15', { exact: true }).waitFor();
  await tap(page, 'Confirm request');
  await page.getByText('$12.40 reserved').waitFor();
  await tap(page, 'My Rewards');
  await page.getByText('Waiting for a parent · $12.40').waitFor();
  await tap(page, 'Cancel');
  await page.getByText('Request cancelled · $12.40').waitFor();
  await page.locator('.reward-shop-nav').getByRole('button', { name: 'Back' }).tap();
  const mission = page.getByRole('button', { name: 'Put books away' });
  await mission.tap();
  await page.locator('.adventure-mission[aria-pressed="true"]').filter({ hasText: 'Put books away' }).waitFor();
  await tap(page, '🎁 Reward Shop');
  await page.locator('.reward-wallet').getByText('$25.40', { exact: true }).waitFor();
  await tap(page, 'Get reward');
  await tap(page, 'Confirm request');
  await page.getByText('$12.40 reserved').waitFor();

  const parentBoard = await screen(origin, { width: 1024, height: 600 });
  const parentPair = await parentBoard.context.request.post(origin + '/beacon-auth/pair', { data: { secret: PIN, label: 'Parent task screen' } });
  assert.equal(parentPair.status(), 200);
  await parentBoard.page.clock.install();
  await parentBoard.page.goto(origin);
  const parentMenu = parentBoard.page.locator('.sidebar--desktop');
  await parentMenu.getByRole('button', { name: 'Tasks', exact: true }).click();
  await tap(parentBoard.page, 'Unlock Parent Mode to check reward approvals');
  await parentBoard.page.getByLabel('Profile PIN').fill(PIN);
  await tap(parentBoard.page, 'Unlock');
  const approvalTasks = parentBoard.page.getByRole('region', { name: 'Reward approvals' });
  await approvalTasks.getByText('Kit requested Family movie', { exact: true }).waitFor();
  await approvalTasks.getByText('$12.40', { exact: true }).waitFor();
  await approvalTasks.getByText('Taylor', { exact: true }).waitFor();
  await tap(parentBoard.page, 'Review Family movie request from Kit');
  const review = parentBoard.page.getByRole('article', { name: 'Review Family movie request from Kit' });
  await review.getByRole('button', { name: 'Approve', exact: true }).waitFor();

  const shopDisabled = waitForShopToggle(parentBoard.page, false);
  await parentBoard.page.getByText('Enable Reward Shop', { exact: true }).tap();
  await shopDisabled;
  await review.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'hidden' });
  await page.clock.fastForward(8_001);
  await page.getByRole('button', { name: '🎁 Reward Shop' }).waitFor({ state: 'hidden' });
  const shopReenabled = waitForShopToggle(parentBoard.page, true);
  await parentBoard.page.getByText('Enable Reward Shop', { exact: true }).tap();
  await shopReenabled;
  await page.clock.fastForward(8_001);
  await page.getByRole('heading', { name: 'Reward Shop', exact: true }).waitFor();

  await review.getByRole('button', { name: 'Approve', exact: true }).tap();
  await review.getByRole('button', { name: 'Mark fulfilled', exact: true }).waitFor();
  await review.getByText(/^Approved /).waitFor();
  await review.getByText('🦊', { exact: true }).waitFor();
  await parentMenu.getByRole('button', { name: 'Tasks', exact: true }).click();
  await approvalTasks.waitFor({ state: 'hidden' });
  await tap(page, 'My Rewards');
  await page.getByText('Approved! · $12.40', { exact: true }).waitFor();

  const childLocked = page.waitForResponse((response) => response.url().endsWith('/reward-shop/lock') && response.ok());
  await page.clock.fastForward(300_001);
  await waitForDashboard(page);
  await childLocked;
  await choresMenu.tap();
  await tap(page, 'Open Adventure Mode for Kit');
  await page.getByRole('button', { name: 'Put books away' }).waitFor();
  assert.equal(await page.getByLabel('Profile PIN').count(), 0);

  await parentMenu.getByRole('button', { name: 'Chores', exact: true }).tap();
  await tap(parentBoard.page, 'Open Parent Mode for Taylor');
  await parentBoard.page.getByLabel('Profile PIN').fill(PIN);
  await tap(parentBoard.page, 'Unlock');
  await parentBoard.page.getByText('Parent Mode', { exact: true }).waitFor();
  const parentLocked = parentBoard.page.waitForResponse((response) => response.url().endsWith('/reward-shop/lock') && response.ok());
  await parentBoard.page.clock.fastForward(300_001);
  await waitForDashboard(parentBoard.page);
  await parentLocked;
  await parentMenu.getByRole('button', { name: 'Chores', exact: true }).tap();
  await tap(parentBoard.page, 'Open Parent Mode for Taylor');
  await parentBoard.page.getByLabel('Profile PIN').waitFor();

  await page.goto(origin + '/?display=child&adventure=1');
  await page.getByRole('button', { name: 'Put books away' }).waitFor();
  await page.clock.fastForward(300_001);
  await waitForDashboard(page);
  assert.equal(new URL(page.url()).searchParams.get('display'), 'child');
  await page.reload();
  await page.getByRole('button', { name: 'Put books away' }).waitFor();

  await parentBoard.page.getByLabel('Profile PIN').fill(PIN);
  await tap(parentBoard.page, 'Unlock');
  const minutesSaved = waitForSavedSetting(parentBoard.page, 'profileIdleReturnMinutes', 2);
  const idleMinutes = parentBoard.page.getByLabel('Idle timeout (minutes)');
  await idleMinutes.fill('2');
  await idleMinutes.press('Enter');
  await minutesSaved;
  await parentBoard.page.clock.fastForward(90_000);
  await parentBoard.page.getByText('Parent Mode', { exact: true }).waitFor();
  await parentBoard.page.clock.fastForward(31_000);
  await waitForDashboard(parentBoard.page);

  await parentMenu.getByRole('button', { name: 'Chores', exact: true }).tap();
  await tap(parentBoard.page, 'Open Parent Mode for Taylor');
  await parentBoard.page.getByLabel('Profile PIN').fill(PIN);
  await tap(parentBoard.page, 'Unlock');
  const idleDisabled = waitForSavedSetting(parentBoard.page, 'profileIdleReturnEnabled', false);
  await parentBoard.page.getByText('Return to dashboard when idle', { exact: true }).tap();
  await idleDisabled;
  assert.equal(await parentBoard.page.getByLabel('Idle timeout (minutes)').count(), 0);

  // Simulate server-side PIN expiry independently of the browser idle clock.
  assert.ok((await parentBoard.context.request.post(origin + '/beacon-api/reward-shop/lock', { data: {} })).ok());
  await parentBoard.page.clock.fastForward(360_001);
  await parentBoard.page.getByLabel('Profile PIN').waitFor();
  assert.equal(await parentMenu.getByRole('button', { name: 'Settings', exact: true }).evaluate(
    (button) => button.classList.contains('sidebar-icon--active'),
  ), true);
  assert.deepEqual(parentBoard.errors, []);
  await parentBoard.context.close();

  await page.reload();
  await page.getByRole('button', { name: 'Put books away' }).waitFor();
  await page.clock.fastForward(360_001);
  await page.getByRole('button', { name: 'Put books away' }).waitFor();
  for (let i = 0; i < 5; i += 1) await tap(page, 'Clock');
  const guestPin = page.getByLabel('PIN', { exact: true });
  await guestPin.fill(GUEST_PIN);
  await guestPin.press('Enter');
  await page.getByText('Guest', { exact: true }).waitFor();
  await tap(page, 'Put books away');
  await page.locator('.adventure-mission[aria-pressed="true"]').filter({ hasText: 'Put books away' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '🎁 Reward Shop' }).count(), 0);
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
    if (device === 'tablet') {
      await test.page.goto(demoOrigin + '/?theme=' + theme);
      await test.page.locator('.sidebar--desktop').getByRole('button', { name: 'Chores', exact: true }).tap();
      await tap(test.page, 'Open Adventure Mode for Sam');
    } else {
      await test.page.goto(demoOrigin + '/?display=sam-rivera&adventure=1&theme=' + theme);
    }
    await tap(test.page, '🎁 Reward Shop');
    await test.page.getByRole('heading', { name: 'Reward Shop', exact: true }).waitFor();
    await test.page.locator('.reward-wallet').getByText('$35.00', { exact: true }).waitFor();
    assert.equal(await test.page.getByRole('button', { name: 'Sound' }).getAttribute('aria-pressed'), 'false');
    await tap(test.page, 'Activities');
    assert.equal(await test.page.getByRole('heading', { name: 'Choose dinner', exact: true }).count(), 0);
    await tap(test.page, 'All rewards');
    const layout = await test.page.locator('.reward-grid').first().evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    assert.equal(layout, device === 'tablet' ? 4 : 2);
    assert.ok(await test.page.locator('.reward-shop').evaluate((shop) => shop.scrollWidth <= shop.clientWidth));
    await test.page.screenshot({ path: join(output, `beacon-reward-shop-${device}.png`), scale: 'css' });
    if (device === 'tablet') {
      await test.page.locator('.reward-card').filter({ hasText: 'Family movie night' }).getByRole('button', { name: 'Get reward', exact: true }).tap();
      await tap(test.page, 'Confirm request');
      await test.page.getByText('$20.00 reserved', { exact: true }).waitFor();
      await tap(test.page, 'Preview Parent Mode');
      await tap(test.page, 'Approve');
      await tap(test.page, 'Mark fulfilled');
      await tap(test.page, 'Back to Reward Shop');
      await tap(test.page, 'My Rewards');
      await test.page.getByText('Reward received · $20.00', { exact: true }).waitFor();
    }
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
