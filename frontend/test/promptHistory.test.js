// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it } from 'vitest';
import {
  appendPrompt,
  historyEntries,
  historyStep,
  sanitizeHistory,
} from '../src/promptHistory.js';

describe('sanitizeHistory', () => {
  it('keeps only strings', () => {
    expect(sanitizeHistory(['a', 1, null, 'b'])).toEqual(['a', 'b']);
  });
  it('gives an empty history for a non-array', () => {
    expect(sanitizeHistory(null)).toEqual([]);
    expect(sanitizeHistory({ a: 1 })).toEqual([]);
  });
});

describe('historyEntries', () => {
  it('puts the conversation’s own prompts last, without duplicates', () => {
    const conv = {
      messages: [
        { role: 'user', content: 'b' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: '   ' },
        { role: 'user', content: [{ type: 'text' }] },
        { role: 'user', content: 'c' },
      ],
    };
    expect(historyEntries(['a', 'b', 'z'], conv)).toEqual(['a', 'z', 'b', 'c']);
  });
  it('works without a conversation', () => {
    expect(historyEntries(['a'], undefined)).toEqual(['a']);
    expect(historyEntries(['a'], {})).toEqual(['a']);
  });
});

describe('appendPrompt', () => {
  it('appends a new prompt', () => {
    expect(appendPrompt(['a'], 'b')).toEqual(['a', 'b']);
  });
  it('skips empty prompts and immediate repeats', () => {
    expect(appendPrompt(['a'], '')).toBeNull();
    expect(appendPrompt(['a'], 'a')).toBeNull();
  });
  it('caps the history at the limit', () => {
    expect(appendPrompt(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd']);
  });
});

describe('historyStep', () => {
  const at = (value, extra) => ({
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    length: 3,
    index: -1,
    ...extra,
  });

  it('Escape returns to the draft only while browsing', () => {
    expect(historyStep(at('', { key: 'Escape' }))).toBeNull();
    expect(historyStep(at('', { key: 'Escape', index: 1 }))).toBe(-1);
  });

  it('Up starts at the newest entry, then walks back and stops at the oldest', () => {
    expect(historyStep(at('draft', { key: 'ArrowUp' }))).toBe(2);
    expect(historyStep(at('x', { key: 'ArrowUp', index: 2 }))).toBe(1);
    expect(historyStep(at('x', { key: 'ArrowUp', index: 0 }))).toBe(0);
  });

  it('Up does nothing off the first line, with a selection, or with no history', () => {
    expect(historyStep(at('one\ntwo', { key: 'ArrowUp' }))).toBeNull();
    expect(historyStep(at('abc', { key: 'ArrowUp', selectionStart: 0 }))).toBeNull();
    expect(historyStep(at('', { key: 'ArrowUp', length: 0 }))).toBeNull();
  });

  it('Up on the first line of a multi-line prompt still recalls', () => {
    expect(
      historyStep(at('one\ntwo', { key: 'ArrowUp', selectionStart: 1, selectionEnd: 1 })),
    ).toBe(2);
  });

  it('Down walks forward and then back to the draft', () => {
    expect(historyStep(at('x', { key: 'ArrowDown', index: 0 }))).toBe(1);
    expect(historyStep(at('x', { key: 'ArrowDown', index: 2 }))).toBe(-1);
  });

  it('Down does nothing when not browsing, off the last line, or with a selection', () => {
    expect(historyStep(at('x', { key: 'ArrowDown' }))).toBeNull();
    expect(
      historyStep(at('a\nb', { key: 'ArrowDown', index: 0, selectionStart: 0, selectionEnd: 0 })),
    ).toBeNull();
    expect(historyStep(at('abc', { key: 'ArrowDown', index: 0, selectionStart: 0 }))).toBeNull();
  });
});
