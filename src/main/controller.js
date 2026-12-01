'use strict';
// Rey's session controller: the single owner of state.
//   idle -> listening (key/button held) -> transcribing -> thinking -> speaking -> idle
//                                                    -> (task) countdown -> driving -> idle
//   idle -> dictating -> transcribing -> idle
// The mic and screen capture run only while the user holds the talk key/button. Stop always wins.

const { clipboard } = require('electron');
const crypto = require('node:crypto');
const { displayUnderCursor, captureDisplay } = require('./capture');
const { annotationToOverlay, normaliseDragRect } = require('./geometry');
const { askProvider, askFigureProvider, summarizeConversation } = require('./providers');
const { isNewSessionCommand, isCompactCommand, EARLY_COMPACTION_MARGIN } = require('./conversation');
const { summarizeFigure } = require('./figure-schema');
const { checkSummary } = require('./figure-check');
const { wantsFigure, figureBeats, figureDetails } = require('./figure-request');
const { prepareDictationText } = require('./dictation-text');
const { cleanTranscript } = require('./transcript');
const { summarizeVisual } = require('./visual-schema');
const { isScreenDrawable, toScreenOutlines } = require('./screen-shapes');
const { compileShapeRequest } = require('./shape-request');
const { compileRecipeRequest } = require('./recipe-request');
const { parseOpenCommand, resolveOpenCommand } = require('./open-command');
const { usageText } = require('./providers/usage');
const { POLICY, DRIVE_BLOCK_REASON } = require('./safety-policy');
const { PcAccess } = require('./pc-access');
const { createTaskContext, isResumeTask } = require('./task-context');
const { streamClaude } = require('./providers/claude-stream');
const { warmPool } = require('./providers/claude-warm');
const { TALK_SYSTEM_PROMPT, parseTalkReply, takeSentences, talkImageSize, buildTalkPrompt, talkModelFor } = require('./talk-prompt');
const { wantsSearch } = require('./web-search');
const { writingToOverlay, readableMaths, asksToWrite, isWriting, withoutWriting } = require('./handwriting');
const { busyGrid } = require('./writing-space');
const { wantsMath, wantsPdf, refersToPrevious } = require('./math/math-request');
const { runMathAsk, writeLastSolution, canWriteLastSolution } = require('./math/math-flow');
const { runPdfAsk, savePdf } = require('./tools/pdf-flow');
const { documentFromSolution } = require('./tools/document-schema');
const { wantsGraphDrawing } = require('./graph/graph-prompt');
const { runGraphAsk } = require('./graph/graph-flow');

const MAX_WAV_BYTES = 16000 * 2 * 120 + 44;
const STALE_CAPTURE_MS = 2 * 60 * 1000;
const ARM_TIMEOUT_MS = 2000; // an armed mic with no confirmation or release by then is closed
const ANNOTATION_LINGER_MS = 12000;
const SHAPE_LINGER_MS = 45000; // shapes Rey drew on request stay up longer than pointers
const WRITING_LINGER_MS = 5 * 60 * 1000; // handwritten working stays until the student has copied it
const TASK_COUNTDOWN_MS = 2500;
// A follow-up that talks about the screen but brought no screenshot (🎤 is voice-only) is
// answered with the user's last screenshot if it is this recent; the model is told its age.
const SCREEN_REUSE_MS = 10 * 60 * 1000;
// Right after Rey wrote something, a short follow-up or a correction is about that writing.
const WRITING_FOLLOW_UP_MS = 3 * 60 * 1000;
const CORRECTION = /\b(?:actually|instead|rather|no,|not (?:that|the steps|an example|this)|i meant|i mean|i said|i asked|wrong|again|correct (?:it|that)|change (?:it|that))\b/i;
const ASKS_FOR_VISUAL = /\b(?:draw|sketch|diagram|model|3d|rotatable|visuali[sz](?:e|ation)|geometry|graph|plot|animate)\b/i;
const REFERS_TO_SCREEN = /\b(?:screen|on here|here|this|that|these|those|written|shown|showing|the (?:diagram|question|code|example|page|picture|image|table|description|solution|answer))\b/i;
const APPROVAL_TIMEOUT_MS = 2 * 60 * 1000; // an unanswered Allow pop-up counts as "no"
const MAX_VISUAL_VERSIONS = 20;
const PARTIAL_CARD_MS = 80; // how often a streaming answer refreshes the text in the card

/** Folds beats that have marks but nothing to say into the previous spoken beat. */
function mergeSilentBeats(beats) {
  const out = [];
  for (const b of beats) {
    if (!b.say && out.length) {
      const prev = out[out.length - 1];
      out[out.length - 1] = { ...prev, marks: [...prev.marks, ...b.marks], focus: [...prev.focus, ...b.focus] };
    } else {
      out.push({ ...b, marks: [...b.marks], focus: [...b.focus] });
    }
  }
  return out;
}

/**
 * Whether a drawing request is about what is on screen ("circle that error") rather than a
 * free-standing picture ("draw me a desk lamp"). Only then is the screenshot sent: the
 * validator rightly demands on-screen evidence whenever an image is attached.
 */
function aboutTheScreen(question, session) {
  if (drawsSomethingNew(question)) return false;
  if (session.region) return true;
  return /\b(screen|this|that|these|those|here|there|circle|highlight|underline|mark|point|button|window|page|tab|chart|graph|table|text|code|error|menu|icon|image|picture|shape|label|on my|on the|next to)\b/i.test(question);
}

// "Okay, draw me a triangle", "draw a graph of y = x^2": a new drawing that doesn't point at
// anything on screen, so it needs no screen evidence (demanding it made Rey refuse to draw).
const DRAW_NEW = /\b(?:draw|sketch|make|create|build|plot)\b(?: me| us)? (?:a|an|another|some|the graph of)\b/i;
const POINTS_AT_SOURCE = /\b(?:screen|this|that|these|those|here|there|it|its|it's|selected|highlighted|around|over|onto|on the|on my|next to|from (?:the|my)|button|menu|icon|window|tab)\b/i;
const drawsSomethingNew = (question) => DRAW_NEW.test(question) && !POINTS_AT_SOURCE.test(question);

/** Reading-speed pacing (ms) for a line when speech is off. */
const beatDuration = (say) => Math.min(6000, Math.max(900, say.split(/\s+/).length * 330));

class Controller {
  /**
   * @param {{ store, speech, desktop, driver, workDir:string, log:(m:string)=>void,
   *   ui: { island:(ch:string,p?:object)=>void, card:(view:string,data?:object,opts?:{focus?:boolean})=>void,
   *         hideCard:()=>void, overlay:(ch:string,p?:object)=>void, coverDisplay:(d)=>void,
   *         overlayInteractive:(on:boolean)=>void } }} deps
   */
  constructor(deps) {
    Object.assign(this, deps);
    this.state = 'idle';
    this.session = null;
    this.abort = null;
    this.clearTimer = null;
    this.pendingTask = null;
    this.approval = null;
    this.visuals = [];        // versions of the open visual (last = current), for undo
    this.visualOpen = false;
    this.selectedPart = null; // part the user clicked in the visual card
    this.countdown = null;
    this.talk = null;         // the utterance being recorded (push-to-talk)
    this.armed = null;        // talk key just went down: mic opening, not yet confirmed as talking
    this.generation = 0;
    this.backgroundCompaction = null; // { job, abort, memory } while a summary runs after a reply
    if (this.store && typeof this.store === 'object') this.store.onTurnAdded = () => this.compactInBackground();
  }

  setState(state, extra = {}) {
    this.state = state;
    this.ui.island('island:state', { state, ...extra });
    if (this.ui.buddy) this.ui.buddy('state', state);
  }

  clearOverlay() {
    clearTimeout(this.clearTimer);
    this.ui.overlay('clear');
    this.written = [];
  }

  /**
   * Free and busy parts of the screen the session captured, for placing handwriting where it
   * covers nothing (writing-space.js). Built once per session; null without a screenshot.
   */
  writingGrid(session) {
    if (session.writeGrid !== undefined) return session.writeGrid;
    session.writeGrid = null;
    try {
      const { nativeImage } = require('electron');
      const img = session.image && nativeImage?.createFromBuffer(session.image);
      if (img && !img.isEmpty()) {
        const { width, height } = img.getSize();
        const display = { width: session.display.bounds.width, height: session.display.bounds.height };
        const frame = session.region || { x: 0, y: 0, ...display };
        session.writeGrid = busyGrid({ data: img.toBitmap(), width, height }, frame, display);
      }
    } catch (err) {
      this.log(`handwriting: could not read the screenshot for free space (${err.message})`);
    }
    return session.writeGrid;
  }

  // ---- Sessions ----------------------------------------------------------
  captureTarget() {
    const target = this.displays ? this.displays.resolve() : displayUnderCursor();
    if (!target) throw new Error('The selected screen is disconnected. Choose a connected screen.');
    return target;
  }

  selectDisplay(id) {
    const result = this.displays.select(id);
    if (!result.ok) return result;
    this.stopAll({ quiet: true });
    this.session = null;
    this.lastShot = null;
    this.ui.captureChanged?.();
    return result;
  }

  async newSession(purpose, { region = null, display = null } = {}) {
    const generation = this.generation;
    const here = display ? { display, cursor: null } : this.captureTarget();
    const d = display || here.display;
    const session = { id: crypto.randomUUID(), purpose, display: d, cursor: display ? null : here.cursor, region, image: null, captureError: null, at: Date.now() };
    // Whole screen: a computer-use resolution (precise pointing, fewer image tokens). Regions keep detail.
    const px = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const shot = await captureDisplay(d, region, region ? {} : { exactSize: talkImageSize(px) });
    if (shot.ok) { session.image = shot.jpeg; session.imageSize = shot.size; } else session.captureError = shot.error;
    if (generation !== this.generation) return null;
    this.session = session;
    return session;
  }

  // ---- Push-to-talk ---------------------------------------------------------
  // The mic is on ONLY while the talk key / mic button is held (or between the two presses of
  // the toggle shortcut). Nothing ever starts listening by itself.

  /** Which recogniser to use for this utterance. */
  chooseEngine() {
    const pref = this.store.settings.listenEngine;
    if (pref === 'whisper' || pref === 'basic') return 'local';
    if (this.online && !this.online.blocked) return 'online';
    return 'local';
  }

  /**
   * Starts listening. withScreen: also capture the display under the pointer (in parallel, so
   * no words are lost while the screenshot is taken).
   */
  /**
   * Talk key went down: open only the microphone, at once, so the first word isn't lost while
   * the key proves it's held on its own. Nothing else happens (no stop, no screenshot) until
   * beginTalk confirms; a tap or a shortcut disarms it and the recording is thrown away.
   */
  armTalk() {
    if (this.talk || this.armed || ['driving', 'countdown', 'confirming'].includes(this.state)) return;
    const armed = { id: crypto.randomUUID(), at: Date.now(), timer: null };
    // Safety net: the confirmation or release never came (helper died): the mic must not stay on.
    armed.timer = setTimeout(() => { if (this.armed === armed) this.disarmTalk(); }, ARM_TIMEOUT_MS);
    this.armed = armed;
    this.ui.island('mic:arm', { sessionId: armed.id });
    this.speech?.prewarmEars?.(); // load Whisper while the user speaks
    this.prewarmTalk();
  }

  /** The shape of an ordinary streamed talk call (quick model, no web tools). */
  talkSpec({ writing = false, search = false } = {}) {
    const settings = this.store.settings;
    return { command: settings.claudePath || 'claude', cwd: this.workDir, model: talkModelFor(settings, { writing }), systemPrompt: TALK_SYSTEM_PROMPT, webSearch: search };
  }

  /** While the user is still talking or typing, start the Claude process the answer will most likely use. */
  prewarmTalk() {
    const s = this.store?.settings;
    if (!s || s.provider !== 'claude' || s.fastTalk === false || !this.workDir) return;
    try { (this.claudeWarm || warmPool).prewarm(this.talkSpec()); } catch (error) { this.log?.(`claude prewarm failed: ${error.message}`); }
  }

  disarmTalk() {
    const armed = this.takeArmed();
    if (armed && !this.talk) this.ui.island('mic:cancel');
  }

  takeArmed() {
    const armed = this.armed;
    this.armed = null;
    if (armed) clearTimeout(armed.timer);
    return armed;
  }

  async beginTalk({ withScreen = true, purpose = 'ask' } = {}) {
    const armed = this.takeArmed();
    this.speech?.prewarmEars?.();
    this.prewarmTalk();
    const drop = () => { if (armed && !this.talk) this.ui.island('mic:cancel'); };
    if (this.talk) { drop(); return; }
    if (this.state === 'driving') { drop(); this.revokePcAccess(); return; }
    if (this.state === 'countdown') { drop(); this.cancelCountdown(); return; }
    this.stopAll({ quiet: true });
    // An armed press keeps its recording (and so its first word): the island adopts it by id.
    const id = armed ? armed.id : crypto.randomUUID();
    const engine = this.chooseEngine();
    let resolveLocal;
    const talk = { id, purpose, engine, withScreen, startedAt: armed ? armed.at : Date.now(), local: new Promise((r) => { resolveLocal = r; }), resolveLocal };
    this.talk = talk;
    // Local recording always runs: it is the recogniser for 'local' and the safety net for 'online'.
    this.ui.island('mic:start', { sessionId: id, autoSend: false, maxSilentMs: 10 * 60 * 1000 });
    if (engine === 'online') this.online.start().then((r) => { if (!r.ok && this.talk === talk) talk.engine = 'local'; });
    this.setState(purpose === 'dictate' ? 'dictating' : 'listening', { engine, withScreen, region: Boolean(withScreen && this.freshRegion()) });

    if (purpose === 'dictate') {
      talk.sessionPromise = this.desktop.request('foreground', {}, 5000).then((fg) => ({ id, purpose: 'dictate', target: fg.ok ? fg.window : null, at: Date.now() }));
      return;
    }
    const region = withScreen ? this.freshRegion() : null;
    talk.sessionPromise = region ? this.captureRegionSession(id, region)
      : withScreen ? this.captureSession(id)
        : Promise.resolve({ id, purpose: 'ask', display: this.captureTarget().display, cursor: null, region: null, image: null, at: Date.now() });
  }

  /** A region the user just selected is reused for the next question. */
  freshRegion() {
    const s = this.session;
    return s && s.region && s.purpose === 'ask' && Date.now() - s.at < STALE_CAPTURE_MS ? s : null;
  }

  async captureSession(id) {
    const here = this.captureTarget();
    const px = { width: Math.round(here.display.size.width * here.display.scaleFactor), height: Math.round(here.display.size.height * here.display.scaleFactor) };
    const shot = await captureDisplay(here.display, null, { exactSize: talkImageSize(px) });
    return { id, purpose: 'ask', display: here.display, cursor: here.cursor, region: null,
      image: shot.ok ? shot.jpeg : null, imageSize: shot.ok ? shot.size : null, captureError: shot.ok ? null : shot.error, at: Date.now() };
  }

  async captureRegionSession(id, selected) {
    const shot = await captureDisplay(selected.display, selected.region);
    return { ...selected, id, image: shot.ok ? shot.jpeg : null, imageSize: shot.ok ? shot.size : null, captureError: shot.ok ? null : shot.error, at: Date.now() };
  }

  /** Talk key released: finish recognition, filter junk, then ask (or type, for dictation). */
  async endTalk() {
    const talk = this.talk;
    if (!talk || talk.ending) return;
    talk.ending = true;
    this.setState('transcribing', { engine: talk.engine });
    this.ui.island('mic:stop');
    const released = Date.now();
    const result = await this.recognise(talk);
    if (this.talk !== talk) return; // cancelled meanwhile
    if (result.error) { this.finishTalk('error', { error: result.error }); return; }
    const { text, heard } = result;
    this.log(`listen: ${result.via} text ${Date.now() - released} ms after release (held ${released - talk.startedAt} ms)`);
    const clean = cleanTranscript(text);
    if (!heard || clean.rejected) {
      this.log(`ignored utterance: ${heard ? clean.rejected : 'no speech'} (no AI request made)`);
      this.finishTalk('idle', { notice: 'I didn\'t catch that. Hold the key while you talk.' });
      return;
    }
    const generation = this.generation;
    this.talk = null;
    if (talk.purpose === 'dictate') {
      const session = await talk.sessionPromise;
      if (generation !== this.generation) return;
      await this.insertDictation(session, clean.text); return;
    }
    const session = await talk.sessionPromise;
    if (generation !== this.generation) return;
    this.session = session;
    await this.respond(clean.text, { spoken: true });
  }

  /**
   * Turns the released utterance into text. Windows dictation and the local recording run side
   * by side: Whisper starts on the recording at once instead of waiting for Windows to give up
   * (it never answered on the owner's PC, which cost 2.5 s every press). Windows' text is used
   * when it arrives first; otherwise Whisper's.
   * @returns {Promise<{text:string, heard:boolean, via:string} | {error:string}>}
   */
  async recognise(talk) {
    const local = talk.local.then(async ({ wav }) => {
      if (!wav) return { heard: false, text: '' };
      const t = await this.speech.transcribe(Buffer.from(wav));
      return t.ok ? { heard: true, text: t.text, via: t.engine } : { error: t.error };
    });
    const asLocal = (r) => ({ via: 'whisper', ...r });
    if (talk.engine !== 'online') return asLocal(await local);
    const online = this.online.stop().then((res) => {
      if (res.ok && res.text.trim()) return { heard: true, text: res.text, via: 'windows' };
      if (!res.ok) this.log(`online dictation unavailable (${res.reason})`);
      return null; // nothing from Windows: the local recording decides
    });
    const first = await Promise.race([online.then((r) => ({ from: 'online', r })), local.then((r) => ({ from: 'local', r }))]);
    if (first.from === 'online' && first.r) { this.ui.island('mic:cancel'); return first.r; }
    if (first.from === 'online') return asLocal(await local);
    // Whisper finished first. Keep it unless it heard nothing and Windows still might have.
    if (first.r.error || !first.r.heard || first.r.text.trim()) return asLocal(first.r);
    return (await online) || asLocal(first.r);
  }

  finishTalk(state, extra) {
    this.talk = null;
    this.setState(state, extra);
  }

  /** Talk key used as part of a shortcut, or Stop: drop the utterance without asking anything. */
  cancelTalk() {
    if (!this.talk) return;
    if (this.talk.engine === 'online') this.online.cancel();
    this.ui.island('mic:cancel');
    this.talk.resolveLocal({});
    this.finishTalk('idle');
  }

  /** Toggle shortcut / tray: first press starts, second press finishes. */
  toggleTalk() {
    if (this.talk) this.endTalk(); else this.beginTalk({ withScreen: true });
  }

  /** Back-compat name used by the card and visual "ask about this" buttons. */
  toggleVoice() { this.toggleTalk(); }

  /** Tapping the island never turns the mic on; it interrupts whatever Rey is doing. */
  tapIsland() {
    if (this.state === 'countdown') { this.cancelCountdown(); return; }
    if (this.state === 'driving') { this.revokePcAccess(); return; }
    if (['speaking', 'thinking', 'transcribing', 'error'].includes(this.state) || this.talk) { this.stopAll(); return; }
    const key = { rctrl: 'Right Ctrl', rshift: 'Right Shift', ralt: 'Right Alt', f8: 'F8', f9: 'F9', f10: 'F10', insert: 'Insert', pause: 'Pause' }[this.store.settings.talkKey] || 'the talk key';
    this.setState('idle', { notice: `Hold ${key} to talk about your screen, or hold 🎤` });
  }

  /** Second option: typed question about the current screen. */
  async openComposer({ region = null } = {}) {
    this.stopAll({ quiet: true });
    this.prewarmTalk();
    // The box opens at once; the screenshot is taken alongside it (Rey's windows are excluded
    // from captures) and the "Screen attached" chip appears when it is ready.
    if (!region) this.ui.card('composer', { hasImage: false, region: false }, { focus: true });
    const session = await this.newSession('ask', { region });
    if (!session) return; // stopped or already asked meanwhile; askTyped captures its own screen
    this.setState('idle');
    this.ui.card('composer', { hasImage: Boolean(session.image), region: Boolean(region), captureError: session.captureError, update: !region }, { focus: Boolean(region) });
  }

  startRegionSelect() {
    this.stopAll({ quiet: true });
    const { display } = this.captureTarget();
    this.regionDisplay = display;
    this.regionDragging = false;
    this.ui.coverDisplay(display);
    this.ui.overlayInteractive(true);
    this.ui.overlay('region:start');
    this.setState('idle', { notice: 'Drag over what to capture, or click for the whole screen' });
  }

  moveRegionTo(display) {
    if (!this.regionDisplay || this.regionDragging) return;
    this.regionDisplay = display;
    this.ui.coverDisplay(display);
  }

  setRegionDragging(on) {
    this.regionDragging = Boolean(this.regionDisplay && on);
    this.ui.regionDragging?.(this.regionDragging);
  }

  async onRegionDone(drag) {
    this.setRegionDragging(false);
    this.ui.overlayInteractive(false);
    const display = this.regionDisplay;
    this.regionDisplay = null;
    if (!display || !drag) { this.setState('idle'); return; }
    // A click without dragging captures the whole screen.
    const rect = normaliseDragRect(drag, display.size);
    if (rect) this.ui.overlay('draw', { items: [{ kind: 'selection', cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2, w: rect.width, h: rect.height, label: '' }], ttlMs: 60000 });
    const session = await this.newSession('ask', { region: rect, display });
    if (!session) return;
    // No automatic listening: hold the talk key (or type) to ask about the region.
    this.ui.card('composer', { hasImage: Boolean(session.image), region: Boolean(rect), captureError: session.captureError }, { focus: false });
    this.setState('idle', { notice: `Captured ${rect ? 'that area' : 'the screen'}: type, or hold the talk key to ask` });
  }

  onRegionCancel() {
    this.setRegionDragging(false);
    this.regionDisplay = null;
    this.ui.overlay('region:stop');
    this.ui.overlayInteractive(false);
    this.setState('idle');
  }

  /** Dictation shortcut: first press starts, second press types the text into your app. */
  toggleDictation() {
    if (this.talk) { if (this.talk.purpose === 'dictate') this.endTalk(); return; }
    if (!['idle', 'speaking', 'error'].includes(this.state)) return;
    this.beginTalk({ purpose: 'dictate', withScreen: false });
  }

  // ---- Audio from the island's local recorder ------------------------------------
  onAudio({ sessionId, wav }) {
    const talk = this.talk;
    if (!talk || talk.id !== sessionId) return;
    const ok = wav instanceof Uint8Array && wav.byteLength >= 1000 && wav.byteLength <= MAX_WAV_BYTES;
    talk.resolveLocal(ok ? { wav } : {});
  }

  onNoSpeech({ sessionId }) {
    const talk = this.talk;
    if (talk && talk.id === sessionId) talk.resolveLocal({});
  }

  onAudioError(message) {
    if (!this.talk) return; // A late recorder error cannot replace a newer typed reply/session.
    if (this.talk) {
      this.talk.resolveLocal({});
      if (this.talk.engine === 'online') return; // Windows has its own mic; the backup just failed
    }
    this.finishTalk('error', { error: `Microphone problem: ${String(message).slice(0, 160)}. You can still type (keyboard icon).` });
  }

  async insertDictation(session, rawText) {
    const target = session.target;
    const text = prepareDictationText(rawText, target?.process);
    if (this.store.settings.saveHistory) this.store.addHistory({ kind: 'dictation', question: '', answer: text, app: target?.process || '' });
    const previous = clipboard.readText();
    clipboard.writeText(text);
    const res = target ? await this.desktop.request('paste', { hwnd: target.hwnd }, 8000) : { ok: false, reason: 'no-target' };
    setTimeout(() => { if (clipboard.readText() === text) clipboard.writeText(previous); }, 600);
    if (res.ok) {
      this.setState('idle', { notice: `Typed into ${target.process || 'your app'}` });
    } else {
      this.setState('idle');
      this.ui.card('dictation', { text, reason: res.reason });
    }
  }

  // ---- Asking ------------------------------------------------------------
  async askTyped(question, includeScreen) {
    const q = String(question || '').trim().slice(0, 4000);
    if (!q) return;
    if (isNewSessionCommand(q)) return this.startAnotherSession();
    if (isCompactCommand(q)) return this.compressContext();
    this.stopAll({ quiet: true });
    const generation = this.generation;
    if (this.talk) this.cancelTalk(); // typed instead of spoken
    const s = this.session;
    const usable = s && s.purpose === 'ask' && Date.now() - s.at < STALE_CAPTURE_MS && s.image;
    let next = s;
    if (!includeScreen) {
      next = { id: crypto.randomUUID(), purpose: 'ask', display: this.captureTarget().display, cursor: null, region: null, image: null, at: Date.now() };
    } else if (!usable) {
      next = await this.captureSession(crypto.randomUUID());
    }
    if (generation !== this.generation) return;
    this.session = next;
    await this.respond(q, { spoken: false });
  }

  /** Fast streamed talk (Claude) for normal questions; the structured path for visual edits/Codex. */
  async respond(question, opts) {
    if (isNewSessionCommand(question)) return this.startAnotherSession();
    if (isCompactCommand(question)) return this.compressContext();
    if (isResumeTask(question)) {
      if (!this.activeTask || this.activeTask.status === 'done') {
        this.setState('idle', { notice: 'There is no paused task in this conversation. Tell me the task you want me to do.' });
        return;
      }
      this.pendingTask = { goal: this.activeTask.originalRequest, context: this.activeTask, display: this.session?.display };
      return this.offerTask();
    }
    if (this.store.conversationRestoreError) { this.setState('error', { error: this.store.conversationPersistenceError }); return; }
    if (this.store.conversation?.isFull) {
      this.setState('error', { error: 'This conversation reached its local storage limit. Start another session to continue; the existing transcript is retained.' }); return;
    }
    this.screenContext(question);
    const generation = this.generation;
    if (await this.openDirect(question, opts) || generation !== this.generation) return;
    this.contextQuestion = question;
    const localShape = Boolean(compileShapeRequest(question) || compileRecipeRequest(question));
    const contextEdit = this.visualOpen && /^(?:please\s+)?make\b/i.test(question);
    if ((!localShape || contextEdit) && (!await this.prepareConversation() || generation !== this.generation)) return;
    // Explaining or marking things on the screen goes to the fast path: it draws its marks in
    // screenshot pixels (2 px median error in scripts/position-bench.js vs 139 px for the
    // structured path). The structured path builds diagrams and 3D models.
    const exactLocal = localShape;
    const writing = this.wantsWriting(question);
    // "Make this diagram 3D": rebuild it as an exact, checked figure (and follow-ups about it),
    // unless the user asked for it written on the screen.
    if (!exactLocal && wantsFigure(question, { hasImage: Boolean(this.session?.image), figureOpen: this.visualOpen && this.currentVisual()?.kind === 'figure', writing })) {
      return this.figureAsk(question, opts);
    }
    // Tools and maths: "make a PDF of …" and maths questions get their own checked pipelines.
    // When one of them turns the question down ("not a maths problem", no graph on screen) it is
    // answered like any other question. It used to go to the structured path regardless, which
    // is slower (10-16 s in the owner's log) and points less precisely than the streamed one.
    const fallback = (q, o) => this.answer(q, o, { exactLocal, writing });
    const hasImage = Boolean(this.session?.image);
    // "Draw y = 2x + 1 on the graph": exact drawing on the graph on screen; no graph found -> maths or a normal reply.
    if (!exactLocal && !writing && wantsGraphDrawing(question, { hasImage })) {
      return runGraphAsk(this, question, { ...opts, fallback: (q, o) => (wantsMath(q, { hasImage }) ? runMathAsk(this, q, { ...o, fallback }) : fallback(q, o)) });
    }
    if (wantsPdf(question)) return runPdfAsk(this, question, { ...opts, fallback });
    // "Write those steps on the screen" just after a solution: write that checked solution as is.
    if (writing && !exactLocal && canWriteLastSolution(this) && refersToPrevious(question)) return writeLastSolution(this, question, opts);
    // Maths goes to the checked solver, also when it is to be written on the screen: it is then
    // handwritten line by line, every line checked (math/line-checks.js), wrong ones in red.
    if (!exactLocal && wantsMath(question, { hasImage: Boolean(this.session?.image) })) {
      return runMathAsk(this, question, { ...opts, fallback, write: writing });
    }
    return this.answer(question, opts, { exactLocal, writing });
  }

  /**
   * An ordinary reply: the fast streamed path when it can serve the question, otherwise the
   * structured one (diagrams, 3D models, Codex, or with fast talk switched off).
   * @param {string} question
   * @param {{spoken:boolean}} opts
   * @param {{exactLocal?:boolean, writing?:boolean}} route what respond() already worked out
   * @returns {Promise<void>}
   */
  answer(question, opts, { exactLocal = false, writing = false } = {}) {
    const s = this.store.settings;
    const marksOnScreen = Boolean(this.session?.image) && /\b(circle|highlight|underline|mark|point|arrow|box)\b/i.test(question) && aboutTheScreen(question, this.session);
    const needsVisual = exactLocal
      || (!marksOnScreen && !writing && /\b(draw|sketch|diagram|model|3d|rotatable|visuali[sz]e|geometry)\b/i.test(question));
    // Writing on the screen takes the fast path even beside an open figure: it places handwriting precisely.
    const useTalk = !needsVisual && s.fastTalk !== false && s.provider === 'claude' && (!this.visualOpen || writing);
    return useTalk ? this.talkAsk(question, opts) : this.ask(question, opts);
  }

  /**
   * The reply card. An answer Rey writes on the screen doesn't need it to drop down: then it
   * only refreshes a card the user already has open (main ignores updates to a closed card).
   */
  showReply(data, onScreen = false) {
    this.ui.card('reply', onScreen ? { ...data, update: true } : data);
  }

  /**
   * Whether Rey may write on the screen for this question: the user asked to ("write it on
   * screen"), or Rey just wrote something and this is a short correction of it ("the formal
   * English definition actually"), which should be written too, not only spoken.
   */
  wantsWriting(question) {
    if (asksToWrite(question)) { this.lastWriteAskAt = Date.now(); return true; }
    // A follow-up to writing: Rey wrote, or was just asked to and is being told where or what
    // ("…the solution next to the existing one", often with "write" clipped off the front).
    const recent = Math.max(this.lastWroteAt || 0, this.lastWriteAskAt || 0);
    if (!recent || Date.now() - recent > WRITING_FOLLOW_UP_MS) return false;
    const q = String(question || '');
    if (ASKS_FOR_VISUAL.test(q)) return false; // "now draw a diagram of it" is a new request, not more writing
    return CORRECTION.test(q) || q.trim().split(/\s+/).length <= 12;
  }

  /**
   * Keeps the newest screenshot. A follow-up that is about the screen ("what does this mean?",
   * "can you write it for me?") but came without one (🎤 is voice-only) borrows the last one
   * from the past few minutes, so Rey isn't blind mid-conversation. Nothing new is captured.
   */
  screenContext(question) {
    const s = this.session;
    if (!s) return;
    if (s.image) { this.lastShot = s; return; }
    const last = this.lastShot;
    if (!last || Date.now() - last.at > SCREEN_REUSE_MS) return;
    if (!REFERS_TO_SCREEN.test(question) && !this.wantsWriting(question)) return;
    this.session = { ...s, image: last.image, imageSize: last.imageSize, display: last.display, region: last.region, cursor: null, shotAgeMs: Date.now() - last.at };
  }

  /**
   * "open YouTube", "launch Spotify", "search YouTube for lofi": the user's own explicit command,
   * done at once without a model call. System tools and unfamiliar links still need a tap.
   * @returns {Promise<boolean>} true when the question was handled here
   */
  async openDirect(question, { spoken }) {
    const cmd = POLICY.desktopDriving && this.launcher && this.openExternal ? parseOpenCommand(question) : null;
    if (!cmd) return false;
    if (!this.pcAccess?.allowed) { this.pendingTask = { goal: question, display: this.session?.display }; this.showPcAccess(); return true; }
    const generation = this.generation;
    const plan = await resolveOpenCommand(cmd, this.launcher);
    if (generation !== this.generation) return true; // stopped meanwhile
    if (!plan) return false;
    const settings = this.store.settings;
    if (!this.pcAccess?.allowed) return true;
    const res = plan.kind === 'url'
      ? await this.openExternal(plan.url).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }))
      : await this.launcher.launch(plan.app);
    if (generation !== this.generation) return true;
    this.log(`open ${plan.kind} "${plan.label}" ok=${res.ok}${res.ok ? '' : ` error=${res.error}`}`);
    const say = res.ok ? `Opening ${plan.label}.` : `I couldn't open ${plan.label}.`;
    this.store.addHistory({ kind: 'task', question, answer: say, provider: 'local' });
    if (spoken || settings.speak) this.ui.island('caption', say);
    this.setState('idle', { notice: say });
    if (settings.speak) this.speech.speak(say);
    return true;
  }

  /**
   * Clicky-style fast path: Claude streams plain text; Rey speaks each sentence as soon as it
   * is complete and flies the buddy cursor to every [POINT] as it arrives. [DRAW] and [TASK]
   * hand over to the richer structured pass and to "do it for me".
   */
  async talkAsk(question, { spoken }) {
    const session = this.session;
    const settings = this.store.settings;
    const generation = this.generation; // Stop after the reply (abort already cleared) must still end this answer
    this.clearOverlay();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const part = this.selectedPart;
    this.selectedPart = null;
    this.setState('thinking', { provider: 'claude' });
    const writing = this.wantsWriting(question); // handwriting only when the user asked for it
    this.showReply({ question, spoken, pending: true, hasImage: Boolean(session.image), captureError: session.captureError }, writing);
    const imageSize = session.image ? (session.imageSize || null) : null;
    const search = settings.webSearch !== false && wantsSearch(question); // web tools only for look-ups
    const text = buildTalkPrompt({
      question, history: this.historyForModel(), imageSize, cursor: session.cursor,
      regionSelected: Boolean(session.region), partLabel: part ? part.label : '', writing, shotAgeMs: session.shotAgeMs || 0, search,
    });
    let latest = { points: [], marks: [] };
    const shown = { points: 0, marks: 0 };
    // Points and marks made after a sentence appear while that sentence is spoken.
    const reveal = (upTo) => {
      if (this.session !== session) return;
      while (shown.points < latest.points.length && latest.points[shown.points].at <= upTo) this.pointAt(session, latest.points[shown.points++]);
      const fresh = [];
      while (shown.marks < latest.marks.length && latest.marks[shown.marks].at <= upTo) fresh.push(latest.marks[shown.marks++]);
      if (fresh.length) this.drawMarks(session, fresh);
    };
    const stream = settings.speak ? this.speech.speakStream((unit) => {
      if (this.session !== session) return;
      if (this.state === 'thinking') this.setState('speaking');
      this.ui.island('caption', unit.text);
      reveal(Number.isFinite(unit.end) ? unit.end + 2 : Infinity);
    }) : null;
    let raw = '';
    let consumed = 0;
    let partialAt = 0;
    const flush = (final) => {
      const all = parseTalkReply(raw, imageSize);
      const parsed = writing ? all : { ...all, marks: all.marks.filter((m) => !isWriting(m)) };
      latest = parsed;
      // The words appear in the open card as they arrive, instead of dots until the whole answer is in.
      if (!final && parsed.spoken && Date.now() - partialAt >= PARTIAL_CARD_MS) {
        partialAt = Date.now();
        this.ui.card('reply', { question, spoken, pending: true, partial: parsed.spoken, hasImage: Boolean(session.image), captureError: session.captureError, update: true });
      }
      const pending = parsed.spoken.slice(Math.min(consumed, parsed.spoken.length));
      const { sentences, rest } = takeSentences(final ? `${pending} ` : pending);
      let cursor = consumed;
      const pushAt = (sentence) => {
        const i = parsed.spoken.indexOf(sentence, cursor);
        cursor = (i >= 0 ? i : cursor) + sentence.length;
        stream.push(sentence, { end: cursor });
      };
      if (stream) for (const sentence of sentences) pushAt(sentence);
      if (stream && final && rest.trim()) pushAt(rest.trim());
      if (!stream) reveal(Infinity); // silent replies draw as the text arrives
      consumed = parsed.spoken.length - (final ? 0 : rest.length);
      return parsed;
    };
    const started = Date.now();
    const spec = this.talkSpec({ writing, search });
    const warm = (this.claudeWarm || warmPool).take(spec);
    const res = await streamClaude({
      warm,
      text,
      image: session.image ? { base64: session.image.toString('base64'), mediaType: 'image/jpeg', label: imageSize ? `screenshot (${imageSize.width}x${imageSize.height} pixels)` : '' } : null,
      cwd: this.workDir,
      command: settings.claudePath || 'claude',
      model: talkModelFor(settings, { writing }),
      systemPrompt: TALK_SYSTEM_PROMPT,
      signal,
      webSearch: search,
      // While a search runs, the island says so (speech may already have started).
      onTool: (name) => { if (this.session === session) this.ui.island('caption', /fetch/i.test(name) ? 'Reading a web page…' : 'Searching the web…'); },
      onText: (delta) => { raw += delta; if (this.session === session) flush(false); },
    });
    if (signal.aborted || this.session !== session) { if (stream) stream.end(); return; }
    this.abort = null;
    this.log(`talk provider=claude model=${spec.model || 'default'} warm=${Boolean(warm)} ok=${res.ok} first=${res.ok ? res.meta.firstTokenMs : '-'}ms total=${Date.now() - started}ms image=${Boolean(session.image)} search=${search}${res.ok && res.meta.tools?.length ? ` tools=${res.meta.tools.join(',')}` : ''}${res.ok ? ` ${usageText(res.meta)} points=${latest.points.length} marks=${latest.marks.length}` : ` error=${String(res.error).slice(0, 300)}`}`);
    if (!res.ok) { if (stream) stream.end(); this.setState('error', { error: res.error }); this.ui.card('reply', { question, spoken, error: res.error }); return; }
    if (!raw) raw = res.text;
    const parsed = flush(true);
    if (stream) stream.end();
    const written = parsed.marks.filter(isWriting).map((m) => m.text);
    // What Rey wrote is part of its answer: follow-ups ("why line two?") need it.
    this.store.addHistory({ kind: 'ask', question, answer: parsed.spoken, wrote: written.join(' | '), provider: 'claude' });
    this.pendingTask = parsed.task ? this.prepareTask(question, parsed.task, session.display) : null;
    this.showReply({
      question, spoken,
      reply: { speech: parsed.spoken, details: written.map(readableMaths).join('\n'), task: parsed.task, beats: [], annotations: [], visual: null },
      meta: { ...res.meta, drivingBlocked: !POLICY.desktopDriving }, ms: Date.now() - started, hasImage: Boolean(session.image), autoTask: false,
    }, written.length > 0);
    if (stream) await stream.done;
    if (signal.aborted || generation !== this.generation || this.session !== session) return;
    reveal(Infinity); // anything not yet shown (e.g. speech failed)
    if (parsed.draw) { this.pendingTask = null; await this.drawPass(question, session); return; }
    if (this.pendingTask && !POLICY.desktopDriving) { this.pendingTask = null; this.setState('idle', { notice: DRIVE_BLOCK_REASON }); return; }
    if (this.pendingTask) { this.offerTask(settings); return; }
    this.setState('idle');
    const linger = written.length ? WRITING_LINGER_MS : session.shapesOnScreen ? SHAPE_LINGER_MS : ANNOTATION_LINGER_MS;
    this.clearTimer = setTimeout(() => this.ui.overlay('clear'), linger);
  }

  /** Draws talk-mode marks and handwriting (normalised to the screenshot) over the session's display. */
  drawMarks(session, marks) {
    if (!session.display) return;
    const items = marks
      .map((m) => (m.kind === 'write' || m.kind === 'note' ? this.handwrite(session, m) : annotationToOverlay(m, session.display.bounds, session.region)))
      .filter(Boolean);
    if (!items.length) return;
    this.ui.coverDisplay(session.display);
    this.ui.overlay('draw', { items, ttlMs: session.wrote ? WRITING_LINGER_MS : 120000, append: true, numbered: false });
  }

  /** Lays out one WRITE/NOTE in handwriting; a WRITE without a position continues the last card. */
  handwrite(session, mark) {
    // Writing still on the screen (this answer's, and the last one's for a few minutes) is not written over.
    const now = Date.now();
    this.written = (this.written || []).filter((w) => now - w.at < WRITING_LINGER_MS);
    const d = session.display.bounds;
    const taken = [...this.written.map((w) => w.rect), ...(this.ui.reyWindows?.() || []).map((r) => ({ ...r, x: r.x - d.x, y: r.y - d.y }))];
    const { item, card, missing } = writingToOverlay(mark, { display: session.display.bounds, region: session.region, card: session.writingCard || null, grid: this.writingGrid(session), taken });
    if (item) this.written = [...this.written, { at: now, id: item.boardId, rect: { x: item.x, y: item.y, width: item.width, height: item.height } }];
    session.writingCard = card;
    session.wrote = session.wrote || Boolean(item);
    if (item) this.lastWroteAt = Date.now(); // a quick correction next ("the definition, actually") is written too
    if (missing.length) this.log(`handwriting: no pen strokes for ${JSON.stringify(missing.join(''))}, wrote ? instead`);
    return item;
  }

  /** The user closed a piece of writing with its ✕: the next line starts afresh instead of under it. */
  onWritingClosed(id) {
    if (this.session?.writingCard && this.session.writingCard.id === id) this.session.writingCard = null;
    this.written = (this.written || []).filter((w) => w.id !== id); // its space is free again
  }

  /** Flies the buddy cursor to a normalised point on the session's display. */
  pointAt(session, p) {
    if (!session.display) return;
    const frame = session.region || { x: 0, y: 0, width: session.display.bounds.width, height: session.display.bounds.height };
    this.ui.coverDisplay(session.display);
    if (this.ui.buddy) this.ui.buddy('point', { x: frame.x + p.x * frame.width, y: frame.y + p.y * frame.height, label: p.label });
  }

  /** After a [DRAW] reply: the structured pass draws marks / builds the 3D model, silently. */
  async drawPass(question, session) {
    const generation = this.generation;
    this.setState('thinking', { text: 'Sketching…' });
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const settings = this.store.settings;
    const useScreen = Boolean(session.image && aboutTheScreen(question, session));
    const res = await askProvider({
      provider: 'claude', question, history: this.historyForModel(), image: useScreen ? { jpeg: session.image } : null,
      cursor: session.cursor, regionSelected: Boolean(session.region), settings: { ...settings, claudeModel: settings.claudeModel || settings.talkModel, claudeEffort: 'low' }, cwd: this.workDir, signal, // fast model unless one is chosen
      visualSummary: this.visualSummary(),
      observationId: session.id,
      requireGrounding: useScreen, // only demand on-screen evidence when the screen was sent
      maxRepairs: 0, // The preceding streamed DRAW response already consumed the first request.
    });
    if (signal.aborted || this.session !== session) return;
    this.abort = null;
    this.log(`draw pass ok=${res.ok}${res.ok ? '' : ` error=${String(res.error).slice(0, 200)}`}`);
    if (!res.ok) { this.setState('error', { error: res.error }); return; }
    const drawn = this.wantsWriting(question) ? res.reply : withoutWriting(res.reply);
    if (drawn.visual) this.presentVisual(session, drawn.visual);
    const items = drawn.annotations.filter((a) => !isWriting(a))
      .map((a) => annotationToOverlay(a, session.display.bounds, session.region));
    if (items.length) { this.ui.coverDisplay(session.display); this.ui.overlay('draw', { items, ttlMs: 120000 }); }
    this.ui.card('reply', { question, spoken: true, reply: drawn, meta: { ...res.meta, drivingBlocked: true }, hasImage: Boolean(session.image), ms: res.meta?.durationMs || 0, autoTask: false });
    await this.playBeats(session, mergeSilentBeats(drawn.beats), settings.speak);
    if (generation !== this.generation || this.session !== session) return;
    this.setState('idle', { notice: res.reply.visual ? 'Here it is. Drag to rotate it.' : '' });
    this.clearTimer = setTimeout(() => this.ui.overlay('clear'), session.wrote ? WRITING_LINGER_MS : 60000);
  }

  /** Explicit conversation; capture changes, provider switches and idle time do not reset it. */
  historyForModel(question = this.contextQuestion || '') {
    if (this.store.settings.useSessionContext === false) return [];
    if (this.store.conversation) return this.store.conversation.context(question);
    return (this.store.contextHistory || []).map((h) => ({ question: String(h.question || ''),
      answer: `${h.answer || ''}${h.wrote ? `\nWritten on screen: ${h.wrote}` : ''}` }));
  }

  /** One summary call over older turns (the provider the user selected, the fast model). */
  summarizeTurns(data) {
    const settings = this.store.settings;
    return summarizeConversation({ ...data, provider: settings.provider,
      settings: { ...settings, claudeModel: settings.claudeModel || settings.talkModel || '' }, cwd: this.workDir });
  }

  /**
   * After a reply is stored: if the conversation is nearing its limit, summarise older turns now,
   * while the user reads or listens, so the next question does not wait for it. Never changes
   * the island state; a failure is logged and the next question compacts in the foreground.
   */
  compactInBackground() {
    const memory = this.store.conversation;
    if (this.backgroundCompaction || this.store.settings.useSessionContext === false || !memory
      || this.store.conversationRestoreError || memory.isFull || !memory.needsCompaction(EARLY_COMPACTION_MARGIN)) return;
    const abort = new AbortController();
    const started = Date.now();
    const entry = { abort, memory, job: null };
    entry.job = memory.prepare({ signal: abort.signal, margin: EARLY_COMPACTION_MARGIN,
      summarize: (data) => this.summarizeTurns(data), checkpoint: () => this.store.persistConversation(memory) })
      .then(() => this.log(`context compacted in the background in ${Date.now() - started} ms`),
        (error) => this.log(`background compaction ${abort.signal.aborted ? 'cancelled' : `failed: ${String(error.message).slice(0, 200)}`}`))
      .finally(() => { if (this.backgroundCompaction === entry) this.backgroundCompaction = null; });
    this.backgroundCompaction = entry;
  }

  cancelBackgroundCompaction() {
    if (this.backgroundCompaction) this.backgroundCompaction.abort.abort();
  }

  async prepareConversation(externalSignal = null, { force = false } = {}) {
    const memory = this.store.conversation;
    if (this.store.conversationRestoreError || (!force && memory?.isFull)) {
      if (!externalSignal) this.setState('error', { error: this.store.conversationPersistenceError || 'Session storage is full. Start another session to continue.' });
      return false;
    }
    if (this.store.settings.useSessionContext === false || !memory) return true;
    // A summary already running for this conversation serves this question too (never two at once).
    const running = this.backgroundCompaction;
    if (running && running.memory === memory && (force || memory.needsCompaction())) {
      const generation = this.generation;
      if (!externalSignal) this.setState('thinking', { text: 'Organizing this conversation…' });
      await running.job;
      if (generation !== this.generation || memory !== this.store.conversation) return false;
    }
    if (!force && !memory.needsCompaction()) return true;
    const generation = this.generation;
    const controller = externalSignal ? null : new AbortController();
    const signal = externalSignal || controller.signal;
    if (controller) this.abort = controller;
    if (!externalSignal) this.setState('thinking', { text: 'Organizing this conversation…' });
    try {
      await memory.prepare({ signal, force, summarize: (data) => this.summarizeTurns(data),
        checkpoint: () => this.store.persistConversation(memory) });
      return !signal.aborted && generation === this.generation && memory === this.store.conversation;
    } catch (error) {
      if (!signal.aborted && generation === this.generation) this.setState('error', { error: `I couldn't organize the conversation context: ${error.message}. Your transcript is retained; please retry.` });
      return false;
    } finally { if (controller && this.abort === controller) this.abort = null; }
  }

  startAnotherSession() {
    this.stopAll({ quiet: true });
    this.cancelBackgroundCompaction();
    try { this.store.startConversation(); }
    catch (error) { this.setState('error', { error: `I couldn't start a new session: ${error.message}` }); return false; }
    this.clearConversationView();
    const notice = this.store.settings.useSessionContext === false
      ? 'New session started. Conversation context is turned off in Settings.'
      : 'New session started. I’ll remember this conversation until you start another session.';
    this.setState('idle', { notice });
    this.ui.island('caption', notice);
    this.ui.card?.('home', {});
    if (this.store.settings.speak) this.speech.speak(notice);
    return true;
  }

  clearConversationView() {
    this.activeTask = null;
    this.session = null; this.lastShot = null; this.regionDisplay = null; this.selectedPart = null; this.contextQuestion = '';
    this.lastSolution = null;
    if (this.visualOpen) this.closeVisual();
    this.visuals = [];
    this.ui.overlayInteractive?.(false);
  }

  loadConversation(id) {
    this.stopAll({ quiet: true });
    this.cancelBackgroundCompaction();
    try { this.store.loadConversation(id); }
    catch (error) { return { ok: false, error: error.message }; }
    this.clearConversationView();
    const notice = 'Session loaded. I can continue from its saved conversation.';
    this.setState('idle', { notice }); this.ui.island('caption', notice);
    return { ok: true, conversation: this.store.conversationStatus() };
  }

  async compressContext() {
    this.stopAll({ quiet: true });
    if (!this.store.settings.useSessionContext) return { ok: false, error: 'Conversation context is turned off in Settings.' };
    const memory = this.store.conversation;
    const generation = this.generation;
    if (!await this.prepareConversation(null, { force: true })) return { ok: false, error: 'Context compression was cancelled or failed. The full transcript is retained.' };
    if (generation !== this.generation || memory !== this.store.conversation) return { ok: false, error: 'cancelled' };
    const status = this.store.conversationStatus();
    const notice = status.warning || (memory.through
      ? `Context compressed. The full conversation is ${status.persistent ? 'saved locally' : 'retained in memory'}.`
      : 'There is no conversation to compress yet.');
    this.setState('idle', { notice }); this.ui.island('caption', notice);
    return { ok: true, conversation: status };
  }

  async ask(question, { spoken }) {
    const session = this.session;
    this.clearOverlay();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const settings = this.store.settings;
    this.setState('thinking', { provider: settings.provider });
    const writing = this.wantsWriting(question); // handwriting only on request
    this.showReply({ question, spoken, pending: true, hasImage: Boolean(session.image), captureError: session.captureError }, writing);
    const part = this.selectedPart;
    this.selectedPart = null;
    const fullQuestion = part ? `${question}\n(The user clicked the part "${part.label}" (id ${part.id}) in the open visual.)` : question;
    const started = Date.now();
    // A free-standing drawing ("draw me a desk lamp") must not be grounded in an unrelated
    // screenshot: the validator would demand on-screen evidence and reject the model.
    const drawing = /\b(draw|sketch|diagram|model|3d|rotatable|visuali[sz]e|geometry)\b/i.test(question);
    const useScreen = Boolean(session.image && (!drawing || aboutTheScreen(question, session)));
    const res = await askProvider({
      provider: settings.provider, question: fullQuestion, history: this.historyForModel(),
      image: useScreen ? { jpeg: session.image } : null, cursor: session.cursor,
      regionSelected: Boolean(session.region), cwd: this.workDir, signal,
      // Diagrams use the fast talk model unless the user picked one, with little up-front
      // reasoning: ~16 s instead of ~40 s, and the picture is checked locally anyway.
      settings: drawing ? { ...settings, claudeModel: settings.claudeModel || settings.talkModel, claudeEffort: 'low' } : settings,
      visualSummary: this.visualSummary(),
      requireGrounding: useScreen,
      observationId: session.id,
    });
    if (signal.aborted || this.session !== session) return;
    this.abort = null;
    this.log(`ask provider=${settings.provider} ok=${res.ok} ms=${Date.now() - started} image=${Boolean(session.image)}${res.ok ? ` ${usageText(res.meta)}${res.reply.visualDropped ? ` visualDropped=${res.reply.visualDropped.slice(0, 160)}` : ''}` : ` error=${String(res.error).slice(0, 300)}`} q="${question.slice(0, 80).replace(/\s+/g, ' ')}"`);
    if (!res.ok) { this.setState('error', { error: res.error }); this.ui.card('reply', { question, spoken, error: res.error }); return; }

    const asked = writing ? res.reply : withoutWriting(res.reply);
    // The same writing can come as an annotation and as a beat mark: list it once.
    const written = [...new Set([...asked.annotations, ...asked.beats.flatMap((b) => b.marks)].filter(isWriting).map((a) => readableMaths(a.text)))];
    // Keep a readable copy in the card/context, just as the streamed handwriting path does.
    const reply = written.length && !asked.details ? { ...asked, details: written.join('\n') } : asked;
    this.store.addHistory({ kind: 'ask', question, answer: [reply.speech, written.length ? '' : reply.details].filter(Boolean).join('\n\n'), wrote: written.join(' | '), provider: settings.provider });
    if (reply.visual) this.presentVisual(session, reply.visual);
    this.pendingTask = reply.task ? this.prepareTask(question, reply.task, session.display) : null;
    this.showReply({ question, spoken, reply, meta: { ...res.meta, drivingBlocked: !POLICY.desktopDriving }, ms: Date.now() - started, hasImage: Boolean(session.image), autoTask: false, visualDropped: reply.visualDropped || '' }, written.length > 0 && !reply.visualDropped);
    await this.playBeats(session, mergeSilentBeats(reply.beats), settings.speak);
    if (this.session !== session || !['speaking', 'thinking'].includes(this.state)) return;
    if (this.pendingTask && !POLICY.desktopDriving) { this.pendingTask = null; this.setState('idle', { notice: DRIVE_BLOCK_REASON }); return; }
    if (this.pendingTask) {
      this.offerTask(settings);
      return;
    }
    this.setState('idle');
    this.clearTimer = setTimeout(() => this.ui.overlay('clear'), session.wrote ? WRITING_LINGER_MS : ANNOTATION_LINGER_MS);
  }

  /**
   * Speech-paced explanation: each beat's marks are drawn and its visual parts highlighted
   * when that line starts playing (or, with speech off, at reading speed).
   */
  async playBeats(session, beats, speak) {
    const generation = this.generation;
    const isCurrent = () => this.session === session && this.generation === generation && this.state === 'speaking';
    const showBeat = (i) => {
      if (!isCurrent()) return;
      const beat = beats[i];
      // beat.overlay: items already mapped to the display (exact graph marks from src/main/graph).
      if ((beat.marks.length || beat.overlay?.length) && session.display) {
        const items = [...(beat.overlay || []), ...beat.marks.map((a) => a.kind === 'write' || a.kind === 'note'
          ? this.handwrite(session, a) : annotationToOverlay(a, session.display.bounds, session.region)).filter(Boolean)];
        this.ui.coverDisplay(session.display);
        this.ui.overlay('draw', { items, ttlMs: session.wrote || session.longMarks ? WRITING_LINGER_MS : 120000, append: i > 0 || Boolean(session.shapesOnScreen) });
      }
      if (this.visualOpen) this.ui.visual('focus', beat.focus);
    };
    this.setState('speaking');
    if (speak && beats.some((b) => b.say)) {
      await this.speech.speakBeats(beats, showBeat, (sentence) => { if (isCurrent()) this.ui.island('caption', sentence); });
    } else {
      for (let i = 0; i < beats.length; i++) {
        if (!isCurrent()) return;
        showBeat(i);
        this.ui.island('caption', beats[i].say);
        await new Promise((r) => setTimeout(r, beatDuration(beats[i].say)));
      }
    }
    if (this.visualOpen && isCurrent()) this.ui.visual('focus', []);
  }

  // ---- Visual card (3D model / diagram) -------------------------------------------
  currentVisual() { return this.visuals[this.visuals.length - 1] || null; }

  /** Compact description of the open visual for follow-up requests ('' when none). */
  visualSummary() {
    const v = this.visualOpen ? this.currentVisual() : null;
    if (!v) return '';
    return v.kind === 'figure' ? summarizeFigure(v.figure) : summarizeVisual(v);
  }

  /**
   * Rebuilds the diagram on screen as an exact 3D figure, checks every measurement it read
   * against the figure, then explains it while highlighting the parts. Non-geometric images
   * fall back to the general 3D model path.
   */
  async figureAsk(question, { spoken }) {
    const session = this.session;
    const settings = this.store.settings;
    const open = this.visualOpen && this.currentVisual()?.kind === 'figure' ? this.currentVisual() : null;
    this.clearOverlay();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const part = this.selectedPart;
    this.selectedPart = null;
    this.setState('thinking', { text: open ? 'Updating the figure…' : 'Reading the diagram…' });
    this.ui.card('reply', { question, spoken, pending: true, hasImage: Boolean(session.image), captureError: session.captureError });
    // Labels on a diagram are small: a whole-screen request is re-captured at full model
    // resolution (a selected region already keeps its detail).
    let jpeg = session.image;
    if (jpeg && !session.region && session.display) {
      const sharp = await captureDisplay(session.display, null);
      if (sharp.ok) jpeg = sharp.jpeg;
    }
    if (signal.aborted || this.session !== session) return;
    const started = Date.now();
    const res = await askFigureProvider({
      history: this.historyForModel(),
      provider: settings.provider, question: part ? `${question}\n(The user clicked "${part.label}" in the open figure.)` : question,
      jpeg, figureSummary: open ? summarizeFigure(open.figure) : '', settings, cwd: this.workDir, signal,
    });
    if (signal.aborted || this.session !== session) return;
    this.abort = null;
    this.log(`figure provider=${settings.provider} ok=${res.ok} ms=${Date.now() - started}${res.ok ? ` checks=${res.report.passed}/${res.report.checks.length} repair=${res.repairUsed}${res.problems ? ` first=${JSON.stringify(res.problems.join('; ').slice(0, 300))}` : ''} ${usageText(res.meta)}` : ` error=${String(res.error).slice(0, 200)}`}`);
    if (!res.ok && res.notFigure && !open) return this.ask(question, { spoken }); // a machine, an organ…: general 3D model
    if (!res.ok) { this.setState('error', { error: res.error }); this.ui.card('reply', { question, spoken, error: res.error }); return; }

    const { figure, report } = res;
    const summary = checkSummary(report, figure);
    const visual = Object.freeze({ kind: 'figure', title: figure.title, figure, checks: report.checks, summary });
    this.showVisual(visual);
    const beats = figureBeats(figure, summary, res.repairUsed);
    const details = figureDetails(figure, report);
    const speech = beats.map((b) => b.say).join(' ');
    this.store.addHistory({ kind: 'ask', question, answer: `${speech}\n${details}`, provider: settings.provider });
    this.ui.card('reply', { question, spoken, reply: { speech, details, task: '', beats, annotations: [], visual: null }, meta: { ...res.meta, drivingBlocked: true }, ms: Date.now() - started, hasImage: Boolean(jpeg), autoTask: false });
    await this.playBeats(session, beats, settings.speak);
    if (this.session !== session) return;
    this.setState('idle', { notice: report.failed ? 'Some checks failed: see the list on the figure' : 'Drag the figure to rotate it' });
  }

/**
   * Simple flat shapes (triangle, square, circle…) are drawn straight onto the screen, like
   * Rey's other marks; anything richer (3D models, diagrams with arrows/text) opens the card.
   */
  presentVisual(session, visual) {
    const display = session.display;
    if (display && !this.visualOpen && isScreenDrawable(visual)) {
      const items = toScreenOutlines(visual, display.bounds);
      this.ui.coverDisplay(display);
      this.ui.overlay('draw', { items, ttlMs: 60000 });
      session.shapesOnScreen = true; // keep them while Rey explains
      this.log(`drew ${items.length} shape(s) on screen: ${visual.objects.map((o) => o.shape).join(', ')}`);
      return;
    }
    this.showVisual(visual);
  }

  showVisual(visual) {
    this.visuals = [...this.visuals, visual].slice(-MAX_VISUAL_VERSIONS);
    this.visualOpen = true;
    this.ui.visual('show', { visual, canUndo: this.visuals.length > 1 });
  }

  undoVisual() {
    if (this.visuals.length < 2) return;
    this.visuals = this.visuals.slice(0, -1);
    this.ui.visual('show', { visual: this.currentVisual(), canUndo: this.visuals.length > 1 });
  }

  /** The card's "Save as PDF" on a worked solution. Paths never come from the renderer. */
  async savePdfOfLastSolution() {
    const last = this.lastSolution;
    if (!last) return { ok: false, error: 'There is no worked solution to save yet.' };
    const file = await savePdf(this, documentFromSolution(last.solution, last.report));
    if (file.ok && !file.stopped) this.setState('idle', { notice: `Saved ${file.name}` });
    return file;
  }

  showLastPdf() {
    if (this.lastPdf) this.showItemInFolder?.(this.lastPdf);
  }

  closeVisual() {
    this.visualOpen = false;
    this.visuals = [];
    this.ui.visual('hide');
  }

  /** User clicked a part in the visual: the next question (spoken or typed) is about it. */
  askAboutPart(part) {
    this.selectedPart = { id: String(part.id).slice(0, 40), label: String(part.label).slice(0, 40) };
    this.setState('idle', { notice: `Hold the talk key and ask about the ${this.selectedPart.label}` });
  }

  // ---- Session PC access ------------------------------------------------------------
  prepareTask(request, goal, display) {
    const history = this.store.settings.useSessionContext === false ? [] : (this.store.contextHistory || []);
    return { goal, display, context: createTaskContext({ request, goal, history }) };
  }

  /** Start requested work under the session grant, or show its single access control. */
  offerTask() {
    if (this.pcAccess?.allowed) { return this.startTask(); }
    this.showPcAccess();
  }

  showPcAccess() {
    this.setState('idle', { notice: 'Give Rey access to use PC from the home panel to continue.' });
    this.ui.card?.('home', {}, { focus: true });
  }

  grantPcAccess() {
    if (!POLICY.desktopDriving || !this.stopShortcut) return { ok: false, error: 'The emergency stop shortcut is unavailable. Restart Rey to register it.' };
    this.pcAccess ||= new PcAccess();
    this.pcAccess.grant();
    this.ui.accessChanged?.();
    this.setState('idle', { notice: `PC access on. Press ${this.stopShortcut} to stop and revoke access.` });
    if (this.pendingTask) void this.startTask();
    return { ok: true };
  }

  revokePcAccess() {
    this.pcAccess?.revoke();
    this.stopAll();
    this.desktop?.kill();
    this.ui.accessChanged?.();
    this.setState('idle', { notice: 'Stopped. PC access is off.' });
  }

  startCountdown() {
    if (!POLICY.desktopDriving) { this.pendingTask = null; this.setState('idle', { notice: DRIVE_BLOCK_REASON }); return; }
    let left = Math.ceil(TASK_COUNTDOWN_MS / 1000);
    this.setState('countdown', { text: `Doing it in ${left}… tap to cancel` });
    const tick = () => {
      left -= 1;
      if (this.state !== 'countdown') return;
      if (left > 0) { this.setState('countdown', { text: `Doing it in ${left}… tap to cancel` }); this.countdown = setTimeout(tick, 1000); return; }
      this.countdown = null;
      this.startTask();
    };
    this.countdown = setTimeout(tick, 1000);
  }

  cancelCountdown() {
    clearTimeout(this.countdown);
    this.countdown = null;
    this.setState('idle', { notice: 'Okay, cancelled.' });
  }

  // ---- Doing tasks ---------------------------------------------------------
  /** Start the pending task under the session access grant. */
  async startTask() {
    if (!POLICY.desktopDriving) { this.pendingTask = null; this.setState('idle', { notice: DRIVE_BLOCK_REASON }); return; }
    if (!this.pcAccess?.allowed) { this.showPcAccess(); return; }
    const task = this.pendingTask;
    if (!task || this.state === 'driving') return;
    this.pendingTask = null;
    this.stopAll({ quiet: true });
    const taskContext = task.context || createTaskContext({ request: task.goal, goal: task.goal });
    this.activeTask = taskContext;
    taskContext.status = 'running';
    const generation = this.generation;
    this.hideAsk();
    this.ui.hideCard();
    this.setState('driving', { text: 'Working… move your mouse or press Esc to take over' });
    const settings = this.store.settings;
    const display = task.display || displayUnderCursor().display;
    this.ui.coverDisplay(display);
    this.ui.overlay('glow', true); // orange edges: Rey has the mouse and keyboard
    const result = await this.driver.run({
      goal: taskContext.originalRequest,
      taskContext,
      display,
      provider: settings.provider,
      settings,
      cwd: this.workDir,
      ui: {
        say: (t) => { if (generation !== this.generation) return; if (settings.speak) this.speech.speak(t); this.ui.island('caption', t); },
        progress: (p) => { if (generation === this.generation) this.ui.island('island:state', { state: 'driving', progress: p }); },
        mark: (item) => { if (generation !== this.generation) return; this.ui.coverDisplay(display); this.ui.overlay('draw', { items: [item], ttlMs: 1500 }); },
        approve: (step) => {
          if (generation !== this.generation) return Promise.resolve(false);
          if (settings.speak) this.speech.speak(`Before I ${describeAction(step.action)}, please tap Allow.`);
          return this.askApproval({ goal: task.goal, action: step.action, speech: step.speech }, display);
        },
      },
    }).catch((error) => ({ status: 'failed', message: `I stopped because desktop control failed: ${error.message}` }));
    taskContext.status = result.status;
    if (generation !== this.generation) return; // stopAll already turned the glow off
    this.ui.overlay('glow', false);
    this.approval = null;
    this.hideAsk();
    this.ui.hideCard();
    this.clearOverlay();
    this.store.addHistory({ kind: 'task', question: taskContext.originalRequest, answer: `${result.status}: ${result.message}`, provider: settings.provider });
    this.log(`task finished status=${result.status} message="${String(result.message).slice(0, 160)}"`);
    this.setState('idle', { notice: result.message });
    if (settings.speak) this.speech.speak(result.message);
  }

  /**
   * Shows the Allow pop-up (bottom of the screen) for one step and waits for the answer.
   * @returns {Promise<boolean>}
   */
  askApproval({ goal, action, speech }, display) {
    if (this.approval) this.resolveApproval(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (this.approval === done) this.resolveApproval(false); }, APPROVAL_TIMEOUT_MS);
      const done = (ok) => { clearTimeout(timer); resolve(ok); };
      this.approval = done;
      const title = `Allow Rey to ${describeAction(action)}?`;
      if (this.ui.ask) this.ui.ask({ kind: 'approval', title, detail: [speech, `Task: ${goal}`].filter(Boolean).join(' · '), allow: 'Allow', deny: 'Stop' }, display);
      else this.ui.card('approval', { goal, action, speech }, { focus: false });
    });
  }

  hideAsk() { if (this.ui.hideAsk) this.ui.hideAsk(); }

  /** The pop-up's buttons: answer the pending step, or accept/decline the offered task. */
  answerAsk(ok) {
    if (this.approval) { this.resolveApproval(ok); return; }
    this.hideAsk();
    if (!this.pendingTask) return;
    if (ok) this.startTask(); else this.declineTask();
  }

  resolveApproval(ok) {
    const resolve = this.approval;
    this.approval = null;
    this.hideAsk();
    this.ui.hideCard();
    if (resolve) resolve(Boolean(ok));
  }

  declineTask() {
    const offered = Boolean(this.pendingTask);
    this.pendingTask = null;
    this.hideAsk();
    if (offered && this.state === 'idle') this.setState('idle', { notice: 'Okay, I won\'t.' });
    if (this.state === 'countdown') { this.cancelCountdown(); return; }
    if (this.state === 'confirming') { this.ui.island('mic:cancel'); this.setState('idle', { notice: 'Okay, I won\'t.' }); }
  }

  /** Global stop: cancels the AI request, task, speech, recording and drawings. */
  stopAll({ quiet = false } = {}) {
    this.generation += 1;
    if (this.regionDisplay) {
      this.setRegionDragging(false);
      this.regionDisplay = null;
      this.ui.overlay('region:stop');
      this.ui.overlayInteractive(false);
    }
    if (this.activeTask?.status === 'running') this.activeTask.status = 'stopped';
    if (this.driver && this.driver.running) this.ui.overlay('glow', false);
    if (this.abort) { this.abort.abort(); this.abort = null; }
    if (this.studioAbort) { this.studioAbort.abort(); this.studioAbort = null; }
    if (this.countdown) { clearTimeout(this.countdown); this.countdown = null; }
    this.pendingTask = null;
    this.hideAsk();
    if (this.driver.running) this.driver.stop('Okay, I stopped.');
    if (this.approval) this.resolveApproval(false);
    this.speech.stop();
    if (this.armed) this.disarmTalk();
    if (this.talk) this.cancelTalk();
    this.clearOverlay();
    if (!quiet || this.state !== 'idle') this.setState('idle', quiet ? {} : { notice: 'Stopped.' });
  }

  async askStudio(question, jpeg) {
    const settings = this.store.settings;
    const generation = this.generation;
    const memory = this.store.conversation;
    this.studioAbort?.abort();
    const controller = new AbortController(); this.studioAbort = controller;
    try {
      if (!await this.prepareConversation(controller.signal)) return { ok: false, error: 'Conversation preparation was cancelled or failed.' };
      const res = await askProvider({
        provider: settings.provider,
        question: `${question}\n(The image is a view of a 3D object in the user's 3D studio. Coloured strokes are marks the user drew on its surface.)`,
        history: this.historyForModel(question), image: { jpeg }, cursor: null, regionSelected: false, settings, cwd: this.workDir, signal: controller.signal,
      });
      if (controller.signal.aborted || generation !== this.generation || memory !== this.store.conversation) return { ok: false, error: 'cancelled' };
      if (res.ok) this.store.addHistory({ kind: 'ask', question, answer: [res.reply.speech, res.reply.details].filter(Boolean).join('\n\n'), provider: settings.provider });
      return res;
    } finally { if (this.studioAbort === controller) this.studioAbort = null; }
  }
}

function describeAction(a) {
  if (a.kind === 'type') return 'type that';
  if (a.kind === 'key') return `press ${a.combo}`;
  if (a.kind === 'open_url') return `open ${a.host}`;
  if (a.kind === 'open_app') return `start ${a.app}`;
  return `click ${a.target || 'that'}`;
}

module.exports = { Controller, aboutTheScreen };
