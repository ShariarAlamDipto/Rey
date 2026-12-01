'use strict';
// The PDF tool: renders a document in a hidden, script-free window and saves it with
// Chromium's own printToPDF. Files go to Documents\Rey; only Rey picks the path.
const { BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildDocumentHtml, fileNameFor } = require('./document-html');

const FONTS_DIR = path.join(__dirname, '..', '..', 'renderer', 'assets', 'fonts');
const RENDER_TIMEOUT_MS = 20000;
const FONT_SETTLE_MS = 250;

async function renderPdf(html, tmpDir) {
  await fs.mkdir(tmpDir, { recursive: true });
  const page = path.join(tmpDir, `doc-${crypto.randomUUID()}.html`);
  await fs.writeFile(page, html, 'utf8');
  const win = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, webgl: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let timer;
  try {
    // One deadline over loading AND printing: printToPDF can stall too. The window is destroyed
    // below either way, which ends whatever Chromium was still doing.
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The PDF took too long to render.')), RENDER_TIMEOUT_MS); });
    const render = (async () => {
      await win.loadFile(page);
      await new Promise((r) => setTimeout(r, FONT_SETTLE_MS)); // local fonts finish loading
      return win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
    })();
    render.catch(() => {}); // after a timeout the destroyed window's rejection is expected
    return await Promise.race([render, timeout]);
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
    fs.rm(page, { force: true }).catch(() => {});
  }
}

/** A path in outDir that does not overwrite an existing file. */
async function freePath(outDir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, -ext.length);
  for (let i = 0; i < 100; i++) {
    const candidate = path.join(outDir, i ? `${stem} (${i + 1})${ext}` : name);
    try { await fs.access(candidate); } catch { return candidate; }
  }
  return path.join(outDir, `${stem} ${crypto.randomUUID().slice(0, 8)}${ext}`);
}

/**
 * @param {{title:string, subtitle:string, blocks:Array<object>}} doc
 * @param {{outDir:string, tmpDir:string}} dirs
 * @returns {Promise<{ok:true, path:string, name:string, bytes:number} | {ok:false, error:string}>}
 */
async function makePdf(doc, { outDir, tmpDir }) {
  try {
    const now = new Date();
    const pdf = await renderPdf(buildDocumentHtml(doc, { fontsDir: FONTS_DIR, createdAt: now }), tmpDir);
    await fs.mkdir(outDir, { recursive: true });
    const file = await freePath(outDir, fileNameFor(doc.title, now));
    await fs.writeFile(file, pdf, { flag: 'wx' });
    return { ok: true, path: file, name: path.basename(file), bytes: pdf.length };
  } catch (err) {
    return { ok: false, error: `Rey could not make the PDF: ${err.message}` };
  }
}

module.exports = { makePdf, FONTS_DIR };
