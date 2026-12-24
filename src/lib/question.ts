const MAX_ASKED = 1200;

/** A question about certain words of the paper. The words go first, so that the model and the notes have both. */
export function withQuote(quote: string | undefined, question: string): string {
  if (!quote) return question;
  // Nothing in the quote may look like its end
  const words = quote.replace(/\s+/g, ' ').trim();
  return `“${words.length > MAX_ASKED ? `${words.slice(0, MAX_ASKED)}…` : words}”\n\n${question}`;
}

/** Takes the two apart again. */
export function readQuestion(text: string): { quote?: string; question: string } {
  const [, quote, question] = /^“([^\n]+)”\n\n([\s\S]+)$/.exec(text) ?? [];
  return quote ? { quote, question } : { question: text };
}
