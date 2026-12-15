'use strict';

const fs = require('fs');
const path = require('path');
const chalk = require('chalk');

const { resolveProjectPath } = require('./config');

const COLORS = {
    info: chalk.gray,
    success: chalk.green,
    moved: chalk.blue,
    renamed: chalk.cyan,
    warn: chalk.yellow,
    error: chalk.red,
    debug: chalk.gray
};

function timestampForFile(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timestampForSummary(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${timestampForFile(date)}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

class Logger {
    constructor(config, cli = {}) {
        this.config = config;
        this.quiet = cli.quiet !== undefined ? cli.quiet : Boolean(config.options.quiet);
        this.verboseEnabled =
            cli.verbose !== undefined ? cli.verbose : Boolean(config.options.verbose);
        this.logToFile = config.options.logToFile !== false;
        this.logDir = resolveProjectPath(config, config.logDir || 'logs');
        this.retentionDays = Number(config.logRetentionDays) || 30;
        this.logFile = null;
        this.isTTY = Boolean(process.stdout.isTTY);
    }

    init() {
        if (!this.logToFile) return;
        try {
            fs.mkdirSync(this.logDir, { recursive: true });
            this.rotate();
            this.logFile = path.join(this.logDir, `organizer-${timestampForFile()}.log`);
        } catch (err) {
            console.error(chalk.yellow(`Warning: could not initialise log file: ${err.message}`));
        }
    }

    rotate() {
        try {
            const cutoff = Date.now() - this.retentionDays * 86400000;
            for (const name of fs.readdirSync(this.logDir)) {
                if (!/^(organizer-.*\.log|run-.*\.json)$/.test(name)) continue;
                const filePath = path.join(this.logDir, name);
                const stat = fs.statSync(filePath);
                if (stat.mtimeMs < cutoff) {
                    fs.unlinkSync(filePath);
                }
            }
        } catch {
            // Log rotation must never break a run.
        }
    }

    write(level, message) {
        const text = String(message);
        if (!this.quiet || level === 'error') {
            const color = COLORS[level] || ((value) => value);
            console.log(color(text));
        }
        if (this.logFile) {
            const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${text}\n`;
            try {
                fs.appendFileSync(this.logFile, line);
            } catch {
                // Ignore logging failures.
            }
        }
    }

    section(title) {
        const border = '═'.repeat(51);
        this.write('info', `\n${border}\n     ${title}\n${border}\n`);
    }

    info(message) {
        this.write('info', message);
    }

    success(message) {
        this.write('success', message);
    }

    moved(message) {
        this.write('moved', message);
    }

    renamed(message) {
        this.write('renamed', message);
    }

    warn(message) {
        this.write('warn', message);
    }

    error(message) {
        this.write('error', message);
    }

    verbose(message) {
        if (!this.verboseEnabled) return;
        if (!this.quiet) console.log(chalk.gray(message));
        if (this.logFile) {
            try {
                fs.appendFileSync(
                    this.logFile,
                    `[${new Date().toISOString()}] [DEBUG] ${message}\n`
                );
            } catch {
                // Ignore logging failures.
            }
        }
    }

    progress(current, total, name) {
        if (this.quiet || total <= 0) return;
        if (this.isTTY) {
            const line = `  [${current}/${total}] ${name}`;
            process.stdout.write(`\r\x1b[2K${line}`);
        } else if (current === total || current % Math.max(1, Math.ceil(total / 10)) === 0) {
            this.info(`  [${current}/${total}] ${name}`);
        }
    }

    progressDone() {
        if (this.quiet || !this.isTTY) return;
        process.stdout.write('\r\x1b[2K');
    }

    writeRunSummary(stats, meta = {}) {
        if (!this.logToFile || this.config.options.writeRunSummary === false) return null;
        try {
            fs.mkdirSync(this.logDir, { recursive: true });
            const filePath = path.join(
                this.logDir,
                `run-${timestampForSummary()}-${process.pid}.json`
            );
            fs.writeFileSync(filePath, JSON.stringify({ ...meta, ...stats }, null, 2), 'utf8');
            this.rotate();
            return filePath;
        } catch (err) {
            this.warn(`Could not write run summary: ${err.message}`);
            return null;
        }
    }
}

module.exports = { Logger };
