'use strict';
// Client for src/native/dictation.ps1: push-to-talk with Windows online speech recognition.
// start() when the talk key goes down, stop() when it comes up -> final text (~0.5 s later).

const { HelperClient } = require('./helper-client');

const START_GRACE_MS = 400;  // a refusal (privacy off, no mic) arrives within this window
const STOP_TIMEOUT_MS = 2500;
// Windows' recogniser sometimes never answers (40 of 40 presses on the owner's PC). After this
// many timeouts in a row Rey stops waiting on it and uses the local recording straight away.
const MAX_TIMEOUTS = 2;

class OnlineListener {
  constructor({ log = () => {}, onPhrase = () => {} } = {}) {
    this.log = log;
    this.onPhrase = onPhrase;
    this.blocked = null;      // last refusal { reason, message }, cleared on a successful session
    this.startWaiter = null;
    this.stopWaiter = null;
    this.timeouts = 0;        // stops in a row that got no answer
    this.helper = new HelperClient('dictation', {
      script: HelperClient.script('dictation.ps1'),
      timeoutMs: 15000,
      log,
      onEvent: (e) => this.onEvent(e),
    });
  }

  warmUp() { this.helper.start(); }

  /** Re-reads the Windows privacy switch (the user may have just turned it on). Resolves when known. */
  refresh() {
    if (this.refreshPromise) return this.refreshPromise;
    const pending = new Promise((resolve) => {
      const done = () => { clearTimeout(timer); if (this.statusWaiter === done) this.statusWaiter = null; resolve(); };
      const timer = setTimeout(done, 4000);
      this.statusWaiter = done;
      this.helper.send({ cmd: 'status' }).then((sent) => { if (sent === false) done(); }, done);
    });
    this.refreshPromise = pending.finally(() => { this.refreshPromise = null; });
    return this.refreshPromise;
  }

  onEvent(e) {
    if (e.event === 'phrase') { this.onPhrase(String(e.text || '')); return; }
    if (e.event === 'ready' || e.event === 'status') {
      if (e.privacy === false) this.blocked = { reason: 'privacy', message: 'Online speech recognition is turned off in Windows privacy settings.' };
      else if (e.privacy === true && this.blocked?.reason === 'privacy') this.blocked = null;
      if (e.event === 'status' && this.statusWaiter) this.statusWaiter();
      return;
    }
    if (e.event === 'error') {
      this.blocked = { reason: String(e.reason), message: String(e.message || '') };
      this.log(`online dictation refused: ${e.reason}`);
      const result = { ok: false, reason: this.blocked.reason, message: this.blocked.message };
      this.settle('startWaiter', result);
      this.settle('stopWaiter', result);
      return;
    }
    if (e.event === 'final') {
      if (!this.stopWaiter) return; // a late answer to a press that already timed out
      this.blocked = null;
      this.timeouts = 0;
      this.settle('stopWaiter', { ok: true, text: String(e.text || '') });
    }
  }

  settle(name, result) {
    const w = this[name];
    this[name] = null;
    if (w) { clearTimeout(w.timer); w.resolve(result); }
  }

  /** Begins listening. Resolves {ok:false, reason} if Windows refuses (e.g. privacy setting off). */
  start() {
    return new Promise((resolve) => {
      this.settle('startWaiter', { ok: false, reason: 'restarted' });
      const waiter = { resolve, timer: null };
      this.startWaiter = waiter;
      const failed = () => { if (this.startWaiter === waiter) this.settle('startWaiter', { ok: false, reason: 'helper-unavailable' }); };
      this.helper.send({ cmd: 'start' }).then((sent) => {
        if (this.startWaiter !== waiter) return;
        if (sent === false) { failed(); return; }
        waiter.timer = setTimeout(() => { if (this.startWaiter === waiter) this.settle('startWaiter', { ok: true }); }, START_GRACE_MS);
      }, failed);
    });
  }

  /** Stops and resolves with the final transcript {ok:true, text}. */
  stop() {
    return new Promise((resolve) => {
      this.settle('stopWaiter', { ok: false, reason: 'restarted' });
      this.stopWaiter = { resolve, timer: setTimeout(() => this.timedOut(), STOP_TIMEOUT_MS) };
      const waiter = this.stopWaiter;
      const failed = () => { if (this.stopWaiter === waiter) this.settle('stopWaiter', { ok: false, reason: 'helper-unavailable' }); };
      this.helper.send({ cmd: 'stop' }).then((sent) => { if (sent === false) failed(); }, failed);
    });
  }

  /** No answer: reset the recogniser (it would ignore the next start) and maybe stop using it. */
  timedOut() {
    this.settle('stopWaiter', { ok: false, reason: 'timeout' });
    this.helper.send({ cmd: 'cancel' });
    this.timeouts += 1;
    if (this.timeouts >= MAX_TIMEOUTS && !this.blocked) {
      this.blocked = { reason: 'no-result', message: 'Windows online speech recognition is not answering; using local recognition.' };
      this.log(`online dictation gave no result ${this.timeouts} times in a row; using local recognition from now on`);
    }
  }

  cancel() {
    this.settle('startWaiter', { ok: false, reason: 'cancelled' });
    this.settle('stopWaiter', { ok: false, reason: 'cancelled' });
    this.helper.send({ cmd: 'cancel' });
  }

  dispose() { this.settle('startWaiter', { ok: false, reason: 'cancelled' }); this.settle('stopWaiter', { ok: false, reason: 'cancelled' }); if (this.statusWaiter) this.statusWaiter(); this.helper.kill(); }
}

module.exports = { OnlineListener };
