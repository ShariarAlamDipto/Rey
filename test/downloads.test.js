'use strict';
// Voice-pack downloads: one pipeline, bounded size, stall timeout, and never a stray .part file.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { VoicePacks } = require('../src/main/voice-packs');

const BODY = crypto.randomBytes(256 * 1024);
const SHA = crypto.createHash('sha256').update(BODY).digest('hex');

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-dl-'));
  try { return await fn(`http://127.0.0.1:${server.address().port}/f`, dir); }
  finally { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const packsIn = (dir) => new VoicePacks(dir, () => {}, { stallMs: 300 });
const leftovers = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.part'));

test('a verified download lands in place and reports its bytes', () => withServer((req, res) => res.end(BODY), async (url, dir) => {
  let bytes = 0;
  const dest = path.join(dir, 'model.bin');
  await packsIn(dir).download(url, dest, SHA, (n) => { bytes += n; }, BODY.length);
  assert.deepEqual(fs.readFileSync(dest), BODY);
  assert.equal(bytes, BODY.length);
}));

test('a hash mismatch installs nothing', () => withServer((req, res) => res.end(BODY), async (url, dir) => {
  const dest = path.join(dir, 'model.bin');
  await assert.rejects(packsIn(dir).download(url, dest, '0'.repeat(64), () => {}), /hash mismatch/);
  assert.equal(fs.existsSync(dest), false);
  assert.deepEqual(leftovers(dir), []);
}));

test('a download larger than its cap is stopped', () => withServer((req, res) => res.end(BODY), async (url, dir) => {
  await assert.rejects(packsIn(dir).download(url, path.join(dir, 'm.bin'), SHA, () => {}, 1000), /larger than expected/);
  assert.deepEqual(leftovers(dir), []);
}));

test('a stalled download is abandoned instead of hanging', () => withServer((req, res) => { res.write(BODY.subarray(0, 1000)); }, async (url, dir) => {
  const started = Date.now();
  await assert.rejects(packsIn(dir).download(url, path.join(dir, 'm.bin'), SHA, () => {}), /stalled/);
  assert.ok(Date.now() - started < 5000);
  assert.deepEqual(leftovers(dir), []);
}));

test('a dropped connection rejects and cleans up', () => withServer((req, res) => { res.write(BODY.subarray(0, 1000)); setTimeout(() => res.socket.destroy(), 20); }, async (url, dir) => {
  await assert.rejects(packsIn(dir).download(url, path.join(dir, 'm.bin'), SHA, () => {}));
  assert.deepEqual(leftovers(dir), []);
}));

test('a disk write failure rejects instead of hanging', () => withServer((req, res) => res.end(BODY), async (url, dir) => {
  const dest = path.join(dir, 'missing-folder', 'm.bin'); // the .part file cannot be created
  await assert.rejects(packsIn(dir).download(url, dest, SHA, () => {}), /ENOENT/);
}));
