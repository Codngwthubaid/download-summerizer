'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadConfig } = require('../src/config');
const { Logger } = require('../src/logger');
const { History } = require('../src/history');
const { Organizer } = require('../src/organizer');

const fsp = fs.promises;

async function createSetup(overrides = {}) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'downloads-organizer-test-'));
    const downloads = path.join(root, 'Downloads');
    await fsp.mkdir(downloads, { recursive: true });

    const configPath = path.join(root, 'config.json');
    const raw = {
        ...overrides,
        downloadsPath: downloads,
        options: {
            minFileAgeMinutes: 0,
            concurrency: 2,
            logToFile: false,
            ...(overrides.options || {})
        }
    };

    await fsp.writeFile(configPath, JSON.stringify(raw, null, 2), 'utf8');
    const config = loadConfig(configPath);
    config.options.quiet = true;
    config.options.logToFile = false;

    const logger = new Logger(config, { quiet: true });
    logger.init();
    const history = new History(path.join(root, 'history.jsonl'), logger);
    const organizer = new Organizer({ config, logger, history });

    return {
        root,
        downloads,
        config,
        configPath,
        logger,
        history,
        organizer,
        cleanup: () => fsp.rm(root, { recursive: true, force: true })
    };
}

async function writeDownload(downloads, name, content = 'content') {
    const filePath = path.join(downloads, name);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, content, 'utf8');
    return filePath;
}

async function exists(targetPath) {
    try {
        await fsp.access(targetPath);
        return true;
    } catch {
        return false;
    }
}

module.exports = { createSetup, writeDownload, exists };
