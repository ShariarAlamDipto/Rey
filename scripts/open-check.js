'use strict';
// Live check of "open …" against this PC's real Start-menu list. Resolves a set of spoken
// commands (nothing is opened), then starts the one app named on the command line, if any.
// Usage: node scripts/open-check.js [app-to-launch]
const { AppLauncher } = require('../src/main/app-launcher');
const { parseOpenCommand, resolveOpenCommand } = require('../src/main/open-command');

const SAMPLES = ['open notepad', 'launch spotify', 'open chrome', 'open edge', 'open file explorer', 'open settings',
  'open whatsapp', 'open word', 'open youtube', 'okay, can you open gmail please', 'go to github.com',
  'search youtube for lofi music', 'google weather in dhaka', 'open terminal', 'open the browser', 'open calculator',
  'open this', 'open word and type hello'];

(async () => {
  const launcher = new AppLauncher({ log: (m) => process.stdout.write(`log: ${m}\n`) });
  const t = Date.now();
  await launcher.refresh();
  process.stdout.write(`list loaded in ${Date.now() - t} ms\n`);
  for (const q of SAMPLES) {
    const s = Date.now();
    const plan = await resolveOpenCommand(parseOpenCommand(q), launcher);
    const what = !plan ? '-> (model path)' : plan.kind === 'url' ? `-> website ${plan.url}` : `-> app ${plan.app.name} [${plan.app.appId}]`;
    process.stdout.write(`${q.padEnd(36)} ${what}${plan && plan.ask ? '  (asks first)' : ''}  ${Date.now() - s} ms\n`);
  }
  const name = process.argv[2];
  if (name) {
    const hit = await launcher.find(name);
    process.stdout.write(`launch ${name}: ${JSON.stringify(hit ? await launcher.launch(hit.app) : 'not found')}\n`);
  }
})();
