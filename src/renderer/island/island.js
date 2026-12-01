'use strict';
/* global rey, Recorder, DockSpring */
// The island: a glass dock hanging from the top edge, tucked away until the pointer reaches
// it, glowing while Rey works. Hold 🎤 (or the talk key) = talk, tap = interrupt,
// ⌨ = type, ⋯ = card, drag = slide along the edge, right-click = menu. Records the mic only
// while talking and plays Rey's voice.

const $ = (id) => document.getElementById(id);
const island = $('island');
const sub = $('sub');
const wave = $('wave').getContext('2d');

const SUBTEXT = {
  listening: 'Listening… let go to send',
  dictating: 'Dictating… press again to type it',
  transcribing: 'Got it…',
  thinking: 'Thinking…',
  speaking: 'Speaking… tap to interrupt',
  driving: 'Working · move mouse to stop',
  countdown: 'Starting… tap to cancel',
};

// States in which Rey is busy: the rim glows while the dock stays tucked away.
const WORKING = new Set(['listening', 'dictating', 'transcribing', 'thinking', 'speaking', 'driving', 'countdown', 'confirming']);

let status = { level: 'checking', summary: 'Starting…', issues: [], hotkeys: {} };
let state = 'idle';
let noticeTimer = null;

// ---- Status & state -----------------------------------------------------------
function idleText() {
  if (status.level === 'offline') return status.summary || 'Offline';
  if (status.level === 'checking') return 'Checking…';
  return `Hold ${status.talkKey || 'Right Ctrl'} or the mic to talk`;
}

function setSub(text, { sticky = true } = {}) {
  clearTimeout(noticeTimer);
  sub.textContent = text;
  if (!sticky) noticeTimer = setTimeout(() => { if (state === 'idle' || state === 'error') sub.textContent = idleText(); }, 5000);
}

function updateTitle() {
  const keys = status.hotkeys || {};
  island.title = [
    status.summary,
    ...(status.pcAccess?.allowed ? ['PC access is ON (Ctrl+Alt+Q stops and revokes)'] : []),
    ...(status.issues || []).map((i) => `• ${i}`),
    '',
    `Talk about your screen: hold ${status.talkKey || 'Right Ctrl'}`,
    'Talk (voice only): hold the mic',
    `Type: the keyboard button${keys.type ? ` or ${keys.type}` : ''}`,
    `Capture the screen: the capture button${keys.region ? ` or ${keys.region}` : ''} (drag for part, click for all)`,
    `Stop: tap me${keys.stop ? ` or ${keys.stop}` : ''}`,
    'Drag to move · right-click for menu',
  ].join('\n');
}

rey.on('island:status', (s) => {
  status = s;
  // PC access is a safety indicator: with no text on the island, it is an ember ring on the orb.
  document.body.classList.toggle('pc-on', Boolean(s.pcAccess?.allowed));
  island.dataset.level = s.level;
  document.body.dataset.level = s.level; // CSS keys state colours off body (cheaper than body:has())
  updateTitle();
  if (state === 'idle') setSub(idleText());
});

rey.on('island:state', (p) => {
  state = p.state;
  island.dataset.state = p.state;
  document.body.dataset.state = p.state;
  island.classList.toggle('working', WORKING.has(p.state));
  document.body.classList.toggle('working', WORKING.has(p.state));
  // Listening ended some other way (stop, timeout): a tapped-on mic is off again.
  if (p.state !== 'listening' && micLatched) { micLatched = false; if (!micHeld) micBtn.classList.remove('held'); settleDock(); }
  if (p.state === 'listening' && micLatched) { setSub('Listening… tap the mic again to send'); return; }
  if (p.state === 'error') { setSub(p.error || 'Something went wrong', { sticky: false }); island.title = p.error || ''; return; }
  if (p.state === 'idle') { if (p.notice) setSub(p.notice, { sticky: false }); else setSub(idleText()); updateTitle(); return; }
  if (p.state === 'driving' && p.progress) {
    const pr = p.progress;
    setSub(pr.phase === 'approval' ? 'Waiting for your OK' : `Step ${pr.step} · move mouse to stop`);
    return;
  }
  if (p.state === 'dictating' && p.target) { setSub(`Dictating into ${p.target}…`); return; }
  if (p.state === 'listening') { setSub(p.withScreen ? 'Listening + seeing screen… let go to send' : SUBTEXT.listening); return; }
  setSub(p.text || SUBTEXT[p.state] || p.state);
});

// Live words while you talk (online dictation) and Rey's current sentence while it speaks.
rey.on('caption', (sentence) => { if (['speaking', 'driving', 'listening', 'dictating'].includes(state)) setSub(sentence); });

// ---- Dock: reveal, click-through and magnification ------------------------------------
// The window is click-through except over the dock: this page reports where the dock is and
// main watches the cursor (island-hit.js), telling us when the pointer reaches it. So the
// transparent space around the tucked-away rim never blocks the apps beneath it.
const icons = Array.from(document.querySelectorAll('.mini'));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const HOVER_INTENT_MS = 60; // brushing past the top edge does not pop the dock open
const LEAVE_GRACE_MS = 450;
const OVERFLOW_PX = 8;       // magnified icons hang a little below the glass
const pill = $('pill');
let hovering = false;
let peekUntil = 0;
let openTimer = null;
let closeTimer = null;

const busy = () => Boolean(press) || micHeld || micLatched;
const isExpanded = () => document.body.classList.contains('expanded');

/** Tells main which part of the window takes the mouse: the pill when tucked, the dock when shown.
 *  Measured from layout, not the (mid-animation, scaled) on-screen boxes. */
function reportHitRect() {
  // A dock shown by itself (a notice after a reply) is only to be read: the apps under it (a
  // browser's tabs and address bar) keep their clicks. Pointing at the pill makes it usable.
  const el = isExpanded() && (hovering || busy()) ? island : pill;
  const width = el.offsetWidth;
  rey.hitRect({ x: (window.innerWidth - width) / 2, y: 0, width, height: el.offsetHeight + (isExpanded() ? OVERFLOW_PX : 0) });
}
function setExpanded(on) {
  if (on === isExpanded()) return;
  document.body.classList.toggle('expanded', on);
  reportHitRect();
}

function maybeCollapse() {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    if (hovering || busy()) return;
    const left = peekUntil - Date.now();
    if (left > 0) { closeTimer = setTimeout(maybeCollapse, left); return; }
    setExpanded(false);
  }, LEAVE_GRACE_MS);
}
/** After a press or a latched mic ends: let go of the mouse and tuck away unless hovered. */
function settleDock() { pressing = false; rey.hold(busy()); if (!hovering && !busy()) maybeCollapse(); }

rey.on('island:hover', (over) => {
  hovering = over === true;
  reportHitRect();
  clearTimeout(openTimer);
  if (hovering) openTimer = setTimeout(() => { if (hovering) setExpanded(true); }, isExpanded() ? 0 : HOVER_INTENT_MS);
  else { pointerX = Infinity; startMagnify(); maybeCollapse(); }
});
let pressing = false; // any press on this window, until its release (or until it turns out to be lost)
window.addEventListener('pointerdown', () => { pressing = true; rey.hold(true); }); // keep the mouse for the whole press

// Icons grow toward the pointer and settle on springs (see dock-spring.js).
let pointerX = Infinity;
let springs = icons.map(() => ({ size: DockSpring.BASE, velocity: 0 }));
let magnifying = false;
let lastFrame = 0;
// Icon centres at rest, measured once when a magnification starts from rest. Reading layout
// inside the frame loop, right after writing sizes, forced a synchronous layout per icon per frame.
let centres = [];
const atRest = () => springs.every((s) => s.size === DockSpring.BASE && s.velocity === 0);
function measureCentres() { centres = icons.map((btn) => { const r = btn.getBoundingClientRect(); return r.left + r.width / 2; }); }
function magnify(now) {
  const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
  lastFrame = now;
  let moving = false;
  springs = icons.map((btn, i) => {
    const target = reduceMotion.matches ? DockSpring.BASE : DockSpring.targetSize(pointerX - centres[i]);
    const stepped = DockSpring.stepSpring(springs[i], target, dt);
    const next = DockSpring.settled(stepped, target) ? { size: target, velocity: 0 } : stepped;
    if (next.velocity !== 0) moving = true;
    if (next.size !== springs[i].size || !btn.style.width) btn.style.width = btn.style.height = `${next.size.toFixed(2)}px`;
    return next;
  });
  if (moving) requestAnimationFrame(magnify); else { magnifying = false; lastFrame = 0; reportHitRect(); }
}
function startMagnify() {
  if (magnifying) return;
  if (atRest() || centres.length !== icons.length) measureCentres();
  magnifying = true;
  requestAnimationFrame(magnify);
}
island.addEventListener('mousemove', (e) => { pointerX = e.clientX; startMagnify(); });
island.addEventListener('mouseleave', () => { pointerX = Infinity; startMagnify(); });

// ---- Pointer ------------------------------------------------------------------------
// After another Rey window takes keyboard focus, Windows can swallow the PRESS on this
// never-focused window, and Chromium then delivers the RELEASE to whatever was pressed
// before. So every action is decided on the release, at the element actually under the
// pointer, and a release whose press went missing still counts as a tap.
const micBtn = $('micBtn');
const TAP_MS = 350;
const BUTTON_ACTIONS = { typeBtn: () => rey.type(), captureBtn: () => rey.capture(), moreBtn: () => rey.more(), quitBtn: () => rey.quit() };
const under = (e) => document.elementFromPoint(e.clientX, e.clientY);
let press = null;       // a press on the island body (tap or drag)
let micHeld = false;    // 🎤 is being held down
let micLatched = false; // 🎤 tapped: listening until the next tap
let micDownAt = 0;
let micSentOnPress = false; // the second tap already sent on its press; ignore its release

// 🎤: hold to talk and let go to send, OR tap once to start and tap again to send.
// The mic is never on otherwise.
function micDown(e) {
  if (micLatched) { micLatched = false; micSentOnPress = true; micBtn.classList.remove('held'); rey.talkEnd(); return; } // second tap sends
  if (micHeld) return;
  micHeld = true;
  micDownAt = Date.now();
  micBtn.classList.add('held');
  rey.talkStart();
  // Keeps the release event even if the pointer slides off the button while held.
  try { if (e && e.pointerId !== undefined) micBtn.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
}
function micUp() {
  if (micSentOnPress) { micSentOnPress = false; return; }
  if (!micHeld) {
    // The press was swallowed: treat the release as a tap.
    if (micLatched) { micLatched = false; micBtn.classList.remove('held'); rey.talkEnd(); return; }
    micLatched = true; micBtn.classList.add('held'); rey.talkStart(); setSub('Listening… tap the mic again to send');
    return;
  }
  micHeld = false;
  if (Date.now() - micDownAt < TAP_MS) { micLatched = true; setSub('Listening… tap the mic again to send'); return; }
  micBtn.classList.remove('held');
  rey.talkEnd();
}

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const el = under(e);
  if (el?.closest('#micBtn')) { e.preventDefault(); micDown(e); return; }
  if (el?.closest('.mini') || !el?.closest('#island')) return;
  press = { id: e.pointerId, sx: e.screenX, sy: e.screenY, wx: window.screenX, wy: window.screenY, dragging: false };
  try { island.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
});
window.addEventListener('pointermove', (e) => {
  // The release went missing (another window took it): no button is down any more, so the press
  // is over. Without this the dock kept the mouse and swallowed clicks meant for the apps below.
  if ((press || micHeld || pressing) && (e.buttons & 1) === 0) {
    if (press) { press = null; island.classList.remove('dragging'); }
    if (micHeld) micUp();
    settleDock();
    return;
  }
  // The press was swallowed but the button is down over the island body: start the drag here.
  if (!press && (e.buttons & 1) && !micHeld && under(e)?.closest('#island') && !under(e)?.closest('.mini')) {
    press = { id: e.pointerId, sx: e.screenX, sy: e.screenY, wx: window.screenX, wy: window.screenY, dragging: false };
    try { island.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  }
  if (!press || e.pointerId !== press.id) return;
  const dx = e.screenX - press.sx;
  const dy = e.screenY - press.sy;
  if (!press.dragging && Math.hypot(dx, dy) > 4) { press.dragging = true; island.classList.add('dragging'); }
  if (press.dragging) rey.drag(press.wx + dx, press.wy + dy);
});
window.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  const el = under(e);
  if (press && !press.dragging && el?.closest('.mini')) press = null; // a stale body press: this release belongs to the button
  if (press) { // a press on the island body: finish the drag or tap, wherever the pointer is now
    const wasDrag = press.dragging;
    press = null;
    island.classList.remove('dragging');
    if (wasDrag) rey.dragEnd(); else rey.tap();
    return;
  }
  if (micHeld || micSentOnPress || el?.closest('#micBtn')) { micUp(); return; }
  const button = el?.closest('.mini');
  if (button && BUTTON_ACTIONS[button.id]) { BUTTON_ACTIONS[button.id](); return; }
  if (el?.closest('#island')) rey.tap(); // a body tap whose press went missing
});
window.addEventListener('pointercancel', () => { press = null; island.classList.remove('dragging'); if (micHeld) micUp(); settleDock(); });
window.addEventListener('pointerup', settleDock); // runs after the handler above has finished the press
island.addEventListener('contextmenu', (e) => { e.preventDefault(); rey.menu(); });
// Keyboard activation (accessibility tools): a click with no pointer behind it.
for (const [id, action] of Object.entries(BUTTON_ACTIONS)) $(id).addEventListener('click', (e) => { if (e.detail === 0) action(); });
micBtn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); micDown(); } });
micBtn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') micUp(); });

// ---- Microphone -----------------------------------------------------------------
let micSession = null;
let level = 0;
const recorder = new Recorder({
  onLevel: (v) => { level = v; },
  onAutoStop: () => finish(),
  onNoSpeech: () => {
    const id = micSession;
    recorder.cancel();
    micSession = null;
    if (id) rey.silent(id);
  },
});

let stopRequested = false;

// A press this long is never thrown away unheard: quiet speech (low mic gain, a soft voice)
// can miss the level check, so recognition gets the recording and decides.
const SECOND_OPINION_MS = 1200;

/** Sends the speech (padded); only a short press with nothing heard is reported as silent. */
function finish() {
  if (!micSession) return;
  if (!recorder.active) { stopRequested = true; return; } // still starting: finish right after
  const id = micSession;
  micSession = null;
  const { wav, heardSpeech, ms } = recorder.stopTrimmed();
  if (heardSpeech || ms >= SECOND_OPINION_MS) rey.sendAudio(id, wav); else rey.silent(id);
}

// Talk key just went down: open the mic now (Rey's voice keeps playing; it may be a shortcut).
rey.on('mic:arm', ({ sessionId }) => openMic(sessionId, ARMED_MAX_SILENT_MS));
rey.on('mic:start', ({ sessionId, maxSilentMs }) => {
  stopAudio();
  // The armed recording becomes this utterance, keeping the first word.
  if (micSession === sessionId) { recorder.maxSilentMs = maxSilentMs; return; }
  openMic(sessionId, maxSilentMs);
});

const ARMED_MAX_SILENT_MS = 10 * 60 * 1000;

async function openMic(sessionId, maxSilentMs) {
  if (micSession) recorder.cancel(); // a newer press replaces one still open
  micSession = sessionId;
  stopRequested = false;
  try {
    const live = await recorder.start({ autoStop: false, maxSilentMs });
    if (!live) return; // cancelled or replaced while the device opened; the recorder closed it
    animateWave();
    if (micSession !== sessionId) { recorder.cancel(); return; }
    if (stopRequested) finish();
  } catch (err) {
    micSession = null;
    rey.audioError(err && err.name === 'NotAllowedError' ? 'microphone access was blocked in Windows privacy settings' : (err && err.message) || 'no microphone found');
  }
}
rey.on('mic:stop', finish);
rey.on('mic:cancel', () => { recorder.cancel(); micSession = null; stopRequested = false; });

// Live level bars while listening or speaking.
// The loop only runs while active, so an idle island costs no CPU.
const bars = new Array(5).fill(0);
let looping = false;
function drawWave() {
  const active = recorder.active || playing;
  wave.clearRect(0, 0, 64, 40);
  if (!active) { looping = false; bars.fill(0); return; }
  bars.shift(); bars.push(recorder.active ? level : 0.35 + Math.random() * 0.4);
  wave.fillStyle = getComputedStyle(island).getPropertyValue('--dot').trim() || '#b8a088';
  bars.forEach((b, i) => {
    const h = Math.max(4, b * 36);
    // Light bars, not solid blocks: rounded, see-through, matching the glass.
    wave.globalAlpha = 0.75;
    wave.beginPath(); wave.roundRect(4 + i * 12, 20 - h / 2, 7, h, 3.5); wave.fill();
  });
  requestAnimationFrame(drawWave);
}
function animateWave() {
  if (looping) return;
  looping = true;
  requestAnimationFrame(drawWave);
}

// ---- Playback of Rey's voice ------------------------------------------------------
let audioCtx = null;
let source = null;
let playing = false;
let playingId = null;
let playback = 0; // bumped by every play and stop: a sentence decoded after Stop is dropped

function stopAudio() {
  playback += 1;
  if (source) { try { source.stop(); } catch { /* already stopped */ } }
  source = null;
  playing = false;
}

rey.on('tts:play', async ({ id, wav }) => {
  stopAudio();
  const mine = playback;
  try {
    audioCtx = audioCtx || new AudioContext();
    const buf = await audioCtx.decodeAudioData(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
    if (mine !== playback) return; // stopped (or replaced) while decoding; main already settled it
    const node = audioCtx.createBufferSource();
    node.buffer = buf;
    node.connect(audioCtx.destination);
    node.onended = () => { if (source === node) { source = null; playing = false; } rey.ttsEnded(id); };
    source = node;
    playingId = id;
    playing = true;
    node.start();
    animateWave();
  } catch {
    playing = false;
    rey.ttsEnded(id);
  }
});
rey.on('tts:stop', () => { stopAudio(); if (playingId) rey.ttsEnded(playingId); playingId = null; });

document.body.dataset.level = island.dataset.level;
document.body.dataset.state = island.dataset.state;
setSub('Starting…');
updateTitle();
reportHitRect();
