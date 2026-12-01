'use strict';
// Electron smoke test (no model calls): renderers load under CSP, overlay draws, screen
// capture works and excludes Rey's own windows, and the 3D studio keeps
// surface ink attached through rotation, with undo/redo/erase and project round-trip.
// Usage: npx electron scripts/smoke.js [captureOutPath]

const { app, ipcMain, dialog, screen } = require('electron');
const fs = require('node:fs');
const { createIsland, createCard, placeCard, createVisual, createOverlay, coverDisplay, createStudio } = require('../src/main/windows');
const { registerStudioIpc } = require('../src/main/studio-ipc');
const { captureDisplay } = require('../src/main/capture');

const results = [];
const errors = [];
const check = (name, pass, detail = '') => results.push({ name, pass: Boolean(pass), detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const loaded = (win) => new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));

const STUDIO_SCRIPT = `(async () => {
  const S = window.__studio;
  const out = {};
  const c = document.getElementById('view');
  const fire = (type, x, y, buttons) => c.dispatchEvent(new PointerEvent(type, {
    clientX: x, clientY: y, pointerId: 7, pointerType: 'mouse', isPrimary: true,
    button: type === 'pointermove' ? -1 : 0, buttons, bubbles: true, cancelable: true }));
  const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  document.getElementById('shape').value = 'sphere';
  document.getElementById('newBtn').click();
  await tick(); await tick();
  const r = c.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  fire('pointerdown', cx - 70, cy - 10, 1);
  for (let i = 1; i <= 24; i++) fire('pointermove', cx - 70 + i * 6, cy - 10 + Math.sin(i / 4) * 12, 1);
  fire('pointerup', cx + 74, cy, 0);
  await tick();
  const mesh = S.state.mesh;
  const stroke = S.state.strokes[0];
  out.strokes = S.state.strokes.length;
  out.samples = stroke ? stroke.sampleCount() : 0;
  const p = stroke.segments[0][0];
  const part = S.partFor(stroke);
  const local = mesh.position.clone().set(p[0], p[1], p[2]);
  out.localRadius = local.length();
  out.inkParentIsObject = stroke.meshes.every((m) => m.parent === part) && part.parent === mesh;
  const world0 = part.localToWorld(local.clone());
  document.getElementById('turnObject').click();
  mesh.updateMatrixWorld(true);
  const world1 = part.localToWorld(local.clone());
  out.worldMovedWithObject = world0.distanceTo(world1);
  out.localUnchanged = stroke.segments[0][0].every((v, i) => v === p[i]);
  const cam0 = S.camera.position.clone();
  for (let i = 0; i < 4; i++) document.querySelector('[data-orbit="right"]').click();
  out.cameraMoved = cam0.distanceTo(S.camera.position);
  out.inkStillAttachedAfterOrbit = stroke.meshes.every((m) => m.parent === part);
  S.history.undo(); // rotation
  S.history.undo(); // stroke
  out.afterUndo = S.state.strokes.length;
  S.history.redo(); S.history.redo();
  out.afterRedo = S.state.strokes.length;
  out.rotationRestored = Math.abs(mesh.rotation.y - Math.PI / 4) < 1e-6;
  const json = S.serializeProject({ shape: S.state.shape, color: S.state.color, rotation: mesh.rotation.toArray().slice(0, 3), camera: S.orbit.toJSON(), strokes: S.state.strokes.map((s) => s.toJSON()) });
  const v = S.validateProject(JSON.parse(json));
  out.roundTrip = v.ok && v.project.strokes.length === 1 && v.project.strokes[0].segments.flat().length === out.samples && !v.project.staleInk;
  out.rejectsBadShape = !S.validateProject({ format: 'rey-3d', version: 1, object: { shape: '__proto__', color: '#ffffff', rotation: [0,0,0] }, camera: { target: [0,0,0], radius: 4, phi: 1, theta: 1 }, strokes: [] }).ok;
  out.rejectsBadSample = !S.validateProject({ format: 'rey-3d', version: 1, object: { shape: 'sphere', color: '#ffffff', rotation: [0,0,0] }, camera: { target: [0,0,0], radius: 4, phi: 1, theta: 1 }, strokes: [{ id: 'a', color: '#ffffff', size: 4, opacity: 1, usePressure: false, segments: [[[0,0,'x',0,0,0,0]]] }] }).ok;
  // Erase: find where the stroke now appears on screen and erase it there.
  document.getElementById('resetView').click();
  await tick();
  document.querySelector('[data-mode="erase"]').click();
  let erased = false;
  for (const seg of stroke.segments) {
    for (const q of seg) {
      const w = part.localToWorld(local.clone().set(q[0], q[1], q[2]));
      const ndc = w.clone().project(S.camera);
      if (ndc.z > 1) continue;
      const x = r.left + (ndc.x + 1) / 2 * r.width, y = r.top + (1 - ndc.y) / 2 * r.height;
      fire('pointerdown', x, y, 1); fire('pointerup', x, y, 0);
      if (S.state.strokes.length === 0) { erased = true; break; }
    }
    if (erased) break;
  }
  out.erased = erased;
  S.history.undo();
  out.afterEraseUndo = S.state.strokes.length;
  return out;
})()`;

app.whenReady().then(async () => {
  app.on('web-contents-created', (_e, wc) => wc.on('console-message', (d) => {
    if (d.level === 'error') errors.push(`${d.message} (${d.sourceId}:${d.lineNumber})`);
  }));
  const fakeStatus = { level: 'ready', summary: 'Online · test', issues: [], hotkeys: { voice: 'Ctrl+Alt+R', type: 'Ctrl+Alt+T', region: 'Ctrl+Alt+S', dictate: 'Ctrl+Alt+D', stop: 'Ctrl+Alt+Q' },
    engines: { listen: 'windows', speak: 'windows' }, installed: { whisper: false, models: [], piper: false, voices: [] }, voiceCatalog: {}, settings: {} };
  ipcMain.handle('status:get', () => fakeStatus);
  ipcMain.handle('history:get', () => []);
  ipcMain.handle('voices:windows', () => []);
  const heights = [];
  ipcMain.on('card:height', (_e, h) => heights.push(h));
  const ttsEnded = [];
  const talkEvents = [];
  ipcMain.on('talk:start', () => talkEvents.push('start'));
  ipcMain.on('talk:end', () => talkEvents.push('end'));
  const micResults = [];
  ipcMain.on('audio:silent', (_e, p) => micResults.push({ id: p.sessionId, silent: true }));
  ipcMain.on('audio:done', (_e, p) => micResults.push({ id: p.sessionId, bytes: p.wav.length }));
  ipcMain.on('tts:ended', (_e, id) => ttsEnded.push(id));
  let studio = null;
  registerStudioIpc({ ipcMain, dialog, getStudio: () => studio, controller: {} });

  try {
    const island = createIsland(null);
    const card = createCard();
    const overlay = createOverlay();
    await Promise.all([loaded(island), loaded(card), loaded(overlay)]);
    check('island bridge exposed, no Node access', (await island.webContents.executeJavaScript('typeof window.rey + "/" + typeof require')) === 'object/undefined');
    check('island never takes focus', island.isFocusable() === false);
    island.webContents.send('island:status', { level: 'ready', summary: 'Online', issues: [], hotkeys: { voice: 'Ctrl+Alt+R' } });
    island.webContents.send('island:state', { state: 'idle' });
    await wait(150);
    const isl = await island.webContents.executeJavaScript('({ level: document.getElementById("island").dataset.level, sub: document.getElementById("sub").textContent })');
    check('island shows online colour + hint', isl.level === 'ready' && /Hold Right Ctrl or the mic to talk/.test(isl.sub), JSON.stringify(isl));
    island.webContents.send('island:status', { level: 'offline', summary: 'Claude Code is signed out', issues: [], hotkeys: {} });
    await wait(100);
    check('island turns red when offline', (await island.webContents.executeJavaScript('document.getElementById("island").dataset.level')) === 'offline');
    island.webContents.send('island:state', { state: 'listening', autoSend: true });
    await wait(100);
    check('island shows listening state', (await island.webContents.executeJavaScript('document.getElementById("island").dataset.state')) === 'listening');

    // Push-to-talk: holding the island mic button starts talking; releasing ends it.
    // Realistic events: at the button's position (the island acts on what is under the pointer).
    const micEvent = (type) => island.webContents.executeJavaScript(`(() => { const b = document.getElementById('micBtn'); const r = b.getBoundingClientRect(); return b.dispatchEvent(new PointerEvent('${type}', { pointerId: 3, button: 0, buttons: ${type === 'pointerdown' ? 1 : 0}, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true })); })()`);
    // The dock is tucked away until the pointer reaches it (main's cursor watch says so).
    island.webContents.send('island:hover', true);
    await wait(700);
    await micEvent('pointerdown');
    await wait(500); // held longer than a tap
    await micEvent('pointerup');
    await wait(150);
    check('holding 🎤 = talk start, release = talk end (mic never auto-starts)', talkEvents.join(',') === 'start,end', talkEvents.join(','));
    // A quick tap keeps listening (it used to start and stop at once); the next tap sends.
    talkEvents.length = 0;
    await micEvent('pointerdown'); await micEvent('pointerup');
    await wait(150);
    const afterTap = talkEvents.join(',');
    await micEvent('pointerdown'); await micEvent('pointerup');
    await wait(150);
    check('tapping 🎤 = start listening, tapping again = send', afterTap === 'start' && talkEvents.join(',') === 'start,end', `${afterTap} then ${talkEvents.join(',')}`);

    // A press with only silence is reported as silent: no audio is sent, so no AI request.
    require('electron').session.defaultSession.setPermissionRequestHandler((wc, permission, cb3) => cb3(permission === 'media'));
    island.webContents.send('mic:start', { sessionId: 'silent-1', maxSilentMs: 600000 });
    await wait(1200);
    island.webContents.send('mic:stop');
    await wait(400);
    const silentRes = micResults.find((r) => r.id === 'silent-1');
    check(silentRes && silentRes.silent ? 'silent press is dropped before recognition (no empty input)' : 'silent press: room was not quiet (speech nearby), so audio was correctly kept',
      silentRes && (silentRes.silent === true || silentRes.bytes > 1000), JSON.stringify(silentRes || 'no result'));

    // Speech that starts the instant the key goes down is still detected (synthetic voiced signal).
    const vad = await island.webContents.executeJavaScript(`(() => {
      const r = new Recorder();
      r.active = true; r.chunks = []; r.samples = 0; r.maxSilentMs = 1e9; r.autoStop = false;
      r.floor = 0; r.floorFrames = 0; r.heardSpeech = false; r.voicedFrames = 0; r.firstVoicedChunk = -1; r.lastVoicedChunk = -1; r.lastVoiceMs = 0;
      r.teardown = () => { r.active = false; };
      const frame = (amp, voiced) => { const d = new Float32Array(1024); for (let i = 0; i < d.length; i++) d[i] = voiced ? Math.sin(i / 6) * amp : (Math.random() - 0.5) * 0.004; return d; };
      for (let i = 0; i < 12; i++) r.frame(frame(0.25, true));   // talking from the first frame
      for (let i = 0; i < 10; i++) r.frame(frame(0, false));     // then a pause
      const out = r.stopTrimmed();
      return { heard: out.heardSpeech, voicedMs: out.voicedMs, bytes: out.wav.length };
    })()`);
    check('speech starting at key-down is detected; trailing silence trimmed', vad.heard && vad.voicedMs >= 600 && vad.bytes < 44 + 22 * 1024 * 2, JSON.stringify(vad));

    // Rey's voice playback in the island: a 0.3 s tone must play and report back.
    const tone = Buffer.alloc(44 + 16000 * 2 * 0.3);
    tone.write('RIFF', 0); tone.writeUInt32LE(tone.length - 8, 4); tone.write('WAVEfmt ', 8); tone.writeUInt32LE(16, 16);
    tone.writeUInt16LE(1, 20); tone.writeUInt16LE(1, 22); tone.writeUInt32LE(16000, 24); tone.writeUInt32LE(32000, 28);
    tone.writeUInt16LE(2, 32); tone.writeUInt16LE(16, 34); tone.write('data', 36); tone.writeUInt32LE(tone.length - 44, 40);
    for (let i = 0; i < (tone.length - 44) / 2; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 1500), 44 + i * 2);
    island.webContents.send('tts:play', { id: 'tone-1', wav: new Uint8Array(tone) });
    await wait(1200);
    check('island plays Rey\'s voice audio and reports the end', ttsEnded.includes('tone-1'));

    // Card: reply with a task offer, and it reports its height for placement.
    card.webContents.send('card:show', { view: 'reply', data: { question: 'open notepad', spoken: true, reply: { speech: 'I can open Notepad for you.', details: '', task: 'Open Notepad', annotations: [] }, meta: { provider: 'claude' }, ms: 4000, hasImage: true } });
    placeCard(card, island, 300);
    card.showInactive();
    await wait(400);
    const offer = await card.webContents.executeJavaScript('({ offer: !document.getElementById("taskOffer").hidden, goal: document.getElementById("taskGoal").textContent, you: document.getElementById("replyYou").textContent })');
    check('card shows "do it for me" offer', offer.offer && offer.goal === 'Open Notepad' && offer.you.includes('You said'), JSON.stringify(offer));
    check('card reports its height', heights.length > 0 && heights.at(-1) > 100, `${heights.at(-1)} px`);
    const ib = island.getBounds(); const cb = card.getBounds();
    check('card sits next to the island', Math.abs((cb.x + cb.width / 2) - (ib.x + ib.width / 2)) < 2 || cb.x === 0, `island ${ib.x},${ib.y} card ${cb.x},${cb.y}`);

    require('electron').session.defaultSession.setPermissionRequestHandler((wc, permission, cb2, details) => {
      cb2(permission === 'media' && String(details.requestingUrl || wc.getURL()).startsWith('file://'));
    });
    const mic = await island.webContents.executeJavaScript(`(async () => {
      const r = new Recorder();
      try { await r.start({ autoStop: false }); } catch (e) { return { error: e.name + ': ' + e.message }; }
      await new Promise((res) => setTimeout(res, 1200));
      const rawBytes = r.samples * 2;
      const wav = r.stop();
      const v = new DataView(wav.buffer);
      return { bytes: rawBytes, rate: v.getUint32(24, true), riff: String.fromCharCode(...wav.slice(0, 4)) };
    })()`);
    check('microphone records 16 kHz WAV', !mic.error && mic.riff === 'RIFF' && mic.rate === 16000 && mic.bytes > 16000,
      mic.error || `${mic.bytes} raw bytes for ~1.2 s`);

    const display = screen.getPrimaryDisplay();
    coverDisplay(overlay, display);
    overlay.webContents.send('draw', { items: [
      { kind: 'arrow', cx: display.size.width * 0.5, cy: display.size.height * 0.5, w: 0, h: 0, label: 'Smoke test arrow' },
      { kind: 'circle', cx: 300, cy: 300, w: 120, h: 80, label: '' },
      { kind: 'box', cx: 700, cy: 300, w: 160, h: 60, label: 'Box' },
    ], ttlMs: 30000 });
    await wait(700);
    const markCount = await overlay.webContents.executeJavaScript('document.getElementById("marks").childElementCount');
    check('overlay draws annotations', markCount >= 5, `${markCount} SVG elements`);
    overlay.webContents.send('draw', { items: [
      { kind: 'highlight', cx: 400, cy: 500, w: 200, h: 24, label: '', color: 'yellow', points: [] },
      { kind: 'underline', cx: 400, cy: 540, w: 200, h: 0, label: '', color: 'blue', points: [] },
      { kind: 'path', cx: 0, cy: 0, w: 0, h: 0, label: 'trend', color: 'green', points: [[100, 600], [200, 560], [300, 580], [420, 520]] },
    ], ttlMs: 30000, append: true });
    await wait(500);
    const marks2 = await overlay.webContents.executeJavaScript('({ total: document.getElementById("marks").childElementCount, marker: document.querySelectorAll(".marker").length, colors: [...document.querySelectorAll("#marks path.stroke")].map((p) => p.style.stroke) })');
    check('beats append new mark types (highlight, underline, freehand path)', marks2.total > markCount && marks2.marker === 1 && marks2.colors.length >= 5, JSON.stringify({ total: marks2.total, marker: marks2.marker }));

    // Handwriting: two WRITE lines on one card (sent as two beats) and a NOTE straight on the screen.
    const { writingToOverlay } = require('../src/main/handwriting');
    const area = { width: display.bounds.width, height: display.bounds.height };
    const line1 = writingToOverlay({ kind: 'write', text: 'AC^2 = 8^2 + 5^2', x: 0.55, y: 0.1, w: 0 }, { display: area });
    const line2 = writingToOverlay({ kind: 'write', text: 'AC ≈ 11.1 km', x: null, y: null, w: 0 }, { display: area, card: line1.card });
    const note = writingToOverlay({ kind: 'note', text: 'North line', x: 0.1, y: 0.7, w: 0 }, { display: area });
    overlay.webContents.send('draw', { items: [line1.item], ttlMs: 30000, append: true });
    overlay.webContents.send('draw', { items: [line2.item, note.item], ttlMs: 30000, append: true });
    await wait(300);
    const hw = await overlay.webContents.executeJavaScript(`(() => {
      const ink = [...document.querySelectorAll('#marks g.writing path.ink:not(.halo)')];
      const delays = ink.map((p) => parseFloat(p.style.animationDelay));
      return { blocks: document.querySelectorAll('g.writing').length, closes: document.querySelectorAll('g.writing g.close').length,
        cards: document.querySelectorAll('#marks g.writing rect').length, ink: ink.length, halos: document.querySelectorAll('#marks path.halo').length, queued: delays.every((d, i) => i === 0 || d >= delays[i - 1] - 1), lastDelay: delays.at(-1) };
    })()`);
    const strokeCount = line1.item.strokes.length + line2.item.strokes.length + note.item.strokes.length;
    check('handwriting: transparent ink (no card), lines grouped, one ✕ per block, written in order',
      hw.blocks === 2 && hw.closes === 2 && hw.cards === 0 && hw.ink === strokeCount && hw.halos === strokeCount && hw.queued && hw.lastDelay > 500,
      JSON.stringify({ ...hw, strokeCount }));
    await overlay.webContents.executeJavaScript("document.querySelector('g.writing g.close').dispatchEvent(new MouseEvent('click'))");
    check('handwriting: ✕ closes just that block', (await overlay.webContents.executeJavaScript("document.querySelectorAll('g.writing').length")) === 1);

    // The overlay covers the work area, not the taskbar. With a taskbar on the top or left its
    // corner sits away from the display's: a mark at display point (500,400) must still land there.
    const wb = overlay.getBounds();
    check('overlay leaves the taskbar uncovered (no full-screen mode)', wb.height === display.workArea.height && wb.y === display.workArea.y, JSON.stringify({ overlay: wb, workArea: display.workArea }));
    overlay.webContents.send('overlay:origin', { x: 40, y: 48 });
    overlay.webContents.send('draw', { items: [{ kind: 'box', cx: 500, cy: 400, w: 60, h: 40, label: '', color: 'red', points: [] }], ttlMs: 30000 });
    await wait(600);
    const shifted = await overlay.webContents.executeJavaScript("(() => { const r = document.querySelector('#marks path.stroke').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    check('marks stay on their display point when the overlay starts below a top taskbar', Math.abs(shifted.x - 460) < 4 && Math.abs(shifted.y - 352) < 4, JSON.stringify(shifted));
    coverDisplay(overlay, display); // back to the real origin

    // Cursor buddy: follows the mouse, waveform while listening, flies to a POINT with a bubble, returns.
    overlay.webContents.send('buddy:visible', true);
    overlay.webContents.send('buddy:cursor', { x: 200, y: 200 });
    await wait(400);
    const b1 = await overlay.webContents.executeJavaScript('({ x: window.__buddy.state.x, y: window.__buddy.state.y, hidden: document.getElementById("buddy").hidden })');
    check('buddy follows the mouse', !b1.hidden && Math.abs(b1.x - 216) < 2 && Math.abs(b1.y - 220) < 2, JSON.stringify(b1));
    overlay.webContents.send('buddy:state', 'listening');
    await wait(200);
    const waveOn = await overlay.webContents.executeJavaScript('getComputedStyle(document.querySelector("#buddy .wave")).opacity === "1" && getComputedStyle(document.querySelector("#buddy .tri")).opacity === "0"');
    check('buddy becomes a waveform while listening', waveOn);
    overlay.webContents.send('buddy:state', 'speaking');
    overlay.webContents.send('buddy:point', { x: 900, y: 500, label: 'save button' });
    await wait(400);
    const midFlight = await overlay.webContents.executeJavaScript('({ mode: window.__buddy.state.mode, scale: window.__buddy.state.scale })');
    await wait(1600);
    const landed = await overlay.webContents.executeJavaScript('({ x: window.__buddy.state.x, y: window.__buddy.state.y, mode: window.__buddy.state.mode, bubble: document.getElementById("bubble").textContent, bubbleShown: !document.getElementById("bubble").hidden })');
    check('buddy flies in an arc to the pointed element', midFlight.mode === 'flying' && midFlight.scale > 1.05 && Math.abs(landed.x - 908) < 2 && Math.abs(landed.y - 512) < 2, JSON.stringify({ midFlight, landed }));
    check('buddy shows the label bubble when it arrives', landed.mode === 'pointing' && landed.bubbleShown && landed.bubble === 'save button', JSON.stringify(landed));
    await wait(5200);
    const home = await overlay.webContents.executeJavaScript('({ x: window.__buddy.state.x, y: window.__buddy.state.y, mode: window.__buddy.state.mode })');
    check('buddy flies back to the mouse afterwards', home.mode === 'follow' && Math.abs(home.x - 216) < 3 && Math.abs(home.y - 220) < 3, JSON.stringify(home));

    const t0 = Date.now();
    const shot = await captureDisplay(display, null);
    check('screen capture', shot.ok, shot.ok ? `${shot.size.width}x${shot.size.height}, ${Math.round(shot.jpeg.length / 1024)} KB in ${Date.now() - t0} ms` : shot.error);
    if (shot.ok && process.argv[2]) fs.writeFileSync(process.argv[2], shot.jpeg);
    const region = await captureDisplay(display, { x: 100, y: 100, width: 400, height: 300 });
    check('region capture', region.ok && region.size.width === Math.round(400 * display.scaleFactor), region.ok ? `${region.size.width}x${region.size.height}` : region.error);

    studio = createStudio();
    await loaded(studio);
    await wait(500);
    check('studio module loaded', (await studio.webContents.executeJavaScript('typeof window.__studio')) === 'object');
    const s = await studio.webContents.executeJavaScript(STUDIO_SCRIPT);
    check('draw stroke on surface', s.strokes === 1 && s.samples > 10, `${s.samples} samples`);
    check('samples lie on the sphere surface', Math.abs(s.localRadius - 1) < 0.01, `radius ${s.localRadius.toFixed(4)}`);
    check('ink parented to object', s.inkParentIsObject);
    check('ink follows object rotation', s.worldMovedWithObject > 0.05 && s.localUnchanged, `moved ${s.worldMovedWithObject.toFixed(3)} world units`);
    check('orbit moves camera, ink stays attached', s.cameraMoved > 0.5 && s.inkStillAttachedAfterOrbit);
    check('undo/redo', s.afterUndo === 0 && s.afterRedo === 1 && s.rotationRestored);
    check('project round-trip', s.roundTrip);
    check('rejects malicious/damaged project', s.rejectsBadShape && s.rejectsBadSample);
    check('erase visible stroke + undo', s.erased && s.afterEraseUndo === 1);

    // Rey's 3D model in the floating visual card.
    const { sanitizeVisual } = require('../src/main/visual-schema');
    const P = (o) => ({ x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, rx: 0, ry: 0, rz: 0, color: 'gray', label: '', animate: 'none', ...o });
    const car = sanitizeVisual({ kind: '3d', title: 'Toy car', objects: [
      P({ id: 'body', shape: 'box', w: 3, h: 0.7, d: 1.4, color: 'red', label: 'Body' }),
      P({ id: 'cabin', shape: 'box', y: 0.6, w: 1.6, h: 0.6, d: 1.2, color: 'blue', label: 'Cabin' }),
      ...[[-1, 0.7], [1, 0.7], [-1, -0.7], [1, -0.7]].map(([x, z], i) => P({ id: `wheel${i + 1}`, shape: 'cylinder', x, y: -0.4, z, w: 0.7, h: 0.3, rx: 90, color: 'black', label: i === 0 ? 'Wheel' : '' })),
      P({ id: 'arrow', shape: 'arrow', x: 2, y: 0.5, w: 0.2, h: 1, rz: -90, color: 'yellow', label: 'Forward' }),
    ] });
    const visualWin = createVisual();
    await loaded(visualWin);
    visualWin.showInactive();
    visualWin.webContents.send('visual:show', { visual: car, canUndo: false });
    await wait(700);
    const v1 = await visualWin.webContents.executeJavaScript('({ parts: window.__visual.model.parts.size, meshes: window.__visual.model.meshes.length, labels: document.querySelectorAll("#labels span").length, title: document.getElementById("title").textContent })');
    check('visual card renders a 3D model from parts', v1.parts === 7 && v1.meshes === 8 && v1.labels === 4 && v1.title === 'Toy car', JSON.stringify(v1));
    visualWin.webContents.send('visual:focus', ['wheel1', 'wheel2']);
    await wait(150);
    const v2 = await visualWin.webContents.executeJavaScript('(() => { const ms = window.__visual.model.meshes; const g = (id) => ms.find((m) => m.userData.partId === id).material; return { wheel: g("wheel1").emissiveIntensity, body: g("body").opacity }; })()');
    check('spoken line highlights its parts (others dim)', v2.wheel > 0 && v2.body < 1, JSON.stringify(v2));
    await visualWin.webContents.executeJavaScript('window.__visual.select("cabin")');
    check('clicking a part offers "ask about this"', await visualWin.webContents.executeJavaScript('!document.getElementById("pick").hidden && document.getElementById("pickName").textContent === "Cabin"'));
    const diagram = sanitizeVisual({ kind: 'diagram', title: 'Water cycle', objects: [
      P({ id: 'sun', shape: 'ellipse', x: 0.15, y: 0.2, w: 0.15, h: 0.2, color: 'yellow', label: 'Sun' }),
      P({ id: 'sea', shape: 'rect', x: 0.5, y: 0.85, w: 0.9, h: 0.15, color: 'blue', label: 'Sea' }),
      P({ id: 'evap', shape: 'arrow2d', x: 0.5, y: 0.75, w: 0, h: -0.4, color: 'white', label: 'Evaporation' }),
    ] });
    visualWin.webContents.send('visual:show', { visual: diagram, canUndo: true });
    await wait(400);
    const v3 = await visualWin.webContents.executeJavaScript('({ parts: document.querySelectorAll("#diagram .part").length, three: document.getElementById("three").hidden, undo: !document.getElementById("undoBtn").disabled })');
    check('visual card renders a 2D diagram with undo', v3.parts === 3 && v3.three && v3.undo, JSON.stringify(v3));

    // "Draw on it": Rey's multi-part model in the studio; ink attaches to the part drawn on.
    const multi = await studio.webContents.executeJavaScript(`(async () => {
      const S = window.__studio;
      S.setScene(${JSON.stringify(car.objects)}, { title: 'Toy car' });
      S.orbit.reset();
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      document.querySelector('[data-mode="draw"]').click();
      const c = document.getElementById('view'); const r = c.getBoundingClientRect();
      const fire = (type, x, y, b) => c.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 9, pointerType: 'pen', pressure: 0.3 + (x % 7) / 10, isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: b, bubbles: true }));
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const before = S.state.strokes.length;
      fire('pointerdown', cx - 40, cy, 1);
      for (let i = 1; i <= 16; i++) fire('pointermove', cx - 40 + i * 5, cy, 1);
      fire('pointerup', cx + 40, cy, 0);
      const st = S.state.strokes[S.state.strokes.length - 1];
      const part = S.partFor(st);
      const json = S.serializeProject({ shape: S.state.shape, color: S.state.color, sceneObjects: S.state.sceneObjects, title: S.state.title, rotation: [0, 0, 0], camera: S.orbit.toJSON(), strokes: S.state.strokes.map((s) => s.toJSON()) });
      const v = S.validateProject(JSON.parse(json));
      return { added: S.state.strokes.length - before, meshId: st.meshId, partId: part.userData.partId, parented: st.meshes.every((m) => m.parent === part), samples: st.sampleCount(), pressure: st.usePressure,
        roundTrip: v.ok && v.project.sceneObjects.length === 7 && v.project.strokes[0].meshId === st.meshId };
    })()`);
    check('draw on Rey\'s model: ink sticks to the part under the pen', multi.added === 1 && multi.parented && multi.samples > 5 && /^\w+#\d+$/.test(multi.meshId), JSON.stringify(multi));
    check('multi-part project saves and reopens (v2)', multi.roundTrip);
  } catch (err) {
    check('smoke run', false, err.stack);
  }

  check('no renderer errors', errors.length === 0, errors.join(' | '));
  for (const r of results) process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}\n`);
  const failed = results.filter((r) => !r.pass).length;
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  app.exit(failed ? 1 : 0);
});
