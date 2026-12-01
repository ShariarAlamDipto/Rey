'use strict';
// Generated fixtures only. No desktop capture, recording, or action execution.
const fs = require('node:fs');
const path = require('node:path');
const { makeImage, check } = require('./live-check');
const { askProvider } = require('../src/main/providers');
const root = path.resolve(__dirname, '../artifacts/grounding');
fs.mkdirSync(root, { recursive: true });
(async () => {
  const dir = fs.mkdtempSync(path.join(root, 'fixture-'));
  try {
    const screen = await check('codex', dir); // includes requireGrounding, not just image recognition
    const image = path.join(dir, 'absent-target.jpg'); makeImage('SOURCE42', image);
    const request = { provider: 'codex', history: [], image: { jpeg: fs.readFileSync(image) }, settings: {}, cwd: dir, requireGrounding: true };
    const absent = await askProvider({ ...request, question: 'Explain the X-ray shown in this image. If the requested target is absent, say so and ask me to select the correct area.' });
    // "observed" may truthfully describe the form while saying the requested X-ray is absent.
    const saysAbsent = /(?:don't|don’t|cannot|can't|can’t|not|no|isn’t|isn't).{0,40}x[ -]?ray/i.test(absent.reply?.speech || '');
    const source = absent.reply?.observation;
    const honestAbsence = absent.ok && !absent.meta.sourceClarification && saysAbsent
      && (['unclear', 'notVisible'].includes(source?.status) || (source?.status === 'observed' && source.entities.length > 0
        && source.entities.every((entity) => !/x[ -]?ray|radiograph|bone|rib/i.test(entity.label))))
      && !absent.reply.visual && absent.reply.annotations.length === 0 && !absent.reply.task;
    const start = Date.now();
    const triangle = await askProvider({ ...request, question: 'right angle triangle' });
    const localShape = triangle.ok && triangle.meta.provider === 'local-geometry' && triangle.reply.visual?.objects[0].shape === 'polygon';
    const summary = { passed: Boolean(screen.pass && honestAbsence && localShape), screen,
      absentTarget: { passed: Boolean(honestAbsence), status: absent.reply?.observation?.status, speech: absent.reply?.speech,
        entities: absent.reply?.observation?.entities.map((entity) => entity.label), visual: absent.reply?.visual?.kind || null,
        error: absent.error, clarification: absent.meta?.sourceClarification || false },
      reportedRequest: { passed: Boolean(localShape), provider: triangle.meta?.provider, ms: Date.now() - start },
      desktopActionsExecuted: 0 };
    fs.writeFileSync(path.join(root, 'live-results.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(JSON.stringify(summary, null, 2)); process.exitCode = summary.passed ? 0 : 1;
  } finally { if (path.dirname(dir) === root) fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
