// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it, vi } from 'vitest';
import { readJson, readString, writeJson, writeString } from '../src/storage.js';

describe('storage', () => {
  it('round-trips JSON', () => {
    writeJson('k', { a: [1, 2] });
    expect(readJson('k')).toEqual({ a: [1, 2] });
  });

  it('reads null for a missing or malformed JSON key', () => {
    expect(readJson('missing')).toBeNull();
    localStorage.setItem('bad', '{nope');
    expect(readJson('bad')).toBeNull();
  });

  it('round-trips strings and reads null when missing', () => {
    writeString('s', 'true');
    expect(readString('s')).toBe('true');
    expect(readString('missing')).toBeNull();
  });

  it('swallows a storage accessor that throws', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(readString('s')).toBeNull();
    expect(readJson('s')).toBeNull();
    expect(() => writeJson('s', 1)).not.toThrow();
    expect(() => writeString('s', 'x')).not.toThrow();
  });
});
