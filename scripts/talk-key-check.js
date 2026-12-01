'use strict';
// Real talk-key watcher (src/native/helper.ps1) against synthetic Right Ctrl presses:
//   tap             -> arm, disarm            (mic opened and closed, nothing asked)
//   hold            -> arm, down, up          ("arm" comes at once, "down" ~150 ms later)
//   Right Ctrl+F24  -> arm, disarm            (a shortcut never talks)
//   hold then F24   -> arm, down, cancel      (shortcut started after talking began)
// Quit Rey first: its own watcher would react to these presses.
// Usage: node scripts/talk-key-check.js
const { spawn } = require('node:child_process');
const { HelperClient } = require('../src/main/helper-client');

const RCTRL = 0xA3;
const F24 = 0x87;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Plays key steps ([vk, 'down'|'up'] or a pause in ms) with keybd_event in a separate PowerShell. */
function play(steps) {
  const body = steps.map((s) => (typeof s === 'number' ? `Start-Sleep -Milliseconds ${s}`
    : `[K]::keybd_event(${s[0]}, 0, ${(s[0] === RCTRL ? 1 : 0) | (s[1] === 'up' ? 2 : 0)}, [UIntPtr]::Zero)`)).join('; ');
  const ps = `Add-Type -Name K -Namespace '' -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'; ${body}`;
  // Async, so the watcher's events are read (and timed) while the keys play.
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  return new Promise((r) => p.on('exit', r));
}

(async () => {
  const events = [];
  const keys = new HelperClient('keys', { timeoutMs: 15000, onEvent: (e) => events.push({ e: e.event, t: Date.now() }) });
  await keys.request('watchKeys', { vk: RCTRL, holdMs: 150 });
  await wait(500);
  const cases = [
    ['tap', [[RCTRL, 'down'], 40, [RCTRL, 'up']], 'arm,disarm'],
    ['hold', [[RCTRL, 'down'], 600, [RCTRL, 'up']], 'arm,down,up'],
    ['Right Ctrl + F24', [[RCTRL, 'down'], 40, [F24, 'down'], 40, [F24, 'up'], 300, [RCTRL, 'up']], 'arm,disarm'],
    ['hold, then F24', [[RCTRL, 'down'], 400, [F24, 'down'], 40, [F24, 'up'], 100, [RCTRL, 'up']], 'arm,down,cancel'],
  ];
  let failed = 0;
  for (const [name, steps, want] of cases) {
    events.length = 0;
    await play(steps);
    await wait(400);
    const got = events.map((x) => x.e).join(',');
    const t0 = events[0] ? events[0].t : 0;
    const timeline = events.map((x) => `${x.e}@${x.t - t0}`).join(' ');
    const arm = events.find((x) => x.e === 'arm');
    const down = events.find((x) => x.e === 'down');
    const gap = arm && down ? `, arm -> down ${down.t - arm.t} ms` : '';
    const pass = got === want;
    if (!pass) failed += 1;
    process.stdout.write(`${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(17)} ${got}${pass ? '' : `  (want ${want})`}${gap}   [${timeline}]\n`);
  }
  keys.kill();
  process.stdout.write(`${cases.length - failed}/${cases.length} passed\n`);
  process.exit(failed ? 1 : 0);
})();
