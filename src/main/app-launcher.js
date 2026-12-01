'use strict';
// Starts installed Windows apps by name. The only things that can be started are entries in
// Windows' own Start-menu list (Get-StartApps), launched through shell:AppsFolder with no
// arguments, so neither a spoken name nor model output can become a command line.

const { execFile } = require('node:child_process');

const LIST_COMMAND = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress';
const REFRESH_MIN_MS = 60 * 1000;
const NOT_APPS = /\b(uninstall|readme|read me|release notes|help|documentation|license|website|manual)\b/i;
const NOT_APP_IDS = /^(?:https?:|mailto:)|\.(?:url|txt|pdf|chm|html?|rtf|md)$/i;
// Admin/system tools and programming shells start only after an explicit tap.
const SENSITIVE = /\b(registry|regedit|command prompt|cmd|powershell|terminal|python|node(?:\.js)?|wsl|ubuntu|bash|git bash|windows security|defender|computer management|disk management|group policy|services|task scheduler|recovery|system configuration|msconfig|local security|event viewer|hyper-v|resource monitor)\b/i;
const ALIASES = Object.freeze({
  explorer: 'file explorer', files: 'file explorer', 'my files': 'file explorer', calc: 'calculator',
  'windows settings': 'settings', 'pc settings': 'settings', 'ms word': 'word', 'ms excel': 'excel',
  'ms paint': 'paint', vscode: 'visual studio code', 'vs code': 'visual studio code', 'the store': 'microsoft store', store: 'microsoft store',
  camera: 'camera', photos: 'photos', edge: 'microsoft edge', chrome: 'google chrome', teams: 'microsoft teams',
});

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const stripBrand = (s) => s.replace(/^(?:microsoft|google|windows|mozilla|adobe)\s+/, '');

/** Parses Get-StartApps JSON into clean {name, appId} entries. */
function parseStartApps(json) {
  let rows;
  try { rows = JSON.parse(String(json || '').replace(/^﻿/, '')); } catch { return []; }
  if (!Array.isArray(rows)) rows = rows && typeof rows === 'object' ? [rows] : [];
  return rows
    .filter((r) => r && typeof r.Name === 'string' && typeof r.AppID === 'string')
    .map((r) => ({ name: r.Name.trim().slice(0, 120), appId: r.AppID.trim() }))
    .filter((a) => a.name && a.appId && a.appId.length <= 260 && !/[\u0000-\u001f"<>|]/.test(a.appId)
      && !NOT_APPS.test(a.name) && !NOT_APP_IDS.test(a.appId));
}

/**
 * Best Start-menu entry for a spoken name.
 * exact: the name (or the name without its brand, e.g. "Edge") was said in full.
 * Otherwise every spoken word must start a word of the app name; the shortest such name wins.
 * @returns {{app:{name:string, appId:string}, exact:boolean} | null}
 */
function matchApp(query, apps) {
  let q = norm(query).replace(/\s+(?:app|application|program)$/, '');
  if (!q) return null;
  q = ALIASES[q] || q;
  const exact = apps.find((a) => norm(a.name) === q) || apps.find((a) => stripBrand(norm(a.name)) === q);
  if (exact) return { app: exact, exact: true };
  const words = q.split(' ');
  if (words.join('').length < 3) return null;
  const fuzzy = apps
    .filter((a) => { const name = norm(a.name).split(' '); return words.every((w) => name.some((n) => n.startsWith(w))); })
    .sort((a, b) => a.name.length - b.name.length);
  return fuzzy.length ? { app: fuzzy[0], exact: false } : null;
}

const isSensitiveApp = (name) => SENSITIVE.test(String(name || ''));

class AppLauncher {
  /**
   * @param {{ log?: (m:string)=>void, exec?: typeof execFile }} [opts]
   */
  constructor({ log = () => {}, exec = execFile } = {}) {
    this.log = log;
    this.exec = exec;
    this.apps = null;
    this.loadedAt = 0;
    this.loading = null;
  }

  /** Loads (or refreshes) the Start-menu list. Never throws; an error leaves the old list. */
  refresh() {
    if (this.loading) return this.loading;
    this.loading = new Promise((resolve) => {
      this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', LIST_COMMAND],
        { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
          if (err) this.log(`app list failed: ${err.message}`);
          else { this.apps = parseStartApps(stdout); this.loadedAt = Date.now(); this.log(`app list: ${this.apps.length} apps`); }
          this.loading = null;
          resolve(this.apps || []);
        });
    });
    return this.loading;
  }

  /** Finds an app, refreshing the list once if it is missing (a newly installed app). */
  async find(query) {
    if (!this.apps) await this.refresh();
    let hit = matchApp(query, this.apps || []);
    if (!hit && Date.now() - this.loadedAt > REFRESH_MIN_MS) hit = matchApp(query, await this.refresh());
    return hit;
  }

  /**
   * @param {{name:string, appId:string}} app an entry returned by find()
   * @returns {Promise<{ok:true, name:string} | {ok:false, error:string}>}
   */
  launch(app) {
    if (!app || !(this.apps || []).some((a) => a.appId === app.appId)) return Promise.resolve({ ok: false, error: 'That app is not in the Start menu.' });
    return new Promise((resolve) => {
      // explorer.exe exits non-zero even when it started the app, so only a spawn error counts.
      const child = this.exec('explorer.exe', [`shell:AppsFolder\\${app.appId}`], { windowsHide: true, timeout: 15000 }, () => {});
      const fail = (e) => resolve({ ok: false, error: `Could not start ${app.name}: ${e.message}` });
      if (child && typeof child.once === 'function') {
        child.once('error', fail);
        child.once('spawn', () => resolve({ ok: true, name: app.name }));
      } else resolve({ ok: true, name: app.name });
    });
  }
}

module.exports = { AppLauncher, parseStartApps, matchApp, isSensitiveApp };
