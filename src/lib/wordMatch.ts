/** A letter, digit, combining mark (Arabic harakat, tatweel) or underscore: anything that glues words together. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}_ـ]/u;

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && char !== '' && WORD_CHAR.test(char);
}

/**
 * True when `term` appears in `text` as its own word: "brb" matches "im going brb rn" and "يلا برب",
 * but not "brbr" or "وبرب". Case is ignored. Works for terms with spaces ("hi there") or a leading "!".
 */
export function containsWord(text: string, term: string): boolean {
  const haystack = text.toLowerCase();
  const needle = term.trim().toLowerCase();
  if (!needle || !haystack) return false;
  for (let from = haystack.indexOf(needle); from !== -1; from = haystack.indexOf(needle, from + 1)) {
    const before = from > 0 ? [...haystack.slice(0, from)].pop() : undefined;
    const after = [...haystack.slice(from + needle.length)][0];
    // Only a word character next to a word character joins them ("!" next to a letter still counts as separate)
    const joinedBefore = isWordChar(before) && isWordChar([...needle][0]);
    const joinedAfter = isWordChar(after) && isWordChar([...needle].pop());
    if (!joinedBefore && !joinedAfter) return true;
  }
  return false;
}
