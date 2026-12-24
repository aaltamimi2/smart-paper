// Background work during a call: the model searches, reads and calculates by itself, and ends with a report.
import type { ExchangeSource, PaperDocument } from '../../types/paper';
import type { CallFinding } from '../../types/call';
import { findPassages, isQuoted, passagesOfPaper, readArticle, sourceOf, type Passage } from './passages';
import { VERDICTS, WORK_TOOLS, workInstructions } from './prompts';
import { runCode } from './sandbox';
import { argumentsOf, think, type Message, type ToolCall } from './think';

const MAX_STEPS = 16;
const PASSAGES_SHOWN = 8;

export interface WorkContext {
  paper: PaperDocument;
  library: PaperDocument[];
  headers: () => Record<string, string>;
  conversation: string;
  signal: AbortSignal;
  onStep: (step: string) => void;
}

export type WorkResult = Pick<CallFinding, 'headline' | 'text' | 'sources' | 'verdict'>;

interface FoundPaper {
  ref: string;
  title: string;
  authors: string;
  year?: number;
  venue: string;
  abstract: string;
  citations?: number;
  doi?: string;
  url: string;
  fullText?: string;
}

/** Everything the tools have shown, by its key. Quotes are checked against `seen`. */
class SourceBook {
  private entries = new Map<string, { source: ExchangeSource; seen: string; paper?: FoundPaper }>();

  addPaper(paper: FoundPaper): string {
    const known = [...this.entries].find(([, e]) => e.paper?.ref === paper.ref);
    if (known) return known[0];
    const key = `S${this.entries.size + 1}`;
    const by = paper.authors.split(', ')[0];
    const source: ExchangeSource = {
      key,
      kind: 'outside',
      title: paper.title,
      label: [by && `${by}${paper.authors.includes(', ') ? ' et al.' : ''}`, paper.venue, paper.year].filter(Boolean).join(', '),
      url: paper.url,
      ...(paper.doi ? { doi: paper.doi } : {}),
    };
    this.entries.set(key, { source, seen: `${paper.title} ${paper.abstract}`, paper });
    return key;
  }

  addPassage(passage: Passage): string {
    const known = [...this.entries].find(([, e]) => e.source.paperId === passage.paperId && e.source.at === String(passage.at) && !e.paper);
    if (known) return known[0];
    const key = `S${this.entries.size + 1}`;
    this.entries.set(key, { source: sourceOf(passage, key), seen: passage.text });
    return key;
  }

  paperOf = (key: string) => this.entries.get(key)?.paper;

  sawMore(key: string, text: string): void {
    const entry = this.entries.get(key);
    if (entry) entry.seen += ` ${text}`;
  }

  /** The sources that a text cites, with the words it rests on where those really are there */
  cited(text: string, quotes: { source: string; words: string }[]): ExchangeSource[] {
    const keys = new Set([...text.matchAll(/\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g)].flatMap((m) => m[1].split(/\s*[,;]\s*/)));
    return [...keys].flatMap((key) => {
      const entry = this.entries.get(key);
      if (!entry) return [];
      const quote = quotes.filter((q) => q.source === key).find((q) => isQuoted(q.words, entry.seen))?.words;
      const { quote: whole, ...source } = entry.source;
      // A passage of a paper in the library can be opened, so its own text will do
      return [{ ...source, ...(quote ?? whole ? { quote: quote ?? whole } : {}) }];
    });
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `It answered with an error (${response.status}).`);
  return data as T;
}

const DONE_WITHOUT_REPORT = 'Stop now and call report with what you have.';

export async function doWork(finding: Pick<CallFinding, 'kind' | 'request' | 'place'>, context: WorkContext): Promise<WorkResult> {
  const { paper, library, headers, signal, onStep } = context;
  const book = new SourceBook();
  const articles = new Map<string, Passage[]>();
  const calculations: string[] = [];
  let result: WorkResult | null = null;
  /** Searches that some archive, or all of them, didn't answer */
  let missed = 0;

  const showPassages = (passages: Passage[], withTitle: boolean) =>
    passages.map((p) => `[${book.addPassage(p)}] ${withTitle ? `"${p.title}", ` : ''}${p.label}: ${p.text.slice(0, 1200)}`).join('\n\n') || 'Nothing was found.';

  const tools: Record<string, (args: Record<string, unknown>) => Promise<string> | string> = {
    async search_literature({ query }) {
      onStep(`Searching for ${String(query)}`);
      missed += 1;
      const found = await readJson<{ papers: FoundPaper[]; complete: boolean }>(
        await fetch('/api/call/search', {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query }),
        })
      );
      if (found.complete) missed -= 1;
      const list = found.papers.map(
        (p) =>
          `[${book.addPaper(p)}] ${p.title}. ${p.authors.slice(0, 120)} (${[p.venue, p.year].filter(Boolean).join(', ')})${p.citations ? `, cited ${p.citations} times` : ''}${p.fullText ? ', full text' : ''}\n${p.abstract || 'No abstract.'}`
      );
      if (!list.length) return 'Nothing was found. Try fewer or other words.';
      return `${list.join('\n\n')}${found.complete ? '' : '\n\nOne of the archives did not answer.'}`;
    },
    async read_paper({ source, looking_for: wanted }) {
      const key = String(source).replace(/[[\]]/g, '');
      const found = book.paperOf(key);
      if (!found) return `There is no paper ${key}.`;
      if (!found.fullText) return 'Only the abstract of this paper can be read.';
      onStep(`Reading “${found.title}”`);
      let passages = articles.get(found.fullText);
      if (!passages) {
        const isPmc = found.fullText.startsWith('PMC');
        const response = await fetch(`${isPmc ? '/api/call/article?ref=' : '/api/arxiv-html?id='}${encodeURIComponent(found.fullText)}`, { signal });
        if (!response.ok) return 'The text of this paper could not be read. Use its abstract.';
        passages = readArticle(await response.text(), isPmc ? 'pmc' : 'arxiv');
        articles.set(found.fullText, passages);
      }
      const fitting = findPassages(passages, String(wanted), PASSAGES_SHOWN);
      const text = fitting.map((p) => `${p.label ? `(${p.label}) ` : ''}${p.text}`).join('\n\n');
      book.sawMore(key, text);
      return text || 'No passage has these words. Try others.';
    },
    search_this_paper({ query }) {
      onStep('Looking through this paper');
      return showPassages(findPassages(passagesOfPaper(paper), String(query), PASSAGES_SHOWN), false);
    },
    search_library({ query }) {
      onStep('Looking through your library');
      const others = library.filter((p) => p.id !== paper.id && p.segments.length);
      if (!others.length) return 'The library has no other papers.';
      return showPassages(findPassages(others.flatMap(passagesOfPaper), String(query), PASSAGES_SHOWN), true);
    },
    async run_code({ code }) {
      onStep('Calculating');
      const { ok, output } = await runCode(String(code));
      if (ok) calculations.push(`\`\`\`js\n${String(code).trim()}\n\`\`\`\n\n\`\`\`text\n${output || '(nothing was printed)'}\n\`\`\``);
      return ok ? output || 'It ran, but printed nothing. Use print(…).' : `It failed: ${output}`;
    },
    report({ headline, text, quotes, verdict }) {
      const body = String(text ?? '').trim();
      if (!body || !headline) return 'A report needs a headline and a text.';
      const checked = Array.isArray(quotes) ? quotes.map((q) => ({ source: String(q?.source ?? '').replace(/[[\]]/g, ''), words: String(q?.words ?? '') })) : [];
      result = {
        headline: String(headline).replace(/\s*\[S\d+[^\]]*\]/g, '').trim(),
        // The calculation goes along, so that it can be checked and run again
        text: [
          body,
          ...(missed ? ['Some archives could not be reached during this check, so it may have missed something.'] : []),
          ...(calculations.length ? ['**Calculation**', ...calculations.slice(-3)] : []),
        ].join('\n\n'),
        sources: book.cited(body, checked),
        ...(VERDICTS.some((v) => v === verdict) ? { verdict: verdict as WorkResult['verdict'] } : {}),
      };
      return 'Done.';
    },
  };

  const run = async (call: ToolCall): Promise<Message> => {
    const use = tools[call.function.name];
    let content: string;
    try {
      content = use ? await use(argumentsOf(call)) : 'There is no such tool.';
    } catch (err) {
      if (signal.aborted) throw err;
      content = `This did not work: ${err instanceof Error ? err.message : 'unknown error'}`;
    }
    return { role: 'tool', tool_call_id: call.id, content };
  };

  const where = finding.place ? `\n\nIt came up while hearing this passage (${finding.place.label}): "${finding.place.quote.slice(0, 1500)}"` : '';
  const messages: Message[] = [
    { role: 'system', content: workInstructions(paper, finding.kind) },
    { role: 'user', content: `${finding.request}${where}${paper.abstract ? `\n\nAbstract of the paper being read: ${paper.abstract.slice(0, 2000)}` : ''}` },
  ];
  onStep('Thinking it through');
  for (let step = 0; step < MAX_STEPS && !result; step++) {
    if (step === MAX_STEPS - 3) messages.push({ role: 'user', content: DONE_WITHOUT_REPORT });
    const answer = await think({
      messages,
      tools: WORK_TOOLS,
      effort: 'medium',
      maxTokens: 12_000,
      conversation: context.conversation,
      headers: headers(),
      signal,
    });
    messages.push(answer);
    if (!answer.tool_calls) {
      messages.push({ role: 'user', content: DONE_WITHOUT_REPORT });
      continue;
    }
    // One after another: the archives ask for that, and a report must not overtake a search
    for (const call of answer.tool_calls) messages.push(await run(call));
  }
  if (!result) throw new Error('It could not be finished.');
  return result;
}
