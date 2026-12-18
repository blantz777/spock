// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it } from 'vitest';
import { PRESETS, formatDuration, formatUsage, presetBaseUrl } from '../src/providers.js';

describe('formatDuration', () => {
  it('formats short and long durations', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(undefined)).toBe('');
    expect(formatDuration(1.234)).toBe('1.2s');
    expect(formatDuration(12.6)).toBe('13s');
  });
});

describe('formatUsage', () => {
  it('formats token counts', () => {
    expect(formatUsage(null)).toBe('');
    expect(formatUsage({ prompt_tokens: 3, completion_tokens: 4, total_tokens: 9 })).toBe(
      '3 in · 4 out · 9 tok',
    );
    expect(formatUsage({ prompt_tokens: 3, completion_tokens: 4 })).toBe('3 in · 4 out · 7 tok');
    expect(formatUsage({})).toBe('0 in · 0 out · 0 tok');
  });
});

describe('presetBaseUrl', () => {
  it('uses the cluster URL for the Cluster and Custom presets once known', () => {
    expect(presetBaseUrl('ollama', 'http://router/v1')).toBe('http://router/v1');
    expect(presetBaseUrl('custom', 'http://router/v1')).toBe('http://router/v1');
    expect(presetBaseUrl('openai', 'http://router/v1')).toBe(PRESETS.openai.baseUrl);
    expect(presetBaseUrl('ollama', null)).toBe(PRESETS.ollama.baseUrl);
  });
});
