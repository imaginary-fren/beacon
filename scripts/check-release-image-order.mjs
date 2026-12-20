/**
 * The image for version X is pushed before the commit that sets
 * beacon/config.yaml to X can land on main.
 *
 * semantic-release calls prepare plugins in order and aborts the pipeline
 * when one rejects (lib/plugins/pipeline.js, settleAll defaults to false).
 * @semantic-release/exec prepareCmd runs scripts/prepare-addon-release.sh,
 * which pushes the image and exits non-zero on failure. @semantic-release/git
 * is the next prepare plugin and is what commits and pushes the bump.
 * index.js creates the git tag only after plugins.prepare resolves.
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const rc = JSON.parse(readFileSync('.releaserc.json', 'utf8'));
assert.deepEqual(rc.branches, ['main']);
assert.equal(rc.tagFormat, 'v${version}');
const pluginName = (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin);
const execIndex = rc.plugins.findIndex(
  (plugin) =>
    Array.isArray(plugin) &&
    plugin[0] === '@semantic-release/exec' &&
    String(plugin[1]?.prepareCmd ?? '').includes('scripts/prepare-addon-release.sh'),
);
const gitIndex = rc.plugins.findIndex((plugin) => pluginName(plugin) === '@semantic-release/git');
if (execIndex < 0 || gitIndex < 0 || execIndex > gitIndex) {
  console.error(
    `Image publish prepareCmd (index ${execIndex}) must come before @semantic-release/git (index ${gitIndex})`,
  );
  process.exit(1);
}

const gitAssets = rc.plugins[gitIndex][1]?.assets ?? [];
if (gitAssets.includes('config.yaml') || !gitAssets.includes('beacon/config.yaml')) {
  console.error('@semantic-release/git must commit beacon/config.yaml and not a root config.yaml');
  process.exit(1);
}

const prepare = readFileSync('scripts/prepare-addon-release.sh', 'utf8');
const publish = readFileSync('scripts/publish-addon-image.sh', 'utf8');
const releaseWorkflow = readFileSync('.github/workflows/release.yml', 'utf8');
const buildWorkflow = readFileSync('.github/workflows/build-addon.yml', 'utf8');
const smoke = readFileSync('scripts/smoke-addon-image.sh', 'utf8');
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

function requireIncludes(label, text, needles) {
  for (const needle of needles) {
    if (!text.includes(needle)) {
      console.error(`${label} is missing ${JSON.stringify(needle)}`);
      process.exit(1);
    }
  }
}

requireIncludes('scripts/prepare-addon-release.sh', prepare, [
  'set -euo pipefail',
  'scripts/publish-addon-image.sh',
]);
requireIncludes('scripts/publish-addon-image.sh', publish, [
  'set -euo pipefail',
  '--platform linux/amd64,linux/arm64,linux/arm/v7',
  '--build-arg "BUILD_FROM=${build_from}"',
  '--push',
  'ghcr.io/hassio-addons/base:16.3.2',
]);
requireIncludes('.github/workflows/release.yml', releaseWorkflow, [
  'bash scripts/check-beacon-sync.sh',
  'fetch-depth: 0',
  'npx semantic-release',
]);
for (const [name, workflow] of [['release', releaseWorkflow], ['build-addon', buildWorkflow]]) {
  requireIncludes(name, workflow, [
    'packages: write',
    'docker/login-action@v3',
    'registry: ghcr.io',
    'username: ${{ github.actor }}',
    'password: ${{ secrets.GITHUB_TOKEN }}',
  ]);
}
requireIncludes('build-addon', buildWorkflow, ['bash scripts/publish-addon-image.sh "$VERSION"']);
if (/uses:\s*\.\/\.github\/workflows\/build-addon\.yml/.test(releaseWorkflow)) {
  console.error('release.yml must not call build-addon.yml after semantic-release; prepareCmd publishes the image first');
  process.exit(1);
}
if (releaseWorkflow.indexOf('docker/login-action@v3') > releaseWorkflow.indexOf('npx semantic-release')) {
  console.error('GHCR login must happen before semantic-release so prepareCmd can push');
  process.exit(1);
}

const pushAt = buildWorkflow.indexOf('name: Build and push');
const commitAt = buildWorkflow.indexOf('name: Commit synced beacon/config.yaml');
assert.ok(buildWorkflow.indexOf('docker/login-action@v3') < pushAt);
if (pushAt < 0 || commitAt < 0 || pushAt > commitAt) {
  console.error('build-addon.yml must push the image before it commits a version sync');
  process.exit(1);
}

requireIncludes('scripts/smoke-addon-image.sh', smoke, ['docker run -d']);
if (smoke.includes('--init')) {
  console.error('smoke script must not pass Docker --init');
  process.exit(1);
}
requireIncludes('.github/workflows/ci.yml', ci, [
  'linux/amd64',
  'linux/arm64',
  'ubuntu-24.04-arm',
  'scripts/smoke-addon-image.sh',
]);
if (ci.includes('docker/setup-qemu-action')) {
  console.error('ci.yml must smoke add-on images on native runners and must not set up QEMU');
  process.exit(1);
}

// Run the actual prepare and Make targets with a fake Docker CLI and an
// isolated manifest. Neither the checkout nor a registry is modified.
const cwd = mkdtempSync(join(tmpdir(), 'beacon-publish-'));
try {
  mkdirSync(join(cwd, 'beacon'));
  mkdirSync(join(cwd, 'scripts'));
  for (const file of ['Makefile', 'beacon/config.yaml', 'scripts/prepare-addon-release.sh', 'scripts/publish-addon-image.sh']) {
    copyFileSync(file, join(cwd, file));
  }
  writeFileSync(join(cwd, 'CHANGELOG.md'), 'test release');
  writeFileSync(join(cwd, 'docker'), `#!/bin/sh
echo "$@"
exit "\${FAKE_DOCKER_STATUS:-0}"
`, { mode: 0o755 });

  function build(command, args, options = {}, status = 0) {
    const result = spawnSync(command, args, {
      cwd, encoding: 'utf8',
      env: { PATH: `${cwd}:${process.env.PATH}`, FAKE_DOCKER_STATUS: String(status), ...options },
    });
    assert.equal(result.status, status, result.stderr);
    return result.stdout.trim();
  }

  const version = '2.3.4';
  const prepareArgs = ['scripts/prepare-addon-release.sh', version];
  const actions = build('bash', prepareArgs, { GITHUB_REPOSITORY: 'Other-Owner/Beacon' });
  assert.ok(actions.includes('--label org.opencontainers.image.source=https://github.com/Other-Owner/Beacon'));
  assert.ok(actions.endsWith('--tag ghcr.io/other-owner/beacon:2.3.4 --tag ghcr.io/other-owner/beacon:latest --push beacon/'));
  assert.match(readFileSync(join(cwd, 'beacon/config.yaml'), 'utf8'), /^version: "2\.3\.4"$/m);
  assert.equal(readFileSync(join(cwd, 'beacon/CHANGELOG.md'), 'utf8'), 'test release');
  const tags = '--tag ghcr.io/imaginary-fren/beacon:2.3.4 --tag ghcr.io/imaginary-fren/beacon:latest';
  assert.ok(build('bash', prepareArgs).endsWith(`${tags} --push beacon/`));
  assert.ok(build('make', ['-s', 'docker-build']).endsWith(`${tags} --load beacon/`));
  assert.ok(build('make', ['-s', 'docker-push']).endsWith(`${tags} --push beacon/`));
  assert.ok(build('bash', prepareArgs, { IMAGE_NAME: 'local/test' }).includes('--tag local/test:2.3.4'));
  build('bash', prepareArgs, {}, 42);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

console.log('Release image order check passed: failed push does not bump beacon/config.yaml');
