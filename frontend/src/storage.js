// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// localStorage helpers. Every read and write is best-effort: malformed JSON, a blocked storage
// accessor, or a full quota is swallowed, since nothing the app keeps there is essential.

export const STORAGE_KEYS = {
  settings: 'spock.settings',
  conversations: 'spock.conversations',
  sidebarCollapsed: 'spock.sidebarCollapsed',
  // Sent prompts, recalled with the arrow keys in the composer (like a shell history).
  promptHistory: 'spock.promptHistory',
};

/** The parsed JSON stored under {@code key}, or null when missing, malformed or unreadable. */
export function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

/** The raw string stored under {@code key}, or null when missing or unreadable. */
export function readString(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores {@code value} as JSON; a failure (e.g. quota) is non-fatal. */
export function writeJson(key, value) {
  writeString(key, JSON.stringify(value));
}

/** Stores a raw string; a failure (e.g. quota) is non-fatal. */
export function writeString(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* quota — non-fatal */
  }
}
