'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUrl, isKnownHost, siteFor, searchUrl } = require('../src/main/web-targets');
const { AppLauncher, parseStartApps, matchApp, isSensitiveApp } = require('../src/main/app-launcher');
const { parseOpenCommand, resolveOpenCommand } = require('../src/main/open-command');
const { sanitizeDriveStep } = require('../src/main/drive-actions');

const APPS = parseStartApps(JSON.stringify([
  { Name: 'Google Chrome', AppID: 'Chrome' },
  { Name: 'Microsoft Edge', AppID: 'MSEdge' },
  { Name: 'Notepad', AppID: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' },
  { Name: 'Spotify', AppID: 'C:\\Users\\me\\AppData\\Roaming\\Spotify\\Spotify.exe' },
  { Name: 'WhatsApp', AppID: '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App' },
  { Name: 'File Explorer', AppID: 'Microsoft.Windows.Explorer' },
  { Name: 'Settings', AppID: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel' },
  { Name: 'Terminal', AppID: 'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App' },
  { Name: 'Uninstall Spotify', AppID: 'C:\\x\\unins000.exe' },
  { Name: 'Spotify Website', AppID: 'https://spotify.com' },
  { Name: 'Bad', AppID: 'evil" & calc' },
]));
const fakeApps = { find: async (q) => matchApp(q, APPS) };

test('web addresses: only http(s), no credentials', () => {
  assert.equal(normalizeUrl('youtube.com').url, 'https://youtube.com/');
  assert.equal(normalizeUrl('github dot com slash anthropics').url, 'https://github.com/anthropics');
  assert.equal(normalizeUrl('https://example.org/a?b=1').ok, true);
  for (const bad of ['javascript:alert(1)', 'file:///C:/Windows/system32/cmd.exe', 'ms-settings:privacy', 'https://user:pw@evil.com', 'not a url', 'cmd.exe /c del', '']) {
    assert.equal(normalizeUrl(bad).ok, false, bad);
  }
  assert.equal(isKnownHost('www.youtube.com'), true);
  assert.equal(isKnownHost('music.youtube.com'), true);
  assert.equal(isKnownHost('youtube.com.evil.io'), false);
  assert.equal(siteFor('YouTube').label, 'YouTube');
  assert.equal(searchUrl('youtube', 'lofi & chill'), 'https://www.youtube.com/results?search_query=lofi%20%26%20chill');
});

test('Start-menu list drops uninstallers, links and unsafe ids', () => {
  const names = APPS.map((a) => a.name);
  assert.ok(names.includes('Spotify'));
  assert.ok(!names.includes('Uninstall Spotify'));
  assert.ok(!names.includes('Spotify Website'));
  assert.ok(!names.includes('Bad'));
  assert.deepEqual(parseStartApps('not json'), []);
  assert.equal(parseStartApps('{"Name":"Paint","AppID":"Microsoft.Paint!App"}').length, 1);
});

test('app matching: exact, brandless, alias, fuzzy', () => {
  assert.equal(matchApp('notepad', APPS).app.name, 'Notepad');
  assert.equal(matchApp('edge', APPS).exact, true);
  assert.equal(matchApp('chrome', APPS).app.name, 'Google Chrome');
  assert.equal(matchApp('files', APPS).app.name, 'File Explorer');
  assert.equal(matchApp('spot', APPS).exact, false);
  assert.equal(matchApp('photoshop', APPS), null);
  assert.equal(isSensitiveApp('Terminal'), true);
  assert.equal(isSensitiveApp('Notepad'), false);
});

test('spoken commands parse; vague or compound ones do not', () => {
  assert.deepEqual(parseOpenCommand('Okay, can you open YouTube please?'), { kind: 'open', target: 'youtube', wantsSite: false });
  assert.deepEqual(parseOpenCommand('launch the Spotify app'), { kind: 'open', target: 'spotify', wantsSite: false });
  assert.equal(parseOpenCommand('go to the whatsapp website').wantsSite, true);
  assert.deepEqual(parseOpenCommand('search YouTube for lofi music'), { kind: 'search', engine: 'youtube', query: 'lofi music' });
  assert.deepEqual(parseOpenCommand('play coldplay on youtube'), { kind: 'search', engine: 'youtube', query: 'coldplay' });
  assert.deepEqual(parseOpenCommand('google weather in dhaka'), { kind: 'search', engine: 'google', query: 'weather in dhaka' });
  assert.equal(parseOpenCommand('open file explorer').target, 'file explorer');
  for (const q of ['open this', 'open the file menu', 'open word and type hello', 'search for this error', 'what is youtube', 'open a new tab', 'draw me a triangle']) {
    assert.equal(parseOpenCommand(q), null, q);
  }
});

test('resolution: installed app said in full wins, site beats partial app', async () => {
  assert.equal((await resolveOpenCommand(parseOpenCommand('open whatsapp'), fakeApps)).kind, 'app');
  const site = await resolveOpenCommand(parseOpenCommand('open whatsapp web'), fakeApps);
  assert.deepEqual([site.kind, site.url], ['url', 'https://web.whatsapp.com']);
  assert.equal((await resolveOpenCommand(parseOpenCommand('open youtube'), fakeApps)).url, 'https://www.youtube.com');
  assert.equal((await resolveOpenCommand(parseOpenCommand('go to github.com'), fakeApps)).url, 'https://github.com/');
  const term = await resolveOpenCommand(parseOpenCommand('open terminal'), fakeApps);
  assert.deepEqual([term.kind, term.ask], ['app', true]);
  assert.equal((await resolveOpenCommand(parseOpenCommand('open notepad'), fakeApps)).ask, false);
  assert.equal(await resolveOpenCommand(parseOpenCommand('open photoshop'), fakeApps), null);
});

test('launcher only starts listed apps, through shell:AppsFolder with no arguments', async () => {
  const calls = [];
  const exec = (file, args, _opts, cb) => {
    calls.push([file, args]);
    if (file === 'powershell.exe') { setImmediate(() => cb(null, JSON.stringify([{ Name: 'Notepad', AppID: 'Notepad!App' }]))); return {}; }
    return { once: (ev, fn) => { if (ev === 'spawn') setImmediate(fn); } };
  };
  const l = new AppLauncher({ exec });
  const hit = await l.find('notepad');
  assert.deepEqual(await l.launch(hit.app), { ok: true, name: 'Notepad' });
  assert.deepEqual(calls.at(-1), ['explorer.exe', ['shell:AppsFolder\\Notepad!App']]);
  assert.equal((await l.launch({ name: 'x', appId: 'cmd.exe' })).ok, false);
  assert.equal(calls.filter((c) => c[0] === 'explorer.exe').length, 1);
});

test('drive steps: open_url / open_app are validated and risk-rated', () => {
  const step = (kind, text) => sanitizeDriveStep({ status: 'continue', speech: 's', action: { kind, x: 0, y: 0, x2: 0, y2: 0, text, keys: '', scroll: 0, target: '', risky: false } });
  const yt = step('open_url', 'https://www.youtube.com/results?search_query=lofi');
  assert.equal(yt.ok, true);
  assert.equal(yt.step.action.risky, false);
  assert.equal(step('open_url', 'https://unknown-site.example/x?data=1').step.action.risky, true);
  assert.equal(step('open_url', 'file:///C:/x.exe').ok, false);
  assert.equal(step('open_app', 'Spotify').step.action.risky, false);
  assert.equal(step('open_app', 'PowerShell').step.action.risky, true);
  assert.equal(step('open_app', '').ok, false);
  const doneOpen = sanitizeDriveStep({ status: 'done', speech: 's', action: { kind: 'open_url', x: 0, y: 0, x2: 0, y2: 0, text: 'youtube.com', keys: '', scroll: 0, target: '', risky: false } });
  assert.deepEqual([doneOpen.step.status, doneOpen.step.finishAfter, doneOpen.step.action.kind], ['continue', true, 'open_url']);
  const doneClick = sanitizeDriveStep({ status: 'done', speech: 's', action: { kind: 'click', x: 0.5, y: 0.5, x2: 0, y2: 0, text: '', keys: '', scroll: 0, target: '', risky: false } });
  assert.deepEqual([doneClick.step.status, doneClick.step.action.kind], ['done', 'none']);
});
