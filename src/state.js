'use strict';

const fs = require('fs');
const path = require('path');

const fsp = fs.promises;

async function loadState(filePath) {
    try {
        return JSON.parse(await fsp.readFile(filePath, 'utf8'));
    } catch (err) {
        if (err.code === 'ENOENT') return {};
        return {};
    }
}

async function saveState(filePath, state) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, JSON.stringify(state, null, 2), 'utf8');
}

module.exports = { loadState, saveState };
