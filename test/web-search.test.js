'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { wantsSearch, WEB_TOOLS } = require('../src/main/web-search');
const { buildStreamArgs } = require('../src/main/providers/claude-stream');
const { buildArgs } = require('../src/main/providers/claude');
const { parseOpenCommand } = require('../src/main/open-command');
const { wantsFigure } = require('../src/main/figure-request');
const { buildTalkPrompt } = require('../src/main/talk-prompt');

test('web search is on only for questions that look something up', () => {
  for (const q of ['search the web for the latest Node.js version', 'look up the boiling point of ethanol', 'can you search the internet for ARM LDRH examples',
    'what is the latest version of python', 'who won the match yesterday', 'what is in the news today', 'find sources for this claim']) assert.ok(wantsSearch(q), q);
  for (const q of ['how much is 8 bits?', 'explain this diagram', 'what is in the search bar on my screen', 'update the code on line 3',
    'solve this and write it on screen', 'what does LDRH do', 'what is the current value in this register']) assert.ok(!wantsSearch(q), q);
  // The owner's own request, which the first version turned down because it ended "not on the screen".
  assert.ok(wantsSearch('I want you to search website or google and find me a answer from that or give me a different answer that is not on the screen.'));
});

test('search turns on exactly WebSearch and WebFetch, allowed by name, never a permission bypass', () => {
  const on = buildStreamArgs({ model: 'sonnet', systemPrompt: 'p', webSearch: true });
  const tools = on.slice(on.indexOf('--tools') + 1, on.indexOf('--allowedTools'));
  assert.deepEqual(tools, [...WEB_TOOLS]);
  assert.deepEqual(on.slice(on.indexOf('--allowedTools') + 1, on.indexOf('--allowedTools') + 3), [...WEB_TOOLS]);
  assert.ok(on.includes('--restricted') && on.includes('--strict-mcp-config'));
  assert.ok(!on.some((a) => /bypass|dangerously|skip-permissions/i.test(a)));
  const off = buildStreamArgs({ model: 'sonnet', systemPrompt: 'p' });
  assert.equal(off[off.indexOf('--tools') + 1], '');
  assert.ok(!off.includes('--allowedTools'));
});

test('the talk prompt says whether search is on', () => {
  assert.match(buildTalkPrompt({ question: 'q', search: true }), /web search is on for this question/);
  assert.match(buildTalkPrompt({ question: 'q' }), /web search is off for this question/);
});

test('"search the web for…" is answered by Rey; naming a site still opens it', () => {
  assert.equal(parseOpenCommand('search the web for the latest node version'), null);
  assert.equal(parseOpenCommand('search for the latest node version'), null);
  assert.equal(parseOpenCommand('search youtube for lofi').engine, 'youtube');
  assert.equal(parseOpenCommand('search google for lofi music').engine, 'google');
  assert.equal(parseOpenCommand('google lofi music').engine, 'google');
});

test('diagram calls can ask for low effort; anything unknown is ignored', () => {
  const low = buildArgs({ model: 'sonnet', effort: 'low' });
  assert.equal(low[low.indexOf('--effort') + 1], 'low');
  assert.ok(!buildArgs({ model: 'sonnet' }).includes('--effort'));
  assert.ok(!buildArgs({ model: 'sonnet', effort: 'turbo; rm -rf' }).includes('--effort'));
});

test('"visualize that" draws a diagram; only 3D words rebuild the screen diagram as a 3D figure', () => {
  assert.equal(wantsFigure('Make me visualize that.', { hasImage: true, figureOpen: false }), false);
  assert.equal(wantsFigure('draw a diagram to visualize that', { hasImage: true, figureOpen: false }), false);
  assert.equal(wantsFigure('make this diagram 3D so I can rotate it', { hasImage: true, figureOpen: false }), true);
});
