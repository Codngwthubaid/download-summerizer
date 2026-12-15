'use strict';

const { SCHEDULE_PRESETS } = require('./defaults');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function pad(value) {
    return String(value).padStart(2, '0');
}

function parseTime(value, fallback = '09:00') {
    const text = value || fallback;
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text);

    if (!match) {
        throw new Error(`Invalid time "${text}". Use HH:MM in 24-hour format, e.g. 09:00.`);
    }

    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return { hour, minute, text: `${pad(hour)}:${pad(minute)}` };
}

function normalizeDays(value, fallback = [7, 15, 22, 30]) {
    const source = value === undefined || value === null ? fallback : value;
    const days = (Array.isArray(source) ? source : String(source).split(','))
        .map((item) => Number(String(item).trim()))
        .filter((item) => Number.isInteger(item));

    const unique = [...new Set(days)].sort((a, b) => a - b);
    if (unique.length === 0 || unique.some((day) => day < 1 || day > 31)) {
        throw new Error('scheduleDays must contain day numbers between 1 and 31.');
    }
    return unique;
}

function normalizeWeekdays(value, fallback = [1]) {
    const source = value === undefined || value === null ? fallback : value;
    const days = (Array.isArray(source) ? source : String(source).split(','))
        .map((item) => Number(String(item).trim()))
        .filter((item) => Number.isInteger(item));

    const unique = [...new Set(days)].sort((a, b) => a - b);
    if (unique.length === 0 || unique.some((day) => day < 0 || day > 6)) {
        throw new Error(
            'scheduleWeekdays must contain day numbers between 0 (Sunday) and 6 (Saturday).'
        );
    }
    return unique;
}

function buildSchedule(config) {
    const preset = config.schedulePreset || 'monthly';
    if (!SCHEDULE_PRESETS.includes(preset)) {
        throw new Error(
            `Invalid schedulePreset "${preset}". Use one of: ${SCHEDULE_PRESETS.join(', ')}.`
        );
    }

    const time = parseTime(config.scheduleAt);
    const schedule = {
        preset,
        mode: preset === 'custom' ? 'cron' : 'structured',
        hour: time.hour,
        minute: time.minute,
        timeText: time.text,
        daysOfMonth: normalizeDays(config.scheduleDays),
        weekdays: normalizeWeekdays(config.scheduleWeekdays),
        everyNDays: Number(config.everyNDays) || 7
    };

    if (
        !Number.isInteger(schedule.everyNDays) ||
        schedule.everyNDays < 1 ||
        schedule.everyNDays > 366
    ) {
        throw new Error('everyNDays must be an integer between 1 and 366.');
    }

    if (preset === 'custom') {
        if (!config.scheduleTime) {
            throw new Error(
                'scheduleTime (a cron expression) is required when schedulePreset is "custom".'
            );
        }
        schedule.expression = config.scheduleTime;
    } else {
        schedule.expression = `${schedule.minute} ${schedule.hour} * * *`;
    }

    return schedule;
}

function describeSchedule(schedule) {
    switch (schedule.preset) {
        case 'daily':
            return `every day at ${schedule.timeText}`;
        case 'weekly':
            return `weekly on ${schedule.weekdays.map((day) => DAY_NAMES[day]).join(', ')} at ${schedule.timeText}`;
        case 'monthly':
            return `monthly on day(s) ${schedule.daysOfMonth.join(', ')} at ${schedule.timeText}`;
        case 'last-day':
            return `on the last day of every month at ${schedule.timeText}`;
        case 'every-n-days':
            return `every ${schedule.everyNDays} day(s) at ${schedule.timeText}`;
        case 'custom':
            return `custom cron "${schedule.expression}"`;
        default:
            return schedule.preset;
    }
}

function lastDayOfMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
}

function isScheduledDate(date, schedule, state) {
    switch (schedule.preset) {
        case 'daily':
            return true;
        case 'weekly':
            return schedule.weekdays.includes(date.getDay());
        case 'monthly':
            return schedule.daysOfMonth.includes(date.getDate());
        case 'last-day':
            return date.getDate() === lastDayOfMonth(date.getFullYear(), date.getMonth());
        case 'every-n-days': {
            if (!state || !state.lastRunAt) return true;
            const lastRun = new Date(state.lastRunAt);
            return date.getTime() - lastRun.getTime() >= schedule.everyNDays * 86400000 - 3600000;
        }
        default:
            return false;
    }
}

function dateAtTime(date, hour, minute) {
    const result = new Date(date);
    result.setHours(hour, minute, 0, 0);
    return result;
}

function findLatestOccurrence(now, schedule, state) {
    if (schedule.mode === 'cron' || schedule.preset === 'every-n-days') return null;

    for (let offset = 0; offset <= 400; offset++) {
        const day = new Date(now);
        day.setDate(day.getDate() - offset);
        const candidate = dateAtTime(day, schedule.hour, schedule.minute);
        if (candidate <= now && isScheduledDate(candidate, schedule, state)) {
            return candidate;
        }
    }
    return null;
}

function findNextOccurrence(now, schedule, state) {
    if (schedule.mode === 'cron') return null;

    if (schedule.preset === 'every-n-days') {
        if (!state || !state.lastRunAt) {
            const tomorrow = new Date(now);
            tomorrow.setDate(tomorrow.getDate() + 1);
            return dateAtTime(tomorrow, schedule.hour, schedule.minute);
        }

        const lastRun = new Date(state.lastRunAt);
        const next = dateAtTime(lastRun, schedule.hour, schedule.minute);
        next.setDate(next.getDate() + schedule.everyNDays);
        while (next <= now) {
            next.setDate(next.getDate() + schedule.everyNDays);
        }
        return next;
    }

    for (let offset = 0; offset <= 400; offset++) {
        const day = new Date(now);
        day.setDate(day.getDate() + offset);
        const candidate = dateAtTime(day, schedule.hour, schedule.minute);
        if (candidate > now && isScheduledDate(candidate, schedule, state)) {
            return candidate;
        }
    }
    return null;
}

function formatDateTime(date) {
    if (!date) return 'not available';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

module.exports = {
    DAY_NAMES,
    parseTime,
    normalizeDays,
    normalizeWeekdays,
    buildSchedule,
    describeSchedule,
    lastDayOfMonth,
    isScheduledDate,
    findLatestOccurrence,
    findNextOccurrence,
    formatDateTime
};
