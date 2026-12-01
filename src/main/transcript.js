'use strict';
// Cleans speech-recognition output before it can reach the AI. Junk never costs a request:
// punctuation-only text, Whisper's known "silence" hallucinations, and repetition loops.

// Phrases Whisper is known to invent on silence or noise (only rejected when they are the whole text).
const SILENCE_HALLUCINATIONS = [
  'thank you', 'thank you very much', 'thanks for watching', 'thank you for watching', 'thanks', 'you', 'bye', 'bye bye',
  'okay', 'so', 'please subscribe', 'subscribe', 'like and subscribe', 'see you next time', 'subtitles by the amara.org community',
  'music', 'applause', 'silence', 'hmm', 'uh', 'um',
];

// What the speech model reliably mishears in Rey's own context (from the owner's logs, 2026-11):
// the name "Rey" ("Hey Ray", "Rew"), "screen" as "script", and "question 4" as "question for".
// The name is dropped only where it is clearly a call: after "hey", before a comma, or before a
// request ("Ray can you…"). "Ray diagram for this lens" keeps its physics.
const NAME = '(?:ray|rey|rae|rew)';
const ASKING = '(?:can|could|would|will|please|what|how|why|where|when|is|are|do|did|i|solve|write|draw|show|explain|tell|open|help|find|work)\\b';
const WAKE = new RegExp(`^\\s*(?:(?:hey|hi|hello|ok(?:ay)?|so|uh|um)[\\s,.!]*${NAME}\\b[\\s,.!?]*|${NAME}\\s*[,.!?]+\\s*|${NAME}\\s+(?=${ASKING}))`, 'i');
const HEARD_AS = [
  [/\bon (the|my|this) script\b/gi, 'on $1 screen'],
  [/\b(question|number) (?:for)\b(?=\s*(?:on|of|and|in|please|[,.?!]|$))/gi, '$1 4'],
  [/\b(question|number) (?:too|to)\b(?=\s*(?:on|of|and|in|please|[,.?!]|$))/gi, '$1 2'],
];

/** "Hey Ray, can you do the working on the script?" -> "Can you do the working on the screen?" */
function correctHeard(text) {
  let out = String(text || '');
  const woke = out.replace(WAKE, '');
  if (woke !== out) out = woke.charAt(0).toUpperCase() + woke.slice(1);
  for (const [re, to] of HEARD_AS) out = out.replace(re, to);
  return out.trim();
}

const normal = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** Collapses runs of the same 1–4 word phrase repeated 3+ times ("it's, it's, it's" -> "it's"). */
function collapseRepeats(text) {
  let out = text;
  for (let n = 4; n >= 1; n--) {
    const word = "[\\p{L}\\p{N}']+";
    const unit = `${word}(?:[\\s,.;:!?-]+${word}){${n - 1}}`;
    const re = new RegExp(`(\\b${unit})(?:[\\s,.;:!?-]+\\1\\b){2,}`, 'giu');
    out = out.replace(re, '$1');
  }
  return out;
}

/**
 * @param {string} raw recogniser output
 * @returns {{ text: string, rejected: null | 'empty' | 'noise' | 'hallucination' | 'loop' }}
 */
function cleanTranscript(raw) {
  const text = String(raw || '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return { text: '', rejected: 'empty' };
  const plain = normal(text);
  if (!plain || !/\p{L}/u.test(plain)) return { text: '', rejected: 'noise' };
  if (SILENCE_HALLUCINATIONS.includes(plain)) return { text: '', rejected: 'hallucination' };
  const collapsed = correctHeard(collapseRepeats(text).replace(/\s+/g, ' ').trim());
  if (!/\p{L}/u.test(collapsed)) return { text: '', rejected: 'noise' }; // only the wake word ("Hey Rey!")
  const words = normal(collapsed).split(' ').filter(Boolean);
  // Mostly one repeated phrase, collapsing to a few words: a recognition loop, not a request.
  if (collapsed.length < text.length * 0.5 && words.length <= 3) return { text: '', rejected: 'loop' };
  return { text: collapsed, rejected: null };
}

module.exports = { cleanTranscript, collapseRepeats, correctHeard, SILENCE_HALLUCINATIONS };
