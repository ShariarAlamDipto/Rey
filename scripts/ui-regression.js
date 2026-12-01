'use strict';
// Own fixture windows only: no providers, mic, captureDisplay, or desktop input helpers.
const electron = require('electron');
const { app, ipcMain } = electron;
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { createIsland, createCard, createOverlay, placeCard, ISLAND_SIZE } = require('../src/main/windows');
const { Store } = require('../src/main/store');
const output = path.resolve(__dirname, '../artifacts/ui-regression');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'isolated-user-data'));
const results = [];
const check = (name, pass, detail) => results.push({ name, pass: Boolean(pass), detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = setTimeout(() => { console.error('UI regression timeout'); app.exit(1); }, 20000);

app.whenReady().then(async () => {
  try {
    const file = path.resolve(__dirname, '../src/main/main.js');
    const requireMain = createRequire(file);
    let quits = 0, sessionsStarted = 0, sessionsLoaded = 0, compactions = 0;
    let accessAllowed = false, accessGrants = 0, accessRevokes = 0;
    let selectedDisplay = 'pointer', clips = 0, clippedDisplay = null;
    let connectedDisplays = [{ id: '11', name: 'Screen 1 (primary)' }, { id: '22', name: 'Screen 2 — External' }];
    let regionCancels = 0, regionCompletions = [], regionDragging = false;
    const store = new Store(fs.mkdtempSync(path.join(output, 'session-fixture-')));
    const savedId = store.conversation.id;
    store.addHistory({ kind: 'ask', question: '<img src=x> Orchid spacing', answer: '37 mm' });
    store.startConversation();
    const context = {
      require: (name) => name === 'electron' ? { ...electron, app: {
        setName() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true,
        whenReady: () => ({ then() {} }), quit: () => quits++,
      } } : requireMain(name),
      module: { exports: {} }, __dirname: path.dirname(file), setInterval, clearInterval, setTimeout, clearTimeout,
    };
    // Defer real boot; wire the production IPC handlers to test windows and a fake quit.
    vm.runInNewContext(fs.readFileSync(file, 'utf8') + '\nmodule.exports = { registerIpc, setWindows: value => Object.assign(w, value) };', context, { filename: file });
    const island = createIsland(), card = createCard(), overlay = createOverlay();
    const errors = [];
    for (const win of [island, card, overlay]) win.webContents.on('console-message', (d) => { if (d.level === 'error') errors.push(d.message); });
    context.module.exports.setWindows({ island, card, overlay });
    context.module.exports.registerIpc({ store, speech: {},
      controller: { startAnotherSession() { sessionsStarted++; store.startConversation(); },
        selectDisplay(id) {
          if (id !== 'pointer' && !connectedDisplays.some((d) => d.id === id)) return { ok: false };
          selectedDisplay = id; return { ok: true };
        },
        startRegionSelect() { clips++; clippedDisplay = selectedDisplay; },
        onRegionCancel() { regionCancels++; },
        onRegionDone(drag) { regionCompletions.push(drag); regionDragging = false; },
        setRegionDragging(on) { regionDragging = on; },
        grantPcAccess() { accessGrants++; accessAllowed = true; return { ok: true }; },
        revokePcAccess() { accessRevokes++; accessAllowed = false; return { ok: true }; },
        loadConversation(id) { sessionsLoaded++; store.loadConversation(id); return { ok: true }; },
        compressContext() { compactions++; return { ok: true }; } }, restartTalkKey() {} });
    const fixtureStatus = () => ({
      summary: 'Fixture ready', issues: [], talkKey: 'Right Ctrl', engines: { listen: 'whisper', speak: 'piper' },
      installed: { whisper: true, piper: true, voices: ['fixture'] }, hotkeys: { stop: 'Ctrl+Alt+Q' },
      pcAccess: { allowed: accessAllowed, stopShortcut: 'Ctrl+Alt+Q' },
      capture: { selected: selectedDisplay, displays: connectedDisplays },
    });
    ipcMain.removeHandler('status:get'); ipcMain.handle('status:get', fixtureStatus);
    for (const win of [island, card, overlay]) if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
    overlay.webContents.send('region:start'); await wait(50);
    await overlay.webContents.executeJavaScript("window.dispatchEvent(new Event('blur'))");
    const regionActive = () => overlay.webContents.executeJavaScript("document.body.classList.contains('region') && !document.getElementById('regionHint').hidden");
    check('clip mode survives focus loss while moving to another screen', await regionActive() && regionCancels === 0);
    await overlay.webContents.executeJavaScript("window.dispatchEvent(new PointerEvent('pointerdown', {button:0, pointerId:7, clientX:20, clientY:30})); window.dispatchEvent(new PointerEvent('pointermove', {pointerId:7, clientX:220, clientY:130}))");
    await wait(50);
    check('dragging locks clip screen through trusted overlay IPC', regionDragging);
    await overlay.webContents.executeJavaScript("window.dispatchEvent(new Event('blur'))");
    await wait(50);
    const boxRetained = await overlay.webContents.executeJavaScript("document.getElementById('regionLayer').childElementCount === 1");
    check('focus loss during a drag preserves the rectangle and display lock', await regionActive() && regionDragging && boxRetained && regionCancels === 0);
    await overlay.webContents.executeJavaScript("window.dispatchEvent(new PointerEvent('pointerup', {button:0, pointerId:7, clientX:240, clientY:150}))");
    await wait(50);
    check('a drag can complete after crossing-related focus loss', regionCompletions.length === 1 && regionCompletions[0].x1 === 20 && regionCompletions[0].x2 === 240 && !(await regionActive()));
    overlay.webContents.send('region:start'); await wait(50);
    await overlay.webContents.executeJavaScript("window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}))");
    await wait(50);
    check('Escape still cancels clipping explicitly', regionCancels === 1 && !(await regionActive()));
    overlay.destroy();
    placeCard(card, island, 200); card.showInactive();
    await card.webContents.executeJavaScript("document.querySelector('[data-view=home]').click()");
    await wait(100);
    const accessButton = () => card.webContents.executeJavaScript("({label: document.getElementById('pcAccessButton').textContent, state: document.getElementById('pcAccessState').textContent, hint: document.getElementById('pcAccessHint').textContent})");
    check('PC access starts off with one explicit grant button', (await accessButton()).label === 'Give Rey access to use PC');
    await card.webContents.executeJavaScript("document.getElementById('pcAccessButton').click()");
    await wait(100);
    const granted = await accessButton();
    check('Grant uses trusted IPC and displays active access and stop shortcut', accessGrants === 1 && granted.state === 'PC access is on' && granted.hint.includes('Ctrl+Alt+Q'), granted);
    await card.webContents.executeJavaScript("document.getElementById('pcAccessButton').click()");
    await wait(100);
    check('Same button revokes access through trusted IPC', accessRevokes === 1 && (await accessButton()).state === 'PC access is off');
    const screenState = () => card.webContents.executeJavaScript("({value: document.getElementById('captureDisplay').value, options: [...document.getElementById('captureDisplay').options].map(o => o.value), hint: document.getElementById('displayHint').textContent})");
    check('capture selector lists both screens and pointer mode', (await screenState()).options.join(',') === 'pointer,11,22');
    await card.webContents.executeJavaScript("document.getElementById('captureDisplay').value = '22'; document.getElementById('captureDisplay').dispatchEvent(new Event('change'))");
    await wait(100);
    check('secondary screen selection uses trusted IPC and updates the capture hint', selectedDisplay === '22' && (await screenState()).hint.includes('Screen 2'));
    await card.webContents.executeJavaScript("document.getElementById('clipDisplay').click()");
    await wait(50);
    check('clip button targets the chosen second screen', clips === 1 && clippedDisplay === '22');
    card.showInactive();
    connectedDisplays.push({ id: '33', name: 'Screen 3 — Added' });
    card.webContents.send('status', fixtureStatus());
    await wait(50);
    check('added screen appears without reopening or restarting', (await screenState()).options.includes('33'));
    connectedDisplays = [connectedDisplays[0]]; selectedDisplay = 'pointer';
    card.webContents.send('status', fixtureStatus());
    await wait(50);
    check('unplugged screen is removed and selection resets visibly', (await screenState()).options.join(',') === 'pointer,11' && (await screenState()).value === 'pointer');
    fs.writeFileSync(path.join(output, 'screen-selector.png'), (await card.webContents.capturePage()).toPNG());
    await card.webContents.executeJavaScript("document.getElementById('homeNewSession').click()");
    await wait(50);
    check('Start another session button uses the trusted card IPC', sessionsStarted === 1, sessionsStarted);
    await card.webContents.executeJavaScript("document.querySelector('[data-view=sessions]').click()");
    await wait(100);
    const list = await card.webContents.executeJavaScript("({text: document.getElementById('sessionsList').textContent, images: document.getElementById('sessionsList').querySelectorAll('img').length})");
    check('Sessions displays saved titles as text', list.text.includes('<img src=x> Orchid spacing') && list.images === 0, list);
    await card.webContents.executeJavaScript("Array.from(document.querySelectorAll('#sessionsList button')).find(b => b.textContent === 'Load').click()");
    await wait(100);
    check('Load session button uses production preload and trusted IPC', sessionsLoaded === 1 && store.conversation.id === savedId);
    await card.webContents.executeJavaScript("document.querySelector('[data-view=home]').click(); document.getElementById('homeCompact').click()");
    await wait(100);
    check('Compress context button uses production preload and trusted IPC', compactions === 1, compactions);
    const otherCard = createCard();
    if (otherCard.webContents.isLoading()) await new Promise((r) => otherCard.webContents.once('did-finish-load', r));
    await otherCard.webContents.executeJavaScript('rey.newSession()');
    await wait(50);
    check('other renderer messages do not reset conversation', sessionsStarted === 1, sessionsStarted);
    const untrusted = await otherCard.webContents.executeJavaScript('Promise.all([rey.getSessions(), rey.loadSession("'+savedId+'"), rey.compactContext(), rey.deleteSession("'+savedId+'")])');
    check('other renderer cannot list, load, delete or compress sessions', untrusted.every((r) => r.ok === false) && sessionsLoaded === 1 && compactions === 1, untrusted);
    const untrustedDisplay = await otherCard.webContents.executeJavaScript("rey.selectDisplay('11')");
    check('other renderer cannot change the capture screen', untrustedDisplay.ok === false && selectedDisplay === 'pointer');
    otherCard.destroy();
    await wait(100); // allow initial native window placement/painting to finish
    const startup = island.getBounds();
    // The first move also corrects any creation-time native frame rounding.
    await island.webContents.executeJavaScript(`window.rey.drag(${startup.x}, ${startup.y})`);
    await wait(50);
    const initial = island.getBounds();
    let dragUpdates = 0;
    ipcMain.on('island:drag', () => dragUpdates++);
    await island.webContents.executeJavaScript(`for (let i = 0; i < 100; i++) window.rey.drag(${initial.x} + i % 20, ${initial.y} + i % 10);`);
    await wait(300);
    const moved = island.getBounds();
    // Compare batches ending at the same position: native bounds can differ by one DIP
    // between positions. Progressive growth must fail, while position rounding must not.
    await island.webContents.executeJavaScript(`for (let i = 0; i < 100; i++) window.rey.drag(${initial.x} + i % 20, ${initial.y} + i % 10);`);
    await wait(300);
    const repeated = island.getBounds();
    check('200 floating-bar drag updates do not accumulate size drift', moved.width === repeated.width && moved.height === repeated.height
      && dragUpdates === 200 && Math.abs(repeated.width - ISLAND_SIZE.width) <= 1 && Math.abs(repeated.height - ISLAND_SIZE.height) <= 1, { startup, initial, moved, repeated, dragUpdates });
    await island.webContents.executeJavaScript(`window.rey.drag(${initial.x + 140}, ${initial.y + 40})`);
    await wait(150);
    const relocated = island.getBounds();
    check('floating dock slides along the top edge and stays docked to it', Math.abs(relocated.x - initial.x - 140) <= 1 && relocated.y === initial.y, relocated);
    const dockState = (js) => island.webContents.executeJavaScript(js);
    const tucked = await dockState(`(() => { const p = document.getElementById('pill').getBoundingClientRect(); return { pill: { width: p.width, height: p.height }, dock: Number(getComputedStyle(document.getElementById('island')).opacity), expanded: document.body.classList.contains('expanded') }; })()`);
    check('floating dock starts as a small pill on the top edge', !tucked.expanded && tucked.dock === 0 && tucked.pill.width >= 40 && tucked.pill.width <= 140 && tucked.pill.height <= 32, tucked);
    // Main's cursor watch (island-hit.js) reports the pointer reaching the rim; that reveals the dock.
    island.webContents.send('island:hover', true);
    await wait(700);
    const revealed = await dockState(`(() => { const r = document.getElementById('island').getBoundingClientRect(); return { top: r.top, expanded: document.body.classList.contains('expanded') }; })()`);
    check('touching the pill drops the full glass dock down', revealed.expanded && Math.abs(revealed.top) <= 1, revealed);
    await dockState("document.getElementById('island').dataset.state = 'thinking'; document.getElementById('island').classList.add('working'); document.body.classList.add('working')");
    await wait(400);
    const glow = await dockState("Number(getComputedStyle(document.querySelector('#island .glow')).opacity)");
    check('working dock glows from its rim', glow > 0.3, glow);
    await dockState("document.getElementById('island').dataset.state = 'idle'; document.getElementById('island').classList.remove('working'); document.body.classList.remove('working')");
    const reports = [];
    ipcMain.on('card:height', (_e, h) => reports.push(h));
    const reply = async (speech) => {
      card.webContents.send('card:show', { view: 'reply', data: { question: 'Fixture', hasImage: true,
        reply: { speech, details: '', annotations: [], task: null } } });
      await wait(200);
      return card.getBounds().height;
    };
    const short = await reply('Short answer.');
    const tall = await reply('A long explanation for this synthetic window. '.repeat(150));
    const shrunk = await reply('Short answer.');
    check('reply panel grows for content and shrinks again', tall > short + 100 && Math.abs(shrunk - short) <= 1, { short, tall, shrunk });
    const hidden = await card.webContents.executeJavaScript(`['taskOffer','replyPending'].map(id => getComputedStyle(document.getElementById(id)).display)`);
    check('hidden task and loading sections occupy no space', hidden.every((value) => value === 'none'), hidden);
    // A streaming answer: dots first, then the words so far, then the finished reply.
    const cardState = () => card.webContents.executeJavaScript(`({ text: document.getElementById('replySpeech').textContent, streaming: document.getElementById('replySpeech').classList.contains('streaming'), pending: getComputedStyle(document.getElementById('replyPending')).display, label: document.getElementById('replyPendingText').textContent })`);
    const showReplyCard = async (data) => { card.webContents.send('card:show', { view: 'reply', data }); await wait(120); return cardState(); };
    const waiting = await showReplyCard({ question: 'Fixture', pending: true, hasImage: false });
    const streaming = await showReplyCard({ question: 'Fixture', pending: true, partial: 'The save button is', update: true });
    const finished = await showReplyCard({ question: 'Fixture', hasImage: true, reply: { speech: 'The save button is up top.', details: '', annotations: [], task: null } });
    const stale = await showReplyCard({ question: 'Fixture', pending: true, partial: 'late words', update: true });
    check('a streaming answer shows its words as they arrive, then the finished reply', waiting.pending !== 'none' && waiting.label === 'Rey is thinking…'
      && streaming.text === 'The save button is' && streaming.streaming && streaming.pending === 'none'
      && finished.text === 'The save button is up top.' && !finished.streaming
      && stale.text === 'The save button is up top.' && !stale.streaming, { waiting, streaming, finished, stale });
    const count = reports.length;
    await wait(400);
    check('panel height settles without a resize feedback loop', reports.length === count, { before: count, after: reports.length });
    const visibleQuit = async (win, name) => {
      const visible = await win.webContents.executeJavaScript(`(() => {
        const b = document.getElementById('quitBtn'), r = b.getBoundingClientRect();
        return r.width > 10 && r.height > 10 && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      })()`);
      const before = quits;
      await win.webContents.executeJavaScript(`document.getElementById('quitBtn').click()`);
      await wait(50);
      check(`${name} has a visible, working Quit Rey control`, visible && quits === before + 1, { visible, quitRequests: quits - before });
    };
    await visibleQuit(island, 'Floating bar'); await visibleQuit(card, 'Panel');
    const beforeHide = quits;
    await card.webContents.executeJavaScript(`document.getElementById('closeBtn').click()`);
    await wait(50);
    check('Hide panel remains distinct from quitting Rey', !card.isVisible() && quits === beforeHide);
    check('no renderer errors', errors.length === 0, errors);
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2) + '\n');
    fs.writeFileSync(path.join(output, 'floating-bar.png'), (await island.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ passed: results.filter((r) => r.pass).length, total: results.length, results }, null, 2));
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  } catch (err) { console.error(err.stack); app.exit(1); }
  finally { clearTimeout(deadline); }
});
