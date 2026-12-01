'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Exercise the real provider orchestration with a fake transport; no CLI/network.
async function withTransport(responses, run, provider = 'claude') {
  const transportPath = require.resolve(`../src/main/providers/${provider}`);
  const indexPath = require.resolve('../src/main/providers');
  const transport = require(transportPath);
  const method = provider === 'codex' ? 'askCodex' : 'askClaude';
  const original = transport[method];
  const cached = require.cache[indexPath];
  const calls = [];
  transport[method] = async (args) => {
    calls.push(args);
    assert.ok(calls.length <= responses.length, 'unexpected extra provider request');
    return { ok: true, raw: responses[calls.length - 1], meta: { provider: 'fake' } };
  };
  delete require.cache[indexPath];
  try { await run(require(indexPath).askProvider, calls); }
  finally {
    transport[method] = original;
    delete require.cache[indexPath];
    if (cached) require.cache[indexPath] = cached;
  }
}
const reply = (shape = 'square', basis = 'exact') => ({
  beats: [{ say: 'A simplified illustration.', marks: [], focus: [] }], details: '', task: 'Open another application',
  visual: { kind: '3d', title: 'Screen model', basis, assumptions: [], objects: [{
    id: 'face', shape, x: 0, y: 0, z: 0, w: 1, h: 1, d: 1,
    rx: 0, ry: 0, rz: 0, color: 'blue', label: '', animate: 'none',
  }] },
});
const req = { provider: 'claude', question: 'Explain this model on screen', image: { jpeg: Buffer.from('synthetic-fixture') }, settings: {}, cwd: __dirname };

test('provider visual gets one bounded repair with original context, without drive authority or exactness claim', async () => {
  await withTransport([reply('unsupported'), reply()], async (askProvider, calls) => {
    const r = await askProvider(req);
    assert.equal(r.ok, true);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].image, calls[0].image);
    assert.match(calls[1].text, /failed local validation/);
    assert.equal(r.meta.visualRepair, true);
    assert.equal(r.reply.visual.basis, 'screen');
    assert.ok(r.reply.visual.assumptions.length);
    assert.equal(r.reply.task, '');
  });
});

test('second invalid visual stops: no loop, no partial scene, but the spoken answer is kept and the drop is flagged', async () => {
  await withTransport([reply('unsupported'), reply('unsupported')], async (askProvider, calls) => {
    const r = await askProvider(req);
    assert.equal(calls.length, 2);                 // still exactly one repair, never a loop
    assert.equal(r.ok, true);                      // the explanation survives
    assert.equal(r.reply.visual, null);            // no partial or invented scene is shown
    assert.ok(r.reply.visualDropped);              // and the user is told why
    assert.equal(r.meta.visualDropped, true);
  });
});

test('schematic visual also cannot create a desktop task', async () => {
  await withTransport([reply('square', 'schematic')], async (askProvider, calls) => {
    const r = await askProvider({ ...req, image: null });
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(r.reply.task, '');
    assert.equal(r.reply.visual.basis, 'schematic');
  });
});

test('reported right angle triangle request is exact local geometry despite an attached screenshot', async () => {
  await withTransport([], async (askProvider, calls) => {
    for (const question of ['right angle triangle', 'draw a right angled triangle', 'a right-angle triangle', 'rotatable right angle triangle']) {
      const result = await askProvider({ ...req, provider: 'codex', question, requireGrounding: true });
      assert.equal(result.ok, true, question);
      assert.equal(result.meta.provider, 'local-geometry');
      const part = result.reply.visual.objects[0];
      assert.equal(part.shape, 'polygon');
      const [a, b, c] = part.profile;
      assert.equal((b[0] - a[0]) * (c[0] - a[0]) + (b[1] - a[1]) * (c[1] - a[1]), 0, 'two edges meet at 90 degrees');
      assert.equal(result.reply.task, '');
    }
    assert.equal(calls.length, 0);
  }, 'codex');
});

test('Codex source repair explicitly requests evidence and retains the same image', async () => {
  const missing = reply(), fixed = { ...reply(), observation: { status: 'observed', entities: [
    { id: 'source_face', label: 'Visible face', bounds: [0.2, 0.2, 0.5, 0.5], parts: ['face'] },
  ], relations: [], unknowns: [] } };
  await withTransport([missing, fixed], async (askProvider, calls) => {
    const result = await askProvider({ ...req, provider: 'codex', requireGrounding: true });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 2);
    assert.match(calls[0].text, /This request requires screen evidence/);
    assert.match(calls[1].text, /Repair the SOURCE EVIDENCE/);
    assert.match(calls[1].text, /Do not invent entities or bounds or force a model/);
    assert.deepEqual(calls[1].image, calls[0].image);
    assert.equal(result.meta.sourceRepair, true);
    assert.equal(result.meta.sourceEvidence, 1);
    assert.equal(result.reply.task, '');
  }, 'codex');
});

test('repeated missing source evidence gives clarification without unverified claims, marks, models or tasks', async () => {
  const invalid = { ...reply(), beats: [{ say: 'An unverified claim.', marks: [{ kind: 'arrow', x: 0.5, y: 0.5 }], focus: ['face'] }] };
  await withTransport([invalid, invalid], async (askProvider, calls) => {
    const result = await askProvider({ ...req, provider: 'codex', requireGrounding: true });
    assert.equal(calls.length, 2);
    assert.equal(result.ok, true);
    assert.equal(result.meta.sourceClarification, true);
    assert.equal(result.reply.observation.status, 'unclear');
    assert.deepEqual(result.reply.observation.entities, []);
    assert.deepEqual(result.reply.annotations, []);
    assert.equal(result.reply.visual, null);
    assert.equal(result.reply.task, '');
    assert.match(result.reply.speech, /Select the relevant area/);
    assert.doesNotMatch(result.reply.speech, /unverified claim|Source:/);
  }, 'codex');
});

test('source clarification respects zero repair budget; honest absent-target replies need no repair', async () => {
  await withTransport([reply()], async (askProvider, calls) => {
    const result = await askProvider({ ...req, provider: 'codex', requireGrounding: true, maxRepairs: 0 });
    assert.equal(result.ok, true); assert.equal(result.meta.sourceClarification, true); assert.equal(calls.length, 1);
  }, 'codex');
  for (const status of ['unclear', 'notVisible']) {
    const absent = { beats: [{ say: 'That target is not visible.', marks: [], focus: [] }], details: '', task: '',
      visual: { kind: 'none', title: '', objects: [] }, observation: { status, entities: [], relations: [], unknowns: ['Target unreadable.'] } };
    await withTransport([absent], async (askProvider, calls) => {
      const result = await askProvider({ ...req, provider: 'codex', requireGrounding: true });
      assert.equal(result.ok, true); assert.equal(result.reply.observation.status, status); assert.equal(calls.length, 1);
      assert.equal(result.meta.sourceClarification, undefined);
    }, 'codex');
  }
});

test('dropping an invalid visual cannot retain a screen claim with missing evidence', async () => {
  await withTransport([reply('unsupported'), reply('unsupported')], async (askProvider, calls) => {
    const result = await askProvider({ ...req, requireGrounding: true });
    assert.equal(result.ok, true); assert.equal(result.meta.sourceClarification, true);
    assert.equal(result.reply.visual, null); assert.equal(result.reply.task, ''); assert.equal(calls.length, 2);
  });
});

test('an unclear observation cannot smuggle ungrounded screen marks through validation', async () => {
  const raw = { beats: [{ say: 'Not sure.', marks: [{ kind: 'arrow', x: 0.5, y: 0.5 }], focus: [] }], details: '', task: '',
    visual: { kind: 'none', title: '', objects: [] }, observation: { status: 'unclear', entities: [], relations: [], unknowns: [] } };
  await withTransport([raw], async (askProvider) => {
    const result = await askProvider({ ...req, provider: 'codex', requireGrounding: true, maxRepairs: 0 });
    assert.equal(result.ok, true); assert.equal(result.meta.sourceClarification, true);
    assert.deepEqual(result.reply.annotations, []);
  }, 'codex');
});
