'use strict';
// A PDF saved while the user pressed Stop (or asked something new) is kept but not opened.
const test = require('node:test');
const assert = require('node:assert/strict');

const stub = (request, exports) => { const id = require.resolve(request); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const opened = [];
let finishRender;
stub('electron', { app: { getPath: () => 'C:\fixture' }, shell: { openPath: async (p) => { opened.push(p); return ''; } } });
stub('../src/main/tools/pdf', { makePdf: () => new Promise((r) => { finishRender = () => r({ ok: true, path: 'C:\fixture\Rey\a.pdf', name: 'a.pdf', bytes: 10 }); }) });
const { savePdf } = require('../src/main/tools/pdf-flow');

test('Stop during rendering keeps the file but does not open it', async () => {
  opened.length = 0;
  const ctrl = { generation: 1, log() {} };
  const saving = savePdf(ctrl, {});
  ctrl.generation++; // Stop
  finishRender();
  assert.deepEqual(await saving, { ok: true, name: 'a.pdf', stopped: true });
  assert.deepEqual(opened, []);
  assert.equal(ctrl.lastPdf, 'C:\fixture\Rey\a.pdf');
});

test('an uninterrupted save opens the PDF', async () => {
  opened.length = 0;
  const ctrl = { generation: 1, log() {} };
  const saving = savePdf(ctrl, {});
  finishRender();
  assert.deepEqual(await saving, { ok: true, name: 'a.pdf' });
  assert.equal(opened.length, 1);
});
