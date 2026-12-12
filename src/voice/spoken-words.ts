// The transcript marks sounds that are not words in square brackets: "[cry]",
// "[laughs]", "[cry ]Oh my God". They are not something the user said, so they are
// taken out before the words are shown, logged or passed to the session.

/** `text` without the bracketed sounds. Text that has none is returned as it is. */
export function withoutNoise(text: string): string {
  if (!/[[\]]/.test(text)) return text;
  return (
    text
      .replace(/\[[^\][]*\]/g, ' ')
      // A mark can be split over two pieces of transcript: "[cry" and "]Oh my God".
      .replace(/\[[^\][]{0,30}$/, ' ')
      .replace(/^\s*\]/, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
