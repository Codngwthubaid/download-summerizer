'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const fsp = fs.promises;

function isProcessAlive(pid) {
    if (!pid) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err.code === 'EPERM';
    }
}

async function acquireLock(lockPath) {
    await fsp.mkdir(path.dirname(lockPath), { recursive: true });

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const handle = await fsp.open(lockPath, 'wx');
            await handle.writeFile(
                JSON.stringify(
                    {
                        pid: process.pid,
                        hostname: os.hostname(),
                        startedAt: new Date().toISOString()
                    },
                    null,
                    2
                ),
                'utf8'
            );
            await handle.close();

            let released = false;
            const release = async () => {
                if (released) return;
                released = true;
                try {
                    await fsp.unlink(lockPath);
                } catch {
                    // Already gone.
                }
            };

            return {
                path: lockPath,
                release,
                releaseSync: () => {
                    if (released) return;
                    released = true;
                    try {
                        fs.unlinkSync(lockPath);
                    } catch {
                        // Already gone.
                    }
                }
            };
        } catch (err) {
            if (err.code !== 'EEXIST') throw err;

            let info = {};
            try {
                info = JSON.parse(await fsp.readFile(lockPath, 'utf8'));
            } catch {
                // Treat an unreadable lock as stale.
            }

            if (info.pid && isProcessAlive(info.pid)) {
                throw new Error(
                    `Another organizer instance is already running ` +
                        `(PID ${info.pid}, started ${info.startedAt || 'unknown'}).`
                );
            }

            try {
                await fsp.unlink(lockPath);
            } catch (unlinkErr) {
                if (unlinkErr.code !== 'ENOENT') {
                    throw new Error(
                        `A stale lock file exists but could not be removed: ${lockPath}`
                    );
                }
            }
        }
    }

    throw new Error(`Could not acquire the lock file: ${lockPath}`);
}

module.exports = { acquireLock, isProcessAlive };
