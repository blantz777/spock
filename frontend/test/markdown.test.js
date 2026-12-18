// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it } from 'vitest';
import { markdownToHtml } from '../src/markdown.js';

describe('markdownToHtml', () => {
  it('renders GFM with line breaks', () => {
    const html = markdownToHtml('**bold**\nnext');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<br>');
  });
  it('sanitizes script and handlers', () => {
    const html = markdownToHtml('<img src=x onerror="alert(1)"><script>alert(2)</script>');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('<script');
  });
  it('treats missing content as empty', () => {
    expect(markdownToHtml(undefined)).toBe('');
  });
});
