'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTaskContext, taskInstructions, recordTaskStep, completionProblem, taskBlocker, taskActionProblem, isResumeTask } = require('../src/main/task-context');
const { buildDrivePrompt, SYSTEM_PROMPT } = require('../src/main/prompt');
const { TALK_SYSTEM_PROMPT } = require('../src/main/talk-prompt');
const { sanitizeDriveStep } = require('../src/main/drive-actions');
const { Driver } = require('../src/main/driver');
const { Controller } = require('../src/main/controller');

const request = 'Find October 2019 IAL Maths P1 and P2 question papers and insert them into my OneNote as printed notes.';
const task = () => createTaskContext({ request, goal: 'Find some IAL papers' });
const done = () => ({ status: 'done', speech: 'Finished.', action: { kind: 'none' }, completionEvidence: [] });
const proof = () => ['P1', 'P2'].map((paper) => ({ paper, observation: `OneNote Maths notebook, Exams section, October 2019 page: ${paper} October 2019 PDF printout pages visible and rendered.` }));
function driverFixture(propose) {
  let captures = 0; const opened = [];
  const driver = new Driver({ pcAccess: { allowed: true, revision: 1 }, log() {}, desktop: {},
    capture: async () => { captures++; return { ok: true, jpeg: Buffer.from('fixture'), size: { width: 1000, height: 700 } }; },
    propose, settle: async () => {}, openExternal: async (url) => opened.push(url) });
  driver.startWatch = () => {};
  const run = (context) => driver.run({ goal: 'A lossy summary', taskContext: context,
    display: { size: { width: 1000, height: 700 }, bounds: { width: 1000, height: 700 } },
    settings: {}, ui: { say() {}, progress() {}, mark() {} } });
  return { driver, run, opened, captures: () => captures };
}

test('original request, month, year, both papers and printout destination survive a lossy proposed goal', () => {
  const state = task();
  assert.equal(state.originalRequest, request); assert.equal(state.year, '2019');
  assert.equal(state.month, 'October'); assert.equal(state.workflow, 'papers-to-onenote');
  const prompt = buildDrivePrompt({ goal: state.originalRequest, taskContext: state, steps: [], stepNumber: 1, maxSteps: 25 });
  for (const text of ['October', '2019', 'BOTH P1 and P2', 'File Printout', 'printed notes']) assert.ok(prompt.includes(text), text);
});

test('clarifications in user history retain the date; model summaries cannot supply a missing year', () => {
  const state = createTaskContext({ request: 'Search for IAL P1 and P2 papers and insert them in OneNote', goal: 'Find the confirmed October 2024 papers',
    history: [{ kind: 'ask', question: 'Get the October 2019 P1 and P2 papers' }] });
  assert.equal(state.year, '2019');
  const unknown = createTaskContext({ request: 'Find IAL P1 and P2 papers for OneNote', goal: 'Find confirmed 2024 papers' });
  assert.equal(unknown.year, ''); assert.match(taskBlocker(unknown), /exam year/);
});

test('a new unrelated task does not inherit the paper workflow', () => {
  const state = createTaskContext({ request: 'Open Spotify', goal: 'Open Spotify', history: [{ question: request }] });
  assert.equal(state.workflow, 'desktop');
});

test('the first paper, full queries and download paths remain after more than twelve actions', () => {
  const state = task(), query = 'October 2019 Edexcel International Advanced Level Mathematics Pure Mathematics P1 question paper PDF';
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  recordTaskStep(state, { action: { kind: 'open_url', url }, observation: 'P1 October 2019 downloaded at C:\\Users\\Fixture\\Downloads\\P1-Oct-2019.pdf' }, 'ok');
  for (let i = 0; i < 15; i++) recordTaskStep(state, { action: { kind: 'scroll', target: `result ${i}` } }, 'ok');
  const prompt = buildDrivePrompt({ goal: request, taskContext: state, steps: state.steps, stepNumber: 17, maxSteps: 25 });
  assert.ok(prompt.includes(url)); assert.ok(prompt.includes('P1-Oct-2019.pdf'));
  assert.ok(prompt.includes('16. scroll'));
});

test('off-topic, wrong-year, date-dropping and repeated searches are rejected, while source navigation stays available', () => {
  const state = task();
  const search = (q) => ({ kind: 'open_url', url: `https://www.google.com/search?q=${encodeURIComponent(q)}` });
  assert.match(taskActionProblem(state, search('cats')), /unrelated/);
  assert.match(taskActionProblem(state, search('IAL P1 October 2024')), /2019/);
  assert.match(taskActionProblem(state, search('IAL P1 papers')), /2019/);
  assert.match(taskActionProblem(state, { kind: 'type', target: 'Google search box', text: 'IAL P1 October 2024' }), /2019/);
  assert.equal(taskActionProblem(state, { kind: 'type', target: 'OneNote page title', text: 'P1' }), '');
  assert.match(taskActionProblem(state, search('IAL P1 2019')), /October/);
  const valid = search('IAL P1 October 2019'); assert.equal(taskActionProblem(state, valid), '');
  recordTaskStep(state, { action: valid }, 'ok'); recordTaskStep(state, { action: { kind: 'key', combo: 'tab' } }, 'ok');
  recordTaskStep(state, { action: valid }, 'ok');
  assert.match(taskActionProblem(state, valid), /already opened twice/);
  assert.equal(taskActionProblem(state, { kind: 'open_url', url: 'https://example.com/papers/p1.pdf' }), '');
  assert.equal(taskActionProblem(state, search('OneNote Insert File Printout')), '');
});

test('completion requires both papers, the right session, rendered pages and OneNote evidence', () => {
  const state = task(), step = done();
  assert.match(completionProblem(state, step), /P1/);
  step.completionEvidence = proof().slice(0, 1); assert.match(completionProblem(state, step), /P2/);
  step.completionEvidence = proof().map((e) => ({ ...e, observation: e.observation.replaceAll('2019', '2024') }));
  assert.match(completionProblem(state, step), /not been confirmed/);
  step.completionEvidence = proof().map((e) => ({ ...e, observation: `${e.observation} not inserted` }));
  assert.match(completionProblem(state, step), /not been confirmed/);
  step.completionEvidence = proof(); assert.equal(completionProblem(state, step), '');
});

test('completion evidence is sanitized and bounded for both providers', () => {
  const result = sanitizeDriveStep({ ...done(), observation: 'x'.repeat(3000), completionEvidence: [...proof(), ...proof()] });
  assert.equal(result.ok, true); assert.equal(result.step.observation.length, 1200);
  assert.equal(result.step.completionEvidence.length, 2);
});

test('driver stops before searching if the year is unknown', async () => {
  const f = driverFixture(() => { throw new Error('must not infer'); });
  const state = createTaskContext({ request: 'Find IAL P1 and P2 papers and insert them in OneNote', goal: '' });
  assert.equal((await f.run(state)).status, 'need_user'); assert.equal(f.captures(), 0);
});

test('driver refuses false completion, obtains a fresh frame, and retains progress', async () => {
  let calls = 0;
  const f = driverFixture(async ({ goal, taskContext }) => {
    calls++; assert.equal(goal, request); assert.equal(taskContext.originalRequest, request);
    return { ok: true, step: done() };
  });
  const state = task(); recordTaskStep(state, { action: { kind: 'open_app', app: 'OneNote' } }, 'ok');
  const result = await f.run(state);
  assert.equal(result.status, 'need_user'); assert.equal(calls, 2); assert.equal(f.captures(), 2);
  assert.equal(state.steps.length, 1); assert.deepEqual(f.opened, []);
});

test('driver accepts completion only with both printout observations', async () => {
  const f = driverFixture(async () => ({ ok: true, step: { ...done(), completionEvidence: proof() } }));
  assert.equal((await f.run(task())).status, 'done');
});

test('printouts can be verified on separate OneNote pages without requiring both on one screen', async () => {
  let calls = 0;
  const f = driverFixture(async () => ({ ok: true, step: ++calls === 1 ? {
    status: 'continue', action: { kind: 'open_url', url: 'https://example.com/P2.pdf' }, completionEvidence: [proof()[0]],
  } : { ...done(), completionEvidence: [proof()[1]] } }));
  const state = task();
  assert.equal((await f.run(state)).status, 'done');
  assert.equal(state.evidence.P1.frame, 1); assert.equal(state.evidence.P2.frame, 2);
});

test('resume rechecks old printout evidence instead of trusting a page the user may have edited', async () => {
  const state = task(); state.evidence = Object.fromEntries(proof().map((e) => [e.paper, e]));
  const f = driverFixture(async () => ({ ok: true, step: done() }));
  assert.equal((await f.run(state)).status, 'need_user');
  assert.deepEqual(state.evidence, {});
});

test('off-target proposals never reach the browser and recovery is bounded', async () => {
  let calls = 0;
  const f = driverFixture(async () => { calls++; return { ok: true, step: {
    status: 'continue', speech: '', action: { kind: 'open_url', url: 'https://www.google.com/search?q=IAL+P1+2024' },
  } }; });
  assert.equal((await f.run(task())).status, 'need_user'); assert.equal(calls, 2); assert.deepEqual(f.opened, []);
});

test('continue resumes the exact saved task and journal without another conversational model call', async () => {
  const state = task(); state.status = 'stopped';
  recordTaskStep(state, { action: { kind: 'open_url', url: 'https://example.com/P1.pdf' } }, 'ok');
  const c = new Controller({ store: { settings: {} } }); c.activeTask = state;
  let offered = false; c.offerTask = () => { offered = true; };
  await c.respond('continue your work', {});
  assert.equal(offered, true); assert.equal(c.pendingTask.context, state); assert.equal(c.pendingTask.context.steps.length, 1);
  assert.equal(c.pendingTask.goal, request);
  assert.equal(isResumeTask('continue your work'), true); assert.equal(isResumeTask('explain how to continue a loop'), false);
});

test('provider task handoff no longer instructs a separate Yes-do-it approval or runs alongside clarification', () => {
  assert.ok(SYSTEM_PROMPT.includes('task MUST be empty'));
  assert.ok(TALK_SYSTEM_PROMPT.includes('WITHOUT a TASK tag'));
  assert.equal(TALK_SYSTEM_PROMPT.includes('once they tap "yes, do it"'), false);
});
