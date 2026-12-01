const { app } = require('electron');
const path = require('node:path');
const { createAsk, placeAsk } = require(path.join(process.cwd(), 'src/main/windows'));
app.whenReady().then(async () => {
  const w = createAsk();
  w.setContentProtection(false);
  const errs = [];
  w.webContents.on('console-message', (_e, _l, m) => errs.push(m));
  await new Promise((r) => w.webContents.once('did-finish-load', r));
  w.webContents.send('ask:show', { kind: 'approval', title: 'Allow Rey to click Press me button?', detail: 'Clicking the green button · Task: On the test page, press the button', allow: 'Allow', deny: 'Stop' });
  placeAsk(w); w.showInactive();
  await new Promise((r) => setTimeout(r, 600));
  require('node:fs').writeFileSync(process.argv[2], (await w.webContents.capturePage()).toPNG());
  console.log('focusable=' + w.isFocusable() + ' errors=' + JSON.stringify(errs));
  app.exit(0);
});
