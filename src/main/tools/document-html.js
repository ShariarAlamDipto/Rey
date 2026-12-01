'use strict';
// Document -> a print-ready HTML page (A4). Every string is escaped and maths goes through the
// whitelisting LaTeX-subset converter, so model text can never become markup. The page loads
// with JavaScript disabled; fonts come from Rey's bundled files.
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { inlineHtml, escape, toString, parse } = require('../../renderer/common/math-tex');
const { toSvgString } = require('../../renderer/common/drawing');

const STYLE = (fontsUrl) => `
@font-face { font-family: "Instrument Sans"; src: url("${fontsUrl}/InstrumentSans-Variable.ttf") format("truetype"); font-weight: 400 700; }
@font-face { font-family: "Boska"; src: url("${fontsUrl}/Boska-Variable.woff2") format("woff2"); font-weight: 200 900; }
@page { size: A4; margin: 18mm 18mm 20mm; }
* { box-sizing: border-box; }
body { margin: 0; font: 11pt/1.5 "Instrument Sans", "Segoe UI", sans-serif; color: #1f1b16; }
header { border-bottom: 1px solid #e4ddd2; padding-bottom: 12px; margin-bottom: 20px; }
h1 { font: 600 24pt/1.15 "Boska", Georgia, serif; margin: 0; }
.subtitle { color: #5e554a; margin: 4px 0 0; }
h2 { font: 600 15pt/1.2 "Boska", Georgia, serif; margin: 20px 0 8px; break-after: avoid; }
p { margin: 0 0 10px; }
ul, ol { margin: 0 0 10px; padding-left: 22px; }
li { margin: 2px 0; }
.display { margin: 8px 0 12px; text-align: center; }
table { border-collapse: collapse; width: 100%; margin: 4px 0 14px; font-size: 10pt; break-inside: avoid; }
th, td { border: 1px solid #e4ddd2; padding: 6px 8px; text-align: left; vertical-align: top; }
th { background: #f7f4ee; font-weight: 600; }
.note { border-left: 3px solid #f08a3c; background: #fdf6ef; padding: 8px 12px; margin: 8px 0 14px; border-radius: 0 6px 6px 0; }
hr { border: none; border-top: 1px solid #e4ddd2; margin: 16px 0; }
.steps { width: 100%; border-collapse: collapse; margin: 4px 0 8px; }
.steps td { border: none; border-bottom: 1px solid #efe9df; padding: 6px 8px; }
.steps .work { width: 58%; }
.steps .why { color: #5e554a; font-size: 9.5pt; }
.steps .marks { width: 12%; text-align: right; font: 600 9.5pt "Instrument Sans", sans-serif; color: #a04e12; white-space: nowrap; }
.answer { border: 1.5px solid #1f1b16; border-radius: 8px; padding: 8px 12px; margin: 6px 0 8px; break-inside: avoid; }
.answer b { font-weight: 600; margin-right: 8px; }
.check { font-size: 9.5pt; margin: 0 0 14px; }
.check.ok { color: #13803f; }
.check.bad { color: #b42318; }
.drawing { margin: 8px 0 16px; break-inside: avoid; text-align: center; }
.drawing svg { max-width: 100%; height: auto; border: 1px solid #e4ddd2; border-radius: 8px; }
.drawing figcaption { color: #5e554a; font-size: 9.5pt; margin-top: 4px; }
.facts { text-align: left; color: #13803f; font-size: 9.5pt; margin: 6px 0 0; }
footer { margin-top: 28px; color: #7b7266; font-size: 9pt; border-top: 1px solid #e4ddd2; padding-top: 8px; }
math { font-size: 1.05em; }
`;

function block(b) {
  switch (b.kind) {
    case 'heading': return `<h2>${inlineHtml(b.text)}</h2>`;
    case 'paragraph': return `<p>${inlineHtml(b.text)}</p>`;
    case 'bullets': return `<ul>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ul>`;
    case 'numbered': return `<ol>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ol>`;
    case 'math': return `<div class="display">${toString({ ...parse(b.text), attrs: { display: 'block' } })}</div>`;
    case 'note': return `<div class="note">${inlineHtml(b.text)}</div>`;
    case 'divider': return '<hr>';
    case 'table': {
      const [head, ...rows] = b.rows;
      const cells = (r, tag) => `<tr>${r.map((c) => `<${tag}>${inlineHtml(c)}</${tag}>`).join('')}</tr>`;
      return `<table>${head ? `<thead>${cells(head, 'th')}</thead>` : ''}<tbody>${rows.map((r) => cells(r, 'td')).join('')}</tbody></table>`;
    }
    case 'steps': return `<table class="steps"><tbody>${b.steps.map((s) => `<tr><td class="work">${inlineHtml(s.working)}</td>`
      + `<td class="why">${inlineHtml(s.reason)}</td><td class="marks">${escape(s.marks)}</td></tr>`).join('')}</tbody></table>`;
    case 'answer': return `<div class="answer"><b>Answer</b>${inlineHtml(b.text)}</div>`;
    case 'drawing': return `<figure class="drawing">${toSvgString(b.drawing)}${b.drawing.caption ? `<figcaption>${escape(b.drawing.caption)}</figcaption>` : ''}`
      + `${b.facts?.length ? `<ul class="facts">${b.facts.map((f) => `<li>${escape(f)}</li>`).join('')}</ul>` : ''}</figure>`;
    case 'check': return `<p class="check ${b.ok ? 'ok' : 'bad'}">${b.ok ? 'Checked by Rey: ' : 'Check: '}${escape(b.text)}</p>`;
    default: return '';
  }
}

/**
 * @param {{title:string, subtitle:string, blocks:Array<object>}} doc
 * @param {{fontsDir:string, createdAt?:Date}} opts
 * @returns {string}
 */
function buildDocumentHtml(doc, { fontsDir, createdAt = new Date() }) {
  const fontsUrl = pathToFileURL(path.resolve(fontsDir)).href;
  const date = createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src file:; style-src 'unsafe-inline'">
<title>${escape(doc.title)}</title><style>${STYLE(fontsUrl)}</style></head><body>
<header><h1>${escape(doc.title)}</h1>${doc.subtitle ? `<p class="subtitle">${inlineHtml(doc.subtitle)}</p>` : ''}</header>
${doc.blocks.map(block).join('\n')}
<footer>Made by Rey · ${escape(date)}</footer>
</body></html>`;
}

/** A safe file name from a title: letters, digits, spaces and dashes only. */
function fileNameFor(title, createdAt = new Date()) {
  const base = String(title || 'Rey document').normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Rey document';
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${createdAt.getFullYear()}-${pad(createdAt.getMonth() + 1)}-${pad(createdAt.getDate())} ${pad(createdAt.getHours())}${pad(createdAt.getMinutes())}`;
  return `${base} ${stamp}.pdf`;
}

module.exports = { buildDocumentHtml, fileNameFor };
