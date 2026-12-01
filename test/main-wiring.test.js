'use strict';
// Every controller method main.js calls must exist: a missing one only shows up as a crash
// dialog when the user clicks ("controller.tapIsland is not a function", 2026-11-02).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Controller } = require('../src/main/controller');

test('main.js only calls controller methods that exist', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  const called = [...new Set([...src.matchAll(/\bcontroller\.(\w+)\(/g)].map((m) => m[1]))];
  assert.ok(called.includes('tapIsland'));
  const missing = called.filter((name) => typeof Controller.prototype[name] !== 'function');
  assert.deepEqual(missing, []);
});
