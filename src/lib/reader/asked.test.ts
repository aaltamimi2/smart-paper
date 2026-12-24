import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Exchange, PaperSegment } from '../../types/paper.ts';
import { withQuote } from '../question.ts';
import { threadsAsked, topicKey, topicOf } from './asked.ts';

const segment = (index: number, displayText: string) => ({ id: `s${index}`, index, type: 'prose', displayText, spokenText: displayText }) as unknown as PaperSegment;
const SEGMENTS = [segment(0, 'Fengycins are lipopeptides that open pores.'), segment(1, 'They act on membranes.')];
const asked = (id: string, question: string, segmentIndex: number | undefined, answer = 'Yes.') => ({ id, question, answer, segmentIndex }) as unknown as Exchange;

test('questions about the same words stand together, in the order they were asked', () => {
  const threads = threadsAsked(
    [asked('a', withQuote('Fengycins', 'What?'), 0), asked('b', 'And this passage?', 0), asked('c', withQuote('Fengycins', 'Why?'), 0), asked('d', 'Which?', 1)],
    SEGMENTS
  );
  assert.deepEqual(threads.map((t) => t.exchanges.map((e) => e.id)), [['a', 'c'], ['b'], ['d']]);
  assert.deepEqual(threads[0].words?.from, [0, 0]);
  assert.equal(threads[1].words, null);
});

test('a thought that only became a note, an empty answer and a place that is gone have no card', () => {
  assert.deepEqual(threadsAsked([asked('a', 'Hm.', 0, 'Noted.'), asked('b', 'Hm?', 0, ' '), asked('c', 'Where?', 9)], SEGMENTS), []);
});

test('a long selection and the questions about it are one topic', () => {
  const text = 'word '.repeat(400).trim();
  assert.equal(topicKey(topicOf({ question: withQuote(text, 'Why?'), segmentIndex: 1 })), topicKey({ segmentIndex: 1, text }));
});
