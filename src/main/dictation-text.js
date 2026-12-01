'use strict';
// Pure helpers for preparing dictated text before it is pasted into another app.

const TERMINAL_PROCESSES = /^(windowsterminal|wt|cmd|powershell|pwsh|conhost|wsl|bash|mintty|alacritty|wezterm-gui)$/i;

/**
 * Removes control characters and, for terminals, flattens newlines so a paste can never
 * submit a command. Dictation never appends Enter.
 * @param {string} text
 * @param {string} [processName]
 * @returns {string}
 */
function prepareDictationText(text, processName = '') {
  let out = String(text || '').replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (TERMINAL_PROCESSES.test(processName)) out = out.replace(/[\r\n]+/g, ' ');
  return out.trim();
}

/** True when the target app is a terminal (newlines are flattened there). */
function isTerminal(processName = '') {
  return TERMINAL_PROCESSES.test(processName);
}

module.exports = { prepareDictationText, isTerminal };
