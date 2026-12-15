#!/usr/bin/env node
'use strict';

const path = require('path');
const chalk = require('chalk');

const { loadConfig, validateConfig, resolveProjectPath } = require('./src/config');
const { Logger } = require('./src/logger');
const { History } = require('./src/history');
const { Organizer } = require('./src/organizer');
const { Scheduler } = require('./src/scheduler');
const { acquireLock } = require('./src/lock');
const { loadState } = require('./src/state');
const { describeSchedule, findNextOccurrence, formatDateTime } = require('./src/schedule-utils');
const pkg = require('./package.json');

function printHelp() {
    console.log(`
Downloads Organizer v${pkg.version}

Usage:
  node main.js [mode] [options]

Modes:
  --once          Organize once (default)
  --dry-run       Preview changes without moving files
  --watch         Watch Downloads and organize new items
  --schedule      Run on the configured schedule
  --undo [runId]  Restore the most recent run (or a specific run)
  --status        Show schedule, last run and history information

Options:
  --path <dir>    Override downloadsPath
  --preset <p>    daily | weekly | monthly | last-day | every-n-days | custom
  --days <list>   Day-of-month list, e.g. 7,15,22,30
  --time <HH:MM>  Time of day for structured schedules
  --every <n>     Run every N days (sets preset every-n-days)
  --verbose       Show detailed per-file skip information
  --quiet         Only print errors
  --no-color      Disable coloured output
  --help, -h      Show this help
  --version, -v   Show version

Examples:
  node main.js
  node main.js --dry-run
  node main.js --schedule
  node main.js --schedule --days 7,15,22,30 --time 09:00
  node main.js --watch
  node main.js --undo
  node main.js --status
`);
}

function readOptionValue(argv, index, name) {
    const value = argv[index + 1];
    if (!value || value.startsWith('-')) {
        throw new Error(`Option ${name} requires a value.`);
    }
    return value;
}

function parseArgs(argv) {
    const options = {
        mode: 'once',
        verbose: undefined,
        quiet: undefined,
        color: true,
        help: false,
        version: false
    };

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];

        switch (arg) {
            case '--once':
                options.mode = 'once';
                break;
            case '--watch':
                options.mode = 'watch';
                break;
            case '--schedule':
                options.mode = 'schedule';
                break;
            case '--dry-run':
                options.mode = 'dry-run';
                break;
            case '--undo':
                options.mode = 'undo';
                if (argv[index + 1] && !argv[index + 1].startsWith('-')) {
                    index += 1;
                    options.runId = argv[index];
                }
                break;
            case '--status':
                options.mode = 'status';
                break;
            case '--path':
                index += 1;
                options.path = readOptionValue(argv, index - 1, '--path');
                break;
            case '--days':
                index += 1;
                options.days = readOptionValue(argv, index - 1, '--days');
                break;
            case '--time':
                index += 1;
                options.time = readOptionValue(argv, index - 1, '--time');
                break;
            case '--preset':
                index += 1;
                options.preset = readOptionValue(argv, index - 1, '--preset');
                break;
            case '--every':
                index += 1;
                options.every = readOptionValue(argv, index - 1, '--every');
                break;
            case '--verbose':
                options.verbose = true;
                break;
            case '--quiet':
                options.quiet = true;
                break;
            case '--no-color':
                options.color = false;
                break;
            case '--help':
            case '-h':
                options.help = true;
                break;
            case '--version':
            case '-v':
                options.version = true;
                break;
            default:
                throw new Error(`Unknown option: ${arg}. Use --help for usage.`);
        }
    }

    return options;
}

async function withLock(lockPath, task) {
    const lock = await acquireLock(lockPath);
    const releaseOnExit = () => lock.releaseSync();
    process.once('exit', releaseOnExit);

    try {
        return await task();
    } finally {
        process.removeListener('exit', releaseOnExit);
        await lock.release();
    }
}

async function printStatus(config, logger, history, statePath) {
    const state = await loadState(statePath);
    const lastRun = await history.mostRecentRun();

    logger.info('');
    logger.info('─────────────────────────────────────────────────────');
    logger.info('ORGANIZER STATUS');
    logger.info('');
    logger.info(
        `Config:      ${config.configPath}${config.configExists ? '' : ' (defaults only)'}`
    );
    logger.info(`Downloads:   ${config.downloadsPath}`);
    logger.info(`Schedule:    ${describeSchedule(config.schedule)}`);

    if (config.schedule.mode === 'cron') {
        logger.info(`Next run:    custom cron "${config.schedule.expression}"`);
    } else {
        const next = findNextOccurrence(new Date(), config.schedule, state);
        logger.info(`Next run:    ${next ? formatDateTime(next) : 'not available'}`);
    }

    let lastRunDate = null;
    if (state.lastRunAt) {
        lastRunDate = new Date(state.lastRunAt);
    } else if (lastRun && lastRun.startedAt) {
        lastRunDate = new Date(lastRun.startedAt);
    }
    logger.info(`Last run:    ${lastRunDate ? formatDateTime(lastRunDate) : 'never'}`);
    if (state.lastError) {
        logger.warn(`Last error:  ${state.lastError.message} (${state.lastError.at})`);
    }
    if (lastRun) {
        const summary = lastRun.summary || {};
        logger.info(
            `Last result: ${summary.moved || 0} moved, ` +
                `${summary.renamed || 0} renamed, ${summary.errors || 0} errors`
        );
    }
    logger.info(
        `Date folder: ${config.options.useDateFolders ? config.options.dateFolderFormat : 'disabled'}`
    );
    logger.info(`Duplicates:  ${config.options.duplicateAction}`);
    logger.info(`Logs:        ${resolveProjectPath(config, config.logDir)}`);
    logger.info(`History:     ${resolveProjectPath(config, config.historyFile)}`);
    logger.info('');
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (!options.color) chalk.level = 0;
    if (options.help) {
        printHelp();
        return;
    }
    if (options.version) {
        console.log(pkg.version);
        return;
    }

    const overrides = {};
    if (options.path) overrides.downloadsPath = path.resolve(options.path);
    if (options.days) {
        overrides.schedulePreset = 'monthly';
        overrides.scheduleDays = options.days;
    }
    if (options.time) overrides.scheduleAt = options.time;
    if (options.preset) overrides.schedulePreset = options.preset;
    if (options.every) {
        overrides.schedulePreset = 'every-n-days';
        overrides.everyNDays = Number(options.every);
    }

    const config = loadConfig(path.join(__dirname, 'config.json'), overrides);
    if (options.verbose !== undefined) config.options.verbose = options.verbose;
    if (options.quiet !== undefined) config.options.quiet = options.quiet;

    const logger = new Logger(config, {
        verbose: options.verbose,
        quiet: options.quiet
    });
    logger.init();

    try {
        await validateConfig(config);
    } catch (err) {
        logger.error(err.message);
        process.exitCode = 1;
        return;
    }

    const history = new History(resolveProjectPath(config, config.historyFile), logger);
    const organizer = new Organizer({ config, logger, history });
    const statePath = resolveProjectPath(config, config.stateFile);
    const lockPath = resolveProjectPath(config, config.lockFile);

    switch (options.mode) {
        case 'status':
            await printStatus(config, logger, history, statePath);
            break;

        case 'undo': {
            await withLock(lockPath, async () => {
                logger.section('Undo Last Run');
                const result = options.runId
                    ? await history.undoById(options.runId)
                    : await history.undoLast();
                logger.success(
                    `Undo complete: ${result.restored} restored, ` +
                        `${result.skipped} skipped, ${result.errors.length} errors.`
                );
                logger.info('');
            });
            break;
        }

        case 'dry-run':
            await organizer.dryRun();
            break;

        case 'watch':
            await withLock(lockPath, async () => {
                await organizer.watchMode();
            });
            break;

        case 'schedule': {
            const scheduler = new Scheduler({
                config,
                organizer,
                logger,
                statePath,
                lockPath
            });
            await scheduler.start();
            break;
        }

        case 'once':
        default:
            await withLock(lockPath, async () => {
                await organizer.scanAndOrganize({ reason: 'manual' });
            });
            break;
    }
}

main().catch((err) => {
    console.error(chalk.red(`Fatal error: ${err.message}`));
    process.exitCode = 1;
});
