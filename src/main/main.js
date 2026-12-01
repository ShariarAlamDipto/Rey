'use strict';
// Rey: Electron main process bootstrap (island, card, tray, hotkeys, status, IPC wiring).

const { app, globalShortcut, ipcMain, Tray, Menu, nativeImage, session, dialog, shell, screen, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store, TALK_KEYS, DEFAULT_SETTINGS } = require('./store');
const { OnlineListener } = require('./listen-online');
const { Speech } = require('./speech');
const { VoicePacks, VOICES, STARTER } = require('./voice-packs');
const { HelperClient } = require('./helper-client');
const { Controller } = require('./controller');
const { Driver } = require('./driver');
const { DisplaySelection } = require('./display-selection');
const { createRegionFollower } = require('./region-follower');
const { PcAccess } = require('./pc-access');
const { AppLauncher } = require('./app-launcher');
const { createLogger } = require('./logger');
const { checkStatus, forgetSignIn } = require('./status');
const { sweepCodexRuns } = require('./providers/codex');
const { coalesce } = require('./coalesce');
const { registerWithFallbacks, prettyAccel } = require('./hotkeys');
const { createIsland, createGrabber, createCard, placeCard, clampToWorkArea, createVisual, placeVisual, createOverlay, coverDisplay, createAsk, placeAsk, createStudio, dockToTop, ISLAND_SIZE, ISLAND_DOCK_HEIGHT } = require('./windows');
const { registerStudioIpc } = require('./studio-ipc');
const { LazyVisual } = require('./lazy-visual');
const { isTrustedFrame, isTrustedContents, pageUrl } = require('./trusted-frame');
const { effectiveSafety } = require('./safety-policy');
const { createCloseHitTest } = require('./overlay-hit');
const { createIslandHitTest } = require('./island-hit');
const { useGrabber, refreshScreenIds, invalidateScreenIds } = require('./capture');

app.setName('Rey');
app.setAppUserModelId('Rey');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(boot);
}

const w = { island: null, card: null, overlay: null, studio: null, visual: null, ask: null, grabber: null };
// The overlay is click-through except over the ✕ beside handwriting (see overlay-hit.js).
const closeHit = createCloseHitTest({
  cursor: () => screen.getCursorScreenPoint(),
  bounds: () => (w.overlay && !w.overlay.isDestroyed() && w.overlay.isVisible() ? w.overlay.getBounds() : null),
  setIgnore: (ignore) => { if (w.overlay && !w.overlay.isDestroyed()) w.overlay.setIgnoreMouseEvents(ignore); },
});
// The island is click-through except over its glass dock (see island-hit.js).
const islandHit = createIslandHitTest({
  cursor: () => screen.getCursorScreenPoint(),
  bounds: () => (w.island && !w.island.isDestroyed() && w.island.isVisible() ? w.island.getBounds() : null),
  setIgnore: (ignore) => { if (w.island && !w.island.isDestroyed()) w.island.setIgnoreMouseEvents(ignore); },
  onHover: (over) => send(w.island, 'island:hover', over),
  intervalMs: 25, // half the old 50 ms: the dock answers the pointer sooner (one cursor read per tick)
});
let tray = null;
let buildMenu = null;
let hotkeys = { active: {}, conflicts: [] };
let lastStatus = { level: 'checking', summary: 'Starting…', issues: [] };
let cardHeight = 200;
let cardView = 'home'; // last view main showed, so ⋯ can tell "menu open" from "reply open"
let refs = { store: null, online: null }; // for status reporting
const TALK_KEY_LABELS = Object.freeze({ rctrl: 'Right Ctrl', rshift: 'Right Shift', ralt: 'Right Alt', f8: 'F8', f9: 'F9', f10: 'F10', insert: 'Insert', pause: 'Pause' });

const send = (win, ch, payload) => { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); };

function boot() {
  const userDir = app.getPath('userData');
  const workDir = path.join(userDir, 'workspace');
  const tempDir = path.join(userDir, 'tmp');
  fs.rmSync(tempDir, { recursive: true, force: true }); // sweep leftovers from a crash
  for (const d of [workDir, tempDir]) fs.mkdirSync(d, { recursive: true });
  sweepCodexRuns(workDir); // Codex run folders hold screenshots; a lock or crash can leave one (async, never blocks start)

  const log = createLogger(path.join(userDir, 'logs'));
  // An unexpected error must not leave a bare system dialog: record the full stack in the log
  // and say so on the island. Rey keeps running.
  process.on('uncaughtException', (err) => {
    log(`uncaught exception: ${(err && err.stack) || err}`);
    send(w.island, 'island:state', { state: 'error', error: 'Something went wrong. The details are in Rey\'s log.' });
  });
  process.on('unhandledRejection', (err) => log(`unhandled rejection: ${(err && err.stack) || err}`));
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (d) => { if (d.level === 'warning' || d.level === 'error') log(`renderer ${d.level}: ${d.message} (${d.sourceId}:${d.lineNumber})`); });
    wc.on('render-process-gone', (_ev, d) => log(`renderer gone: ${d.reason}`));
  });
  const store = new Store(userDir);
  const packs = new VoicePacks(path.join(userDir, 'voice-packs'), log);
  const player = createPlayer();
  const speech = new Speech({ tempDir, getSettings: () => store.settings, packs, player, log });
  const desktop = new HelperClient('desktop', { timeoutMs: 10000, log });
  const launcher = new AppLauncher({ log });
  launcher.refresh(); // warm the Start-menu list so the first "open …" is instant
  // Websites open in the user's default browser; web-targets/drive-actions only pass http(s) URLs.
  const openExternal = (url) => (/^https?:\/\//i.test(url) ? shell.openExternal(url) : Promise.reject(new Error('only web links can be opened')));
  const pcAccess = new PcAccess();
  const driver = new Driver({ desktop, log, launcher, openExternal, pcAccess });
  speech.warmUp();
  const online = new OnlineListener({ log, onPhrase: (t) => send(w.island, 'caption', t) });
  online.warmUp();
  const displays = new DisplaySelection(screen);
  refs = { store, online, pcAccess, displays };
  desktop.start();

  // Microphone only for the island, the screen only for the hidden grab page (which main asks for
  // a frame only on an explicit user action); everything else is denied.
  const onlyMedia = (details, type) => Array.isArray(details.mediaTypes) ? details.mediaTypes.length === 1 && details.mediaTypes[0] === type : details.mediaType === type;
  const allowed = (wc, permission, details) => details.isMainFrame === true && (
    (permission === 'media' && isTrustedContents(wc, w.island, 'island/island.html') && details.requestingUrl === pageUrl('island/island.html') && onlyMedia(details, 'audio'))
    || (permission === 'display-capture' && isTrustedContents(wc, w.grabber, 'grab/grab.html') && details.requestingUrl === pageUrl('grab/grab.html') && onlyMedia(details, 'video')));
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => cb(allowed(wc, permission, details)));
  session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) => allowed(wc, permission, details));

  w.island = createIsland(store.settings.islandPos);
  islandHit.start();
  w.card = createCard();
  w.overlay = createOverlay();
  w.grabber = createGrabber();
  useGrabber(w.grabber);
  // Screen ids for the grab page: listed once now (it stalls main ~1 s) and when a screen comes or goes.
  setTimeout(refreshScreenIds, 3000);
  w.overlay.webContents.once('did-finish-load', () => buddyFollow.setEnabled(store.settings.showBuddy));
  const visualView = new LazyVisual({ create: createVisual,
    place: (win, bounds) => bounds ? win.setBounds(clampToWorkArea(bounds)) : placeVisual(win, w.island),
    send, onWindow: (win) => { w.visual = win; } });
  // The Allow pop-up exists only while it is needed (~70 MB otherwise idle in memory).
  const askOpen = () => Boolean(w.ask && !w.ask.isDestroyed());
  const showAsk = (payload, display) => {
    const present = () => { send(w.ask, 'ask:show', payload); placeAsk(w.ask, display); w.ask.showInactive(); w.ask.moveTop(); };
    if (askOpen()) { present(); return; }
    w.ask = createAsk();
    w.ask.webContents.once('did-finish-load', () => { if (askOpen()) present(); });
  };
  const hideAsk = () => { if (askOpen()) w.ask.destroy(); w.ask = null; };
  w.card.on('blur', () => send(w.card, 'card:blur'));

  let regionFollower = null;
  let regionEscapeOwned = false;
  const controller = new Controller({
    store, speech, desktop, driver, online, workDir, log, launcher, openExternal, pcAccess, displays,
    showItemInFolder: (file) => shell.showItemInFolder(file),
    ui: {
      captureChanged: () => send(w.card, 'status', fullStatus(store, speech)),
      accessChanged: () => {
        send(w.card, 'status', fullStatus(store, speech));
        send(w.island, 'island:status', islandStatus());
      },
      island: (ch, p) => {
        send(w.island, ch, p);
        // A failed request may mean the sign-in lapsed: stop trusting the remembered one.
        if (ch === 'island:state' && p?.state === 'error') forgetSignIn();
      },
      card: (view, data = {}, opts = {}) => showCard(view, data, opts),
      hideCard: () => { if (w.card.isVisible()) w.card.hide(); },
      overlay: (ch, p) => send(w.overlay, ch, p),
      visual: (action, p) => visualView.update(action, p),
      coverDisplay: (display) => {
        buddyFollow.pin(display);
        coverDisplay(w.overlay, display);
        // The overlay shares the island's top-most level; keep the island (and a pending Allow) clickable above it.
        w.island.moveTop();
        if (askOpen() && w.ask.isVisible()) w.ask.moveTop();
      },
      ask: showAsk,
      hideAsk,
      // Rey's own windows are left out of screenshots, so handwriting is told where they are.
      reyWindows: () => [
        ...[w.card, w.visual, w.studio].filter((win) => win && !win.isDestroyed() && win.isVisible()).map((win) => win.getBounds()),
        ...(w.island && !w.island.isDestroyed() && w.island.isVisible() ? [{ ...w.island.getBounds(), height: ISLAND_DOCK_HEIGHT }] : []),
      ],
      buddy: (action, p) => send(w.overlay, `buddy:${action}`, p),
      overlayInteractive: (on) => {
        buddyFollow.setSelecting(on);
        if (on) {
          regionFollower?.start();
          if (!regionEscapeOwned) regionEscapeOwned = globalShortcut.register('Escape', () => controller.onRegionCancel());
        } else {
          regionFollower?.stop();
          if (regionEscapeOwned) { globalShortcut.unregister('Escape'); regionEscapeOwned = false; }
        }
        closeHit.setLocked(on); // region selection owns the mouse; afterwards it is click-through again
        w.overlay.setIgnoreMouseEvents(!on);
        w.overlay.setFocusable(on);
        if (on) w.overlay.focus();
      },
    },
  });

  driver.onTakeover = () => controller.revokePcAccess();
  regionFollower = createRegionFollower({
    mode: () => displays.selected,
    current: () => controller.regionDisplay,
    underPointer: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
    move: (display) => controller.moveRegionTo(display),
  });
  controller.ui.regionDragging = (on) => regionFollower.setDragging(on);
  let displayRefreshTimer = null;
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, (_e, display) => {
    const reset = displays.reconcile();
    const affected = [controller.session?.display, controller.regionDisplay].some((d) => d && d.id === display.id);
    if (reset || (event !== 'display-added' && affected)) {
      controller.stopAll({ quiet: true });
      controller.session = null;
      controller.lastShot = null;
      controller.setState('idle', { notice: reset ? 'The selected screen disconnected. Capture now follows your pointer.' : 'The screen layout changed. Capture it again.' });
    }
    invalidateScreenIds();
    clearTimeout(displayRefreshTimer);
    displayRefreshTimer = setTimeout(refreshScreenIds, 150);
    send(w.card, 'status', fullStatus(store, speech));
  });

  // Settings changes, the timer and the card can all ask at once: one check runs at a time.
  const refreshStatus = coalesce(async () => {
    await online.refresh(); // the privacy switch decides fast online vs offline listening
    const prev = lastStatus.summary;
    const engines = speech.engines();
    lastStatus = await checkStatus({ provider: store.settings.provider, settings: store.settings, hotkeys, engines: { ...engines, listen: !online.blocked && ['auto', 'online'].includes(store.settings.listenEngine) ? 'windows-online' : engines.listen } });
    if (lastStatus.summary !== prev) log(`status ${lastStatus.level}: ${lastStatus.summary}`);
    send(w.island, 'island:status', islandStatus());
    send(w.card, 'status', fullStatus(store, speech));
  }, (error) => log(`status check failed: ${error.message}`));

  let talkKeys = startTalkKey(controller, store, log);
  registerIpc({ controller, store, speech, packs, refreshStatus, log,
    retryOnlineListening: () => { online.blocked = null; },
    restartTalkKey:() => { talkKeys.kill(); talkKeys = startTalkKey(controller, store, log); } });
  registerStudioIpc({ ipcMain, dialog, getStudio: () => w.studio, controller });
  hotkeys = registerHotkeys(controller, store);
  controller.stopShortcut = hotkeys.active.stop ? prettyAccel(hotkeys.active.stop) : null;
  createTray(controller);
  w.island.webContents.once('did-finish-load', () => { send(w.island, 'island:status', islandStatus()); refreshStatus(); });
  const timer = setInterval(() => { if (controller.state === 'idle') refreshStatus(); }, 2 * 60 * 1000);
  log(`started version=${app.getVersion()} electron=${process.versions.electron} hotkeys=${JSON.stringify(hotkeys.active)}`);

  app.on('will-quit', () => {
    regionFollower.stop();
    clearTimeout(displayRefreshTimer);
    clearInterval(timer);
    buddyFollow.stop();
    globalShortcut.unregisterAll();
    controller.stopAll({ quiet: true });
    driver.dispose();
    speech.dispose();
    require('./providers/claude-warm').warmPool.dispose();
    desktop.kill();
    online.dispose();
    talkKeys.kill();
    store.flush(); // the last turn's save may still be queued
  });
}

/** Plays WAV audio in the island window; resolves when finished or stopped. */
function createPlayer() {
  const waiting = new Map();
  ipcMain.on('tts:ended', (e, id) => {
    if (e.sender !== w.island?.webContents) return;
    waiting.get(id)?.();
  });
  return {
    play: (wav) => new Promise((resolve) => {
      const id = crypto.randomUUID();
      // One settle per sentence: ack, watchdog or Stop clears the timer and resolves once.
      const settle = () => { if (waiting.delete(id)) { clearTimeout(timer); resolve(); } };
      const timer = setTimeout(settle, 60000);
      waiting.set(id, settle);
      send(w.island, 'tts:play', { id, wav: new Uint8Array(wav) });
    }),
    stop: () => {
      send(w.island, 'tts:stop');
      for (const settle of [...waiting.values()]) settle();
    },
  };
}

function islandStatus() {
  return {
    ...lastStatus,
    hotkeys: Object.fromEntries(Object.entries(hotkeys.active).map(([k, v]) => [k, prettyAccel(v)])),
    talkKey: TALK_KEY_LABELS[refs.store?.settings.talkKey] || 'Right Ctrl',
    pcAccess: { allowed: Boolean(refs.pcAccess?.allowed), stopShortcut: hotkeys.active.stop ? prettyAccel(hotkeys.active.stop) : null },
  };
}

function fullStatus(store, speech) {
  const eng = speech.engines();
  return {
    ...islandStatus(),
    engines: { listen: eng.listen, speak: eng.speak },
    online: { blocked: refs.online?.blocked?.reason || null, engine: store.settings.listenEngine },
    installed: { whisper: Boolean(eng.packs.whisperCli), models: eng.packs.whisperModels.map((m) => m.id), piper: Boolean(eng.packs.piperExe), voices: eng.packs.voices },
    voiceCatalog: Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, v.label])),
    settings: store.settings,
    capture: refs.displays?.status() || { selected: 'pointer', displays: [] },
    conversation: store.conversationStatus?.() || null,
    safety: effectiveSafety(store.settings),
    effectiveConfig: { settings: store.settings, defaults: DEFAULT_SETTINGS, safety: effectiveSafety(store.settings), provenance: store.settingsProvenance },
  };
}

function showCard(view, data, { focus = false } = {}) {
  if (data && data.update && !w.card.isVisible()) return; // late update for a card the user closed
  cardView = view;
  send(w.card, 'card:show', { view, data });
  placeCard(w.card, w.island, cardHeight);
  if (focus) { w.card.show(); w.card.focus(); } else if (!w.card.isVisible()) w.card.showInactive();
}

function openStudio() {
  if (w.studio && !w.studio.isDestroyed()) { w.studio.show(); w.studio.focus(); return; }
  w.studio = createStudio();
  w.studio.on('closed', () => { w.studio = null; });
}

const from = (e, name) => isTrustedFrame(e, w[name], `${name}/${name}.html`);

function registerIpc({ controller, store, speech, packs, refreshStatus, log, restartTalkKey, retryOnlineListening }) {
  // Island
  // Island: tap the pill = stop/interrupt; hold the mic button = talk (mic only while held).
  ipcMain.on('island:tap', (e) => { if (from(e, 'island')) controller.tapIsland(); });
  ipcMain.on('talk:start', (e) => { if (from(e, 'island')) controller.beginTalk({ withScreen: store.settings.buttonSeesScreen }); });
  ipcMain.on('talk:end', (e) => { if (from(e, 'island')) controller.endTalk(); });
  ipcMain.on('island:type', (e) => { if (from(e, 'island')) controller.openComposer(); });
  ipcMain.on('island:capture', (e) => { if (from(e, 'island')) controller.startRegionSelect(); });
  ipcMain.on('island:more', (e) => {
    if (!from(e, 'island')) return;
    // ⋯ closes the menu if it is open; over a reply/composer it switches to the menu instead.
    if (w.card.isVisible() && cardView === 'home') w.card.hide(); else showCard('home', {}, { focus: false });
  });
  ipcMain.on('island:menu', (e) => { if (from(e, 'island') && buildMenu) buildMenu().popup({ window: w.island }); });
  ipcMain.on('app:quit', (e) => { if (from(e, 'island') || from(e, 'card')) app.quit(); });
  ipcMain.on('island:drag', (e, p) => {
    if (!from(e, 'island') || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    // Windows/Electron can round-trip a setPosition call through rounded native bounds.
    // Always supply the canonical size, never read the previous size back into a move.
    // The dock lives on the top edge: dragging slides it along (and onto another display's top).
    w.island.setBounds(dockToTop(p.x + ISLAND_SIZE.width / 2, p.y));
    if (w.card.isVisible()) placeCard(w.card, w.island, cardHeight);
  });
  ipcMain.on('island:hit-rect', (e, rect) => { if (from(e, 'island')) islandHit.setRect(rect); });
  ipcMain.on('island:hold', (e, on) => { if (from(e, 'island') && typeof on === 'boolean') islandHit.setHeld(on); });
  ipcMain.on('island:dragEnd', (e) => {
    if (!from(e, 'island')) return;
    const b = w.island.getBounds();
    store.updateSettings({ islandPos: { cx: b.x + b.width / 2, y: b.y } });
  });
  ipcMain.on('audio:done', (e, p) => { if (from(e, 'island') && p && typeof p.sessionId === 'string') controller.onAudio({ sessionId: p.sessionId, wav: p.wav }); });
  ipcMain.on('audio:silent', (e, p) => { if (from(e, 'island') && p) controller.onNoSpeech({ sessionId: String(p.sessionId) }); });
  ipcMain.on('audio:error', (e, msg) => { if (from(e, 'island')) controller.onAudioError(msg); });

  // Card
  ipcMain.on('card:height', (e, h) => {
    if (!from(e, 'card') || !Number.isFinite(h)) return;
    cardHeight = h;
    if (w.card.isVisible()) placeCard(w.card, w.island, cardHeight);
  });
  ipcMain.on('card:hide', (e) => { if (from(e, 'card')) w.card.hide(); });
  ipcMain.on('ask:text', (e, p) => { if (from(e, 'card') && p && typeof p.question === 'string') controller.askTyped(p.question, p.includeScreen !== false); });
  ipcMain.on('mic:toggle', (e) => { if (from(e, 'card')) controller.toggleTalk(); });
  ipcMain.on('privacy:speech', (e) => { if (from(e, 'card')) shell.openExternal('ms-settings:privacy-speech'); });
  ipcMain.on('stop', (e) => { if (from(e, 'card')) controller.revokePcAccess(); });
  ipcMain.handle('pc-access:grant', (e) => from(e, 'card') ? controller.grantPcAccess() : { ok: false });
  ipcMain.handle('pc-access:revoke', (e) => {
    if (!from(e, 'card')) return { ok: false };
    controller.revokePcAccess();
    return { ok: true };
  });
  ipcMain.on('region:start', (e) => { if (from(e, 'card')) { w.card.hide(); controller.startRegionSelect(); } });
  ipcMain.handle('capture:select-display', (e, id) => from(e, 'card') && typeof id === 'string'
    ? controller.selectDisplay(id) : { ok: false });
  ipcMain.on('task:start', (e) => { if (from(e, 'card')) controller.startTask(); });
  ipcMain.on('task:decline', (e) => { if (from(e, 'card')) controller.declineTask(); });
  ipcMain.on('session:new', (e) => { if (from(e, 'card')) controller.startAnotherSession(); });
  ipcMain.handle('sessions:list', (e) => {
    if (!from(e, 'card')) return { ok: false };
    try { return { ok: true, sessions: store.listConversations() }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle('sessions:load', (e, id) => from(e, 'card') && typeof id === 'string' ? controller.loadConversation(id) : { ok: false });
  ipcMain.handle('sessions:delete', (e, id) => {
    if (!from(e, 'card') || typeof id !== 'string') return { ok: false };
    try { return { ok: true, sessions: store.deleteConversation(id) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle('session:compact', (e) => from(e, 'card') ? controller.compressContext() : { ok: false });
  ipcMain.on('task:approve', (e, ok) => { if (from(e, 'card')) controller.resolveApproval(ok === true); });
  ipcMain.on('ask:answer', (e, ok) => { if (from(e, 'ask')) controller.answerAsk(ok === true); });
  ipcMain.on('studio:open', (e) => { if (from(e, 'card')) openStudio(); });
  ipcMain.on('copy:text', (e, text) => { if (from(e, 'card') && typeof text === 'string') clipboard.writeText(text.slice(0, 20000)); });
  ipcMain.on('open:data', (e) => { if (from(e, 'card')) shell.openPath(app.getPath('userData')); });
  // PDF tool: the card asks; main decides what is saved and where (no paths from the renderer).
  ipcMain.handle('pdf:save-solution', async (e) => (from(e, 'card') ? controller.savePdfOfLastSolution() : { ok: false, error: 'Not allowed.' }));
  ipcMain.on('pdf:show', (e) => { if (from(e, 'card')) controller.showLastPdf(); });
  ipcMain.handle('status:get', (e) => (from(e, 'card') ? fullStatus(store, speech) : null));
  ipcMain.handle('status:refresh', async (e) => { if (from(e, 'card')) { forgetSignIn(); await refreshStatus(); } return from(e, 'card') ? fullStatus(store, speech) : null; });
  ipcMain.handle('settings:set', async (e, patch) => {
    if (!from(e, 'card')) return null;
    let res;
    try { res = store.updateSettings(patch); }
    catch (error) { log(`settings not saved: ${error.message}`); return { settings: store.settings, rejected: [], error: 'Could not save settings (the settings file could not be written).' }; }
    if (patch && ('voiceHotkey' in patch)) { globalShortcut.unregisterAll(); hotkeys = registerHotkeys(controller, store); }
    if (patch && ('talkKey' in patch)) restartTalkKey();
    if (patch && ('listenEngine' in patch)) retryOnlineListening(); // try online again after a settings change
    if (patch && ('showBuddy' in patch)) buddyFollow.setEnabled(store.settings.showBuddy);
    if (patch && ('provider' in patch || 'claudePath' in patch || 'codexPath' in patch)) forgetSignIn();
    if (patch && ('provider' in patch || 'voiceHotkey' in patch)) refreshStatus();
    return res;
  });
  ipcMain.handle('history:get', (e) => (from(e, 'card') ? store.history.slice(-50) : []));
  ipcMain.handle('history:clear', (e) => { if (from(e, 'card')) { controller.stopAll({ quiet: true }); controller.cancelBackgroundCompaction(); controller.activeTask = null; store.clearHistory(); } return true; });
  ipcMain.handle('voices:windows', (e) => (from(e, 'card') ? speech.listWindowsVoices() : []));
  ipcMain.handle('voice:preview', (e) => (from(e, 'card') ? speech.speak('Hi, I\'m Rey. Tap me and ask me anything about your screen.') : null));
  ipcMain.handle('packs:install', async (e, ids) => {
    if (!from(e, 'card')) return { ok: false };
    const list = Array.isArray(ids) && ids.length ? ids.filter((x) => typeof x === 'string').slice(0, 10) : [...STARTER];
    try {
      await packs.install(list, (p) => send(w.card, 'packs:progress', p));
      speech.ensurePiper();
      await refreshStatus();
      return { ok: true };
    } catch (err) {
      log(`voice pack install failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // Visual card
  ipcMain.on('visual:undo', (e) => { if (from(e, 'visual')) controller.undoVisual(); });
  ipcMain.on('visual:close', (e) => { if (from(e, 'visual')) controller.closeVisual(); });
  ipcMain.on('visual:askPart', (e, part) => { if (from(e, 'visual') && part && typeof part.id === 'string') controller.askAboutPart(part); });
  ipcMain.on('visual:studio', (e) => {
    const v = controller.currentVisual();
    if (!from(e, 'visual') || !v || v.kind !== '3d') return;
    const payload = { title: v.title, objects: v.objects };
    const fresh = !w.studio || w.studio.isDestroyed();
    openStudio();
    if (fresh) w.studio.webContents.once('did-finish-load', () => setTimeout(() => send(w.studio, 'studio:scene', payload), 300));
    else send(w.studio, 'studio:scene', payload);
  });

  // Overlay
  ipcMain.on('region:done', (e, drag) => { if (from(e, 'overlay')) controller.onRegionDone(drag); });
  ipcMain.on('region:cancel', (e) => { if (from(e, 'overlay')) controller.onRegionCancel(); });
  ipcMain.on('region:dragging', (e, on) => { if (from(e, 'overlay') && typeof on === 'boolean') controller.setRegionDragging(on); });
  // The overlay lets clicks through except while the pointer is over a writing's ✕ button.
  ipcMain.on('overlay:close-targets', (e, list) => { if (from(e, 'overlay')) closeHit.setTargets(list); });
  ipcMain.on('overlay:writing-closed', (e, id) => {
    if (from(e, 'overlay') && typeof id === 'string' && id.length <= 64) controller.onWritingClosed(id);
  });
}

function registerHotkeys(controller, store) {
  const result = registerWithFallbacks((accel, fn) => globalShortcut.register(accel, fn), {
    voice: () => controller.toggleTalk(),
    type: () => controller.openComposer(),
    region: () => controller.startRegionSelect(),
    dictate: () => controller.toggleDictation(),
    stop: () => controller.revokePcAccess(),
    studio: () => openStudio(),
  }, { voice: store.settings.voiceHotkey });
  send(w.island, 'island:status', islandStatus());
  return result;
}

function createTray(controller) {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'renderer', 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Rey');
  const label = (text, name) => `${text}${hotkeys.active[name] ? `   ${prettyAccel(hotkeys.active[name])}` : ''}`;
  const build = () => Menu.buildFromTemplate([
    { label: label('Talk to Rey (start/stop)', 'voice'), click: () => controller.toggleTalk() },
    { label: label('Type to Rey', 'type'), click: () => controller.openComposer() },
    { label: label('Ask about a region', 'region'), click: () => controller.startRegionSelect() },
    { label: label('Dictate into an app', 'dictate'), click: () => controller.toggleDictation() },
    { label: label('3D Studio', 'studio'), click: openStudio },
    { type: 'separator' },
    { label: label('Stop and revoke PC access', 'stop'), click: () => controller.revokePcAccess() },
    { label: 'Settings & voices', click: () => showCard('settings', {}, { focus: true }) },
    { label: 'Start another session', click: () => controller.startAnotherSession() },
    { label: 'Show / hide island', click: () => (w.island.isVisible() ? w.island.hide() : w.island.showInactive()) },
    { label: 'Move island to top centre', click: () => {
      w.island.setBounds(dockToTop());
      w.island.showInactive();
    } },
    { type: 'separator' },
    { label: 'Quit Rey', click: () => app.quit() },
  ]);
  buildMenu = build;
  tray.setContextMenu(build());
  tray.on('click', () => showCard('home', {}, { focus: true }));
  tray.on('right-click', () => tray.setContextMenu(build()));
}

/**
 * Hold-to-talk key (default Right Ctrl): held alone = Rey listens and sees the screen;
 * released = send. Used inside a shortcut (e.g. Right Ctrl + C) = ignored.
 */
function startTalkKey(controller, store, log) {
  const keys = new HelperClient('keys', {
    timeoutMs: 15000,
    log,
    onEvent: (e) => {
      if (e.event === 'arm') controller.armTalk();
      else if (e.event === 'disarm') controller.disarmTalk();
      else if (e.event === 'down') controller.beginTalk({ withScreen: true });
      else if (e.event === 'up') controller.endTalk();
      else if (e.event === 'cancel') controller.cancelTalk();
    },
  });
  keys.request('watchKeys', { vk: TALK_KEYS[store.settings.talkKey] || TALK_KEYS.rctrl, holdMs: 150 })
    .then((r) => log(`talk key watcher: ${r.ok ? store.settings.talkKey : r.reason}`));
  return keys;
}

/**
 * Feeds the mouse position to the cursor buddy (~30 updates/s, only when it moves) and keeps
 * the click-through overlay on the display the mouse is on. While Rey is pointing or drawing
 * on a display, the overlay stays there (pinned) so marks don't jump between monitors.
 */
const buddyFollow = (() => {
  let timer = null;
  let last = { x: NaN, y: NaN };
  let displayId = null;
  let pinnedUntil = 0;
  let selecting = false;
  const tick = () => {
    if (!w.overlay || w.overlay.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(pt);
    if (!selecting && d.id !== displayId && Date.now() > pinnedUntil) { coverDisplay(w.overlay, d); displayId = d.id; }
    if (pt.x === last.x && pt.y === last.y) return;
    last = pt;
    const b = w.overlay.getBounds();
    send(w.overlay, 'buddy:cursor', { x: pt.x - b.x, y: pt.y - b.y });
  };
  return {
    setEnabled(on) {
      clearInterval(timer);
      timer = null;
      send(w.overlay, 'buddy:visible', Boolean(on));
      if (on) { last = { x: NaN, y: NaN }; timer = setInterval(tick, 33); tick(); }
    },
    pin(display) { displayId = display.id; pinnedUntil = Date.now() + 20000; },
    setSelecting(on) { selecting = on; },
    stop() { clearInterval(timer); timer = null; },
  };
})();
