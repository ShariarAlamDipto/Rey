'use strict';
// Saves one JSON file off the main thread's critical path. The slow part (writing the bytes)
// is asynchronous; the rename into place is synchronous, so a synchronous commit (switching
// sessions, clearing history) can cancel older writes and never be overwritten by one.
// Only the newest snapshot matters: snapshots queued while a write runs are coalesced.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');

/** Writes text to file atomically (temp file + rename), synchronously. */
function writeTextAtomicSync(file, text) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { try { fs.rmSync(tmp, { force: true }); } catch { /* preserve original write error */ } }
}

class JsonFileWriter {
  constructor(file, { onSaved = () => {}, onError = () => {} } = {}) {
    this.file = file;
    this.onSaved = onSaved;
    this.onError = onError;
    this.pending = null;   // newest text not yet started
    this.inFlight = null;  // text being written now
    this.generation = 0;   // bumped by cancel(): older writes are discarded, not renamed
    this.running = null;   // promise of the write loop
  }

  /** Queues text to be saved; returns at once. */
  write(text) {
    this.pending = text;
    if (!this.running) this.running = this.run().finally(() => { this.running = null; });
  }

  async run() {
    while (this.pending !== null) {
      const text = this.pending; const generation = this.generation;
      this.pending = null; this.inFlight = text;
      const tmp = `${this.file}.${crypto.randomUUID()}.tmp`;
      try {
        await fsp.writeFile(tmp, text, { flag: 'wx' });
        if (generation === this.generation) { fs.renameSync(tmp, this.file); this.onSaved(); }
      } catch (error) {
        if (generation === this.generation) this.onError(error);
      } finally {
        if (this.inFlight === text) this.inFlight = null;
        try { await fsp.rm(tmp, { force: true }); } catch { /* the original error is what matters */ }
      }
    }
  }

  /** A synchronous commit replaced (or removed) the file: drop queued and in-flight writes. */
  cancel() {
    this.generation += 1;
    this.pending = null;
    this.inFlight = null;
  }

  /** At quit: write the newest unsaved snapshot synchronously. */
  flushSync() {
    const text = this.pending ?? this.inFlight;
    if (text === null) return;
    this.cancel();
    try { writeTextAtomicSync(this.file, text); this.onSaved(); } catch (error) { this.onError(error); }
  }

  /** Resolves when nothing is being written (for tests and orderly shutdown). */
  async idle() {
    while (this.running) await this.running;
  }
}

module.exports = { JsonFileWriter, writeTextAtomicSync };
