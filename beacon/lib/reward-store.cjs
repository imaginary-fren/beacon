'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const STATE_FILE = 'beacon-reward-shop.json';
const DEFAULT_CATEGORIES = ['Privileges', 'Activities', 'Treats', 'Adventures', 'Toys', 'Other'];
const MISSING = Symbol('missing Reward Shop snapshot');

function readJson(dataDir, name, missing) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return missing;
    throw error;
  }
}

function readList(dataDir, name) {
  const list = readJson(dataDir, name, []);
  if (!Array.isArray(list)) throw new Error(`Invalid Beacon data in ${name}`);
  return list;
}

/** The kernel releases the advisory lock when the worker's pipe closes, even after a crash. */
async function withDataLock(dataDir, operation) {
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn('flock', ['-x', '-w', '12', path.join(dataDir, '.beacon-family.lock'), 'sh', '-c',
    'printf "locked\\n"; cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.on('error', () => {});
  const closed = new Promise((resolve) => child.once('close', resolve));
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(new Error('Unable to acquire the Beacon family data lock')));
      child.stdout.once('data', resolve);
    });
    return await operation();
  } finally {
    child.stdin.end();
    await closed;
  }
}

function writeDurable(dataDir, state) {
  const destination = path.join(dataDir, STATE_FILE);
  const temporary = path.join(dataDir, `.${STATE_FILE}.${randomUUID()}.tmp`);
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(state), 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, destination);
    const dir = fs.openSync(dataDir, 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function readRewardState(dataDir) {
  const state = readJson(dataDir, STATE_FILE, MISSING);
  if (state === MISSING) return null;
  if (!state || state.version !== 1
    || !['completions', 'streaks', 'ledger', 'catalogue', 'requests', 'categories'].every((key) => Array.isArray(state[key]))
    || !['occurrences', 'opened', 'goals', 'operations'].every((key) => state[key] && typeof state[key] === 'object')) {
    throw new Error('Unsupported or invalid Reward Shop data');
  }
  return state;
}

function initializeState(dataDir) {
  return {
    version: 1,
    enabled: false,
    revision: 0,
    parentTimeoutMinutes: 5,
    hideUnaffordable: false,
    notifications: false,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    categories: DEFAULT_CATEGORIES.slice(),
    completions: readList(dataDir, 'beacon_completions.json'),
    streaks: readList(dataDir, 'beacon_streaks.json'),
    ledger: [],
    occurrences: {},
    opened: {},
    catalogue: [],
    requests: [],
    goals: {},
    operations: {},
  };
}

/** Mutators return { value, changed }. Validation and publication hold the same lock. */
function transact(dataDir, operation, { create = false } = {}) {
  return withDataLock(dataDir, async () => {
    const stored = readRewardState(dataDir);
    const state = stored ?? (create ? initializeState(dataDir) : null);
    const result = await operation(state);
    if (state && result.changed) {
      state.revision += 1;
      writeDurable(dataDir, state);
    }
    return result.value;
  });
}

function projectedList(dataDir, name) {
  const key = name === 'beacon_completions.json' ? 'completions' : name === 'beacon_streaks.json' ? 'streaks' : null;
  const state = key ? readRewardState(dataDir) : null;
  return state ? state[key] : readList(dataDir, name);
}

module.exports = { STATE_FILE, readJson, readList, withDataLock, readRewardState, projectedList, transact };
