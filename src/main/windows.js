'use strict';
// Window factory. All renderers are sandboxed and context-isolated with a narrow preload.
// Island, card and overlay are excluded from screen captures via content protection.

const { BrowserWindow, screen } = require('electron');
const path = require('node:path');
const { islandLeft, savedCentre } = require('./island-place');

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload');
// The island window is a transparent strip along the top edge: the glass dock hangs inside it
// (ISLAND_DOCK_HEIGHT tall when revealed) with room below for magnified icons, labels and glow.
const ISLAND_SIZE = Object.freeze({ width: 360, height: 120 });
const ISLAND_DOCK_HEIGHT = 42;
const ASK_SIZE = Object.freeze({ width: 560, height: 72 });
const CARD_WIDTH = 440;
const CARD_MAX_HEIGHT = 600;
const GAP = 8;

function securePrefs(preload) {
  return {
    preload: path.join(PRELOAD, preload),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    spellcheck: false,
    backgroundThrottling: false,
  };
}

function lockNavigation(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

/** Keeps a rectangle fully inside the work area of the display it is mostly on. */
function clampToWorkArea(rect) {
  return clampToArea(rect, screen.getDisplayMatching(rect).workArea);
}

function clampToArea(rect, wa) {
  return {
    ...rect,
    x: Math.round(Math.min(Math.max(rect.x, wa.x), wa.x + wa.width - rect.width)),
    y: Math.round(Math.min(Math.max(rect.y, wa.y), wa.y + wa.height - rect.height)),
  };
}

/** Island bounds centred at cx (default: the primary display's middle), pinned to the top of its display. */
function dockToTop(cx, y) {
  const primary = screen.getPrimaryDisplay().workArea;
  const point = {
    x: Math.round(Number.isFinite(cx) ? cx : primary.x + primary.width / 2),
    y: Math.round(Number.isFinite(y) ? y : primary.y),
  };
  const area = screen.getDisplayNearestPoint(point).workArea;
  return { ...ISLAND_SIZE, x: islandLeft(point.x, ISLAND_SIZE.width, area), y: area.y };
}

/** The island: Rey's always-visible home. Never takes keyboard focus from your app. */
function createIsland(savedPos) {
  const start = dockToTop(savedCentre(savedPos), savedPos && savedPos.y);
  const win = new BrowserWindow({
    ...start,
    thickFrame: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    hasShadow: false,
    title: 'Rey',
    webPreferences: securePrefs('island.js'),
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  // Click-through until the pointer is over the dock itself (main polls the cursor: island-hit.js).
  win.setIgnoreMouseEvents(true);
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'island', 'island.html'));
  win.once('ready-to-show', () => { win.setBounds(start); win.showInactive(); });
  return win;
}

/** Hidden page that takes screenshots off the main thread (see capture.js). Never shown. */
function createGrabber() {
  const win = new BrowserWindow({
    width: 64, height: 64, show: false, frame: false, skipTaskbar: true, focusable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, backgroundThrottling: false },
  });
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'grab', 'grab.html'));
  return win;
}

function createCard() {
  const win = new BrowserWindow({
    width: CARD_WIDTH,
    height: 200,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    title: 'Rey',
    webPreferences: securePrefs('card.js'),
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setContentProtection(true);
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'card', 'card.html'));
  return win;
}

/**
 * Where the card goes: under the island, or above it when it fits there and not below. When it
 * fits on neither side it takes the roomier side and gets shorter (it scrolls), so it never
 * covers the island: a card lying on top of the island swallowed clicks meant for its buttons.
 */
function cardPlacement(ib, wa, height) {
  const want = Math.round(Math.min(CARD_MAX_HEIGHT, Math.max(96, height || 200)));
  const roomBelow = wa.y + wa.height - (ib.y + ib.height + GAP);
  const roomAbove = ib.y - GAP - wa.y;
  const below = want <= roomBelow || (want > roomAbove && roomBelow >= roomAbove);
  const h = Math.max(96, Math.min(want, below ? roomBelow : roomAbove));
  const y = below ? ib.y + ib.height + GAP : ib.y - GAP - h;
  return clampToArea({ width: CARD_WIDTH, height: h, x: ib.x + ib.width / 2 - CARD_WIDTH / 2, y }, wa);
}

function placeCard(card, island, height) {
  // Measure from the dock itself, not the taller transparent window it hangs in.
  const ib = { ...island.getBounds(), height: ISLAND_DOCK_HEIGHT };
  card.setBounds(cardPlacement(ib, screen.getDisplayMatching(ib).workArea, height));
}

/** Floating card for Rey's 3D models and diagrams. Movable, resizable, never steals focus on show. */
function createVisual() {
  const win = new BrowserWindow({
    width: 560,
    height: 470,
    minWidth: 320,
    minHeight: 260,
    frame: false,
    transparent: true,
    resizable: true,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    title: 'Rey visual',
    webPreferences: securePrefs('visual.js'),
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setContentProtection(true);
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'visual', 'visual.html'));
  return win;
}

/** First placement: right side of the island's display, vertically centred. */
function placeVisual(win, island) {
  const wa = screen.getDisplayMatching(island.getBounds()).workArea;
  const b = win.getBounds();
  win.setBounds(clampToWorkArea({ ...b, x: wa.x + wa.width - b.width - 24, y: wa.y + Math.round((wa.height - b.height) / 2) }));
}

function createOverlay() {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    hasShadow: false,
    webPreferences: securePrefs('overlay.js'),
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true); // click-through; main lets clicks in only over a writing's ✕ (overlay-hit.js)
  win.setContentProtection(true);
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'overlay', 'overlay.html'));
  return win;
}

/**
 * Puts the overlay over one display's work area (DIP), never over the taskbar: a top-most window
 * the size of the whole monitor makes Windows treat it as a full-screen app, which drops the
 * taskbar from the top and switches the display into full-screen mode. The page draws in
 * display-local coordinates, so it is told where its corner sits on the display.
 */
function coverDisplay(win, display) {
  const area = display.workArea;
  win.setBounds(area);
  win.webContents.send('overlay:origin', { x: area.x - display.bounds.x, y: area.y - display.bounds.y });
  if (!win.isVisible()) win.showInactive();
}

/**
 * The Allow pop-up. Not focusable on purpose: clicking Allow must not move keyboard focus
 * away from the app Rey is about to type into.
 */
function createAsk() {
  const win = new BrowserWindow({
    ...ASK_SIZE,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    hasShadow: false,
    title: 'Rey needs your OK',
    webPreferences: securePrefs('ask.js'),
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'ask', 'ask.html'));
  return win;
}

/** Bottom centre of the display Rey is working on, just above the taskbar. */
function placeAsk(win, display) {
  const wa = (display || screen.getPrimaryDisplay()).workArea;
  win.setBounds({ ...ASK_SIZE, x: Math.round(wa.x + (wa.width - ASK_SIZE.width) / 2), y: wa.y + wa.height - ASK_SIZE.height - 28 });
}

function createStudio() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    title: 'Rey 3D Studio',
    backgroundColor: '#14161c',
    show: false,
    webPreferences: securePrefs('studio.js'),
  });
  lockNavigation(win);
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(RENDERER, 'studio', 'studio.html'));
  win.once('ready-to-show', () => win.show());
  return win;
}

module.exports = { createIsland, createGrabber, createCard, placeCard, cardPlacement, clampToWorkArea, createVisual, placeVisual, createOverlay, coverDisplay, createAsk, placeAsk, createStudio, dockToTop, ISLAND_SIZE, ISLAND_DOCK_HEIGHT };
