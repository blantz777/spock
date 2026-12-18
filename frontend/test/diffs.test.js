// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, it, expect } from 'vitest';
import { changedFiles, diffStats, fileBlocks, filesBefore, refence, sideBySide } from '../src/diffs.js';

describe('diffs', () => {
  const README = '# Docs\n\n```bash\nrun it\n```\n\nMore:\n\n```\nplain\n```\n';

  it('finds only blocks naming a known file, past the inner fences that file has', () => {
    const known = new Map([['README.md', { content: README }]]);
    const changedReadme = README + 'Test line\n';
    const md =
      'Intro\n```python other.py\nx = "```"\n```\n' + // unknown path: skipped whole
      '```markdown README.md\n' + changedReadme + '```\nDone.';
    const blocks = fileBlocks(md, known);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ path: 'README.md', info: 'markdown README.md', start: 4 });
    expect(blocks[0].content + '\n').toBe(changedReadme);
    expect(md.split('\n')[blocks[0].end]).toBe('```');
    expect(fileBlocks(undefined, known)).toEqual([]);
  });

  it('a longer fence closes on its own length; a missing close runs to the last fence or the end', () => {
    const known = new Map([['README.md', { content: README }], ['a.txt', { content: 'a' }]]);
    const longer = '````markdown README.md\n' + README + 'x\n````\nafter';
    expect(fileBlocks(longer, known)[0].content).toBe(README + 'x');
    // Fewer fences than the file has: closes at the last fence seen.
    const short = '```markdown README.md\n# Docs\n```bash\nrun\n```\ntail';
    expect(fileBlocks(short, known)[0].content).toBe('# Docs\n```bash\nrun');
    // No closing fence at all (cut off): runs to the end.
    expect(fileBlocks('```text a.txt\nb\nc', known)[0]).toMatchObject({ content: 'b\nc', end: 3 });
    // A line with backticks after the fence is inline code, not a fence.
    expect(fileBlocks('```js x`\n```text a.txt\nz\n```', known)[0].content).toBe('z');
  });

  it('re-fences known-file blocks so markdown shows them whole', () => {
    const known = new Map([['README.md', { content: README }], ['a.txt', { content: 'a' }]]);
    const md = '```markdown README.md\n' + README + 'Test line\n```\nok';
    expect(refence(md, known)).toBe('````markdown README.md\n' + README + 'Test line\n````\nok');
    expect(refence('```text a.txt\nb', known)).toBe('```text a.txt\nb\n```');
    expect(refence('no blocks', known)).toBe('no blocks');
    expect(refence('```text a.txt\nb\n```', new Map())).toBe('```text a.txt\nb\n```');
    expect(refence(undefined, known)).toBeUndefined();
  });

  it('collects the latest attached copy of each file before a message', () => {
    const messages = [
      { role: 'user', content: 'a', files: [{ path: 'A.java', content: 'v1' }] },
      { role: 'assistant', content: 'x', files: [{ path: 'B.java', content: 'ignored' }] },
      { role: 'user', content: 'b', files: [{ path: 'A.java', content: 'v2', blob: 'b2' }] },
      { role: 'user', content: 'c' },
      { role: 'user', content: 'later', files: [{ path: 'C.java', content: 'later' }] },
    ];
    expect([...filesBefore(messages, 4).entries()]).toEqual([['A.java', { content: 'v2', blob: 'b2' }]]);
  });

  it('matches blocks by exact path, by unique file name, or by a bare path info string', () => {
    const known = new Map([
      ['src/main/A.java', { content: 'class A {}\n', blob: 'ba' }],
      ['src/test/A.java', { content: 'class ATest {}\n' }],
      ['web/app.js', { content: 'let x = 1;' }],
      ['README.md', { content: 'old' }],
    ]);
    const md = [
      '```java src/main/A.java\nclass A { int y; }\n```',
      '```javascript app.js\nlet x = 2;\n```', // unique name → web/app.js
      '```java A.java\nclass Z {}\n```', // ambiguous name → ignored
      '```README.md\nnew\n```', // bare path as the info string
      '```java src/test/A.java\nclass ATest {}\n```', // unchanged → left out
      '```python other.py\nx\n```',
    ].join('\n\n');
    expect(changedFiles(md, known)).toEqual([
      { path: 'src/main/A.java', before: 'class A {}\n', after: 'class A { int y; }\n', blob: 'ba' },
      { path: 'web/app.js', before: 'let x = 1;\n', after: 'let x = 2;\n', blob: undefined },
      { path: 'README.md', before: 'old\n', after: 'new\n', blob: undefined },
    ]);
    expect(changedFiles(md, new Map())).toEqual([]);
  });

  it('pairs changed lines, shows pure adds and deletes, and folds far unchanged lines', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'old', 'k'].join('\n') + '\n';
    const after = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'new', 'k', 'added'].join('\n') + '\n';
    const rows = sideBySide(before, after, 1);
    expect(rows[0]).toEqual({ kind: 'skip', count: 9 });
    expect(rows.slice(1)).toEqual([
      { kind: 'same', left: { n: 10, text: 'j' }, right: { n: 10, text: 'j' } },
      { kind: 'change', left: { n: 11, text: 'old' }, right: { n: 11, text: 'new' } },
      { kind: 'same', left: { n: 12, text: 'k' }, right: { n: 12, text: 'k' } },
      { kind: 'add', left: null, right: { n: 13, text: 'added' } },
    ]);
    expect(diffStats(rows)).toEqual({ added: 2, removed: 1 });

    const removed = sideBySide('x\ny\nz\n', 'x\n', 0);
    expect(removed).toEqual([
      { kind: 'skip', count: 1 },
      { kind: 'del', left: { n: 2, text: 'y' }, right: null },
      { kind: 'del', left: { n: 3, text: 'z' }, right: null },
    ]);
    expect(diffStats(removed)).toEqual({ added: 0, removed: 2 });

    // Unequal replacement: paired lines, then the rest of the longer side; trailing lines folded.
    const longer = sideBySide('a\nb\nd\ne\n', 'A\nB\nC\nd\ne\n', 0);
    expect(longer.map((r) => r.kind)).toEqual(['change', 'change', 'add', 'skip']);
    const shorter = sideBySide('a\nb\nc\n', 'A\n', 0);
    expect(shorter.map((r) => r.kind)).toEqual(['change', 'del', 'del']);
  });
});
