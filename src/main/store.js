'use strict';
// Local JSON persistence: settings and text-only conversation history.
// Screenshots and audio are never written here.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Conversation, MAX_SESSION_BYTES, MAX_PROMPT_CHARS } = require('./conversation');
const { JsonFileWriter, writeTextAtomicSync } = require('./json-writer');
const SESSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_SAVED_SESSIONS = 100;
const MAX_SAVED_BYTES = 64 * 1024 * 1024;

const DEFAULT_SETTINGS = Object.freeze({
  provider: 'codex',
  claudePath: '',
  claudeModel: '',
  codexPath: '',
  codexModel: '',
  speak: true,
  voiceEngine: 'auto',
  piperVoice: 'hfc_female',
  windowsVoice: '',
  rate: 1,
  language: 'en',
  listenEngine: 'auto',     // auto = Windows online dictation if allowed, else local Whisper
  whisperModel: 'base',
  talkKey: 'rctrl',         // hold to talk (Rey also sees the screen)
  buttonSeesScreen: false,  // island mic button listens only, unless this is on
  autoSend: true,
  confirmTasks: true,
  fastTalk: true,          // streamed plain-text replies; speech starts at the first sentence
  talkModel: 'sonnet',     // spoken replies that write on the screen (Claude Code alias)
  quickModel: 'haiku',     // ordinary spoken replies: ~1.5-2 s sooner to the first word ('' = talkModel)
  showBuddy: true,         // blue cursor buddy that follows the mouse and points at things
  saveHistory: false,
  useSessionContext: true,
  persistSession: true, // Active conversation survives restart until an explicit reset.
  voiceHotkey: '',
  islandPos: null,
  settingsVersion: 6,
});

/** Hold-to-talk keys offered in Settings (virtual-key codes). */
const TALK_KEYS = Object.freeze({ rctrl: 0xA3, rshift: 0xA1, ralt: 0xA5, f8: 0x77, f9: 0x78, f10: 0x79, insert: 0x2D, pause: 0x13 });

const isAccelerator = (v) => typeof v === 'string'
  && (v === '' || /^((Control|Ctrl|Alt|Shift)\+){1,3}([A-Z0-9]|F([1-9]|1[0-2])|Space|`|\\|\/|\.|,|;|'|\[|\])$/i.test(v));

const SETTING_VALIDATORS = Object.freeze({
  provider: (v) => v === 'claude' || v === 'codex',
  claudePath: (v) => typeof v === 'string' && v.length < 1024,
  claudeModel: (v) => typeof v === 'string' && /^[\w.\-[\]]{0,80}$/.test(v),
  codexPath: (v) => typeof v === 'string' && v.length < 1024,
  codexModel: (v) => typeof v === 'string' && /^[\w.\-]{0,80}$/.test(v),
  speak: (v) => typeof v === 'boolean',
  voiceEngine: (v) => v === 'auto' || v === 'windows',
  piperVoice: (v) => typeof v === 'string' && /^[a-z_]{2,20}$/.test(v),
  windowsVoice: (v) => typeof v === 'string' && v.length < 200,
  rate: (v) => Number.isInteger(v) && v >= -5 && v <= 6,
  language: (v) => typeof v === 'string' && /^(auto|[a-z]{2})$/.test(v),
  whisperModel: (v) => ['base', 'base.en', 'small', 'turbo'].includes(v),
  listenEngine: (v) => ['auto', 'online', 'whisper', 'basic'].includes(v),
  talkKey: (v) => Object.hasOwn(TALK_KEYS, v),
  buttonSeesScreen: (v) => typeof v === 'boolean',
  settingsVersion: (v) => Number.isInteger(v),
  autoSend: (v) => typeof v === 'boolean',
  confirmTasks: (v) => v === true,
  useSessionContext: (v) => typeof v === 'boolean',
  persistSession: (v) => typeof v === 'boolean',
  fastTalk: (v) => typeof v === 'boolean',
  talkModel: (v) => typeof v === 'string' && /^[\w.\-[\]]{0,80}$/.test(v),
  quickModel: (v) => typeof v === 'string' && /^[\w.\-[\]]{0,80}$/.test(v),
  showBuddy: (v) => typeof v === 'boolean',
  saveHistory: (v) => typeof v === 'boolean',
  voiceHotkey: isAccelerator,
  // {cx, y}: the island's centre. Older saves held a left edge {x, y}; still accepted, then ignored.
  islandPos: (v) => v === null || (v && Number.isFinite(v.y) && Math.abs(v.y) < 100000
    && (Number.isFinite(v.cx) ? Math.abs(v.cx) < 100000 : Number.isFinite(v.x) && Math.abs(v.x) < 100000)),
});

const MAX_HISTORY = 200;

function readJson(file, fallback, maxBytes = 2 * 1024 * 1024) {
  try { if (fs.statSync(file).size > maxBytes) return fallback; return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJsonAtomic(file, value, { compact = false } = {}) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, compact ? 0 : 2), { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { try { fs.rmSync(tmp, { force: true }); } catch { /* preserve original write error */ } }
}

/**
 * Applies a partial settings update, ignoring unknown keys and rejecting bad values.
 * @returns {{ settings: object, rejected: string[] }}
 */
function mergeSettings(current, patch) {
  const rejected = [];
  const next = { ...current };
  for (const [key, value] of Object.entries(patch || {})) {
    const valid = Object.hasOwn(SETTING_VALIDATORS, key) ? SETTING_VALIDATORS[key] : null;
    if (valid && valid(value)) next[key] = value;
    else rejected.push(key);
  }
  return { settings: Object.freeze(next), rejected };
}

/**
 * One-time upgrades of saved settings. v4: turbo Whisper took 18-39 s per question on the
 * owner's laptop and auto-language guessing produced junk, so move to base + English.
 */
function migrateSettings(s, savedVersion) {
  const voice = (savedVersion || 0) < 5 ? { whisperModel: 'base', language: s.language === 'auto' ? 'en' : s.language } : {};
  return Object.freeze({ ...s, ...voice, confirmTasks: true, settingsVersion: 6 });
}

class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = path.join(dir, 'settings.json');
    this.historyFile = path.join(dir, 'history.json');
    this.conversationFile = path.join(dir, 'conversation.json');
    this.sessionsDir = path.join(dir, 'sessions');
    // Per-turn saves are asynchronous (a long transcript must not block the main thread).
    this.conversationWriter = new JsonFileWriter(this.conversationFile, {
      onSaved: () => { this.conversationPersistenceError = ''; },
      onError: (error) => { this.conversationPersistenceError = `Session not saved: ${error.message}`; },
    });
    this.historyWriter = new JsonFileWriter(this.historyFile);
    // Migrate by the version SAVED in the file (defaults always carry the newest version).
    const saved = readJson(this.settingsFile, {}, 64 * 1024);
    this.settings = migrateSettings(mergeSettings(DEFAULT_SETTINGS, saved).settings, saved && saved.settingsVersion);
    this.settingsProvenance = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, k === 'confirmTasks' ? 'fixed safety policy' : Object.hasOwn(saved || {}, k) && SETTING_VALIDATORS[k]?.(saved[k]) ? 'saved preference' : 'default']));
    if ((saved && saved.settingsVersion || 0) < 6) { try { writeJsonAtomic(this.settingsFile, this.settings); } catch { /* read-only is fine */ } }
    const hist = readJson(this.historyFile, []);
    this.history = Array.isArray(hist) ? hist.slice(-MAX_HISTORY).filter((h) => h && typeof h.question === 'string' && typeof h.answer === 'string').map((h) => ({ kind: h.kind === 'dictation' ? 'dictation' : h.kind === 'task' ? 'task' : 'ask', question: h.question.slice(0, 4000), answer: h.answer.slice(0, 6000), at: typeof h.at === 'string' ? h.at.slice(0, 40) : '', provider: h.provider === 'codex' ? 'codex' : 'claude' })) : [];
    const resume = this.settings.persistSession && this.settings.useSessionContext;
    const savedConversation = resume ? readJson(this.conversationFile, null, MAX_SESSION_BYTES) : null;
    this.conversation = new Conversation(savedConversation);
    this.contextHistory = this.conversation.turns;
    this.conversationRestoreError = Boolean(resume && fs.existsSync(this.conversationFile) && (!savedConversation || savedConversation.id !== this.conversation.id));
    this.conversationPersistenceError = this.conversationRestoreError ? 'Saved conversation could not be restored. Start another session to replace it; the file has been preserved.' : '';
    if (!this.conversationRestoreError) this.persistConversation(this.conversation, { sync: true });
  }

  updateSettings(patch) {
    const { settings, rejected } = mergeSettings(this.settings, patch);
    // Commit only after persistence succeeds, so a failed save cannot secretly change
    // active preferences or erase the session context while the UI reports an error.
    writeJsonAtomic(this.settingsFile, settings);
    this.settings = settings;
    for (const key of Object.keys(patch || {})) if (!rejected.includes(key)) this.settingsProvenance[key] = key === 'confirmTasks' ? 'fixed safety policy' : 'owner preference';
    if (!settings.useSessionContext && (this.contextHistory.length || this.conversation.summary)) this.startConversation({ archive: false });
    if (settings.persistSession && settings.useSessionContext) this.persistConversation();
    else { this.conversationWriter.cancel(); try { fs.rmSync(this.conversationFile, { force: true }); } catch { this.conversationPersistenceError = 'Could not remove the saved active conversation.'; } }
    return { settings, rejected };
  }

  addHistory(entry) {
    const record = Object.freeze({ ...entry, at: new Date().toISOString() });
    this.history = [...this.history, record].slice(-MAX_HISTORY);
    if (this.settings.useSessionContext && ['ask', 'task'].includes(entry.kind)) {
      this.conversation.add(record); this.contextHistory = this.conversation.turns; this.persistConversation();
      if (typeof this.onTurnAdded === 'function') this.onTurnAdded(); // controller: compact in the background
    }
    if (this.settings.saveHistory) this.historyWriter.write(JSON.stringify(this.history, null, 2));
    return record;
  }

  clearHistory() {
    this.startConversation({ archive: false });
    // Only delete files belonging to this session store, never arbitrary paths.
    if (fs.existsSync(this.sessionsDir)) for (const name of fs.readdirSync(this.sessionsDir)) {
      if (/\.json$/.test(name) && SESSION_ID.test(name.replace(/(?:\.meta)?\.json$/, ''))) fs.rmSync(path.join(this.sessionsDir, name), { force: true });
    }
    this.history = [];
    this.historyWriter.cancel();
    writeJsonAtomic(this.historyFile, []);
  }

  /** Saves the active conversation: queued (per turn), or at once with sync (startup). */
  persistConversation(memory = this.conversation, { sync = false } = {}) {
    if (memory !== this.conversation || this.conversationRestoreError || !this.settings.persistSession || !this.settings.useSessionContext) return;
    try {
      const json = JSON.stringify(memory.snapshot()); // serialized once per save
      if (Buffer.byteLength(json, 'utf8') > MAX_SESSION_BYTES) throw new Error('Active session reached its 16 MB storage limit. Start another session; this conversation remains in memory.');
      if (sync) { this.conversationWriter.cancel(); writeTextAtomicSync(this.conversationFile, json); this.conversationPersistenceError = ''; }
      else this.conversationWriter.write(json);
    } catch (error) { this.conversationPersistenceError = `Session not saved: ${error.message}`; }
  }

  archiveConversation() {
    if (!this.settings.persistSession || !this.settings.useSessionContext || this.conversationRestoreError || !this.conversation.turns.length) return;
    const m = this.conversation;
    if (!SESSION_ID.test(m.id)) throw new Error('This session has an unsupported identifier; export the active conversation file before starting another.');
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    const file = path.join(this.sessionsDir, `${m.id}.json`);
    const files = fs.readdirSync(this.sessionsDir).filter((n) => /\.json$/.test(n) && SESSION_ID.test(n.replace(/\.json$/, '')));
    if (!fs.existsSync(file) && files.length >= MAX_SAVED_SESSIONS) throw new Error('Saved sessions are full (100). Delete an older session in Sessions first.');
    const bytes = Buffer.byteLength(JSON.stringify(m.snapshot()), 'utf8');
    if (bytes > MAX_SESSION_BYTES) throw new Error('Session exceeds the 16 MB save limit. The active transcript is retained.');
    const total = files.reduce((n, name) => n + (name === `${m.id}.json` ? 0 : fs.statSync(path.join(this.sessionsDir, name)).size), bytes);
    if (total > MAX_SAVED_BYTES) throw new Error('Saved sessions reached the 64 MB limit. Delete an older session in Sessions first.');
    writeJsonAtomic(file, m.snapshot(), { compact: true });
    writeJsonAtomic(path.join(this.sessionsDir, `${m.id}.meta.json`), this.sessionMetadata(m), { compact: true });
  }

  sessionMetadata(m = this.conversation) {
    return { id: m.id, title: m.turns[0]?.question.slice(0, 80) || 'New conversation', startedAt: m.startedAt,
      updatedAt: m.turns.at(-1)?.at || m.startedAt, turns: m.turns.length, summarizedTurns: m.through };
  }

  listConversations() {
    const result = [{ ...this.sessionMetadata(), active: true }];
    if (fs.existsSync(this.sessionsDir)) {
      for (const name of fs.readdirSync(this.sessionsDir)) {
        const id = name.replace(/\.meta\.json$/, '');
        if (!name.endsWith('.meta.json') || !SESSION_ID.test(id) || id === this.conversation.id) continue;
        const meta = readJson(path.join(this.sessionsDir, name), null, 4096);
        if (meta?.id === id && typeof meta.title === 'string' && Number.isFinite(Date.parse(meta.updatedAt))
          && Number.isInteger(meta.turns) && meta.turns >= 0) result.push({ id, title: meta.title.slice(0, 80),
          startedAt: meta.startedAt, updatedAt: meta.updatedAt, turns: meta.turns, summarizedTurns: meta.summarizedTurns || 0, active: false });
        if (result.length > MAX_SAVED_SESSIONS) break;
      }
    }
    return result.sort((a, b) => Number(b.active) - Number(a.active) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  loadConversation(id) {
    if (!this.settings.useSessionContext) throw new Error('Enable conversation context in Settings before loading a session.');
    if (!SESSION_ID.test(String(id || ''))) throw new Error('Invalid session identifier.');
    if (id === this.conversation.id) return this.conversationStatus();
    if (this.conversationRestoreError) throw new Error('The unreadable active file is preserved. Start another session before loading a saved one.');
    const saved = readJson(path.join(this.sessionsDir, `${id}.json`), null, MAX_SESSION_BYTES);
    const next = new Conversation(saved);
    if (!saved || next.id !== id) throw new Error('Saved session is missing or unreadable. The current session has not changed.');
    this.archiveConversation();
    this.commitConversation(next);
    return this.conversationStatus();
  }

  deleteConversation(id) {
    if (!SESSION_ID.test(String(id || '')) || id === this.conversation.id) throw new Error('Only an inactive saved session can be deleted.');
    fs.rmSync(path.join(this.sessionsDir, `${id}.json`), { force: true });
    fs.rmSync(path.join(this.sessionsDir, `${id}.meta.json`), { force: true });
    return this.listConversations();
  }

  startConversation({ archive = true } = {}) {
    const next = new Conversation();
    if (archive) this.archiveConversation();
    this.commitConversation(next);
    return this.conversationStatus();
  }

  commitConversation(next) {
    // Commit reset before replacing live context so restart cannot silently revive it.
    this.conversationWriter.cancel(); // a queued save of the old conversation must not land after this
    if (this.settings.persistSession && this.settings.useSessionContext) writeJsonAtomic(this.conversationFile, next.snapshot(), { compact: true });
    else fs.rmSync(this.conversationFile, { force: true });
    this.conversation = next; this.contextHistory = next.turns; this.conversationPersistenceError = ''; this.conversationRestoreError = false;
  }

  /** At quit: saves anything still queued, synchronously. */
  flush() {
    this.conversationWriter.flushSync();
    this.historyWriter.flushSync();
  }

  /** Resolves once queued saves have reached the disk. */
  async idle() {
    await Promise.all([this.conversationWriter.idle(), this.historyWriter.idle()]);
  }

  conversationStatus() {
    return { id: this.conversation.id, startedAt: this.conversation.startedAt, turns: this.conversation.turns.length,
      summarizedTurns: this.conversation.through, enabled: this.settings.useSessionContext,
      persistent: this.settings.persistSession, warning: this.conversationPersistenceError,
      contextChars: JSON.stringify(this.conversation.context().map((t) => ({ question: t.question, answer: t.answer }))).length, contextBudgetChars: MAX_PROMPT_CHARS,
      summaryChars: this.conversation.summary.length };
  }
}

module.exports = { Store, DEFAULT_SETTINGS, mergeSettings, migrateSettings, TALK_KEYS };
