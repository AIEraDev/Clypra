/**
 * Group text into short speech-sized lines without changing word content.
 */
export function chunkIntoSpeechLines(text: string, maxWordsPerLine: number): string {
  if (!text || maxWordsPerLine <= 0) return text;
  const paragraphs = text.split("\n");
  const outLines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      outLines.push("");
      continue;
    }
    for (let i = 0; i < words.length; i += maxWordsPerLine) {
      outLines.push(words.slice(i, i + maxWordsPerLine).join(" "));
    }
  }
  return outLines.join("\n");
}
