// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it } from 'vitest';
import { api } from '../src/paths.js';

describe("Spock's own paths", () => {
  it('start in the folder the page is served in', () => {
    expect(api('api/repos')).toBe('/api/repos');
    expect(api('api/repo/files?ref=a%3Ab', 'https://example.com/spock/')).toBe('/spock/api/repo/files?ref=a%3Ab');
    expect(api('api/repos', 'https://example.com/spock/index.html')).toBe('/spock/api/repos');
  });
});
