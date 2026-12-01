'use strict';
// Diagnostic: asks Claude for a range of visuals and reports exactly which parts the local
// validator rejects (each part is validated on its own). Uses your Claude sign-in.
// Usage: node scripts/visual-sweep.js [model]

const os = require('node:os');
const { askClaude } = require('../src/main/providers/claude');
const { SYSTEM_PROMPT, buildUserPrompt } = require('../src/main/prompt');
const { REPLY_JSON_SCHEMA } = require('../src/main/reply-schema');
const { sanitizeVisual } = require('../src/main/visual-schema');

const REQUESTS = [
  'draw me a 3d model of a house',
  'show me a 3d model of a bicycle',
  'draw a diagram of the water cycle',
  'make a 3d model of the solar system',
  'draw a flowchart of how a website loads',
  'show me a 3d model of a chair and a table',
  'draw a 2d diagram of a plant cell',
  'make a 3d model of a car',
];

(async () => {
  const model = process.argv[2] || 'sonnet';
  for (const q of REQUESTS) {
    const t = Date.now();
    const r = await askClaude({ text: buildUserPrompt({ question: q, hasImage: false }), image: null, cwd: os.tmpdir(), model, systemPrompt: SYSTEM_PROMPT, schema: REPLY_JSON_SCHEMA });
    if (!r.ok) { console.log(`ERROR ${q}: ${r.error.slice(0, 160)}`); continue; }
    const raw = typeof r.raw === 'string' ? JSON.parse(r.raw) : r.raw;
    const v = raw.visual || {};
    if (!['3d', 'diagram'].includes(v.kind)) { console.log(`NONE  ${q}: kind=${v.kind}`); continue; }
    const whole = sanitizeVisual(v);
    const bad = [];
    for (const o of v.objects || []) {
      if (!sanitizeVisual({ ...v, objects: [o], constraints: [] })) {
        const k = ['x', 'y', 'z', 'w', 'h', 'd', 'rx', 'ry', 'rz'].map((f) => `${f}=${o[f]}`).join(' ');
        bad.push(`${o.id}:${o.shape} ${k}${o.start?.length ? ` start=${JSON.stringify(o.start)} end=${JSON.stringify(o.end)}` : ''}${o.profile?.length ? ` profile=${o.profile.length}pts holes=${(o.holes || []).length}` : ''}`);
      }
    }
    const ids = (v.objects || []).map((o) => o.id);
    const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    console.log(`${whole ? 'OK   ' : 'FAIL '} ${q}: ${v.kind} ${ids.length} parts, ${Date.now() - t} ms${dup.length ? ` DUP=${dup}` : ''}${(v.constraints || []).length ? ` constraints=${v.constraints.length}` : ''}`);
    for (const b of bad.slice(0, 6)) console.log(`        bad part ${b}`);
    if (!whole && !bad.length) console.log(`        (every part valid alone -> scene-level rule failed: constraints/duplicates/budget)`);
  }
})();
