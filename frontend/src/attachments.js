// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

/**
 * Text and code file attachments: limits, the language tag for a path, and the fenced blocks a
 * message's files become in the request. A block's info string is "<language> <path>", which is
 * what the diff view matches an answer's code block against.
 */

/** Largest file attached as text. */
export const MAX_FILE_BYTES = 200_000;

/**
 * Attached text past this many characters likely overflows the model's context: the router's coder
 * runs at 32k tokens, about 4 characters a token, with room left for the answer.
 */
export const CONTEXT_WARN_CHARS = 80_000;

const LANGUAGES = {
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  gradle: 'groovy',
  groovy: 'groovy',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  swift: 'swift',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  html: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  xml: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  properties: 'properties',
  md: 'markdown',
  txt: 'text',
};

/** The fence language for a path, from its extension ("text" when unknown). */
export function languageFor(path) {
  const name = (path || '').split('/').pop();
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return name === 'Dockerfile' ? 'dockerfile' : 'text';
  return LANGUAGES[name.slice(dot + 1).toLowerCase()] || 'text';
}

/** True when the text looks like text: no NUL characters (a binary file read as text has them). */
export function isText(text) {
  return !text.includes('\u0000');
}

/** A backtick fence longer than any run of backticks inside {@code content}. */
function fence(content) {
  const longest = Math.max(0, ...(content.match(/`+/g) || []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** One file as a fenced block whose info string is "<language> <path>". */
export function fileBlock({ path, content }) {
  const f = fence(content);
  const body = content.endsWith('\n') ? content : `${content}\n`;
  return `${f}${languageFor(path)} ${path}\n${body}${f}`;
}

/**
 * Asks the model to label a changed file the way it was attached, so Spock can show the change as
 * a diff (see diffs.js).
 */
export const CHANGE_FORMAT_NOTE =
  'If you change any of these files, give the whole updated file once, in a fenced block whose ' +
  'info string is the language and path, opened and closed with the same fence as above.';

/**
 * A user message's text as sent: what was typed, then each attached file as a fenced block, then
 * {@link CHANGE_FORMAT_NOTE}.
 */
export function withFiles(text, files) {
  if (!files?.length) return text;
  const blocks = files.map(fileBlock).join('\n\n');
  return `${text ? `${text}\n\n` : ''}${blocks}\n\n${CHANGE_FORMAT_NOTE}`;
}

/** Total characters of attached file content. */
export function attachedChars(files) {
  return (files || []).reduce((n, f) => n + f.content.length, 0);
}

/** A human size: "812 B", "14.2 KB". */
export function formatSize(chars) {
  return chars < 1000 ? `${chars} B` : `${(chars / 1000).toFixed(1)} KB`;
}
