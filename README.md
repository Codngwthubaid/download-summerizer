# Downloads Organizer

Automatically organizes your Downloads folder into date-stamped, categorized folders. It runs on demand, in watch mode, or on a monthly/weekly/daily schedule, with duplicate detection, safe moves, logging, undo history and single-instance protection.

## Features

- **Date-stamped run folders** — each run creates `Downloads/2026-12-15/` with categories inside
- **Configurable categories** — extension-to-folder mapping lives in `config.json`
- **Per-category/per-extension destinations** — e.g. PDFs to `Documents/PDFs`
- **Content duplicate detection** — size + SHA-256 hash, not unreliable inode numbers
- **Duplicate actions** — rename, keep both, skip, quarantine or Recycle Bin
- **Safe moves** — unique names for files and folders, cross-drive copy/delete fallback
- **Download-in-progress protection** — minimum file age plus watch-mode stability check
- **Watch mode** — debounced, incremental, with a mutex against overlapping scans
- **Flexible scheduler** — daily, weekly, monthly, last day, every N days, or custom cron
- **Missed-run catch-up** — runs once at startup if a scheduled run was missed
- **Single-instance lock** — scheduled and watch runs cannot overlap
- **Undo** — move history lets you restore the last run
- **Persistent logs** — daily log file, rotation, JSON run summaries, optional webhook
- **Dry-run mode** — preview changes without moving anything
- **Config validation** — clear errors for bad paths, schedules and options
- **Tests and CI** — Node test runner, ESLint, Prettier and GitHub Actions

## Requirements

- [Node.js](https://nodejs.org/) **v18 or newer**
- Windows, macOS or Linux
- Windows Task Scheduler helper for persistent runs on Windows; cron helper for macOS/Linux

## Installation

```bash
npm install
cp config.example.json config.json
# Edit config.json and set downloadsPath
```

On Windows PowerShell:

```powershell
Copy-Item config.example.json config.json
```

## Quick Start

```bash
# Organize once
npm start

# Preview without moving files
npm run dry-run

# Watch for new downloads
npm run watch

# Run on the configured schedule
npm run schedule

# Show schedule, last run and history info
npm run status

# Undo the last completed run
npm run undo
```

## Simple Usage Guide

This section explains each feature in plain language. Run all commands from the project folder:

```powershell
cd "C:\path\to\download-summerizer"
```

### Main commands

| Feature | Command | What it does |
|---|---|---|
| **Preview only** | `npm run dry-run` | Shows what would move, but moves nothing. Use this first. |
| **Organize once** | `npm start` | Sorts your Downloads folder right now. |
| **Watch mode** | `npm run watch` | Watches Downloads and sorts new files as they arrive. |
| **Built-in schedule** | `npm run schedule` | Runs on the configured schedule while the terminal stays open. |
| **Windows automatic task** | `npm run task:setup` | Creates a Windows task so it runs even when the terminal is closed. |
| **Check next run** | `npm run status` | Shows the schedule, next run time and last result. |
| **Undo last run** | `npm run undo` | Puts the last organized files back where they were. |
| **Remove Windows task** | `npm run task:remove` | Deletes the automatic Windows task. |
| **Help** | `node main.js --help` | Shows all commands and options. |
| **Stop watch/schedule** | `Ctrl+C` | Stops the command running in the terminal. |

### What happens automatically

You do not need a command for these:

- **Date folders** — each run creates a folder such as `Downloads/2026-12-22/Images/`.
- **File sorting** — files are placed in `Images`, `Videos`, `Audio`, `Documents`, `Code Files`, `Compressed Files`, `Applications` or `Others`.
- **Downloaded folders** — folders are moved to `Downloaded Stuff For System`.
- **Duplicate checking** — files with the same name are compared by content. The `duplicateAction` setting controls what happens:
  - `rename` — keep both and add `_1`, `_2`
  - `keepBoth` — same as `rename`
  - `skip` — leave the duplicate in Downloads
  - `quarantine` — move the duplicate to a safe quarantine folder
  - `recycle` — send the duplicate to the Recycle Bin
- **In-progress protection** — recently changed files are skipped so downloads still in progress are not moved.
- **Logs** — saved in the `logs` folder. Open it with:
  ```powershell
  explorer logs
  ```
- **History** — every move is recorded so `npm run undo` can work.
- **Single-instance protection** — two organizer runs cannot work at the same time.

### Useful extra commands

Run the Windows task immediately:

```powershell
Start-ScheduledTask -TaskName "DownloadsOrganizer_Monthly"
```

Check the Windows task result:

```powershell
Get-ScheduledTaskInfo -TaskName "DownloadsOrganizer_Monthly"
```

Organize a different folder for one run:

```powershell
node main.js --path "D:\MyDownloads"
```

Preview a different folder first:

```powershell
node main.js --dry-run --path "D:\MyDownloads"
```

Change the schedule from the command line:

```powershell
node main.js --schedule --days 7,14,21,28 --time 18:30
```

Run every 3 days:

```powershell
node main.js --schedule --every 3 --time 09:00
```

Run on the last day of each month:

```powershell
node main.js --schedule --preset last-day --time 09:00
```

### Change settings

Open the local configuration file:

```powershell
notepad .\config.json
```

Useful settings include:

- `downloadsPath` — which folder to organize
- `scheduleDays` — which days of the month
- `scheduleAt` — what time
- `useDateFolders` — create date folders or not
- `duplicateAction` — what to do with duplicates
- `minFileAgeMinutes` — skip files newer than this many minutes

`config.json` is local and ignored by Git. Start from `config.example.json` if you need a fresh copy.

### Default setup

The example configuration uses:

```text
Downloads folder: downloadsPath from config.json
Schedule:         7th, 15th, 22nd and 30th
Time:             09:00
Date folders:     On
Duplicates:       rename (keep both)
```

Start safely with the preview, then run the real organizer:

```powershell
npm run dry-run
npm start
```

## Configuration

The full set of options is in `config.example.json`. A minimal config:

```json
{
    "downloadsPath": "C:\\Users\\YourName\\Downloads",
    "schedulePreset": "monthly",
    "scheduleDays": [7, 15, 22, 30],
    "scheduleAt": "09:00",
    "options": {
        "useDateFolders": true,
        "dateFolderFormat": "YYYY-MM-DD",
        "duplicateAction": "rename",
        "minFileAgeMinutes": 5
    }
}
```

### Schedule settings

| Setting | Description |
|---|---|
| `schedulePreset` | `daily`, `weekly`, `monthly`, `last-day`, `every-n-days` or `custom` |
| `scheduleDays` | Days of the month for `monthly`, e.g. `[7, 15, 22, 30]` |
| `scheduleWeekdays` | Weekdays for `weekly`; `0` = Sunday … `6` = Saturday |
| `scheduleAt` | Time for structured presets, `HH:MM` 24-hour format |
| `scheduleTime` | Raw cron expression used when `schedulePreset` is `custom` |
| `everyNDays` | Interval for the `every-n-days` preset |
| `scheduleJitterMinutes` | Random delay (minutes) before a scheduled run |
| `catchUpMissedRuns` | Run once at startup when a scheduled run was missed |

If a config has only `scheduleTime` and no `schedulePreset`/`scheduleDays`, it is treated as a legacy custom cron schedule.

### Path and state settings

| Setting | Description |
|---|---|
| `downloadsPath` | Downloads folder to organize (defaults to `~/Downloads`) |
| `stateFile` | Last-run state file (default `.organizer-state.json`) |
| `lockFile` | Single-instance lock (default `.organizer.lock`) |
| `historyFile` | Move history (default `.organizer-history.jsonl`) |
| `logDir` | Log directory (default `logs`) |
| `logRetentionDays` | Days to keep logs and run summaries (default `30`) |

### Destination settings

| Setting | Description |
|---|---|
| `categories` | Map of category folder → extension array |
| `categoryDestinations` | Optional category → destination subfolder override |
| `extensionDestinations` | Optional extension → destination subfolder override |

Example overrides:

```json
"categoryDestinations": { "Images": "Media/Images" },
"extensionDestinations": {
    ".pdf": "Documents/PDFs",
    ".exe": "Applications/Installers",
    ".msi": "Applications/Installers"
}
```

### Option settings

| Setting | Description |
|---|---|
| `useDateFolders` | Create a date folder per run (default `true`) |
| `dateFolderFormat` | `YYYY-MM-DD`, `DD-MM-YYYY` or `DD_MM_YYYY` |
| `duplicateAction` | `rename`, `keepBoth`, `skip`, `quarantine`, `recycle` (alias `deleteSource`) |
| `renameDuplicates` | Add `_1`, `_2` suffixes for name collisions (default `true`) |
| `minFileAgeMinutes` | Skip files modified more recently than N minutes (default `5`) |
| `watchDebounceMs` | Watch-mode debounce window (default `2000`) |
| `watchStabilityCheckMs` | Re-check file size/mtime before a watch-mode move |
| `skipSystemFiles` | Skip `Thumbs.db`, `desktop.ini`, `$Recycle.Bin`, etc. |
| `skipHiddenFiles` | Skip dot-prefixed and `$`-prefixed entries |
| `skipSymlinks` | Do not follow or move symlinks/junctions |
| `ignorePatterns` | Glob patterns to ignore, e.g. `["*.tmp", "node_modules", ".git"]` |
| `quarantineFolder` | Folder used for quarantined duplicates (default `.organizer-quarantine`) |
| `concurrency` | Parallel move workers, `1`–`8` (default `4`) |
| `logToFile` | Write logs to `logDir` |
| `writeRunSummary` | Write one JSON summary per run |
| `notifications.webhookUrl` | Optional HTTP POST webhook for run summaries |
| `notifications.notifyOnErrorsOnly` | Only call the webhook when a run has errors |

## Scheduling

The recommended default is four runs per month: **the 7th, 15th, 22nd and 30th at 09:00**.

```json
"schedulePreset": "monthly",
"scheduleDays": [7, 15, 22, 30],
"scheduleAt": "09:00"
```

February has no 30th, so that month has only the 7th, 15th and 22nd. Use `7,14,21,28` if you need exactly four runs in every month.

### Built-in scheduler

```bash
npm run schedule
```

`--schedule` keeps a Node.js process running. It runs once on first startup, catches up a missed run, then waits for the schedule. Keep the terminal open and the PC on, or use the OS scheduler below for persistent automation.

On a structured schedule, the scheduler ticks once a day at `scheduleAt` and only organizes when the day matches the preset. `--status` prints the next run.

### Windows Task Scheduler

The included `setup-weekly-task.ps1` (legacy filename) now creates a **monthly** task using `config.json` values by default:

```powershell
# Uses scheduleDays and scheduleAt from config.json
.\setup-weekly-task.ps1

# Or override
.\setup-weekly-task.ps1 -DaysOfMonth 7,15,22,30 -Time 09:00

# Remove the task
.\setup-weekly-task.ps1 -Remove
```

Or through npm:

```bash
npm run task:setup
npm run task:remove
```

The task runs under your current Windows account. It does not store a password, so the user must be logged on when the task fires.

### macOS/Linux cron

```bash
chmod +x setup-scheduled-task.sh
./setup-scheduled-task.sh install 7,15,22,30 09:00
./setup-scheduled-task.sh remove
```

## Date-Stamped Folders

With `useDateFolders` enabled:

```
Downloads/
├── 2026-12-07/
│   ├── Images/
│   ├── Documents/
│   └── Others/
├── 2026-12-15/
├── 2026-12-22/
└── 2026-12-30/
```

The organizer skips its own category and date folders on later runs, so batches never get re-organized into each other. Set `"useDateFolders": false` for the flat `Downloads/Images`, `Downloads/Documents` layout.

## Duplicate Handling

Duplicates are detected by comparing same-name files in the destination folder using **size + SHA-256 content hash**. The inode number is not used because it is unreliable on Windows.

| Action | Behaviour |
|---|---|
| `rename` (default) | Move the new copy with a `_1`, `_2` suffix |
| `keepBoth` | Same as `rename` — both files are kept |
| `skip` | Leave the duplicate in Downloads |
| `quarantine` | Move the new copy to `.organizer-quarantine` |
| `recycle` / `deleteSource` | Move the new copy to the Recycle Bin (falls back to quarantine) |

## Safety and Reliability

- **Config validation** rejects missing/non-directory paths, drive roots, invalid schedules, bad categories and unsafe destination paths.
- **Unique destinations** are generated for files and folders, so existing folders are never overwritten.
- **Cross-drive moves** fall back to copy + verify + delete when `rename` fails with `EXDEV`.
- **In-progress downloads** are skipped using `minFileAgeMinutes`; watch mode additionally checks file stability.
- **Overlapping runs** are prevented by a lock file; watch mode debounces events and processes only changed entries.
- **Symlinks/junctions** are skipped by default.
- **Ignore rules** protect project folders, temp files and synced directories.
- **Dry-run** never moves or deletes anything.
- **Single-instance lock** uses PID checks and removes stale locks automatically.

## Logs, History and Undo

- Daily logs: `logs/organizer-YYYY-MM-DD.log`
- Run summaries: `logs/run-YYYY-MM-DD_HH-mm-ss-<pid>.json`
- Old logs are deleted after `logRetentionDays`
- Move history: `.organizer-history.jsonl`
- Undo the latest run:

```bash
npm run undo
# or a specific run
node main.js --undo <runId>
```

Undo moves files/folders back to their original paths when the destination still exists and the source path is free. Duplicates sent to the Recycle Bin cannot be restored through undo.

Optional webhook notifications POST a summary to `options.notifications.webhookUrl` after each run.

## CLI Reference

| Command | Description |
|---|---|
| `node main.js` | Organize once |
| `node main.js --dry-run` | Preview only |
| `node main.js --watch` | Watch mode |
| `node main.js --schedule` | Built-in scheduler |
| `node main.js --status` | Show config, next run, last result |
| `node main.js --undo [runId]` | Undo last or specific run |
| `--path <dir>` | Override `downloadsPath` |
| `--preset <name>` | Override `schedulePreset` |
| `--days <list>` | Override monthly days |
| `--time <HH:MM>` | Override schedule time |
| `--every <n>` | Every N days |
| `--verbose`, `--quiet`, `--no-color` | Output control |

## Development

```bash
npm test      # Node test runner
npm run lint  # ESLint
npm run format
```

The GitHub Actions workflow runs tests and lint on Node 18, 20 and 22.

## Project Structure

```
download-summerizer/
├── main.js                     # CLI entry point
├── config.json                 # Local configuration (gitignored)
├── config.example.json         # Documented example config
├── src/
│   ├── config.js               # Loading, merging and validation
│   ├── defaults.js             # Default categories and options
│   ├── file-utils.js           # Hash, unique names, safe moves, Recycle Bin
│   ├── history.js              # Move history and undo
│   ├── lock.js                 # Single-instance lock
│   ├── logger.js               # Console/file logging and summaries
│   ├── notify.js               # Optional webhook notifications
│   ├── organizer.js            # Scanning, categorizing, watch mode
│   ├── schedule-utils.js       # Schedule presets and next-run calculations
│   ├── scheduler.js            # Scheduler, jitter and catch-up
│   └── state.js                # Last-run state persistence
├── test/                       # Automated tests
├── setup-weekly-task.ps1       # Windows monthly task helper
├── setup-scheduled-task.sh     # macOS/Linux cron helper
├── .github/workflows/ci.yml    # CI pipeline
└── README.md
```

## Category Mapping

| Category | Extensions |
|---|---|
| Images | `.jpg` `.jpeg` `.png` `.gif` `.svg` `.webp` `.bmp` `.ico` `.tiff` |
| Videos | `.mp4` `.mkv` `.mov` `.avi` `.wmv` `.flv` `.webm` `.m4v` |
| Audio | `.mp3` `.wav` `.aac` `.flac` `.ogg` `.wma` `.m4a` |
| Documents | `.pdf` `.docx` `.doc` `.txt` `.pptx` `.ppt` `.xlsx` `.xls` `.csv` `.odt` `.rtf` |
| Code Files | `.js` `.mjs` `.cjs` `.jsx` `.ts` `.tsx` `.vue` `.svelte` `.html` `.css` `.scss` `.py` `.ipynb` `.java` `.kt` `.c` `.cpp` `.cs` `.go` `.rs` `.php` `.rb` `.swift` `.dart` `.lua` `.sql` `.db` `.sqlite` `.yaml` `.yml` `.json` `.xml` `.toml` `.ini` `.md` `.sh` `.bash` `.zsh` `.ps1` `.bat` `.cmd` and 200+ more |
| Compressed Files | `.zip` `.rar` `.7z` `.tar` `.gz` `.bz2` `.xz` |
| Applications | `.exe` `.msi` `.dmg` `.deb` `.rpm` `.app` |
| Downloaded Stuff For System | Downloaded folders are moved here |
| Others | Anything not matching above |

The complete **Code Files** list currently contains 216 extensions. See `categories."Code Files"` in `config.example.json`; add your own extensions there and in your local `config.json` if needed.

## License

MIT
