// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Arrow-key prompt history for the composer, like a shell history.

export const PROMPT_HISTORY_LIMIT = 100;

/** Keeps only the string entries of a stored history; anything else yields an empty history. */
export function sanitizeHistory(saved) {
  return Array.isArray(saved) ? saved.filter((p) => typeof p === 'string') : [];
}

/**
 * The prompts ↑ walks back through, oldest first: everything sent before, then the open
 * conversation's own prompts last, so ↑ starts with this conversation (including ones sent
 * before prompt history existed) and continues into earlier ones.
 */
export function historyEntries(promptHistory, conv) {
  const own = (conv?.messages || [])
    .filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim())
    .map((m) => m.content);
  const ownSet = new Set(own);
  return [...promptHistory.filter((p) => !ownSet.has(p)), ...own];
}

/**
 * The history with {@code text} appended (capped at {@code limit}), or null when there is nothing
 * to record: an empty prompt or an immediate repeat of the last one.
 */
export function appendPrompt(promptHistory, text, limit = PROMPT_HISTORY_LIMIT) {
  if (!text || promptHistory[promptHistory.length - 1] === text) return null;
  return [...promptHistory, text].slice(-limit);
}

/**
 * Where an Up/Down/Escape key press moves the history cursor: the index of the entry to show, -1
 * for the draft, or null when the key should keep its normal behaviour. Up only acts with the
 * caret on the first line and Down on the last, so the arrows still move around inside a
 * multi-line prompt.
 *
 * @param key 'ArrowUp', 'ArrowDown' or 'Escape'
 * @param index the entry being shown, -1 when not browsing
 * @param length how many entries the history has
 * @param value the composer's text
 * @param selectionStart the composer's selection start
 * @param selectionEnd the composer's selection end
 */
export function historyStep({ key, index, length, value, selectionStart, selectionEnd }) {
  const browsing = index !== -1;
  const collapsed = selectionStart === selectionEnd;
  if (key === 'Escape') return browsing ? -1 : null;
  if (key === 'ArrowUp') {
    const onFirstLine = !value.slice(0, selectionStart).includes('\n');
    if (!onFirstLine || !collapsed || length === 0) return null;
    return browsing ? Math.max(0, index - 1) : length - 1;
  }
  const onLastLine = !value.slice(selectionEnd).includes('\n');
  if (!browsing || !onLastLine || !collapsed) return null;
  return index + 1 < length ? index + 1 : -1;
}
