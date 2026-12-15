'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { acquireLock } = require('../src/lock');

const fsp = fs.promises;

test('prevents a second instance and allows re-acquisition after release', async (t) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'downloads-organizer-lock-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));

    const lockPath = path.join(root, 'organizer.lock');
    const first = await acquireLock(lockPath);

    await assert.rejects(() => acquireLock(lockPath), /already running/);

    await first.release();
    assert.equal(fs.existsSync(lockPath), false);

    const second = await acquireLock(lockPath);
    await second.release();
});

test('removes a stale lock file', async (t) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'downloads-organizer-lock-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));

    const lockPath = path.join(root, 'organizer.lock');
    await fsp.writeFile(
        lockPath,
        JSON.stringify({ pid: 999999, startedAt: new Date(0).toISOString() }),
        'utf8'
    );

    const lock = await acquireLock(lockPath);
    const content = JSON.parse(await fsp.readFile(lockPath, 'utf8'));
    assert.equal(content.pid, process.pid);
    await lock.release();
});
