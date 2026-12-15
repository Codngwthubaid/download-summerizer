'use strict';

const path = require('path');
const fs = require('fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createSetup, writeDownload, exists } = require('./helpers');

const fsp = fs.promises;

test('organizes downloads into date and category folders, then skips them', async (t) => {
    const setup = await createSetup();
    t.after(setup.cleanup);

    const { downloads, organizer } = setup;
    await writeDownload(downloads, 'photo.jpg');
    await writeDownload(downloads, 'report.pdf');
    await writeDownload(downloads, 'some-folder/nested.txt');
    await writeDownload(downloads, 'Images/already-there.jpg');

    const stats = await organizer.scanAndOrganize({ reason: 'manual' });
    const dateFolder = organizer.getRunDateFolderName();

    assert.equal(stats.errors.length, 0);
    assert.equal(stats.movedFiles.length, 3);
    assert.equal(await exists(path.join(downloads, dateFolder, 'Images', 'photo.jpg')), true);
    assert.equal(await exists(path.join(downloads, dateFolder, 'Documents', 'report.pdf')), true);
    assert.equal(
        await exists(
            path.join(
                downloads,
                dateFolder,
                'Downloaded Stuff For System',
                'some-folder',
                'nested.txt'
            )
        ),
        true
    );
    assert.equal(await exists(path.join(downloads, 'Images', 'already-there.jpg')), true);

    const second = await organizer.scanAndOrganize({ reason: 'manual' });
    assert.equal(second.errors.length, 0);
    assert.equal(second.ignored.includes(dateFolder), true);
    assert.equal(second.ignored.includes('Images'), true);
    assert.equal(await exists(path.join(downloads, dateFolder, dateFolder)), false);
});

test('detects content duplicates and applies rename, skip and quarantine actions', async (t) => {
    const setup = await createSetup();
    t.after(setup.cleanup);

    const { downloads, organizer, config } = setup;
    await writeDownload(downloads, 'photo.jpg', 'same-content');
    await organizer.scanAndOrganize({ reason: 'manual' });

    const dateFolder = organizer.getRunDateFolderName();
    await writeDownload(downloads, 'photo.jpg', 'same-content');
    const renameRun = await organizer.scanAndOrganize({ reason: 'manual' });

    assert.equal(renameRun.duplicates.length, 1);
    assert.equal(await exists(path.join(downloads, dateFolder, 'Images', 'photo_1.jpg')), true);

    config.options.duplicateAction = 'skip';
    await writeDownload(downloads, 'photo.jpg', 'same-content');
    const skipRun = await organizer.scanAndOrganize({ reason: 'manual' });

    assert.equal(skipRun.duplicates.length, 1);
    assert.equal(await exists(path.join(downloads, 'photo.jpg')), true);

    config.options.duplicateAction = 'quarantine';
    const quarantineRun = await organizer.scanAndOrganize({ reason: 'manual' });

    assert.equal(quarantineRun.quarantined.length, 1);
    assert.equal(await exists(path.join(downloads, 'photo.jpg')), false);
    assert.equal(await exists(organizer.quarantineDir), true);
});

test('restores moved files with undo history', async (t) => {
    const setup = await createSetup();
    t.after(setup.cleanup);

    const { downloads, organizer, history } = setup;
    await writeDownload(downloads, 'photo.jpg');
    await organizer.scanAndOrganize({ reason: 'manual' });

    const dateFolder = organizer.getRunDateFolderName();
    assert.equal(await exists(path.join(downloads, dateFolder, 'Images', 'photo.jpg')), true);

    const result = await history.undoLast();
    assert.equal(result.restored, 1);
    assert.equal(await exists(path.join(downloads, 'photo.jpg')), true);
    assert.equal(await exists(path.join(downloads, dateFolder, 'Images', 'photo.jpg')), false);
    assert.equal(await exists(path.join(downloads, dateFolder)), false);
});

test('dry-run previews without moving, and honors ignore rules and minimum age', async (t) => {
    const setup = await createSetup({
        options: { minFileAgeMinutes: 10 }
    });
    t.after(setup.cleanup);

    const { downloads, organizer, config } = setup;
    await writeDownload(downloads, 'photo.jpg');
    await writeDownload(downloads, 'ignored.tmp');

    const dryStats = await organizer.dryRun();
    assert.equal(dryStats.errors.length, 0);
    assert.equal(await exists(path.join(downloads, 'photo.jpg')), true);

    const run = await organizer.scanAndOrganize({ reason: 'manual' });
    assert.equal(run.movedFiles.length, 0);
    assert.equal(run.tooRecent.includes('photo.jpg'), true);
    assert.equal(await exists(path.join(downloads, 'photo.jpg')), true);

    config.options.minFileAgeMinutes = 0;
    config.options.ignorePatterns = ['*.tmp'];
    const second = await organizer.scanAndOrganize({ reason: 'manual' });
    assert.equal(second.ignored.includes('ignored.tmp'), true);
    assert.equal(await exists(path.join(downloads, 'ignored.tmp')), true);
});

test('uses category and extension destination overrides', async (t) => {
    const setup = await createSetup({
        categoryDestinations: { Images: 'Media/Images' },
        extensionDestinations: { '.pdf': 'Documents/PDFs' }
    });
    t.after(setup.cleanup);

    const { downloads, organizer } = setup;
    await writeDownload(downloads, 'photo.jpg');
    await writeDownload(downloads, 'report.pdf');
    await organizer.scanAndOrganize({ reason: 'manual' });

    const dateFolder = organizer.getRunDateFolderName();
    assert.equal(
        await exists(path.join(downloads, dateFolder, 'Media', 'Images', 'photo.jpg')),
        true
    );
    assert.equal(
        await exists(path.join(downloads, dateFolder, 'Documents', 'PDFs', 'report.pdf')),
        true
    );
});

test('flat mode works and folder name collisions get a suffix', async (t) => {
    const setup = await createSetup({ options: { useDateFolders: false } });
    t.after(setup.cleanup);

    const { downloads, organizer } = setup;
    await writeDownload(downloads, 'photo.jpg');
    await writeDownload(downloads, 'folder/file.txt');

    await organizer.scanAndOrganize({ reason: 'manual' });
    assert.equal(await exists(path.join(downloads, 'Images', 'photo.jpg')), true);
    assert.equal(
        await exists(path.join(downloads, 'Downloaded Stuff For System', 'folder', 'file.txt')),
        true
    );

    await writeDownload(downloads, 'photo.jpg', 'different');
    await writeDownload(downloads, 'folder/file.txt', 'different');
    await organizer.scanAndOrganize({ reason: 'manual' });

    assert.equal(await exists(path.join(downloads, 'Images', 'photo_1.jpg')), true);
    assert.equal(
        await exists(path.join(downloads, 'Downloaded Stuff For System', 'folder_1', 'file.txt')),
        true
    );

    const entries = await fsp.readdir(downloads);
    assert.equal(entries.includes('Images'), true);
    assert.equal(entries.includes('Downloaded Stuff For System'), true);
});
