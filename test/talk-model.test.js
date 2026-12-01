'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { talkModelFor } = require('../src/main/talk-prompt');

test('ordinary spoken answers use the quick model', () => {
  assert.strictEqual(talkModelFor({ talkModel: 'sonnet', quickModel: 'haiku' }, { writing: false }), 'haiku');
});

test('answers written on the screen keep the stronger talk model', () => {
  assert.strictEqual(talkModelFor({ talkModel: 'sonnet', quickModel: 'haiku' }, { writing: true }), 'sonnet');
});

test('a blank quick model falls back to the talk model, then the Claude model', () => {
  assert.strictEqual(talkModelFor({ talkModel: 'sonnet', quickModel: '' }, { writing: false }), 'sonnet');
  assert.strictEqual(talkModelFor({ talkModel: '', quickModel: '', claudeModel: 'opus' }, { writing: false }), 'opus');
  assert.strictEqual(talkModelFor({}, { writing: true }), '');
});
