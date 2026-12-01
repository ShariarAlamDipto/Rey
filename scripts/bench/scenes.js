'use strict';
// Realistic test screens for the positioning benchmark. Every target carries data-t="<id>";
// its true bounds are read from the rendered page, never typed by hand. Elements sharing an
// id (a label and its value) form one target: either is a correct answer.

const BASE = `*{box-sizing:border-box}body{margin:0;font:14px "Segoe UI",system-ui,sans-serif;color:#1f2937;background:#f3f4f6;height:100vh;overflow:hidden}
button{font:inherit;border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:6px 12px}`;

const SCENES = [
  {
    id: 'mail',
    html: `<style>${BASE}
.top{height:56px;background:#fff;border-bottom:1px solid #e5e7eb;display:flex;align-items:center;padding:0 16px;gap:12px}
.search{flex:1;max-width:560px;height:38px;border-radius:19px;background:#eef1f5;padding:9px 16px;color:#6b7280}
.side{position:absolute;top:56px;left:0;bottom:0;width:230px;background:#fff;border-right:1px solid #e5e7eb;padding:12px}
.side div{padding:8px 12px;border-radius:8px;color:#374151}.side .on{background:#dbeafe;font-weight:600}
.compose{background:#2563eb;color:#fff;border:0;padding:12px 22px;border-radius:14px;margin-bottom:12px;font-weight:600}
.main{position:absolute;top:56px;left:230px;right:0;bottom:0}
.tools{height:44px;display:flex;align-items:center;gap:6px;padding:0 12px;border-bottom:1px solid #e5e7eb;background:#fff}
.ic{width:32px;height:32px;border-radius:6px;display:grid;place-items:center;font-size:16px;border:0;background:transparent;padding:0}
.row{display:flex;gap:16px;padding:10px 16px;border-bottom:1px solid #eceff3;background:#fff}.row b{width:180px}.row span{color:#6b7280}
</style>
<div class="top"><b style="font-size:18px;width:200px">Mailbox</b><div class="search">Search mail</div><span style="flex:1"></span>
<button class="ic" data-t="gear" title="Settings">⚙</button><div style="width:32px;height:32px;border-radius:50%;background:#f59e0b"></div></div>
<div class="side"><button class="compose" data-t="compose">✎ Compose</button><div class="on">Inbox 12</div><div>Starred</div><div>Snoozed</div><div>Sent</div><div data-t="drafts">Drafts 3</div><div>Spam</div><div>Archive</div></div>
<div class="main"><div class="tools"><button class="ic">☐</button><button class="ic">⟳</button><button class="ic" data-t="trash" title="Delete">🗑</button><button class="ic">✉</button><button class="ic">⋮</button><span style="flex:1"></span><span style="color:#6b7280">1–50 of 2,316</span></div>
${['GitHub|Your pull request was merged', 'Amazon|Your order has shipped', 'Mom|Dinner on Sunday?', 'LinkedIn|You appeared in 9 searches', 'Bank|Statement available', 'Figma|Comments on Landing v3', 'Spotify|Your weekly mix', 'School|Exam timetable released', 'Uber|Your trip receipt', 'Notion|Weekly digest'].map((r, i) => `<div class="row"${i === 4 ? ' data-t="bank"' : ''}><b>${r.split('|')[0]}</b><span>${r.split('|')[1]}</span></div>`).join('')}
</div>`,
    targets: [
      { t: 'gear', q: 'where are the settings?' },
      { t: 'trash', q: 'how do i delete this email? point at the button' },
      { t: 'drafts', q: 'where are my drafts?' },
      { t: 'bank', q: 'which email is from my bank?' },
    ],
  },
  {
    id: 'settings',
    html: `<style>${BASE}
.wrap{position:absolute;left:260px;right:120px;top:40px}.side{position:absolute;left:0;top:0;bottom:0;width:220px;background:#111827;color:#d1d5db;padding:20px}
.side div{padding:9px 10px}.card{background:#fff;border-radius:12px;padding:6px 20px;margin-bottom:16px}
.opt{display:flex;align-items:center;padding:14px 0;border-bottom:1px solid #f0f0f0}.opt div{flex:1}.opt small{display:block;color:#6b7280}
.tg{width:44px;height:24px;border-radius:12px;background:#d1d5db;position:relative}.tg.on{background:#22c55e}
.tg::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff}.tg.on::after{left:23px}
select{font:inherit;padding:6px;border-radius:6px}
</style>
<div class="side"><b style="color:#fff">Settings</b><div>Account</div><div>Notifications</div><div>Appearance</div><div>Privacy</div><div>Billing</div></div>
<div class="wrap"><h2>Appearance</h2><div class="card">
<div class="opt"><div>Dark mode<small>Use a dark theme everywhere</small></div><span class="tg" data-t="dark"></span></div>
<div class="opt"><div>Compact layout<small>Show more items on screen</small></div><span class="tg on"></span></div>
<div class="opt"><div>Font size<small>Text size across the app</small></div><select data-t="font"><option>Medium</option></select></div>
<div class="opt"><div>Reduce motion<small>Limit animations</small></div><span class="tg"></span></div>
<div class="opt"><div>Sync across devices<small>Keep settings everywhere</small></div><span class="tg on"></span></div></div>
<div style="text-align:right"><button>Cancel</button> <button data-t="save" style="background:#2563eb;color:#fff;border:0">Save changes</button></div></div>`,
    targets: [
      { t: 'dark', q: 'how do i turn on dark mode?' },
      { t: 'save', q: 'where do i save this?' },
      { t: 'font', q: 'where can i change the font size?' },
    ],
  },
  {
    id: 'code',
    html: `<style>${BASE}
body{background:#1e1e1e;color:#d4d4d4;font:13px Consolas,monospace}.tabs{display:flex;background:#252526;height:36px;padding-left:48px}
.tabs div{padding:9px 16px;color:#999;border-right:1px solid #1e1e1e}.tabs .on{background:#1e1e1e;color:#fff}
.act{position:absolute;left:0;top:0;bottom:0;width:48px;background:#333}.ed{position:absolute;left:48px;top:36px;right:0;bottom:200px;padding:8px 0}
.l{display:flex;height:20px;line-height:20px}.n{width:48px;text-align:right;color:#858585;padding-right:14px}
.err{text-decoration:underline wavy #f14c4c}.term{position:absolute;left:48px;right:0;bottom:0;height:200px;background:#181818;border-top:1px solid #333;padding:10px}
.run{position:absolute;right:14px;top:6px;width:26px;height:24px;color:#89d185;font-size:14px;border:0;background:transparent}
</style>
<div class="act"></div><div class="tabs"><div class="on">server.js</div><div data-t="tab">utils.js</div><div>README.md</div></div><button class="run" data-t="run" title="Run">▶</button>
<div class="ed">${['const express = require("express");', 'const app = express();', '', 'app.get("/users", async (req, res) => {', '  const users = await db.findAll();', '  res.json(users.map((u) => u.name));', '});', '', 'function total(items) {', '  return items.reduce((a, b) => a + b.price, 0);', '}', '', 'const port = process.env.PORT || 3000;', 'app.listen(port, () => consol.log("up"));', '', 'module.exports = app;'].map((code, i) => `<div class="l"${i === 13 ? ' data-t="bug"' : ''}><span class="n">${i + 1}</span><span${i === 13 ? ' class="err"' : ''}>${code.replace(/</g, '&lt;')}</span></div>`).join('')}</div>
<div class="term">PROBLEMS &nbsp; OUTPUT &nbsp; TERMINAL<br><br><span style="color:#f14c4c">ReferenceError: consol is not defined</span><br>&nbsp;&nbsp;at server.js:14:30</div>`,
    targets: [
      { t: 'bug', q: 'which line has the error?' },
      { t: 'run', q: 'how do i run this file?' },
      { t: 'tab', q: 'where is utils.js?' },
    ],
  },
  {
    id: 'sheet',
    html: `<style>${BASE}
body{background:#fff}.bar{height:40px;background:#107c41;color:#fff;padding:10px 16px;font-weight:600}
.rib{height:44px;border-bottom:1px solid #ddd;display:flex;gap:4px;align-items:center;padding:0 10px}
table{border-collapse:collapse;position:absolute;top:116px;left:0}td,th{border:1px solid #e1e1e1;width:110px;height:24px;padding:0 6px;font-size:13px}
th{background:#f3f3f3;font-weight:400;color:#555}.fx{height:32px;border-bottom:1px solid #ddd;display:flex;align-items:center;padding:0 10px;gap:10px}
</style>
<div class="bar">Budget 2026.xlsx</div><div class="rib"><button>Bold</button><button>Italic</button><button data-t="sum">Σ AutoSum</button><button>Sort</button><button>Filter</button><button>Chart</button></div>
<div class="fx"><b>fx</b><span style="color:#555">=SUM(B2:B9)</span></div>
<table><tr><th></th>${'ABCDEFGHI'.split('').map((c) => `<th>${c}</th>`).join('')}</tr>
${['Rent|1200', 'Food|450', 'Transport|120', 'Internet|60', 'Phone|35', 'Gym|40', 'Books|25', 'Savings|500', 'Total|2430'].map((r, i) => `<tr><th>${i + 2}</th><td${i === 8 ? ' data-t="total"' : ''}>${r.split('|')[0]}</td><td${i === 8 ? ' data-t="total"' : ''}>${r.split('|')[1]}</td>${'<td></td>'.repeat(7)}</tr>`).join('')}
${'<tr><th></th>' + '<td></td>'.repeat(9) + '</tr>'}</table>`,
    targets: [
      { t: 'total', q: 'where is the total?' },
      { t: 'sum', q: 'how do i add up a column? point at it' },
    ],
  },
];

module.exports = { SCENES };
