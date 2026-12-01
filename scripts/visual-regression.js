'use strict';
// Isolated synthetic visual checks. No provider, microphone, desktop capture or input helper.
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createVisual, createStudio } = require('../src/main/windows');
const { compileShapeRequest } = require('../src/main/shape-request');
const { compileRecipeRequest } = require('../src/main/recipe-request');
const output = path.join(__dirname, '..', 'artifacts', 'visual-regression');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'isolated-user-data'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail) => { results.push({ name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) }); };
let win;
const deadline = setTimeout(() => { console.error('visual regression timeout'); app.exit(1); }, 25000);

app.whenReady().then(async () => {
  try {
    win = createVisual();
    const errors = [];
    win.webContents.on('console-message', (details) => { if (details.level === 'error') errors.push(details.message); });
    if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.showInactive();
    const show = async (question) => {
      win.webContents.send('visual:show', { visual: (compileShapeRequest(question) || compileRecipeRequest(question)).visual, canUndo: false });
      await wait(600);
    };
    await show('Draw a triangle and a perfect square');
    for (const [width, height] of [[560, 470], [900, 550], [360, 650]]) {
      win.setSize(width, height);
      await wait(200);
      const observed = await win.webContents.executeJavaScript(`(() => {
        const svg = document.getElementById('diagram');
        const square = svg.querySelector('rect.part');
        const triangle = svg.querySelector('polygon.part');
        const b = square.getBoundingClientRect();
        const pts = triangle.getAttribute('points').split(' ').map(p => p.split(',').map(Number));
        const sides = pts.map((p,i) => Math.hypot(p[0]-pts[(i+1)%3][0],p[1]-pts[(i+1)%3][1]));
        return { width:b.width, height:b.height, sides,
          canvasHidden:getComputedStyle(document.getElementById('three')).display === 'none',
          diagramVisible:getComputedStyle(svg).display !== 'none',
          squareRadius:square.getAttribute('rx'),
          drawShown:getComputedStyle(document.getElementById('drawBtn')).display!=='none',
          replayShown:getComputedStyle(document.getElementById('replayBtn')).display!=='none' };
      })()`);
      check(`square remains square at ${width}x${height}`, observed.width > 1 && observed.height > 1 && Math.abs(observed.width - observed.height) < 0.01, observed);
      check(`triangle is equilateral at ${width}x${height}`, Math.max(...observed.sides) - Math.min(...observed.sides) < 1e-6);
      check(`only diagram surface visible at ${width}x${height}`, observed.canvasHidden && observed.diagramVisible);
      check(`2D diagram hides Draw on it and shows Draw again at ${width}x${height}`, !observed.drawShown && observed.replayShown, observed);
    }
    win.setSize(760, 560);
    await wait(200);
    fs.writeFileSync(path.join(output, 'triangle-square-2d.png'), (await win.webContents.capturePage()).toPNG());
    await show('Draw a rotatable triangle and square');
    const before = await win.webContents.executeJavaScript(`(() => {
      const s=window.__visual; const square=s.model.parts.get('square_2');
      square.geometry.computeBoundingBox(); const b=square.geometry.boundingBox;
      return { camera:s.camera.position.toArray(), width:b.max.x-b.min.x, height:b.max.y-b.min.y,
        shapes:s.visual.objects.map(o=>o.shape), meshes:s.model.meshes.length,
        svgHidden:getComputedStyle(document.getElementById('diagram')).display==='none',
        canvasVisible:getComputedStyle(document.getElementById('three')).display!=='none',
        drawShown:getComputedStyle(document.getElementById('drawBtn')).display!=='none',
        replayShown:getComputedStyle(document.getElementById('replayBtn')).display!=='none' };
    })()`);
    check('rotatable view contains triangle and square meshes', before.shapes.join(',') === 'triangle,square' && before.meshes === 2);
    check('3D square geometry remains equal-sided', Math.abs(before.width - before.height) < 1e-6);
    check('only 3D surface is visible', before.svgHidden && before.canvasVisible);
    check('3D model shows Draw on it and hides Draw again', before.drawShown && !before.replayShown, before);
    check('flat shapes start front-on', Math.abs(before.camera[0]) < 1e-8 && Math.abs(before.camera[1]) < 1e-8);
    fs.writeFileSync(path.join(output, 'triangle-square-3d.png'), (await win.webContents.capturePage()).toPNG());
    const rect = await win.webContents.executeJavaScript(`(() => {const r=document.getElementById('three').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(rect.x + 90), y: Math.round(rect.y + 30), button: 'left' });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.x + 90), y: Math.round(rect.y + 30), button: 'left', clickCount: 1 });
    await wait(150);
    const after = await win.webContents.executeJavaScript('window.__visual.camera.position.toArray()');
    check('drag rotates the actual 3D viewport', after.some((v, i) => Math.abs(v - before.camera[i]) > 0.01), { before: before.camera, after });
    const changed = compileShapeRequest('Draw a rotatable triangle and square').visual;
    win.webContents.send('visual:show', { visual: { ...changed, objects: changed.objects.map((o) => ({ ...o, color: '#22c55e' })) }, canUndo: true });
    await wait(200);
    const followup = await win.webContents.executeJavaScript('window.__visual.camera.position.toArray()');
    check('editing the same parts preserves camera orientation', followup.every((v, i) => Math.abs(v - after[i]) < 1e-6));
    check('no renderer exceptions', errors.length === 0, errors);
    await show('right angle triangle');
    const right = await win.webContents.executeJavaScript(`(() => {
      const p = document.querySelector('#diagram path.part');
      const q = p?.getAttribute('d').match(/-?\\d+(?:\\.\\d+)?/g).map(Number) || [];
      const b = p?.getBoundingClientRect();
      return { visible: b?.width > 1 && b?.height > 1, kind: window.__visual.visual.kind,
        dot: q.length === 6 ? (q[2]-q[0])*(q[4]-q[0])+(q[3]-q[1])*(q[5]-q[1]) : null };
    })()`);
    check('reported right angle triangle renders as a visible diagram', right.visible && right.kind === 'diagram', right);
    check('rendered right triangle has perpendicular edges', right.dot === 0);
    fs.writeFileSync(path.join(output, 'right-angle-triangle.png'), (await win.webContents.capturePage()).toPNG());
    // Exercise the real Studio event handlers and GPU buffers with synthetic pen input.
    // No file dialogs, desktop input helper, provider or microphone is involved.
    ipcMain.handle('studio:new', () => ({ ok: true }));
    const studio = createStudio();
    const studioErrors = [];
    studio.webContents.on('console-message', (d) => { if (d.level === 'error') studioErrors.push(d.message); });
    if (studio.webContents.isLoading()) await new Promise((r) => studio.webContents.once('did-finish-load', r));
    studio.showInactive();
    const cube = compileShapeRequest('Draw a cube').visual;
    studio.webContents.send('studio:scene', { title: 'Synthetic ink fixture', objects: cube.objects });
    await wait(250);
    const studioRect = await studio.webContents.executeJavaScript(`(() => { const r = document.getElementById('view').getBoundingClientRect(); return { x: Math.ceil(r.x), y: Math.ceil(r.y), width: Math.floor(r.width), height: Math.floor(r.height) }; })()`);
    const pinkPixels = (image) => {
      const bytes = image.toBitmap(); let count = 0;
      for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 2] > 170 && bytes[i + 1] < 130 && bytes[i] < 170) count++;
      return count;
    };
    const pinkBefore = pinkPixels(await studio.webContents.capturePage(studioRect));
    const ink = await studio.webContents.executeJavaScript(`(async () => {
      const s = window.__studio, c = document.getElementById('view'), r = c.getBoundingClientRect();
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const event = (type, x, pressure = 0.5) => c.dispatchEvent(new PointerEvent(type, { pointerId: 31,
        pointerType: 'pen', clientX: r.x + r.width / 2 + x, clientY: r.y + r.height / 2,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, pressure, bubbles: true }));
      event('pointerdown', -50);
      for (let i = 1; i <= 150; i++) event('pointermove', -50 + i * 2 / 3, 0.2 + 0.8 * i / 150);
      await frame();
      const activeSamples = s.state.gesture?.stroke.sampleCount() || 0;
      event('pointerup', 50); await frame();
      const stroke = s.state.strokes[0];
      const initialCount = stroke?.sampleCount() || 0;
      s.history.undo(); await frame(); const undoCount = s.state.strokes.length;
      s.history.redo(); await frame(); const redoCount = s.state.strokes.length;
      const mesh = stroke?.meshes[0];
      // One remaining sample must cap the whole gesture, not just its first point.
      const fixture = { sampleCount: () => 199999 - initialCount, segments: [] };
      s.state.strokes.push(fixture);
      event('pointerdown', -30); event('pointermove', 0); event('pointermove', 30);
      event('pointerup', 30); await frame();
      s.state.strokes.splice(s.state.strokes.indexOf(fixture), 1);
      const limitedCount = s.state.strokes.at(-1)?.sampleCount();
      const actualCount = s.state.strokes.length;
      const empty = { sampleCount: () => 0, segments: [] };
      s.state.strokes.push(...Array(2000 - actualCount).fill(empty));
      event('pointerdown', 0); event('pointerup', 0);
      const strokeLimitHeld = s.state.strokes.length === 2000 && !s.state.gesture;
      s.state.strokes.splice(actualCount);
      empty.segments = Array(20000).fill([[0, 0, 0, 0, 0, 1, 0.5]]);
      s.state.strokes.push(empty);
      event('pointerdown', 0); event('pointerup', 0);
      const segmentLimitHeld = s.state.strokes.length === actualCount + 1 && !s.state.gesture;
      s.state.strokes.pop();
      return { activeSamples, initialCount, undoCount, redoCount,
        drawCount: mesh?.geometry.drawRange.count, pressure: stroke?.usePressure,
        limitedCount, strokeLimitHeld, segmentLimitHeld, meshAttached: mesh?.parent === s.partFor(stroke) };
    })()`);
    ink.pinkBefore = pinkBefore;
    ink.pinkAfter = pinkPixels(await studio.webContents.capturePage(studioRect));
    check('Studio pen ink renders during the gesture and changes GPU output', ink.activeSamples > 10 && ink.pinkAfter > ink.pinkBefore + 100, ink);
    check('Studio undo/redo recreates attached ink buffers', ink.undoCount === 0 && ink.redoCount === 1 && ink.meshAttached && ink.drawCount > 6);
    check('Studio synthetic pen preserves pressure and final sample', ink.pressure && ink.initialCount >= ink.activeSamples);
    check('Studio gesture cannot exceed the project sample limit', ink.limitedCount === 1);
    check('Studio live stroke and segment limits match project validation', ink.strokeLimitHeld && ink.segmentLimitHeld);
    check('Studio has no renderer exceptions', studioErrors.length === 0, studioErrors);
    fs.writeFileSync(path.join(output, 'studio-ink.png'), (await studio.webContents.capturePage()).toPNG());
    studio.destroy();
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ passed: results.filter((r) => r.pass).length, total: results.length, results, output }, null, 2));
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  } catch (err) {
    console.error(err.stack);
    app.exit(1);
  } finally { clearTimeout(deadline); }
});
