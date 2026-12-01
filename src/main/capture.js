'use strict';
// One-shot screen capture of the display under the pointer. Only called from an explicit
// user action (hotkey or button); there is no background or periodic capture.
// Rey's own windows use content protection, so they are excluded from captures.

const { desktopCapturer, nativeImage, screen } = require('electron');
const { regionToImageCrop, fitWithin } = require('./geometry');

const MODEL_MAX_SIDE = 1568;
const GRAB_TIMEOUT_MS = 4000;

// desktopCapturer.getSources holds Rey's main thread for 0.5-1.4 s on this PC, even without
// thumbnails (scripts/press-latency.js), so it never runs on a press: screen ids are listed once
// (at start, and when displays change) and each screenshot is one video frame taken in a hidden
// page (renderer/grab). getSources with a thumbnail stays as the fallback.
const sourceIds = new Map(); // display id -> desktop source id; never substitute another display
let grabber = null;
let sourceGeneration = 0;
function invalidateScreenIds() { sourceGeneration++; sourceIds.clear(); }

/** The hidden grab page (windows.js createGrabber), or null to always use the fallback. */
function useGrabber(win) { grabber = win; }

/** Lists the screens' source ids in the background. Call at start and on display changes. */
async function refreshScreenIds() {
  const generation = ++sourceGeneration;
  sourceIds.clear();
  try {
    const list = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    if (generation !== sourceGeneration) return;
    const displays = screen.getAllDisplays();
    for (const src of list) if (src.display_id && displays.some((d) => String(d.id) === String(src.display_id))) sourceIds.set(String(src.display_id), src.id);
    if (list.length === 1 && displays.length === 1) sourceIds.set(String(displays[0].id), list[0].id);
  } catch {
    if (generation === sourceGeneration) sourceIds.clear(); // the fallback still captures
  }
}

/** Returns the display under the pointer and the pointer position normalised to it. */
function displayUnderCursor() {
  const point = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(point);
  const b = display.bounds;
  const cursor = { x: (point.x - b.x) / b.width, y: (point.y - b.y) / b.height };
  return { display, cursor };
}

/** Rough check for black/blank frames (protected content, locked screen, capture failure). */
function looksBlank(image) {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const step = Math.max(1, Math.floor((width * height) / 4000));
  let max = 0;
  for (let i = 0; i < width * height; i += step) {
    const o = i * 4;
    max = Math.max(max, bitmap[o], bitmap[o + 1], bitmap[o + 2]);
    if (max > 12) return false;
  }
  return true;
}

/**
 * Captures a display, optionally cropped to a display-local DIP region.
 * @param {Electron.Display} display
 * @param {{x:number,y:number,width:number,height:number} | null} region
 * @returns {Promise<{ok:true, jpeg:Buffer, size:{width:number,height:number}} | {ok:false, error:string}>}
 */
async function captureDisplay(display, region = null, { exactSize = null } = {}) {
  const generation = sourceGeneration;
  const current = () => screen.getAllDisplays().find((d) => String(d.id) === String(display.id));
  const unchanged = () => {
    const d = current();
    return d && d.scaleFactor === display.scaleFactor
      && ['x', 'y', 'width', 'height'].every((key) => d.bounds[key] === display.bounds[key]) && d.rotation === display.rotation;
  };
  if (!unchanged()) return { ok: false, error: 'This screen was disconnected or its layout changed. Capture it again.' };
  const shot = await grabFrame(display, region, exactSize).catch(() => null);
  if (!unchanged() || generation !== sourceGeneration) return { ok: false, error: 'The display layout changed during capture. Capture it again.' };
  const result = shot || await captureWithElectron(display, region, { exactSize });
  if (!unchanged() || generation !== sourceGeneration) return { ok: false, error: 'The display layout changed during capture. Capture it again.' };
  return result;
}

/** One frame from the hidden grab page. null = not available, use the fallback. */
async function grabFrame(display, region, exactSize) {
  const sourceId = sourceIds.get(String(display.id));
  if (!grabber || grabber.isDestroyed() || !sourceId) return null;
  const px = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
  const crop = region
    ? { x: region.x / display.size.width, y: region.y / display.size.height, width: region.width / display.size.width, height: region.height / display.size.height }
    : { x: 0, y: 0, width: 1, height: 1 };
  const target = outputSize({ width: Math.round(crop.width * px.width), height: Math.round(crop.height * px.height) }, region, exactSize);
  const req = { sourceId, maxWidth: px.width, maxHeight: px.height, crop, outWidth: target.width, outHeight: target.height, quality: 0.85, timeoutMs: GRAB_TIMEOUT_MS - 500 };
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), GRAB_TIMEOUT_MS); });
  const url = await Promise.race([grabber.webContents.executeJavaScript(`grabScreen(${JSON.stringify(req)})`), timeout]).finally(() => clearTimeout(timer));
  if (typeof url !== 'string' || !url.startsWith('data:image/jpeg;base64,')) return null;
  const jpeg = Buffer.from(url.slice('data:image/jpeg;base64,'.length), 'base64');
  const image = nativeImage.createFromBuffer(jpeg);
  if (image.isEmpty()) return null;
  if (looksBlank(image)) return { ok: false, error: 'The capture came back blank (protected content or a locked screen). Nothing was sent.' };
  return { ok: true, jpeg, size: target };
}

/** Output size for the model: an exact talk-mode size, else the longest side capped. */
function outputSize(size, region, exactSize) {
  const scale = exactSize && !region ? Math.min(1, exactSize.width / size.width, exactSize.height / size.height) : null;
  return scale === null ? fitWithin(size, MODEL_MAX_SIDE) : { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

async function captureWithElectron(display, region = null, { exactSize = null } = {}) {
  const pxSize = {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
  };
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: pxSize });
  } catch (err) {
    return { ok: false, error: `Screen capture failed: ${err.message}` };
  }
  const live = screen.getAllDisplays();
  const source = sources.find((s) => String(s.display_id) === String(display.id))
    || (sources.length === 1 && live.length === 1 && String(live[0].id) === String(display.id) ? sources[0] : null);
  if (!source || source.thumbnail.isEmpty()) return { ok: false, error: 'Could not capture this display.' };

  let image = source.thumbnail;
  if (region) image = image.crop(regionToImageCrop(region, display.size, image.getSize()));
  if (looksBlank(image)) return { ok: false, error: 'The capture came back blank (protected content or a locked screen). Nothing was sent.' };

  // exactSize: a computer-use resolution matched to the display's aspect ratio (talk mode).
  const target = outputSize(image.getSize(), region, exactSize);
  const resized = image.resize({ width: target.width, height: target.height, quality: 'best' });
  return { ok: true, jpeg: resized.toJPEG(85), size: target };
}

module.exports = { displayUnderCursor, captureDisplay, useGrabber, refreshScreenIds, invalidateScreenIds };
