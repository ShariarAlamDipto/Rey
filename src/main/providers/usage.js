'use strict';
// Token accounting from Claude Code's final "result" event, so every call's cost is visible
// in the log. Input counts fresh, cache-written and cache-read prompt tokens separately.

const num = (n) => (Number.isFinite(n) && n >= 0 ? Math.round(n) : 0);

/** @returns {{inTokens:number, cachedTokens:number, outTokens:number, costUsd:number}} */
function readUsage(result) {
  const u = (result && result.usage) || {};
  return {
    inTokens: num(u.input_tokens) + num(u.cache_creation_input_tokens),
    cachedTokens: num(u.cache_read_input_tokens),
    outTokens: num(u.output_tokens),
    costUsd: Number.isFinite(result?.total_cost_usd) ? result.total_cost_usd : 0,
  };
}

/** "in=1234 cached=5600 out=80" for log lines. */
const usageText = (m) => (m && Number.isFinite(m.inTokens) ? `in=${m.inTokens} cached=${m.cachedTokens} out=${m.outTokens}` : '');

module.exports = { readUsage, usageText };
