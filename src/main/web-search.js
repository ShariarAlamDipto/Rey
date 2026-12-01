'use strict';
// Web search for spoken answers: Claude Code's own WebSearch/WebFetch tools, enabled only for a
// question that asks to look something up or needs current information, so ordinary answers
// stay fast. No other tool is ever enabled, and nothing runs on the computer.

const WEB_TOOLS = Object.freeze(['WebSearch', 'WebFetch']);

// Asking to search is always enough: "search website or google and find me an answer…".
// "Sources" and "references" count only when asked for ("find sources for this"): "source code"
// and "pass by reference" are ordinary questions.
const ASKS_TO_SEARCH = /\b(?:search(?:es|ed|ing)?|look (?:it |that |this |them )?up|google|online|internet|the web|websites?|web ?pages?|(?:find|give|cite|list)\b[^.?!]{0,20}\b(?:sources?|references?))\b/i;
// ...except the screen's own search box: "what is in the search bar".
const SEARCH_BOX = /\bsearch (?:bar|box|field|button|icon|results? (?:on|in) (?:my|the|this))\b/i;
// Needing current information: "latest", "today", "news", "the price of"… Everyday words alone
// do not count: "is it right now", "the corrected version" and "what can I play right now"
// each switched search on in the owner's log, which cost a cold start and 9-23 s to the first word.
const NEEDS_CURRENT = /\b(?:latest|newest|today(?:'s)?|tonight|this (?:week|month|year)|news|weather|who won|(?:current|recent|new) (?:version|release|price|news|events?|update)s?|(?:price|cost) of|how much (?:does|do|is|are)\b[^.?!]{0,40}\bcost|release date|released yet|stock price|exchange rate)\b/i;
// ...unless it is about the user's own screen or code: "the current line", "update this value".
const ABOUT_OWN_WORK = /\b(?:current(?:ly)? (?:selected|open|line|page|tab|window|value|register|instruction|flag)|on (?:my|the|this) screen|(?:this|my|the) (?:code|program|line|register|value))\b/i;

/** Whether this question should be allowed to search the web. */
function wantsSearch(question) {
  const q = String(question || '');
  if (ASKS_TO_SEARCH.test(q) && !SEARCH_BOX.test(q)) return true;
  return NEEDS_CURRENT.test(q) && !ABOUT_OWN_WORK.test(q);
}

module.exports = { WEB_TOOLS, wantsSearch };
