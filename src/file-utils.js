'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const fsp = fs.promises;
const execFileAsync = promisify(execFile);
const globCache = new Map();

async function pathExists(targetPath) {
    try {
        await fsp.access(targetPath);
        return true;
    } catch {
        return false;
    }
}

async function uniquePath(directory, baseName, extension = '') {
    let counter = 0;
    let name = `${baseName}${extension}`;
    let fullPath = path.join(directory, name);

    while (await pathExists(fullPath)) {
        counter += 1;
        name = `${baseName}_${counter}${extension}`;
        fullPath = path.join(directory, name);
    }

    return { path: fullPath, name, renamed: counter > 0 };
}

function hashFile(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);

        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function findDuplicate(destinationFolder, baseName, extension, sourcePath) {
    let entries;

    try {
        entries = await fsp.readdir(destinationFolder, { withFileTypes: true });
    } catch {
        return null;
    }

    const candidates = entries.filter((entry) => {
        if (!entry.isFile()) return false;
        const candidateExtension = path.extname(entry.name);
        const candidateBase = path.basename(entry.name, candidateExtension);
        return (
            candidateBase === baseName &&
            candidateExtension.toLowerCase() === extension.toLowerCase()
        );
    });

    if (candidates.length === 0) return null;

    const sourceStat = await fsp.stat(sourcePath);
    if (!sourceStat.isFile()) return null;

    let sourceHash = null;

    for (const candidate of candidates) {
        const candidatePath = path.join(destinationFolder, candidate.name);
        try {
            const candidateStat = await fsp.stat(candidatePath);
            if (!candidateStat.isFile() || candidateStat.size !== sourceStat.size) continue;

            if (!sourceHash) sourceHash = await hashFile(sourcePath);
            const candidateHash = await hashFile(candidatePath);
            if (candidateHash === sourceHash) return candidatePath;
        } catch {
            // A candidate may disappear between readdir and stat; ignore it.
        }
    }

    return null;
}

async function movePath(sourcePath, destinationPath) {
    await fsp.mkdir(path.dirname(destinationPath), { recursive: true });

    try {
        await fsp.rename(sourcePath, destinationPath);
        return { method: 'rename' };
    } catch (err) {
        if (err.code !== 'EXDEV') throw err;
    }

    const stat = await fsp.stat(sourcePath);
    await fsp.cp(sourcePath, destinationPath, {
        recursive: stat.isDirectory(),
        preserveTimestamps: true,
        errorOnExist: true,
        force: false
    });

    if (stat.isFile()) {
        const copiedStat = await fsp.stat(destinationPath);
        if (copiedStat.size !== stat.size) {
            throw new Error(`Copy verification failed for ${path.basename(sourcePath)}.`);
        }
    }

    await fsp.rm(sourcePath, { recursive: stat.isDirectory(), force: false });
    return { method: 'copy' };
}

async function quarantinePath(sourcePath, quarantineFolder) {
    await fsp.mkdir(quarantineFolder, { recursive: true });
    const stat = await fsp.stat(sourcePath);
    const fileName = path.basename(sourcePath);
    const extension = stat.isDirectory() ? '' : path.extname(fileName);
    const baseName = extension ? path.basename(fileName, extension) : fileName;
    const destination = await uniquePath(quarantineFolder, baseName, extension);

    await movePath(sourcePath, destination.path);
    return { method: 'quarantine', path: destination.path };
}

async function recycleWindows(sourcePath) {
    const stat = await fsp.lstat(sourcePath);
    const method = stat.isDirectory() ? 'DeleteDirectory' : 'DeleteFile';
    const safePath = sourcePath.replace(/'/g, "''");
    const script =
        'Add-Type -AssemblyName Microsoft.VisualBasic; ' +
        `[Microsoft.VisualBasic.FileIO.FileSystem]::${method}(` +
        `'${safePath}','OnlyErrorDialogs','SendToRecycleBin')`;

    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        timeout: 20000
    });
}

async function recycleOrQuarantine(sourcePath, quarantineFolder) {
    if (process.platform === 'win32') {
        try {
            await recycleWindows(sourcePath);
            return { method: 'recycle', path: null };
        } catch {
            // Fall back to a quarantine folder if the Recycle Bin is unavailable.
        }
    }

    return quarantinePath(sourcePath, quarantineFolder);
}

function globToRegExp(pattern) {
    if (globCache.has(pattern)) return globCache.get(pattern);

    const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.');
    const flags = process.platform === 'win32' ? 'i' : '';
    const regex = new RegExp(`^${escaped}$`, flags);
    globCache.set(pattern, regex);
    return regex;
}

function isIgnored(name, patterns = []) {
    return patterns.some((pattern) => globToRegExp(pattern).test(name));
}

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function formatDuration(milliseconds) {
    if (milliseconds < 1000) return `${milliseconds}ms`;
    return `${(milliseconds / 1000).toFixed(1)}s`;
}

module.exports = {
    pathExists,
    uniquePath,
    hashFile,
    findDuplicate,
    movePath,
    quarantinePath,
    recycleOrQuarantine,
    isIgnored,
    delay,
    formatDuration
};
