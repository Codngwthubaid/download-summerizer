'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cron = require('node-cron');

const {
    DEFAULT_CONFIG,
    DEFAULT_CATEGORIES,
    DEFAULT_OPTIONS,
    DUPLICATE_ACTIONS,
    SYSTEM_CATEGORY,
    FALLBACK_CATEGORY
} = require('./defaults');
const { buildSchedule, normalizeDays } = require('./schedule-utils');

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function expandHome(value) {
    if (!value) return value;
    return value.replace(/^~(?=$|[\\/])/, os.homedir());
}

function normalizeDuplicateAction(action) {
    if (action === 'deleteSource') return 'recycle';
    return action;
}

function resolvePreset(raw, overrides) {
    if (overrides.schedulePreset) return overrides.schedulePreset;
    if (raw.schedulePreset) return raw.schedulePreset;
    if (overrides.scheduleDays || raw.scheduleDays !== undefined || overrides.scheduleAt)
        return 'monthly';
    if (raw.scheduleTime && raw.scheduleDays === undefined && raw.scheduleWeekdays === undefined)
        return 'custom';
    return 'monthly';
}

function mergeConfig(raw, overrides = {}) {
    const merged = {
        ...clone(DEFAULT_CONFIG),
        ...clone(raw),
        ...clone(overrides)
    };

    merged.options = {
        ...clone(DEFAULT_OPTIONS),
        ...(raw.options || {}),
        ...(overrides.options || {})
    };
    merged.options.notifications = {
        ...clone(DEFAULT_OPTIONS.notifications),
        ...((raw.options && raw.options.notifications) || {}),
        ...((overrides.options && overrides.options.notifications) || {})
    };
    merged.options.duplicateAction = normalizeDuplicateAction(merged.options.duplicateAction);

    merged.categories = {
        ...clone(DEFAULT_CATEGORIES),
        ...(raw.categories || {}),
        ...(overrides.categories || {})
    };
    if (!merged.categories[SYSTEM_CATEGORY]) merged.categories[SYSTEM_CATEGORY] = [];
    if (!merged.categories[FALLBACK_CATEGORY]) merged.categories[FALLBACK_CATEGORY] = [];

    merged.categoryDestinations = {
        ...(raw.categoryDestinations || {}),
        ...(overrides.categoryDestinations || {})
    };
    merged.extensionDestinations = {
        ...(raw.extensionDestinations || {}),
        ...(overrides.extensionDestinations || {})
    };

    merged.schedulePreset = resolvePreset(raw, overrides);
    merged.scheduleDays = normalizeDays(
        overrides.scheduleDays !== undefined ? overrides.scheduleDays : raw.scheduleDays
    );
    merged.scheduleJitterMinutes = Number(merged.scheduleJitterMinutes) || 0;
    merged.everyNDays = Number(merged.everyNDays) || 7;

    return merged;
}

function loadConfig(configPath, overrides = {}) {
    const resolvedPath = path.resolve(configPath || path.join(__dirname, '..', 'config.json'));

    let raw = {};
    let configExists = false;

    try {
        const content = fs.readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, '');
        raw = JSON.parse(content);
        configExists = true;
    } catch (err) {
        if (err.code !== 'ENOENT') {
            throw new Error(`Could not load ${resolvedPath}: ${err.message}`);
        }
    }

    const config = mergeConfig(raw, overrides);
    config.configPath = resolvedPath;
    config.configExists = configExists;
    config.projectDir = path.dirname(resolvedPath);

    if (!config.downloadsPath) {
        config.downloadsPath = path.join(os.homedir(), 'Downloads');
    }

    if (config.downloadsPath) {
        const expanded = expandHome(config.downloadsPath);
        config.downloadsPath = path.isAbsolute(expanded)
            ? path.normalize(expanded)
            : path.resolve(config.projectDir, expanded);
    }

    config.schedule = buildSchedule(config);
    config.scheduleDays = config.schedule.daysOfMonth;
    config.scheduleAt = config.schedule.timeText;

    return config;
}

function resolveProjectPath(config, value) {
    return path.isAbsolute(value) ? value : path.resolve(config.projectDir, value);
}

function validateDestinationMap(name, map, errors) {
    for (const [key, value] of Object.entries(map || {})) {
        if (typeof value !== 'string' || value.trim() === '') {
            errors.push(`${name}.${key} must be a non-empty folder name.`);
            continue;
        }
        if (path.isAbsolute(value) || value.split(/[\\/]/).includes('..')) {
            errors.push(`${name}.${key} must be a relative path without "..".`);
        }
    }
}

async function validateConfig(config) {
    const errors = [];

    if (!config.downloadsPath) {
        errors.push('downloadsPath is required.');
    } else {
        try {
            const stat = await fs.promises.stat(config.downloadsPath);
            if (!stat.isDirectory()) {
                errors.push(`downloadsPath is not a directory: ${config.downloadsPath}`);
            }
            const resolvedDownloads = path.resolve(config.downloadsPath);
            if (resolvedDownloads === path.parse(resolvedDownloads).root) {
                errors.push('downloadsPath must not be a drive root.');
            }
            if (resolvedDownloads === path.resolve(config.projectDir)) {
                errors.push('downloadsPath must not be the project folder.');
            }
        } catch {
            errors.push(
                `downloadsPath does not exist or is not accessible: ${config.downloadsPath}`
            );
        }
    }

    if (!DUPLICATE_ACTIONS.includes(config.options.duplicateAction)) {
        errors.push(`options.duplicateAction must be one of: ${DUPLICATE_ACTIONS.join(', ')}.`);
    }
    if (
        !/Y{4}/.test(config.options.dateFolderFormat) ||
        !/M{2}/.test(config.options.dateFolderFormat) ||
        !/D{2}/.test(config.options.dateFolderFormat)
    ) {
        errors.push('options.dateFolderFormat must contain YYYY, MM and DD tokens.');
    }
    if (
        !config.categories ||
        typeof config.categories !== 'object' ||
        Array.isArray(config.categories)
    ) {
        errors.push('categories must be an object mapping folder names to extension arrays.');
    } else {
        for (const [name, extensions] of Object.entries(config.categories)) {
            if (
                !Array.isArray(extensions) ||
                extensions.some((extension) => typeof extension !== 'string')
            ) {
                errors.push(`categories.${name} must be an array of extension strings.`);
            }
        }
    }
    if (
        !Array.isArray(config.options.ignorePatterns) ||
        config.options.ignorePatterns.some((pattern) => typeof pattern !== 'string')
    ) {
        errors.push('options.ignorePatterns must be an array of strings.');
    }
    if (Number(config.options.minFileAgeMinutes) < 0) {
        errors.push('options.minFileAgeMinutes must be zero or greater.');
    }
    if (Number(config.options.watchDebounceMs) < 0) {
        errors.push('options.watchDebounceMs must be zero or greater.');
    }
    if (Number(config.options.concurrency) < 1 || Number(config.options.concurrency) > 8) {
        errors.push('options.concurrency must be between 1 and 8.');
    }
    if (!Number.isInteger(Number(config.logRetentionDays)) || Number(config.logRetentionDays) < 1) {
        errors.push('logRetentionDays must be a positive integer.');
    }
    if (
        !Number.isFinite(Number(config.scheduleJitterMinutes)) ||
        Number(config.scheduleJitterMinutes) < 0 ||
        Number(config.scheduleJitterMinutes) > 1440
    ) {
        errors.push('scheduleJitterMinutes must be between 0 and 1440.');
    }
    if (config.schedule.mode === 'cron' && !cron.validate(config.schedule.expression)) {
        errors.push(`Invalid cron expression: ${config.schedule.expression}`);
    }

    validateDestinationMap('categoryDestinations', config.categoryDestinations, errors);
    validateDestinationMap('extensionDestinations', config.extensionDestinations, errors);

    if (config.options.notifications.webhookUrl) {
        try {
            const url = new URL(config.options.notifications.webhookUrl);
            if (!/^https?:$/.test(url.protocol)) {
                errors.push('options.notifications.webhookUrl must use http or https.');
            }
        } catch {
            errors.push('options.notifications.webhookUrl is not a valid URL.');
        }
    }

    if (errors.length > 0) {
        throw new Error(`Invalid configuration:\n- ${errors.join('\n- ')}`);
    }

    return config;
}

module.exports = {
    loadConfig,
    validateConfig,
    mergeConfig,
    resolveProjectPath,
    normalizeDuplicateAction
};
