'use strict';
// Subscription allowance used up ("You've hit your 5-hour limit · resets 1:40pm"): a plain
// sentence for the user, and a check so callers stop instead of retrying a call that can't work.

const LIMIT = /\b(?:hit your [\w-]+ limit|usage limit|limit reached|quota|rate.?limit|out of (?:usage|credits)|used up your \w+ allowance)\b/i;
const RESETS = /\bresets?\s+(?:at\s+)?([0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?)/i;

const isUsageLimit = (message) => LIMIT.test(String(message || ''));

/** "Claude Code error: You've hit your 5-hour limit · resets 1:40pm (Asia/Dhaka)" -> a sentence to say. */
function claudeError(detail) {
  const text = String(detail || '').slice(0, 300);
  if (!isUsageLimit(text)) return `Claude Code error: ${text}`;
  const at = text.match(RESETS);
  return `You've used up your Claude allowance for now${at ? `; it resets at ${at[1].replace(/\s+/g, '')}` : ''}. You can switch to Codex in Settings until then.`;
}

module.exports = { isUsageLimit, claudeError };
