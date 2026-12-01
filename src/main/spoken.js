'use strict';
// Shared clean-up for spoken commands: "Okay, can you please open YouTube?" -> "open youtube".

/** Lower-cases and removes spoken lead-ins, a trailing "please" and end punctuation. */
function stripLeadIn(text) {
  return String(text || '').toLowerCase().trim()
    .replace(/^(?:(?:ok(?:ay)?|hey(?:\s+rey)?|rey|so|now|um+|uh+|alright|right|well)[\s,.!]+)*(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/, '')
    .replace(/[\s,.!?]+please[\s.!?]*$/, '').replace(/[\s.!?]+$/, '');
}

module.exports = { stripLeadIn };
