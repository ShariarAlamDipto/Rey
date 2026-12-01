'use strict';
// Size-bounded metadata log. Never pass screenshots, audio, transcripts or tokens here.

const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 1024 * 1024;

function createLogger(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'main.log');
  return function log(message) {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, `${new Date().toISOString()} ${String(message).slice(0, 2000)}\n`);
    } catch { /* logging must never crash the app */ }
  };
}

module.exports = { createLogger };
