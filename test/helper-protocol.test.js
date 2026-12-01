'use strict';
// A native helper printing valid JSON that is not a message object must be ignored, not crash main.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');

let fake;
childProcess.spawn = () => {
  fake = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
  return fake;
};
const { HelperClient } = require('../src/main/helper-client');

test('null, numbers and arrays from a helper are ignored; real replies still arrive', async () => {
  const events = [];
  const helper = new HelperClient('fake', { onEvent: (e) => events.push(e.event) });
  helper.start();
  const crashes = [];
  process.on('uncaughtException', (e) => crashes.push(e));
  fake.stdout.write('null\n42\n[1]\n"text"\n{"event":"ready"}\n');
  await helper.ready;
  const reply = helper.request('ping');
  await new Promise((r) => setImmediate(r));
  fake.stdout.write(`{"id":${helper.nextId - 1},"ok":true}\n`);
  assert.equal((await reply).ok, true);
  assert.deepEqual(events, ['ready']);
  assert.deepEqual(crashes, []);
  helper.kill();
});
