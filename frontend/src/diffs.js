/**
 * Finds the files an answer changes and lays out side-by-side diffs. An answer changes a file when
 * it has a fenced code block whose info string names a known file — "```java src/A.java", or just
 * the file's name when that is unambiguous. Known files are the ones attached earlier in the
 * conversation (the latest copy of each path).
 */
import { diffLines } from 'diff';

const FENCE = /^(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n?^\1[ \t]*$/gm;

/** Every fenced code block in markdown: its info string and content. */
export function codeBlocks(markdown) {
  const blocks = [];
  for (const match of (markdown || '').matchAll(FENCE)) {
    blocks.push({ info: match[2].trim(), content: match[3] });
  }
  return blocks;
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
  codeBlocks(markdown).forEach((block) => {
    const path = pathFor(block.info, known);
    if (path) byPath.set(path, block.content);
  });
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
