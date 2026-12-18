// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it } from 'vitest';
import {
  PULLS_PATH,
  checksText,
  closePullRequest,
  revisePullRequest,
  waitsOnYou,
} from '../src/pulls.js';

describe('pulls', () => {
  it('builds the close and revise requests', () => {
    expect(PULLS_PATH).toBe('/api/repo/pulls');
    const [url, init] = closePullRequest('spock', 8);
    expect(url).toBe('/api/repo/pulls/close');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ repo: 'spock', number: 8 });
    const [rurl, rinit] = revisePullRequest('spock', 8, 'x');
    expect(rurl).toBe('/api/repo/pulls/revise');
    expect(JSON.parse(rinit.body)).toEqual({ repo: 'spock', number: 8, instructions: 'x' });
  });

  it('says what the checks did and whether a pull request waits on you', () => {
    expect(checksText('success')).toBe('checks passed');
    expect(checksText('failure')).toBe('checks failed');
    expect(checksText('error')).toBe('checks failed');
    expect(checksText('pending')).toBe('checks running');
    expect(checksText('')).toBe('no checks');
    expect(waitsOnYou({ labels: ['git-agent', 'needs-you'] })).toBe(true);
    expect(waitsOnYou({ labels: ['git-agent'] })).toBe(false);
    expect(waitsOnYou({})).toBe(false);
  });
});
