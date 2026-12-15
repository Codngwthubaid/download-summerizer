'use strict';

const SYSTEM_CATEGORY = 'Downloaded Stuff For System';
const FALLBACK_CATEGORY = 'Others';

const DEFAULT_CATEGORIES = {
    Images: ['.jpg', '.jpeg', '.png', '.gif', '.svg', '.webp', '.bmp', '.ico', '.tiff'],
    Videos: ['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.flv', '.webm', '.m4v'],
    Audio: ['.mp3', '.wav', '.aac', '.flac', '.ogg', '.wma', '.m4a'],
    Documents: [
        '.pdf',
        '.docx',
        '.doc',
        '.txt',
        '.pptx',
        '.ppt',
        '.xlsx',
        '.xls',
        '.csv',
        '.odt',
        '.rtf'
    ],
    'Code Files': [
        '.js',
        '.ts',
        '.jsx',
        '.tsx',
        '.html',
        '.css',
        '.json',
        '.py',
        '.java',
        '.c',
        '.cpp',
        '.h',
        '.cs',
        '.php',
        '.rb',
        '.go',
        '.rs',
        '.swift',
        '.kt'
    ],
    'Compressed Files': ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz'],
    Applications: ['.exe', '.msi', '.dmg', '.deb', '.rpm', '.app'],
    [SYSTEM_CATEGORY]: [],
    [FALLBACK_CATEGORY]: []
};

const DEFAULT_OPTIONS = {
    autoCreateFolders: true,
    renameDuplicates: true,
    skipSystemFiles: true,
    skipHiddenFiles: true,
    skipSymlinks: true,
    useDateFolders: true,
    dateFolderFormat: 'YYYY-MM-DD',
    duplicateAction: 'rename',
    minFileAgeMinutes: 5,
    watchDebounceMs: 2000,
    watchStabilityCheckMs: 1000,
    ignorePatterns: ['.git', 'node_modules', '*.tmp', '~$*'],
    quarantineFolder: '.organizer-quarantine',
    concurrency: 4,
    logToFile: true,
    writeRunSummary: true,
    quiet: false,
    verbose: false,
    notifications: {
        webhookUrl: '',
        notifyOnErrorsOnly: false
    }
};

const DEFAULT_CONFIG = {
    downloadsPath: '',
    schedulePreset: 'monthly',
    scheduleDays: [7, 15, 22, 30],
    scheduleWeekdays: [1],
    scheduleAt: '09:00',
    scheduleTime: '0 9 7,15,22,30 * *',
    scheduleJitterMinutes: 0,
    everyNDays: 7,
    catchUpMissedRuns: true,
    stateFile: '.organizer-state.json',
    lockFile: '.organizer.lock',
    historyFile: '.organizer-history.jsonl',
    logDir: 'logs',
    logRetentionDays: 30,
    categories: DEFAULT_CATEGORIES,
    categoryDestinations: {},
    extensionDestinations: {},
    options: DEFAULT_OPTIONS
};

const DUPLICATE_ACTIONS = ['rename', 'keepBoth', 'skip', 'quarantine', 'recycle', 'deleteSource'];
const SCHEDULE_PRESETS = ['daily', 'weekly', 'monthly', 'last-day', 'every-n-days', 'custom'];

module.exports = {
    SYSTEM_CATEGORY,
    FALLBACK_CATEGORY,
    DEFAULT_CATEGORIES,
    DEFAULT_OPTIONS,
    DEFAULT_CONFIG,
    DUPLICATE_ACTIONS,
    SCHEDULE_PRESETS
};
