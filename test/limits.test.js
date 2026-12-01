'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isUsageLimit, claudeError } = require('../src/main/providers/limits');

test('Claude\'s allowance message becomes a sentence with the reset time (the owner\'s log)', () => {
  const said = claudeError('You\'ve hit your 5-hour limit · resets 1:40pm (Asia/Dhaka)');
  assert.equal(said, 'You\'ve used up your Claude allowance for now; it resets at 1:40pm. You can switch to Codex in Settings until then.');
  assert.match(claudeError('Usage limit reached'), /used up your Claude allowance for now\. You can switch/);
  assert.equal(claudeError('Overloaded'), 'Claude Code error: Overloaded'); // other errors unchanged
});

test('usage limits are recognised from both CLIs; other failures are not', () => {
  for (const m of ['You\'ve hit your 5-hour limit', 'Codex usage limit reached. Wait for your ChatGPT allowance to reset', claudeError('You\'ve hit your weekly limit')]) assert.ok(isUsageLimit(m), m);
  for (const m of ['Claude Code took too long to answer.', 'The claude reply was unusable: Visual: bad', '']) assert.ok(!isUsageLimit(m), m);
});
