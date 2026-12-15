'use strict';

const fs = require('fs');
const path = require('path');

const { movePath, pathExists } = require('./file-utils');

const fsp = fs.promises;

class History {
    constructor(filePath, logger) {
        this.filePath = filePath;
        this.logger = logger;
    }

    async append(run) {
        await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
        await fsp.appendFile(this.filePath, `${JSON.stringify(run)}\n`, 'utf8');
    }

    async readRuns() {
        try {
            const content = await fsp.readFile(this.filePath, 'utf8');
            return content
                .split(/\r?\n/)
                .filter(Boolean)
                .map((line) => {
                    try {
                        return JSON.parse(line);
                    } catch {
                        return null;
                    }
                })
                .filter(Boolean);
        } catch (err) {
            if (err.code === 'ENOENT') return [];
            throw err;
        }
    }

    async lastRun() {
        const runs = await this.readRuns();
        return runs.reverse().find((run) => !run.undoneAt) || null;
    }

    async mostRecentRun() {
        const runs = await this.readRuns();
        return runs.length > 0 ? runs[runs.length - 1] : null;
    }

    async undoLast() {
        const runs = await this.readRuns();
        const run = [...runs].reverse().find((item) => !item.undoneAt);

        if (!run) {
            throw new Error('No completed run with move history was found.');
        }

        return this.finishUndo(run, runs);
    }

    async undoById(runId) {
        const runs = await this.readRuns();
        const run = [...runs].reverse().find((item) => item.runId === runId && !item.undoneAt);

        if (!run) {
            throw new Error(`No undoable run found with ID "${runId}".`);
        }

        return this.finishUndo(run, runs);
    }

    async finishUndo(run, runs) {
        const result = await this.undoRun(run);
        run.undoneAt = new Date().toISOString();
        run.undoResult = {
            restored: result.restored,
            skipped: result.skipped,
            errors: result.errors.length
        };
        await this.rewrite(runs);
        return result;
    }

    async undoRun(run) {
        const result = { restored: 0, skipped: 0, errors: [], runId: run.runId };
        const moves = Array.isArray(run.moves) ? [...run.moves].reverse() : [];

        for (const move of moves) {
            if (!move.destination || !move.source) {
                result.skipped += 1;
                continue;
            }

            try {
                if (!(await pathExists(move.destination))) {
                    result.skipped += 1;
                    this.logger.warn(`Cannot restore (missing): ${move.destination}`);
                    continue;
                }
                if (await pathExists(move.source)) {
                    result.skipped += 1;
                    this.logger.warn(`Cannot restore (source already exists): ${move.source}`);
                    continue;
                }

                await fsp.mkdir(path.dirname(move.source), { recursive: true });
                await movePath(move.destination, move.source);
                await this.pruneEmptyDirectories(path.dirname(move.destination), run.downloadsPath);
                result.restored += 1;
                this.logger.success(`Restored: ${move.source}`);
            } catch (err) {
                result.errors.push({ path: move.destination, error: err.message });
                this.logger.error(`Could not restore ${move.destination}: ${err.message}`);
            }
        }

        return result;
    }

    async rewrite(runs) {
        const content = runs.map((run) => JSON.stringify(run)).join('\n');
        await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
        await fsp.writeFile(this.filePath, content ? `${content}\n` : '', 'utf8');
    }

    async pruneEmptyDirectories(startDirectory, stopDirectory) {
        if (!startDirectory || !stopDirectory) return;

        const stop = path.resolve(stopDirectory);
        let current = path.resolve(startDirectory);

        while (current !== stop && current.startsWith(`${stop}${path.sep}`)) {
            try {
                const entries = await fsp.readdir(current);
                if (entries.length > 0) return;
                await fsp.rmdir(current);
            } catch {
                return;
            }
            current = path.dirname(current);
        }
    }
}

module.exports = { History };
