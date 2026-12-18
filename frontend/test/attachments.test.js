// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, it, expect } from 'vitest';
import {
  attachedChars,
  fileBlock,
  formatSize,
  isText,
  languageFor,
  withFiles,
  CHANGE_FORMAT_NOTE,
} from '../src/attachments.js';

describe('attachments', () => {
  it('maps a path to its fence language', () => {
    expect(languageFor('src/main/java/Foo.java')).toBe('java');
    expect(languageFor('App.TSX')).toBe('tsx');
    expect(languageFor('Dockerfile')).toBe('dockerfile');
    expect(languageFor('Makefile')).toBe('text');
    expect(languageFor('.gitignore')).toBe('text');
    expect(languageFor('notes.xyz')).toBe('text');
    expect(languageFor(undefined)).toBe('text');
  });

  it('tells text from binary', () => {
    expect(isText('class A {}')).toBe(true);
    expect(isText('PK\u0003\u0004\u0000')).toBe(false);
  });

  it('labels a block with language and path, ending the content with a newline', () => {
    expect(fileBlock({ path: 'A.java', content: 'class A {}' })).toBe(
      '```java A.java\nclass A {}\n```',
    );
    expect(fileBlock({ path: 'a.py', content: 'x = 1\n' })).toBe('```python a.py\nx = 1\n```');
  });

  it('uses a fence longer than any backticks in the file', () => {
    const md = 'Use ```js\ncode\n``` blocks';
    expect(fileBlock({ path: 'README.md', content: md })).toBe(
      '````markdown README.md\n' + md + '\n````',
    );
  });

  it('appends files after the typed text, or sends the files alone', () => {
    const files = [
      { path: 'a.js', content: '1' },
      { path: 'b.js', content: '2' },
    ];
    expect(withFiles('review these', files)).toBe(
      'review these\n\n```javascript a.js\n1\n```\n\n```javascript b.js\n2\n```\n\n' +
        CHANGE_FORMAT_NOTE,
    );
    expect(withFiles('', files.slice(0, 1))).toBe(
      '```javascript a.js\n1\n```\n\n' + CHANGE_FORMAT_NOTE,
    );
    expect(withFiles('just text', [])).toBe('just text');
    expect(withFiles('just text', undefined)).toBe('just text');
  });

  it('totals and formats sizes', () => {
    expect(attachedChars([{ content: 'abc' }, { content: 'de' }])).toBe(5);
    expect(attachedChars(undefined)).toBe(0);
    expect(formatSize(812)).toBe('812 B');
    expect(formatSize(14_200)).toBe('14.2 KB');
  });
});
