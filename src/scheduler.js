'use strict';

const cron = require('node-cron');

const { acquireLock } = require('./lock');
const { loadState, saveState } = require('./state');
const {
    describeSchedule,
    findLatestOccurrence,
    findNextOccurrence,
    isScheduledDate,
    formatDateTime
} = require('./schedule-utils');
const { delay } = require('./file-utils');

class Scheduler {
    constructor({ config, organizer, logger, statePath, lockPath }) {
        this.config = config;
        this.organizer = organizer;
        this.logger = logger;
        this.statePath = statePath;
        this.lockPath = lockPath;
        this.state = {};
        this.task = null;
        this.running = false;
    }

    async init() {
        this.state = await loadState(this.statePath);
    }

    getNextRun() {
        return findNextOccurrence(new Date(), this.config.schedule, this.state);
    }

    getNextRunText() {
        if (this.config.schedule.mode === 'cron') {
            return `custom cron "${this.config.schedule.expression}"`;
        }
        const next = this.getNextRun();
        return next ? formatDateTime(next) : 'not available';
    }

    async shouldCatchUp() {
        if (!this.config.catchUpMissedRuns || !this.state.lastRunAt) return false;
        if (this.config.schedule.mode === 'cron') return false;

        const now = new Date();
        const lastRun = new Date(this.state.lastRunAt);

        if (this.config.schedule.preset === 'every-n-days') {
            return (
                now.getTime() - lastRun.getTime() >=
                this.config.schedule.everyNDays * 86400000 - 3600000
            );
        }

        const latest = findLatestOccurrence(now, this.config.schedule, this.state);
        return Boolean(latest && latest > lastRun);
    }

    async run(reason) {
        if (this.running) {
            this.logger.warn('Run skipped: the previous run is still in progress.');
            return null;
        }

        this.running = true;
        let lock = null;

        try {
            if (reason === 'scheduled') {
                const jitterMinutes = Number(this.config.scheduleJitterMinutes) || 0;
                if (jitterMinutes > 0) {
                    const waitMs = Math.floor(Math.random() * jitterMinutes * 60000);
                    if (waitMs > 0) {
                        this.logger.info(
                            `Schedule jitter: waiting ${(waitMs / 60000).toFixed(1)} minute(s).`
                        );
                        await delay(waitMs);
                    }
                }
            }

            lock = await acquireLock(this.lockPath);
            this.logger.verbose(`Lock acquired: ${this.lockPath}`);

            const summary = await this.organizer.scanAndOrganize({ reason });

            this.state.lastRunAt = summary.endedAt;
            this.state.lastRunId = summary.runId;
            this.state.lastReason = reason;
            delete this.state.lastError;
            await saveState(this.statePath, this.state);

            return summary;
        } catch (err) {
            this.logger.error(`Scheduled run failed: ${err.message}`);
            this.state.lastError = {
                at: new Date().toISOString(),
                message: err.message
            };
            await saveState(this.statePath, this.state).catch(() => {});
            return null;
        } finally {
            this.running = false;
            if (lock) await lock.release();
        }
    }

    async start() {
        await this.init();

        this.logger.section('Scheduler Activated');
        this.logger.info(`Schedule: ${describeSchedule(this.config.schedule)}`);
        this.logger.info(`Next run: ${this.getNextRunText()}`);
        if (this.config.catchUpMissedRuns) {
            this.logger.info('Missed-run catch-up: enabled');
        }
        if (this.config.scheduleJitterMinutes > 0) {
            this.logger.info(
                `Schedule jitter: up to ${this.config.scheduleJitterMinutes} minute(s)`
            );
        }
        this.logger.info('');

        if (!this.state.lastRunAt) {
            await this.run('startup');
        } else if (await this.shouldCatchUp()) {
            this.logger.warn(
                'A scheduled run was missed while the app was not running. Catching up.'
            );
            await this.run('catch-up');
        }

        this.logger.info(`Next run: ${this.getNextRunText()}`);

        if (this.config.schedule.mode === 'cron') {
            this.task = cron.schedule(
                this.config.schedule.expression,
                () => void this.run('scheduled')
            );
        } else {
            this.task = cron.schedule(this.config.schedule.expression, () => {
                const now = new Date();
                if (isScheduledDate(now, this.config.schedule, this.state)) {
                    void this.run('scheduled');
                } else {
                    this.logger.verbose('Scheduler tick skipped (not a scheduled day).');
                }
            });
        }

        this.logger.success('Scheduler is running. Press Ctrl+C to stop.');

        await new Promise((resolve) => {
            process.once('SIGINT', () => {
                this.logger.warn('Stopping scheduler...');
                this.stop();
                resolve();
            });
        });
    }

    stop() {
        if (this.task) {
            this.task.stop();
            this.task = null;
        }
    }
}

module.exports = { Scheduler };
