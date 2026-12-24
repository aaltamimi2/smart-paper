import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument, PaperSegment } from '../../types/paper.ts';
import { commandIn, sourcesIn, spokenPart } from './answers.ts';
import { isEcho, keytermsOf } from './hear.ts';
import { findPassages, isQuoted, paperText } from './passages.ts';
import { AnswerReader } from './think.ts';
import { FRAME_MS, TurnDetector, type TurnEvent } from './turns.ts';
import { Downsampler, SAMPLE_RATE, toWav } from './wav.ts';
import { takeSentences } from './voice.ts';

const QUIET = -62;
const VOICE = -28;

/** Feeds stretches of [loudness, milliseconds] and gives the events with their times */
function listen(detector: TurnDetector, stretches: [number, number][]): [TurnEvent, number][] {
  const events: [TurnEvent, number][] = [];
  let at = 0;
  for (const [db, ms] of stretches) {
    for (let t = 0; t < ms; t += FRAME_MS, at += FRAME_MS) {
      const event = detector.next(db);
      if (event) events.push([event, at]);
    }
  }
  return events;
}

test('a turn starts soon after the voice does, lasts through pauses for thought, and ends after a silence', () => {
  const events = listen(new TurnDetector(), [[QUIET, 1000], [VOICE, 1500], [QUIET, 700], [VOICE, 1000], [QUIET, 2000]]);
  assert.deepEqual(events.map(([e]) => e), ['start', 'end']);
  assert.ok(events[0][1] - 1000 <= 200, `noticed after ${events[0][1] - 1000} ms`);
  const silence = events[1][1] - 4200;
  assert.ok(silence >= 1000 && silence <= 1300, `ended after ${silence} ms`);
});

test('clicks, a noisy room and the paper’s own quieter voice are not a turn', () => {
  assert.deepEqual(listen(new TurnDetector(), [[QUIET, 1000], [VOICE, 80], [QUIET, 2000]]), []);
  assert.deepEqual(listen(new TurnDetector(), [[-45, 6000], [-40, 3000]]), []);
  const detector = new TurnDetector();
  detector.overVoice = true;
  assert.deepEqual(listen(detector, [[-58, 2000], [-44, 1000]]), []);
  assert.equal(listen(detector, [[VOICE, 1000]])[0][0], 'start');
});

test('sound comes down to 16 kHz and becomes a WAV that is loud enough', async () => {
  const down = new Downsampler(48_000);
  const parts = Array.from({ length: 10 }, () => down.next(Float32Array.from({ length: 1024 }, (_, i) => 0.1 * Math.sin(i / 20))));
  const samples = parts.reduce((n, p) => n + p.length, 0);
  assert.ok(Math.abs(samples - 10_240 / 3) <= 1);
  const wav = new DataView(await toWav(parts).arrayBuffer());
  assert.equal(wav.byteLength, 44 + samples * 2);
  assert.equal(wav.getUint32(24, true), SAMPLE_RATE);
  let peak = 0;
  for (let at = 44; at < wav.byteLength; at += 2) peak = Math.max(peak, Math.abs(wav.getInt16(at, true)));
  assert.ok(peak > 0.75 * 0x7fff);
});

test('sentences are said as they are finished, and abbreviations and numbers don’t end one', () => {
  const text = 'As shown in Fig. 3 by Batatia et al. the error is 0.5 percent. That is small. It';
  const { sentences, rest } = takeSentences(text, false);
  assert.equal(sentences[0], 'As shown in Fig. 3 by Batatia et al. the error is 0.5 percent.');
  assert.equal([...sentences, rest.trim()].join(' '), text);
  assert.deepEqual(takeSentences('Noted.', true).sentences, ['Noted.']);
});

test('the paper heard through the microphone is an echo, and a remark about it is not', () => {
  const said = 'message passing neural networks only pass two body messages leading to a direct relationship between depth and expressivity';
  assert.ok(isEcho('only past two body messages leading to a direct relationship', said));
  assert.ok(!isEcho('why do two body messages limit how expressive it is', said));
  assert.ok(!isEcho('no', said));
});

const segment = (index: number, over: Partial<PaperSegment>): PaperSegment =>
  ({ id: `s${index}`, index, type: 'prose', chapterId: 'c', chapterTitle: 'Methods', displayText: '', spokenText: '', ...over }) as PaperSegment;
const paper = {
  id: 'p1',
  title: 'A paper',
  segments: [
    segment(0, { type: 'heading', displayText: 'Methods', spokenText: 'Methods' }),
    segment(1, { displayText: 'We use a coarse-grained MACE model with 128 channels.', spokenText: 'We use a coarse-grained mace model with one hundred twenty eight channels.' }),
    segment(2, { type: 'equation', latex: 'E = mc^2', equationLabel: 'Equation 1', displayText: 'E = mc^2', spokenText: 'E equals m c squared' }),
    segment(3, { displayText: 'The MACE model stays coarse-grained; water is polarizable.', spokenText: 'The mace model stays coarse-grained; water is polarizable.' }),
  ],
} as unknown as PaperDocument;

test('sources are kept only where the quote stands in the passage, and are never spoken', () => {
  const answer = 'It has **128** channels.\nSOURCES: 1 "MACE model with 128 channels" | 3 "water is not polarizable" | 99 "MACE model with 128 channels"';
  assert.equal(spokenPart(answer), 'It has 128 channels.');
  assert.deepEqual(sourcesIn(answer, paper).map((s) => [s.key, s.at, s.quote]), [['S1', '1', 'MACE model with 128 channels']]);
  assert.ok(isQuoted('coarse–grained  MACE model', 'We use a coarse-grained MACE model'));
});

test('short orders are followed at once, and questions that hold the same words are not orders', () => {
  assert.equal(commandIn('Pause.'), 'pause');
  assert.equal(commandIn('Okay, continue reading.'), 'continue');
  assert.equal(commandIn('Can you continue with the error bars?'), null);
  assert.equal(commandIn('Wait, why is that?'), null);
});

test('the listener is told the paper’s unusual words', () => {
  assert.deepEqual(keytermsOf(paper).sort(), ['MACE', 'coarse-grained']);
});

test('passages are found by their telling words, and the model sees each with its number', () => {
  const passages = [{ text: 'The sum of all terms.', label: '' }, { text: 'Long-range electrostatics in charged systems.', label: '' }];
  assert.equal(findPassages(passages, 'what about the charged system', 1)[0], passages[1]);
  assert.deepEqual(findPassages(passages, 'the and of', 3), []);
  assert.match(paperText(paper), /\[2\] Equation 1: \$E = mc\^2\$/);
});

test('the model gets the values of tables, and of a very long paper the text comes first', () => {
  const table = { rows: [['Lipid', 'Area'], ['POPC', '64.3']], headers: [0] };
  const segment = { ...paper.segments[0], type: 'table' as const, figureLabel: 'Table 1', figureCaption: 'Table 1: Areas.', table };
  assert.match(paperText({ ...paper, segments: [segment] }), /\[0\] Table 1: Areas\.[\s\S]*Lipid: POPC; Area: 64\.3/);
  const long = { ...paper.segments[0], type: 'prose' as const, displayText: 'x'.repeat(239_800) };
  const text = paperText({ ...paper, segments: [segment, long] });
  assert.match(text, /look_at_figure gives them/);
  assert.ok(text.includes(long.displayText));
});

test('an answer and its tool calls are put together from pieces cut anywhere', () => {
  const event = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
  const stream = `: OPENROUTER PROCESSING\n\n${event({ content: 'I will ' })}${event({ content: 'check.', reasoning_details: [{ type: 'x', data: '1' }] })}${event({
    tool_calls: [{ index: 0, id: 'a', function: { name: 'save_note', arguments: '{"no' } }],
  })}${event({ tool_calls: [{ index: 0, function: { arguments: 'te":"hm"}' } }] })}data: [DONE]\n\n`;
  const reader = new AnswerReader();
  for (let i = 0; i < stream.length; i += 7) reader.take(stream.slice(i, i + 7));
  assert.deepEqual(reader.message, {
    role: 'assistant',
    content: 'I will check.',
    tool_calls: [{ id: 'a', type: 'function', function: { name: 'save_note', arguments: '{"note":"hm"}' } }],
    reasoning_details: [{ type: 'x', data: '1' }],
  });
  assert.throws(() => reader.take('data: {"error":{"message":"key sk-123"}}\n'), (err: Error) => !err.message.includes('sk-'));
});
