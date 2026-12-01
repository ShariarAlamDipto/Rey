'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pageUrl = (page) => pathToFileURL(path.join(__dirname, '..', 'renderer', page)).href;
function isTrustedContents(contents, win, page) {
  try { return Boolean(win && !win.isDestroyed() && contents === win.webContents && contents.getURL() === pageUrl(page)); } catch { return false; }
}
function isTrustedFrame(event, win, page) {
  try { return isTrustedContents(event?.sender, win, page) && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === pageUrl(page); } catch { return false; }
}
module.exports = { pageUrl, isTrustedContents, isTrustedFrame };
