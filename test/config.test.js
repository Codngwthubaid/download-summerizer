'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig, validateConfig } = require('../src/config');
const { DEFAULT_CATEGORIES } = require('../src/defaults');
const {
    parseTime,
    buildSchedule,
    findNextOccurrence,
    findLatestOccurrence,
    isScheduledDate
} = require('../src/schedule-utils');

const fsp = fs.promises;

async function makeProject(configObject) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'downloads-organizer-config-'));
    const downloads = path.join(root, 'Downloads');
    await fsp.mkdir(downloads, { recursive: true });
    const configPath = path.join(root, 'config.json');
    await fsp.writeFile(
        configPath,
        JSON.stringify({ downloadsPath: downloads, ...configObject }, null, 2),
        'utf8'
    );
    return {
        root,
        downloads,
        configPath,
        cleanup: () => fsp.rm(root, { recursive: true, force: true })
    };
}

test('loads defaults and merges user options', async (t) => {
    const project = await makeProject({
        options: { useDateFolders: false, concurrency: 2 }
    });
    t.after(project.cleanup);

    const config = loadConfig(project.configPath);
    assert.equal(config.options.useDateFolders, false);
    assert.equal(config.options.skipHiddenFiles, true);
    assert.equal(config.schedule.preset, 'monthly');
    assert.deepEqual(config.schedule.daysOfMonth, [7, 15, 22, 30]);
    assert.equal(config.categories.Images.includes('.jpg'), true);
});

test('Code Files includes database, YAML, shell and configuration extensions', () => {
    const codeFiles = DEFAULT_CATEGORIES['Code Files'];
    const required = [
        '.js',
        '.ts',
        '.py',
        '.java',
        '.go',
        '.rs',
        '.yaml',
        '.yml',
        '.json',
        '.xml',
        '.toml',
        '.ini',
        '.sh',
        '.bash',
        '.zsh',
        '.ps1',
        '.bat',
        '.cmd',
        '.sql',
        '.db',
        '.sqlite',
        '.sqlite3',
        '.mdb',
        '.md',
        '.graphql',
        '.tf',
        '.cmake'
    ];

    for (const extension of required) {
        assert.equal(codeFiles.includes(extension), true, `${extension} should be in Code Files`);
    }

    assert.equal(
        new Set(codeFiles).size,
        codeFiles.length,
        'Code Files extensions should be unique'
    );
});

test('keeps legacy cron configs working', async (t) => {
    const project = await makeProject({ scheduleTime: '0 9 * * 1' });
    t.after(project.cleanup);

    const config = loadConfig(project.configPath);
    assert.equal(config.schedule.preset, 'custom');
    assert.equal(config.schedule.expression, '0 9 * * 1');
});

test('supports schedule presets and next-run calculations', () => {
    const monthly = buildSchedule({
        schedulePreset: 'monthly',
        scheduleDays: [7, 15, 22, 30],
        scheduleAt: '09:00'
    });
    const now = new Date(2026, 11, 14, 10, 0);
    const next = findNextOccurrence(now, monthly, {});
    assert.equal(next.getFullYear(), 2026);
    assert.equal(next.getMonth(), 11);
    assert.equal(next.getDate(), 15);
    assert.equal(next.getHours(), 9);

    const latest = findLatestOccurrence(new Date(2026, 11, 16, 10, 0), monthly, {});
    assert.equal(latest.getDate(), 15);

    const weekly = buildSchedule({
        schedulePreset: 'weekly',
        scheduleWeekdays: [1],
        scheduleAt: '09:00'
    });
    const nextMonday = findNextOccurrence(now, weekly, {});
    assert.equal(nextMonday.getDate(), 21);

    const lastDay = buildSchedule({
        schedulePreset: 'last-day',
        scheduleAt: '09:00'
    });
    const nextLastDay = findNextOccurrence(now, lastDay, {});
    assert.equal(nextLastDay.getDate(), 31);

    const everyN = buildSchedule({
        schedulePreset: 'every-n-days',
        everyNDays: 7,
        scheduleAt: '09:00'
    });
    const nextEveryN = findNextOccurrence(now, everyN, {
        lastRunAt: new Date(2026, 11, 10, 9, 0).toISOString()
    });
    assert.equal(nextEveryN.getDate(), 17);

    assert.equal(isScheduledDate(new Date(2026, 11, 15, 9, 0), monthly, {}), true);
    assert.equal(isScheduledDate(new Date(2026, 11, 16, 9, 0), monthly, {}), false);
});

test('validates bad times, days and configuration values', async (t) => {
    assert.throws(() => parseTime('25:00'), /Invalid time/);
    assert.throws(
        () => buildSchedule({ schedulePreset: 'monthly', scheduleDays: [0], scheduleAt: '09:00' }),
        /scheduleDays/
    );
    assert.equal(
        buildSchedule({ schedulePreset: 'custom', scheduleTime: '0 9 * * 1' }).mode,
        'cron'
    );

    const project = await makeProject({
        options: {
            duplicateAction: 'explode',
            dateFolderFormat: 'YYYY',
            ignorePatterns: '*.tmp',
            concurrency: 99
        }
    });
    t.after(project.cleanup);

    const config = loadConfig(project.configPath);
    await assert.rejects(() => validateConfig(config), /Invalid configuration/);

    const valid = loadConfig(project.configPath);
    valid.options.duplicateAction = 'rename';
    valid.options.dateFolderFormat = 'YYYY-MM-DD';
    valid.options.ignorePatterns = [];
    valid.options.concurrency = 2;
    await assert.doesNotReject(() => validateConfig(valid));

    valid.schedulePreset = 'custom';
    valid.scheduleTime = 'not a cron';
    valid.schedule = buildSchedule(valid);
    await assert.rejects(() => validateConfig(valid), /Invalid cron/);

    valid.schedulePreset = 'monthly';
    valid.schedule = buildSchedule(valid);
    await fsp.rm(project.downloads, { recursive: true, force: true });
    await assert.rejects(() => validateConfig(valid), /does not exist/);
});
