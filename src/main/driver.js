'use strict';
// Owner-enabled supervised driver. Native takeover and target-bound authority are not
// independently certified; the fixed policy can disable dispatch at its final boundary.
// Safety:
//   * requires an explicit session PC access grant
//   * a separate watcher stops everything if the user moves the mouse or presses Esc
//   * access is checked again at dispatch; the global stop revokes it
//   * hard limits: 25 actions, 8 minutes; one action per fresh screenshot

const { screen, nativeImage } = require('electron');
const { HelperClient } = require('./helper-client');
const { captureDisplay } = require('./capture');
const { askNextAction } = require('./providers');
const { POLICY, DRIVE_BLOCK_REASON } = require('./safety-policy');
const { isSensitiveApp } = require('./app-launcher');
const { talkImageSize } = require('./talk-prompt');
const { usageText } = require('./providers/usage');
const { isUsageLimit } = require('./providers/limits');
const { createTaskContext, taskBlocker, recordTaskStep, recordTaskEvidence, completionProblem, taskActionProblem } = require('./task-context');
const { outcomeText, isRepeating, regionDiff, targetChanged, MAX_SAME_ACTION } = require('./drive-guards');

const MAX_STEPS = 25;
const MAX_MS = 8 * 60 * 1000;
const SETTLE_MS = 900;
const OPEN_SETTLE_MS = 2500;
const TAKEOVER_PX = 18;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Driver {
  /**
   * @param {{ desktop:object, log:(m:string)=>void, launcher?:{find:Function, launch:Function}, openExternal?:(url:string)=>Promise<void> }} deps
   */
  constructor({ desktop, log, launcher = null, openExternal = null, pcAccess = null, onTakeover = null,
    capture = captureDisplay, propose = askNextAction, settle = wait }) {
    this.desktop = desktop;
    this.log = log;
    this.launcher = launcher;
    this.openExternal = openExternal;
    this.pcAccess = pcAccess;
    this.onTakeover = onTakeover;
    this.capture = capture;
    this.propose = propose;
    this.settle = settle;
    this.watcher = new HelperClient('watch', { timeoutMs: 3000, log });
    this.running = false;
  }

  /** Normalised point on the captured display -> physical screen pixels for SendInput. */
  static toPhysical(display, nx, ny) {
    const b = display.bounds;
    const p = screen.dipToScreenPoint({ x: b.x + nx * b.width, y: b.y + ny * b.height });
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }

  /** True when the area around the action's target differs between two captures. */
  static changedAround(before, after, action) {
    const a = nativeImage.createFromBuffer(before.jpeg); const b = nativeImage.createFromBuffer(after.jpeg);
    const size = a.getSize();
    if (size.width !== b.getSize().width || size.height !== b.getSize().height) return true;
    const diff = regionDiff(a.toBitmap(), b.toBitmap(), size.width, size.height, action.x * size.width, action.y * size.height, 48);
    return targetChanged(diff);
  }

  startWatch(abort) {
    const session = Symbol('watch');
    this.watchSession = session;
    this.expected = null;
    this.watchPaused = false;
    this.watchGen = 0;
    this.graceUntil = Date.now() + 1500; // let the hand settle after tapping Allow
    const tick = async () => {
      if (!this.running || this.watchSession !== session) return;
      if (!this.watchPaused) {
        const gen = this.watchGen;
        const c = await this.watcher.request('cursor', {}, 2000);
        // Ignore readings taken across one of our own actions (gen changed) or while paused.
        if (c.ok && this.running && this.watchSession === session && !this.watchPaused && gen === this.watchGen) {
          if (c.escape) abort('You pressed Esc, so I stopped.');
          else if (!this.expected || Date.now() < this.graceUntil) this.expected = { x: c.x, y: c.y };
          else if (Math.hypot(c.x - this.expected.x, c.y - this.expected.y) > TAKEOVER_PX) abort('You moved the mouse, so I stopped. It\'s all yours.');
        }
      }
      if (this.running && this.watchSession === session) this.watchTimer = setTimeout(tick, 200);
    };
    tick();
  }

  async execute(step, display, signal) {
    // Fail closed at the last JS dispatch boundary, including direct/internal callers.
    if (!POLICY.desktopDriving) return DRIVE_BLOCK_REASON;
    if (!this.pcAccess?.allowed) return 'PC access is off';
    const accessRevision = this.pcAccess.revision;
    if (signal?.aborted) return 'stopped';
    const a = step.action;
    if (a.kind === 'click' || a.kind === 'double_click' || a.kind === 'right_click') {
      const p = Driver.toPhysical(display, a.x, a.y);
      this.moveTo = p;
      const res = await this.desktop.request('click', { ...p, button: a.kind === 'right_click' ? 'right' : 'left', count: a.kind === 'double_click' ? 2 : 1 });
      return outcomeText(res, 'click failed');
    }
    if (a.kind === 'drag') {
      const p1 = Driver.toPhysical(display, a.x, a.y);
      const p2 = Driver.toPhysical(display, a.x2, a.y2);
      this.moveTo = p2;
      const res = await this.desktop.request('drag', { x: p1.x, y: p1.y, x2: p2.x, y2: p2.y });
      return outcomeText(res, 'drag failed');
    }
    if (a.kind === 'scroll') {
      const p = Driver.toPhysical(display, a.x, a.y);
      this.moveTo = p;
      const res = await this.desktop.request('scroll', { ...p, notches: a.notches });
      return outcomeText(res, 'scroll failed');
    }
    if (a.kind === 'type') {
      const res = await this.desktop.request('type', { text: a.text }, 60000);
      if (res.interrupted) return 'stopped by Esc';
      return outcomeText(res, 'typing failed');
    }
    if (a.kind === 'key') {
      const res = await this.desktop.request('keys', { vks: a.vks });
      return outcomeText(res, 'key press failed');
    }
    if (a.kind === 'open_url') {
      if (!this.openExternal) return 'opening websites is not available';
      try { await this.openExternal(a.url); return `ok: opened ${a.host} in the browser`; } catch (e) { return `could not open the website: ${e.message}`; }
    }
    if (a.kind === 'open_app') {
      if (!this.launcher) return 'starting apps is not available';
      const hit = await this.launcher.find(a.app);
      if (signal?.aborted) return 'stopped';
      if (!this.pcAccess.allowed || accessRevision !== this.pcAccess.revision) return 'PC access is off';
      if (!hit) return `no app called "${a.app}" in the Start menu`;
      if (isSensitiveApp(hit.app.name) && !a.risky) return `${hit.app.name} is a system tool; ask the user to open it`;
      const res = await this.launcher.launch(hit.app);
      return res.ok ? `ok: started ${res.name}` : res.error;
    }
    if (a.kind === 'wait') { await wait(1500); return 'waited'; }
    return 'no action';
  }

  /**
   * @param {{ goal:string, display:Electron.Display, provider:string, settings:object, cwd:string,
   *   ui:{ say:(t:string)=>void, progress:(p:object)=>void, mark:(item:object)=>void, approve:(step:object)=>Promise<boolean> } }} job
   * @returns {Promise<{status:'done'|'stopped'|'need_user'|'failed'|'limit', message:string}>}
   */
  async run({ goal, display, provider, settings, cwd, ui, taskContext = null }) {
    if (!POLICY.desktopDriving) return { status: 'need_user', message: DRIVE_BLOCK_REASON };
    if (!this.pcAccess?.allowed) return { status: 'need_user', message: 'PC access is off.' };
    if (this.running) return { status: 'failed', message: 'I am already doing something.' };
    const task = taskContext || createTaskContext({ request: goal, goal });
    const blocker = taskBlocker(task);
    if (blocker) return { status: 'need_user', message: blocker };
    if (task.steps.length >= 64) return { status: 'limit', message: 'This task reached its 64-action session limit. Its progress is retained; please review the remaining work.' };
    // Re-observe insertions after a pause: the user may have edited the destination.
    task.evidence = {};
    task.verificationRequested = false;
    this.running = true;
    const controller = new AbortController();
    let stopMessage = 'Stopped.';
    this.abort = (msg) => { if (!controller.signal.aborted) { stopMessage = msg || stopMessage; controller.abort(); } };
    this.startWatch((message) => { this.stop(message); this.onTakeover?.(); });
    const started = Date.now();
    const steps = task.steps;
    let failures = 0;
    let corrections = 0;
    try {
      for (let n = 1; n <= MAX_STEPS; n++) {
        if (controller.signal.aborted) return { status: 'stopped', message: stopMessage };
        if (Date.now() - started > MAX_MS) return { status: 'limit', message: 'That is taking too long, so I paused. Tell me if you want me to keep going.' };
        ui.progress({ step: n, max: MAX_STEPS, phase: 'looking' });
        // A computer-use resolution: the model clicks more precisely and each step costs fewer tokens.
        const shot = await this.capture(display, null, { exactSize: talkImageSize(display.size) });
        if (controller.signal.aborted) return { status: 'stopped', message: stopMessage };
        if (!shot.ok) return { status: 'failed', message: shot.error };
        const res = await this.propose({ provider, goal: task.originalRequest, taskContext: task, steps, stepNumber: n, maxSteps: MAX_STEPS, jpeg: shot.jpeg, imageSize: shot.size, settings, cwd, signal: controller.signal });
        if (controller.signal.aborted) return { status: 'stopped', message: stopMessage };
        if (!res.ok) {
          failures += 1;
          this.log(`drive step ${n} invalid: ${res.error}`);
          // An allowance that ran out won't come back on the next step: stop now.
          if (failures >= 2 || isUsageLimit(res.error)) return { status: 'failed', message: res.error };
          continue;
        }
        const { step } = res;
        if (step.observation) task.lastObservation = step.observation;
        recordTaskEvidence(task, step, n);
        if (step.status === 'done') {
          const problem = completionProblem(task, step);
          if (!problem) return { status: 'done', message: step.speech || 'All done.' };
          if (task.verificationRequested) return { status: 'need_user', message: `${problem} I have kept the task progress and cannot report it complete.` };
          task.verificationRequested = true;
          ui.say('I still need to check that both papers are inserted as printouts.');
          continue;
        }
        if (step.status === 'need_user') return { status: 'need_user', message: step.speech || 'I need your help to continue.' };
        const drift = taskActionProblem(task, step.action);
        if (drift) {
          corrections++;
          task.lastObservation = `HOST CORRECTION: ${drift} The proposed action was not executed.`;
          this.log(`drive step ${n}: rejected task drift: ${drift}`);
          if (corrections >= 2) return { status: 'need_user', message: `I stopped an off-target search. ${drift} Task progress is retained.` };
          continue;
        }
        if (isRepeating(steps, step.action)) {
          return { status: 'need_user', message: `I've tried to ${step.action.kind.replace('_', ' ')} ${step.action.target || 'that'} ${MAX_SAME_ACTION} times and nothing seems to change, so I stopped. Could you take a look?` };
        }
        if (step.speech) ui.say(step.speech);
        if (step.action.x !== undefined) ui.mark({ kind: 'target', cx: step.action.x * display.bounds.width, cy: step.action.y * display.bounds.height, w: 0, h: 0, label: step.action.target || '' });
        ui.progress({ step: n, max: MAX_STEPS, phase: 'acting', action: step.action.kind, target: step.action.target });
        this.watchPaused = true;
        this.watchGen += 1;
        this.moveTo = null;
        let result;
        try {
          result = await this.execute(step, display, controller.signal);
        } finally {
          if (this.moveTo) this.expected = this.moveTo;
          this.watchGen += 1;
          this.watchPaused = false;
        }
        if (controller.signal.aborted) return { status: 'stopped', message: stopMessage };
        const journalFull = recordTaskStep(task, step, result);
        this.log(`drive step ${n}: ${step.action.kind} -> ${result} ${usageText(step.meta)}`);
        if (result === 'stopped by Esc') { this.onTakeover?.(); return { status: 'stopped', message: 'You pressed Esc, so I stopped.' }; }
        // It may or may not have happened: never repeat it automatically (it could be a submit).
        if (result === 'unknown outcome') return { status: 'need_user', message: `I'm not sure the last ${step.action.kind.replace('_', ' ')} went through, so I stopped instead of repeating it. Please check the screen.` };
        if (journalFull) return { status: 'limit', message: 'I reached the task session action limit. Progress is retained for review.' };
        // Opening is not finishing: the next screenshot shows whether the goal is really reached.
        await this.settle(step.action.kind === 'wait' ? 0 : step.action.kind.startsWith('open_') ? OPEN_SETTLE_MS : SETTLE_MS);
      }
      return { status: 'limit', message: `I took ${MAX_STEPS} steps without finishing, so I stopped to check with you.` };
    } finally {
      this.running = false;
      this.watchSession = null;
      clearTimeout(this.watchTimer);
      this.abort = null;
    }
  }

  stop(message) {
    if (this.abort) this.abort(message || 'Stopped.');
    if (this.running) this.desktop.kill?.();
  }

  dispose() {
    this.stop();
    this.watcher.kill();
  }
}

module.exports = { Driver, MAX_STEPS };
