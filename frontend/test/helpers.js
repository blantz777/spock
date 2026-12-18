// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** A fetch Response stand-in with a JSON body (and no stream body). */
export function jsonRes(data, { ok = true, status = 200, statusText = 'OK' } = {}) {
  return {
    ok,
    status,
    statusText,
    body: null,
    json: async () => data,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
  };
}

/** A streaming Response stand-in whose body yields the given SSE text chunks. */
export function sseRes(chunks) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true },
      }),
    },
  };
}

/** SSE text for one streamed content delta. */
export const delta = (content) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

/** A fetch that never settles until its request is aborted, then rejects with an AbortError. */
export const hangUntilAborted = (_url, init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });

/**
 * Installs a fetch mock. {@code handlers} maps "METHOD url" or "url" to a response or a function
 * (url, init) => response. The config and conversation-list endpoints have defaults.
 */
export function installFetch(handlers = {}) {
  const fn = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET';
    const h = handlers[`${method} ${url}`] ?? handlers[url];
    if (h !== undefined) return typeof h === 'function' ? h(url, init) : h;
    if (url === '/api/config') return jsonRes({ chatBaseUrl: 'http://router/v1' });
    if (url === '/api/conversations') return jsonRes([]);
    return jsonRes({});
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** Lets pending promises and timers-at-zero run inside act(). */
export async function flush(times = 3) {
  for (let i = 0; i < times; i++) {
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
}

/** Calls to fetch for a given method and url. */
export const callsTo = (fetchMock, method, url) =>
  fetchMock.mock.calls.filter(([u, init = {}]) => u === url && (init.method || 'GET') === method);

/**
 * A streaming Response stand-in driven by the test: {@code push(text)} delivers a chunk,
 * {@code end()} finishes the stream.
 */
export function controlledSse() {
  const enc = new TextEncoder();
  const queue = [];
  let wake = null;
  const deliver = (item) => {
    queue.push(item);
    if (wake) {
      wake();
      wake = null;
    }
  };
  const response = {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          while (!queue.length) await new Promise((r) => (wake = r));
          const item = queue.shift();
          return item === null ? { done: true } : { done: false, value: enc.encode(item) };
        },
      }),
    },
  };
  return { response, push: (text) => deliver(text), end: () => deliver(null) };
}
