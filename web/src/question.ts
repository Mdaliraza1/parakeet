const SMALL_TALK =
  /\b(can|could|do|are) you (hear|see) (me|my|us|the)\b|\bhow are you\b|\bhow('s| is) it going\b|\bam i audible\b|\bis my (screen|audio|video)\b|\bshall we (start|begin)\b|\bare you (there|ready)\b|\bdoes that make sense\b/i;

// Interviewers often ask without a question mark: "Walk me through your last project."
const REQUEST =
  /\b(tell (me|us)|walk (me|us) through|talk (me|us) through|talk about|describe|explain|introduce yourself|give (me|us) (an?|some) (example|overview|idea)|(i'd|i would|we'd|we would) (like|love) (you )?to (hear|know|understand)|write (a|an|the|some) |design (a|an|the) |implement (a|an|the) )/i;

// Speech-to-text sometimes ends a spoken question with a full stop.
const OPENER =
  /^(so|and|okay|ok|now|great|alright|then|but|well)?[,\s]*(what|why|how|when|where|which|who|can you|could you|would you|have you|do you|did you|are you|is there)\b/i;

/** Decide whether something the interviewer said deserves a suggested answer. */
export function isQuestion(text: string): boolean {
  const sentences = text.match(/[^.!?？؟।]+[.!?？؟।]*/g) ?? [];
  return sentences.some((raw) => {
    const sentence = raw.trim();
    if (SMALL_TALK.test(sentence)) return false;
    if (REQUEST.test(sentence)) return true;
    const words = sentence.split(/\s+/).length;
    // Languages written without spaces count as one word, so do not limit them.
    if (/[？؟]$/.test(sentence)) return true;
    return words >= 3 && (sentence.endsWith("?") || (words >= 5 && OPENER.test(sentence)));
  });
}
