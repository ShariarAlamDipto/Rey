'use strict';
// Which requests go to the maths solver, and which ask for a PDF. A false positive costs one
// extra model call (the solver answers is_math=false and Rey falls back to a normal reply),
// so screen-only phrasing like "how do I do this" needs an explicit solving word.

const MATH_WORDS = /\b(solve|simplify|simplified|factori[sz]e|factori[sz]ation|expand|differentiat(?:e|ion)|integrat(?:e|ion)|derivative|integral|shoelace|evaluate|rearrange|make \w+ the subject|simultaneous|quadratic|equations?|inequalit(?:y|ies)|probabilit(?:y|ies)|standard deviation|variance|hypothesis|binomial|poisson|normal distribution|nth term|arithmetic (?:sequence|series)|geometric (?:sequence|series)|logarithms?|surds?|indices|gradient|stationary point|turning point|mark ?scheme|igcse|ial|a[- ]?level|0580|0606|4ma1|4pm1|past paper|exam question|maths?|mathematics|calculus|algebra|trigonometr\w*|pythagoras|percentage|compound interest|simple interest|ratio|velocity|acceleration|momentum|resultant|vectors?|matri(?:x|ces)|bearing|sin|cos|tan|ln|log)\b/i;
// A number written against a variable ("2x", "4a") is algebra. The letter must touch the digit
// and be one students use for unknowns: "the 4 a 32 bit offset", "R2M", "3k" and hex like "3F"
// each cost a wasted solver call in the owner's log (2026-11).
const EXPRESSION = /\d[a-cnt-z]\b|\b[a-z]\s*\^|\^\s*\d|\d\s*[+\-*/×÷=]\s*\d|\d\s*%|√|∫|π|\bdy\/dx\b/i;
const SOLVE_THIS = /\b(solve|answer|work out|calculate|find|do|help (?:me )?with)\b.*\b(this|these|that|question|q\s*\d+|part|it)\b/i;
// "Complete part a on screen", "finish question 4", "on screen complete a": named work, never a bare "complete it".
const COMPLETE_PART = /\b(?:complete|finish)\b[^.?!]{0,30}\b(?:question|q\s*\d+|part|number|maths?|working|solution)\b|\b(?:complete|finish)\s+(?:(?:part|question|number|no\.?)\s*)?(?:[a-h]|\d{1,2}|[ivx]{1,4})\b(?=\s*(?:on\b|for\b|please\b|[.,?!]|$))/i;
// "Find the area of the quadrilateral", "work out the angle": about the question on screen only
// ("find the length of this file" and "the volume of my music" are not geometry).
const FIND_QUANTITY = /\b(?:find|calculate|work out)\b[^.?!]{0,40}\b(?:area|volume|perimeter|circumference|angle|hypotenuse|gradient|midpoint)\b(?! (?:code|of (?:my|the|this) (?:music|sound|audio|video|speakers?|monitor|screen|laptop|pc)))/i;
// "Write the solution of this on the screen", "do the working for part C", "steps for question 4".
const SOLUTION_OF = /\b(?:solution|working|steps|answer)\b.*\b(?:this|these|that|it|question|q\s*\d+|part|number)\b/i;
// "Do your working on screen", "the entire working solution", "give all the working".
const FULL_WORKING = /\b(?:entire|whole|full|complete|all (?:of )?the|your)\s+(?:working|solution)\b|\bdo (?:the|all the) working\b/i;
// Checking the student's own working is a look at the screen, not a new solution.
const CHECKS_WORK = /\b(?:right|wrong|correct|mistakes?|check)\b/i;
// "How BL is working", "it isn't working": the verb, not a student's working.
const WORKING_AS_VERB = /\b(?:is|are|was|were|isn't|aren't|not|it's)\s+(?:\w+ly\s+)?working\b/gi;
const NOT_SOLVING = /\b(draw|sketch|diagram|visuali[sz]e|3d|3-d|model|rotat\w*|open|pull up|bring up|download|install|launch|search|google|youtube|play|click|type into)\b/i; // maths to write on the screen is solved (and checked) first

/**
 * @param {string} question
 * @param {{hasImage:boolean}} ctx
 * @returns {boolean}
 */
function wantsMath(question, { hasImage }) {
  const q = String(question || '');
  if (!q.trim() || NOT_SOLVING.test(q)) return false;
  if (MATH_WORDS.test(q) || EXPRESSION.test(q)) return true;
  if (!hasImage) return false;
  const noun = q.replace(WORKING_AS_VERB, ' ');
  return SOLVE_THIS.test(q) || COMPLETE_PART.test(q) || FIND_QUANTITY.test(q) || SOLUTION_OF.test(noun) || (FULL_WORKING.test(noun) && !CHECKS_WORK.test(q));
}

const PDF = /\b(pdf|printable|print(?:ed)? (?:version|copy|out))\b/i;
// Making one: "make it a PDF", "save the solution as a PDF", "PDF notes on vectors", "printable worksheet".
const MAKES_PDF = /\b(?:make|create|generate|produce|save|turn|convert|write|export|give|put|get|want|need)\b[^.?!]{0,60}\bpdf\b|\b(?:as|into|in|to) (?:a |an )?pdf\b|\bpdf (?:of|notes?|worksheet|version|summary|document|file|copy|for)\b|\b(?:printable|print(?:ed)? (?:version|copy|out))\b/i;
// A PDF that already exists ("position this PDF", "fix my PDF export") is a question about it.
const ABOUT_A_PDF = /\b(?:this|the|my|that|these|those|existing|open) pdfs?\b|\bpdf (?:export|viewer|reader|pages?|margins?|settings?)\b/i;

/** The user asks Rey to make a PDF, not about a PDF they already have. */
function wantsPdf(question) {
  const q = String(question || '');
  return MAKES_PDF.test(q) && !ABOUT_A_PDF.test(q);
}

/**
 * "Make that a PDF" / "save the solution as a PDF": about the previous answer, not new content.
 * Short, points back, and brings no maths of its own.
 */
function refersToPrevious(question) {
  const q = String(question || '').replace(PDF, '');
  if (EXPRESSION.test(q)) return false;
  return /\b(it|this|that|those|these|the (?:solution|answer|working|explanation|steps)|above|last|previous)\b/i.test(q)
    && q.trim().split(/\s+/).length <= 14;
}

module.exports = { wantsMath, wantsPdf, refersToPrevious };
