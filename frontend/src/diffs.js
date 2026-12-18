// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

/**
 * Finds the files an answer changes and lays out side-by-side diffs. An answer changes a file when
 * it has a fenced code block whose info string names a known file — "```java src/A.java", or just
 * the file's name when that is unambiguous (see {@link fileBlocks} for blocks with inner fences). Known files are the ones attached earlier in the
 * conversation (the latest copy of each path).
 */
import { diffLines } from 'diff';

/** A fence line: up to 3 spaces, 3+ backticks or tildes, then the info string. */
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The fence of a line ({char, length, info}) when it is one with the given char and length. */
function fenceOf(line, ch, minLength) {
  const m = FENCE_LINE.exec(line);
  if (!m || m[1][0] !== ch || m[1].length < minLength) return null;
  if (ch === '`' && m[2].includes('`')) return null; // not a fence: inline code
  return { length: m[1].length, info: m[2].trim() };
}

/** How many fence lines with this char and at least this length a text contains. */
function countFences(text, ch, minLength) {
  return text.split('\n').filter((line) => fenceOf(line, ch, minLength)).length;
}

/**
 * The fenced blocks of an answer that name a known file, with their line range. A model often
 * wraps a whole file in a 3-backtick fence even when the file has fenced blocks of its own (a
 * README), so the first inner fence would end the block early: a block naming a known file closes
 * only after as many inner fence lines as that file has (or at the last fence when there are
 * fewer). Other blocks are skipped whole, so lines inside them are never taken for openers.
 *
 * @return [{path, info, start, end, content}] in answer order; end is the closing fence's line
 *     index, or the line count when the block runs to the end
 */
export function fileBlocks(markdown, known) {
  const lines = (markdown || '').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const open = FENCE_LINE.exec(lines[i]);
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) {
      i++;
      continue;
    }
    const ch = open[1][0];
    const length = open[1].length;
    const info = open[2].trim();
    const path = info ? pathFor(info, known) : null;
    let inner = 0;
    if (path) inner = countFences(known.get(path).content, ch, length);
    let end = -1;
    let lastFence = -1;
    let seen = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const fence = fenceOf(lines[j], ch, length);
      if (!fence) continue;
      if (!path) {
        if (!fence.info) {
          end = j;
          break;
        }
        continue;
      }
      lastFence = j;
      if (seen === inner) {
        end = j;
        break;
      }
      seen++;
    }
    if (end < 0) end = path && lastFence > i ? lastFence : lines.length;
    if (path) {
      blocks.push({ path, info, start: i, end, content: lines.slice(i + 1, end).join('\n') });
    }
    i = end + 1;
  }
  return blocks;
}

/**
 * The answer with each block that names a known file re-fenced with backticks longer than any run
 * inside it, so markdown shows the whole file as one block instead of breaking at its inner fences.
 */
export function refence(markdown, known) {
  if (!known.size || !markdown) return markdown;
  const blocks = fileBlocks(markdown, known);
  if (!blocks.length) return markdown;
  const lines = markdown.split('\n');
  blocks.forEach((b) => {
    const longest = Math.max(0, ...(b.content.match(/`+/g) || []).map((run) => run.length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    lines[b.start] = `${fence}${b.info}`;
    if (b.end < lines.length) lines[b.end] = fence;
    else lines.push(fence);
  });
  return lines.join('\n');
}

/**
 * The files attached to user messages before {@code index}: path → the latest {content, blob}
 * (blob is the git blob id of a file read from a project's branch, else undefined).
 */
export function filesBefore(messages, index) {
  const known = new Map();
  messages.slice(0, index).forEach((m) => {
    if (m.role === 'user') {
      (m.files || []).forEach((f) => known.set(f.path, { content: f.content, blob: f.blob }));
    }
  });
  return known;
}

const baseName = (path) => path.split('/').pop();

/** The known path an info string names: an exact path, else a file name only one path has. */
function pathFor(info, known) {
  const tokens = info.split(/\s+/).slice(1).concat(info.split(/\s+/).slice(0, 1));
  for (const token of tokens) {
    const name = token.replace(/^["'(]+|["'):,]+$/g, '');
    if (known.has(name)) return name;
    const sameName = [...known.keys()].filter((p) => baseName(p) === baseName(name));
    if (name && sameName.length === 1) return sameName[0];
  }
  return null;
}

const withNewline = (text) => (text.endsWith('\n') ? text : `${text}\n`);

/**
 * The known files an answer rewrites: [{path, before, after, blob}], one per path (the answer's
 * last block for it wins), leaving out blocks identical to the file.
 */
export function changedFiles(markdown, known) {
  if (!known.size) return [];
  const byPath = new Map();
  fileBlocks(markdown, known).forEach((block) => byPath.set(block.path, block.content));
  return [...byPath.entries()]
    .map(([path, after]) => ({
      path,
      before: withNewline(known.get(path).content),
      after: withNewline(after),
      blob: known.get(path).blob,
    }))
    .filter((f) => f.before !== f.after);
}

const splitLines = (value) => value.replace(/\n$/, '').split('\n');

/**
 * Side-by-side rows for a diff. Each row is {left, right} with {n, text} or null, and a kind:
 * "same", "change" (a removed line beside an added one), "del", "add", or "skip" (unchanged lines
 * folded away, with their count), keeping {@code context} unchanged lines around each change.
 */
export function sideBySide(before, after, context = 3) {
  const rows = [];
  let l = 1;
  let r = 1;
  const parts = diffLines(before, after);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const lines = splitLines(part.value);
    if (part.removed && parts[i + 1]?.added) {
      const added = splitLines(parts[i + 1].value);
      for (let k = 0; k < Math.max(lines.length, added.length); k++) {
        const left = k < lines.length ? { n: l++, text: lines[k] } : null;
        const right = k < added.length ? { n: r++, text: added[k] } : null;
        rows.push({ kind: left && right ? 'change' : left ? 'del' : 'add', left, right });
      }
      i++;
    } else if (part.removed) {
      lines.forEach((text) => rows.push({ kind: 'del', left: { n: l++, text }, right: null }));
    } else if (part.added) {
      lines.forEach((text) => rows.push({ kind: 'add', left: null, right: { n: r++, text } }));
    } else {
      lines.forEach((text) =>
        rows.push({ kind: 'same', left: { n: l++, text }, right: { n: r++, text } }),
      );
    }
  }
  return fold(rows, context);
}

/** Replaces runs of unchanged rows farther than {@code context} from a change with one skip row. */
function fold(rows, context) {
  const near = rows.map(() => false);
  rows.forEach((row, i) => {
    if (row.kind === 'same') return;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) {
      near[k] = true;
    }
  });
  const out = [];
  let skipped = 0;
  rows.forEach((row, i) => {
    if (row.kind !== 'same' || near[i]) {
      if (skipped) out.push({ kind: 'skip', count: skipped });
      skipped = 0;
      out.push(row);
    } else {
      skipped++;
    }
  });
  if (skipped) out.push({ kind: 'skip', count: skipped });
  return out;
}

/** Lines added and removed in a set of rows. */
export function diffStats(rows) {
  let added = 0;
  let removed = 0;
  rows.forEach((row) => {
    if (row.kind === 'change' || row.kind === 'del') removed++;
    if (row.kind === 'change' || row.kind === 'add') added++;
  });
  return { added, removed };
}
