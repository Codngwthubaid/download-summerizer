'use strict';

const fs = require('fs');
const path = require('path');

const { SYSTEM_CATEGORY, FALLBACK_CATEGORY } = require('./defaults');
const {
    pathExists,
    uniquePath,
    findDuplicate,
    movePath,
    quarantinePath,
    recycleOrQuarantine,
    isIgnored,
    delay,
    formatDuration
} = require('./file-utils');
const { sendNotification } = require('./notify');

const fsp = fs.promises;

async function mapLimit(items, limit, task) {
    let index = 0;

    async function worker() {
        while (index < items.length) {
            const current = items[index];
            index += 1;
            await task(current);
        }
    }

    const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
    await Promise.all(workers);
}

function categoryName(categories, wanted) {
    return (
        Object.keys(categories).find((name) => name.toLowerCase() === wanted.toLowerCase()) ||
        wanted
    );
}

function buildDateFolderRegex(format) {
    const tokens = {
        YYYY: '\\d{4}',
        MM: '\\d{2}',
        DD: '\\d{2}'
    };

    const pattern = format
        .split(/(YYYY|MM|DD)/)
        .map((part) => {
            if (tokens[part]) return tokens[part];
            return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('');

    try {
        return new RegExp(`^${pattern}$`);
    } catch {
        return null;
    }
}

class Organizer {
    constructor({ config, logger, history }) {
        this.config = config;
        this.logger = logger;
        this.history = history;
        this.downloadsPath = config.downloadsPath;
        this.options = config.options;
        this.categories = config.categories;
        this.systemCategory = categoryName(this.categories, SYSTEM_CATEGORY);
        this.fallbackCategory = categoryName(this.categories, FALLBACK_CATEGORY);
        this.scriptFiles = [
            'main.js',
            'config.json',
            'config.example.json',
            'package.json',
            'package-lock.json',
            'README.md',
            'setup-weekly-task.ps1',
            'setup-scheduled-task.sh',
            'MONTHLY_SCHEDULE_AND_IMPROVEMENTS.txt'
        ];
        this.protectedEntries = new Set();
        const relativeProject = path.relative(this.downloadsPath, this.config.projectDir);
        if (
            relativeProject &&
            !relativeProject.startsWith('..') &&
            !path.isAbsolute(relativeProject)
        ) {
            this.protectedEntries.add(relativeProject.split(path.sep)[0].toLowerCase());
        }
        this.quarantineDir = path.join(
            this.downloadsPath,
            this.options.quarantineFolder || '.organizer-quarantine'
        );
        this.dateFolderRegex = buildDateFolderRegex(this.options.dateFolderFormat);
        this.folderLocks = new Map();
        this.currentDateFolder = null;
        this.moveRecords = [];
        this.stats = this.createStats('manual');
    }

    createStats(reason) {
        return {
            runId: `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`,
            reason,
            startedAt: null,
            endedAt: null,
            durationMs: 0,
            dateFolder: null,
            totalEntries: 0,
            processed: 0,
            createdFolders: [],
            movedFiles: [],
            renamedFiles: [],
            skippedFiles: [],
            duplicates: [],
            quarantined: [],
            tooRecent: [],
            ignored: [],
            errors: []
        };
    }

    resetStats(reason) {
        this.stats = this.createStats(reason);
        this.moveRecords = [];
    }

    getCategory(extension, isDirectory) {
        if (isDirectory) return this.systemCategory;

        const lowerExtension = extension.toLowerCase();
        for (const [category, extensions] of Object.entries(this.categories)) {
            if (
                category.toLowerCase() === this.systemCategory.toLowerCase() ||
                category.toLowerCase() === this.fallbackCategory.toLowerCase()
            ) {
                continue;
            }
            if (extensions.map((item) => item.toLowerCase()).includes(lowerExtension)) {
                return category;
            }
        }
        return this.fallbackCategory;
    }

    getDestinationSubfolder(extension, category) {
        const lowerExtension = extension.toLowerCase();
        const extensionDestination =
            this.config.extensionDestinations[lowerExtension] ||
            this.config.extensionDestinations[extension];

        return extensionDestination || this.config.categoryDestinations[category] || category;
    }

    getRunDateFolderName() {
        const now = new Date();
        const year = String(now.getFullYear());
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');

        return this.options.dateFolderFormat
            .replace('YYYY', year)
            .replace('MM', month)
            .replace('DD', day);
    }

    getDestinationRoot() {
        if (!this.options.useDateFolders) return this.downloadsPath;
        return path.join(this.downloadsPath, this.currentDateFolder);
    }

    isCategoryFolder(filename) {
        return Object.keys(this.categories).some(
            (category) => category.toLowerCase() === filename.toLowerCase()
        );
    }

    isDateFolder(filename) {
        if (!filename) return false;
        if (filename === this.currentDateFolder) return true;

        if (this.dateFolderRegex && this.dateFolderRegex.test(filename)) return true;

        return (
            /^\d{4}-\d{2}-\d{2}$/.test(filename) ||
            /^\d{2}-\d{2}-\d{4}$/.test(filename) ||
            /^\d{2}_\d{2}_\d{4}$/.test(filename)
        );
    }

    isSystemFile(filename) {
        return ['.ds_store', 'thumbs.db', 'desktop.ini', '$recycle.bin'].includes(
            filename.toLowerCase()
        );
    }

    isHiddenFile(filename) {
        return filename.startsWith('.') || filename.startsWith('$');
    }

    isScriptFile(filename) {
        return this.scriptFiles.includes(filename.toLowerCase());
    }

    shouldSkip(entry) {
        const name = entry.name;

        if (entry.isDirectory() && (this.isCategoryFolder(name) || this.isDateFolder(name))) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (organizer folder): ${name}`);
            return true;
        }
        if (this.protectedEntries.has(name.toLowerCase())) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (project folder): ${name}`);
            return true;
        }
        if (this.isScriptFile(name)) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (script): ${name}`);
            return true;
        }
        if (this.options.skipSystemFiles && this.isSystemFile(name)) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (system): ${name}`);
            return true;
        }
        if (this.options.skipHiddenFiles && this.isHiddenFile(name)) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (hidden): ${name}`);
            return true;
        }
        if (this.options.skipSymlinks && entry.isSymbolicLink()) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (symlink): ${name}`);
            return true;
        }
        if (isIgnored(name, this.options.ignorePatterns)) {
            this.stats.ignored.push(name);
            this.logger.verbose(`Skipped (ignore rule): ${name}`);
            return true;
        }

        return false;
    }

    async ensureFolderExists(folderPath) {
        try {
            await fsp.access(folderPath);
            return;
        } catch {
            await fsp.mkdir(folderPath, { recursive: true });
        }

        const folderName =
            path.relative(this.downloadsPath, folderPath) || path.basename(folderPath);
        if (!this.stats.createdFolders.includes(folderName)) {
            this.stats.createdFolders.push(folderName);
            this.logger.success(`Created folder: ${folderName}`);
        }
    }

    async withFolderLock(key, task) {
        const previous = this.folderLocks.get(key) || Promise.resolve();
        let release;
        const gate = new Promise((resolve) => {
            release = resolve;
        });
        const chain = previous.then(() => gate);
        this.folderLocks.set(key, chain);

        await previous;
        try {
            return await task();
        } finally {
            release();
            if (this.folderLocks.get(key) === chain) {
                this.folderLocks.delete(key);
            }
        }
    }

    async isFileStable(filePath, waitMs) {
        try {
            const first = await fsp.stat(filePath);
            await delay(Math.max(0, waitMs));
            const second = await fsp.stat(filePath);
            return first.size === second.size && Math.abs(first.mtimeMs - second.mtimeMs) < 5;
        } catch {
            return false;
        }
    }

    async scanAndOrganize({ reason = 'manual' } = {}) {
        this.resetStats(reason);
        this.currentDateFolder = this.getRunDateFolderName();
        this.stats.dateFolder = this.options.useDateFolders ? this.currentDateFolder : null;
        this.stats.startedAt = new Date().toISOString();
        const started = Date.now();

        this.printRunHeader(reason);

        try {
            const entries = await fsp.readdir(this.downloadsPath, { withFileTypes: true });
            const candidates = entries.filter((entry) => !this.shouldSkip(entry));
            this.stats.totalEntries = candidates.length;

            await this.runEntries(candidates, { watchStability: false });
        } catch (err) {
            this.stats.errors.push({ file: 'critical', error: err.message });
            this.logger.error(`Fatal error: ${err.message}`);
        }

        return this.finishRun(started, reason);
    }

    async runEntries(entries, { watchStability = false } = {}) {
        const concurrency = Math.max(1, Math.min(8, Number(this.options.concurrency) || 1));

        await mapLimit(entries, concurrency, async (entry) => {
            this.stats.processed += 1;
            this.logger.progress(this.stats.processed, this.stats.totalEntries, entry.name);
            await this.processEntry(entry, { watchStability });
        });

        this.logger.progressDone();
    }

    async processEntry(entry, { watchStability = false } = {}) {
        const fullPath = path.join(this.downloadsPath, entry.name);

        try {
            const stat = await fsp.lstat(fullPath);

            if (this.options.skipSymlinks && stat.isSymbolicLink()) {
                this.stats.ignored.push(entry.name);
                this.logger.verbose(`Skipped (symlink): ${entry.name}`);
                return;
            }

            const minAgeMinutes = Number(this.options.minFileAgeMinutes) || 0;
            if (minAgeMinutes > 0 && Date.now() - stat.mtimeMs < minAgeMinutes * 60000) {
                this.stats.tooRecent.push(entry.name);
                this.logger.verbose(`Skipped (modified too recently): ${entry.name}`);
                return;
            }

            if (watchStability && stat.isFile()) {
                const stable = await this.isFileStable(
                    fullPath,
                    Number(this.options.watchStabilityCheckMs) || 1000
                );
                if (!stable) {
                    this.stats.tooRecent.push(entry.name);
                    this.logger.verbose(`Skipped (file still changing): ${entry.name}`);
                    return;
                }
            }

            const isDirectory = stat.isDirectory();
            const extension = path.extname(entry.name);
            const category = this.getCategory(extension, isDirectory);
            const subfolder = isDirectory
                ? category
                : this.getDestinationSubfolder(extension, category);
            const destinationFolder = path.join(this.getDestinationRoot(), subfolder);
            const lockKey = destinationFolder.toLowerCase();

            await this.withFolderLock(lockKey, () =>
                isDirectory
                    ? this.organizeDirectory(fullPath, destinationFolder)
                    : this.organizeFile(fullPath, destinationFolder)
            );
        } catch (err) {
            this.stats.errors.push({ file: entry.name, error: err.message });
            this.logger.error(`Error processing ${entry.name}: ${err.message}`);
        }
    }

    async organizeFile(sourcePath, destinationFolder) {
        const filename = path.basename(sourcePath);
        const extension = path.extname(filename);
        const baseName = path.basename(filename, extension);
        const duplicate = await findDuplicate(destinationFolder, baseName, extension, sourcePath);

        if (duplicate) {
            const action = this.options.duplicateAction;
            this.stats.duplicates.push({
                filename,
                existing: path.basename(duplicate),
                action
            });

            if (action === 'skip') {
                this.stats.skippedFiles.push(filename);
                this.logger.warn(`Skipped (duplicate): ${filename}`);
                return;
            }

            if (action === 'recycle' || action === 'quarantine') {
                const result =
                    action === 'recycle'
                        ? await recycleOrQuarantine(sourcePath, this.quarantineDir)
                        : await quarantinePath(sourcePath, this.quarantineDir);

                this.stats.quarantined.push({
                    filename,
                    method: result.method,
                    path: result.path
                });

                if (result.path) {
                    this.moveRecords.push({
                        source: sourcePath,
                        destination: result.path,
                        type: 'file',
                        action: 'quarantine'
                    });
                }
                this.logger.warn(
                    `Duplicate ${result.method === 'recycle' ? 'recycled' : 'quarantined'}: ${filename}`
                );
                return;
            }

            this.logger.info(`Duplicate found; keeping both: ${filename}`);
        }

        await this.ensureFolderExists(destinationFolder);

        if (
            this.options.renameDuplicates === false &&
            (await pathExists(path.join(destinationFolder, filename)))
        ) {
            this.stats.skippedFiles.push(filename);
            this.logger.warn(`Skipped (name collision): ${filename}`);
            return;
        }

        const destination = await uniquePath(destinationFolder, baseName, extension);
        await movePath(sourcePath, destination.path);

        this.stats.movedFiles.push(filename);
        if (destination.renamed) {
            this.stats.renamedFiles.push(`${filename} → ${destination.name}`);
            this.logger.renamed(`Renamed & moved: ${filename} → ${destination.name}`);
        } else {
            this.logger.moved(`Moved: ${filename}`);
        }

        this.moveRecords.push({
            source: sourcePath,
            destination: destination.path,
            type: 'file',
            action: 'move'
        });
    }

    async organizeDirectory(sourcePath, destinationFolder) {
        const dirName = path.basename(sourcePath);
        await this.ensureFolderExists(destinationFolder);

        if (
            this.options.renameDuplicates === false &&
            (await pathExists(path.join(destinationFolder, dirName)))
        ) {
            this.stats.skippedFiles.push(dirName);
            this.logger.warn(`Skipped (folder collision): ${dirName}`);
            return;
        }

        const destination = await uniquePath(destinationFolder, dirName);
        await movePath(sourcePath, destination.path);

        this.stats.movedFiles.push(dirName);
        if (destination.renamed) {
            this.stats.renamedFiles.push(`${dirName} → ${destination.name}`);
            this.logger.renamed(`Renamed & moved folder: ${dirName} → ${destination.name}`);
        } else {
            this.logger.moved(`Moved folder: ${dirName}`);
        }

        this.moveRecords.push({
            source: sourcePath,
            destination: destination.path,
            type: 'directory',
            action: 'move'
        });
    }

    printRunHeader(reason) {
        const titles = {
            manual: 'Downloads Folder Organizer - Manual Run',
            startup: 'Downloads Folder Organizer - Startup Run',
            scheduled: 'Downloads Folder Organizer - Scheduled Run',
            'catch-up': 'Downloads Folder Organizer - Missed Run Catch-Up',
            watch: 'Downloads Folder Organizer - Watch Run',
            'watch-start': 'Downloads Folder Organizer - Watch Mode Started',
            undo: 'Downloads Folder Organizer - Undo'
        };

        this.logger.section(titles[reason] || 'Downloads Folder Organizer');
        this.logger.info(`Scanning: ${this.downloadsPath}`);
        if (this.options.useDateFolders) {
            this.logger.info(`Run folder: ${this.currentDateFolder}`);
        }
        this.logger.info('');
    }

    async finishRun(started, reason) {
        this.stats.endedAt = new Date().toISOString();
        this.stats.durationMs = Date.now() - started;
        this.printSummary();

        const summaryFile = this.logger.writeRunSummary(this.stats, {
            configPath: this.config.configPath,
            reason
        });

        if (this.history) {
            try {
                await this.history.append({
                    runId: this.stats.runId,
                    reason,
                    startedAt: this.stats.startedAt,
                    endedAt: this.stats.endedAt,
                    downloadsPath: this.downloadsPath,
                    dateFolder: this.stats.dateFolder,
                    moves: this.moveRecords,
                    summary: {
                        moved: this.stats.movedFiles.length,
                        renamed: this.stats.renamedFiles.length,
                        duplicates: this.stats.duplicates.length,
                        skipped: this.stats.skippedFiles.length,
                        errors: this.stats.errors.length
                    }
                });
            } catch (err) {
                this.logger.warn(`Could not write history: ${err.message}`);
            }
        }

        await sendNotification(this.config, this.stats, this.logger).catch(() => {});
        this.logger.verbose(`Run summary: ${summaryFile || 'not written'}`);

        return this.stats;
    }

    printSummary() {
        const stats = this.stats;
        this.logger.info('');
        this.logger.info('─────────────────────────────────────────────────────');
        this.logger.info('ORGANIZATION SUMMARY');
        this.logger.info('');

        if (stats.dateFolder) {
            this.logger.info(`Date folder: ${stats.dateFolder}`);
        }
        if (stats.createdFolders.length > 0) {
            this.logger.success(`Created folders: ${stats.createdFolders.join(', ')}`);
        }
        if (stats.movedFiles.length > 0) {
            this.logger.moved(`Files/folders moved: ${stats.movedFiles.length}`);
        }
        if (stats.renamedFiles.length > 0) {
            this.logger.renamed(`Renamed (name collisions): ${stats.renamedFiles.length}`);
        }
        if (stats.duplicates.length > 0) {
            const actions = [...new Set(stats.duplicates.map((item) => item.action))];
            this.logger.warn(
                `Duplicates detected: ${stats.duplicates.length} (${actions.join(', ')})`
            );
        }
        if (stats.quarantined.length > 0) {
            this.logger.warn(`Duplicates removed from Downloads: ${stats.quarantined.length}`);
        }
        if (stats.skippedFiles.length > 0) {
            this.logger.warn(`Skipped: ${stats.skippedFiles.length}`);
        }
        if (stats.tooRecent.length > 0) {
            this.logger.warn(
                `Skipped (still downloading/recently changed): ${stats.tooRecent.length}`
            );
        }
        if (stats.ignored.length > 0) {
            this.logger.info(`Ignored organizer/system entries: ${stats.ignored.length}`);
        }
        if (stats.errors.length > 0) {
            this.logger.error(`Errors: ${stats.errors.length}`);
            for (const error of stats.errors.slice(0, 10)) {
                this.logger.error(`  ${error.file}: ${error.error}`);
            }
        }

        this.logger.info('');
        this.logger.success(`Organization completed in ${formatDuration(stats.durationMs)}.`);
        this.logger.info('');
    }

    async dryRun() {
        this.resetStats('dry-run');
        this.currentDateFolder = this.getRunDateFolderName();
        this.stats.dateFolder = this.options.useDateFolders ? this.currentDateFolder : null;

        this.logger.section('DRY RUN MODE - No files will be moved');
        this.logger.info(`Scanning: ${this.downloadsPath}`);
        if (this.options.useDateFolders) {
            this.logger.info(`Run folder: ${this.currentDateFolder}`);
        }
        this.logger.info('');

        let preview = 0;

        try {
            const entries = await fsp.readdir(this.downloadsPath, { withFileTypes: true });

            for (const entry of entries) {
                if (this.shouldSkip(entry)) continue;

                const fullPath = path.join(this.downloadsPath, entry.name);
                const stat = await fsp.lstat(fullPath);

                const minAgeMinutes = Number(this.options.minFileAgeMinutes) || 0;
                if (minAgeMinutes > 0 && Date.now() - stat.mtimeMs < minAgeMinutes * 60000) {
                    this.stats.tooRecent.push(entry.name);
                    this.logger.warn(`Would skip (recently modified): ${entry.name}`);
                    continue;
                }

                const isDirectory = stat.isDirectory();
                const extension = path.extname(entry.name);
                const category = this.getCategory(extension, isDirectory);
                const subfolder = isDirectory
                    ? category
                    : this.getDestinationSubfolder(extension, category);
                const destination = this.options.useDateFolders
                    ? `${this.currentDateFolder}/${subfolder}`
                    : subfolder;

                this.logger.info(
                    `${isDirectory ? '[folder]' : '[file]'} ${entry.name} -> ${destination}`
                );
                preview += 1;
            }

            this.logger.info('');
            this.logger.success(`Dry run complete: ${preview} item(s) would be moved.`);
            this.logger.info('Duplicate contents were not hashed in dry-run mode.');
            this.logger.info('');
        } catch (err) {
            this.logger.error(`Dry run failed: ${err.message}`);
            this.stats.errors.push({ file: 'dry-run', error: err.message });
        }

        return this.stats;
    }

    async watchMode() {
        const debounceMs = Math.max(0, Number(this.options.watchDebounceMs) || 2000);
        const pending = new Set();
        let timer = null;
        let running = false;
        let rerun = false;

        const flush = async () => {
            timer = null;
            if (running) {
                rerun = true;
                return;
            }

            running = true;
            try {
                if (pending.has('*') || pending.size === 0) {
                    pending.clear();
                    await this.scanAndOrganize({ reason: 'watch' });
                } else {
                    const names = [...pending];
                    pending.clear();
                    await this.organizeWatchBatch(names);
                }
            } catch (err) {
                this.logger.error(`Watch processing failed: ${err.message}`);
            } finally {
                running = false;
                if (rerun || pending.size > 0) {
                    rerun = false;
                    timer = setTimeout(flush, debounceMs);
                }
            }
        };

        const watcher = fs.watch(
            this.downloadsPath,
            { recursive: false },
            (eventType, filename) => {
                if (filename) {
                    pending.add(filename);
                    this.logger.verbose(`Detected ${eventType}: ${filename}`);
                } else {
                    pending.add('*');
                }

                if (timer) clearTimeout(timer);
                timer = setTimeout(flush, debounceMs);
            }
        );

        watcher.on('error', (err) => this.logger.error(`Watcher error: ${err.message}`));

        this.logger.section('Downloads Folder - Watch Mode Active');
        this.logger.info(`Watching: ${this.downloadsPath}`);
        this.logger.info(`Debounce: ${debounceMs}ms; press Ctrl+C to stop.`);
        this.logger.info('');

        await this.scanAndOrganize({ reason: 'watch-start' });

        await new Promise((resolve) => {
            process.once('SIGINT', () => {
                if (timer) clearTimeout(timer);
                watcher.close();
                this.logger.warn('Stopping watch mode...');
                resolve();
            });
        });
    }

    async organizeWatchBatch(names) {
        this.resetStats('watch');
        this.currentDateFolder = this.getRunDateFolderName();
        this.stats.dateFolder = this.options.useDateFolders ? this.currentDateFolder : null;
        this.stats.startedAt = new Date().toISOString();
        const started = Date.now();

        const entries = [];
        for (const name of names) {
            if (name === '*') {
                await this.scanAndOrganize({ reason: 'watch' });
                return;
            }

            const fullPath = path.join(this.downloadsPath, name);
            try {
                const stat = await fsp.lstat(fullPath);
                const entry = {
                    name,
                    isDirectory: () => stat.isDirectory(),
                    isFile: () => stat.isFile(),
                    isSymbolicLink: () => stat.isSymbolicLink()
                };
                if (!this.shouldSkip(entry)) entries.push(entry);
            } catch {
                // The file was moved or removed before this batch ran.
            }
        }

        this.stats.totalEntries = entries.length;
        if (entries.length === 0) {
            this.logger.progressDone();
            return;
        }

        this.logger.verbose(`Watch batch: ${entries.map((entry) => entry.name).join(', ')}`);
        await this.runEntries(entries, { watchStability: true });
        await this.finishRun(started, 'watch');
    }
}

module.exports = { Organizer, mapLimit };
