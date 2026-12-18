// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { describe, expect, it, vi } from 'vitest';
import {
  buildMessages,
  chatRequest,
  chunkDelta,
  completionText,
  conversationPath,
  feedbackRequest,
  fromRemoteConversations,
  newRequestId,
  httpErrorMessage,
  mergeConversations,
  modelsRequest,
  parseModelList,
  readSseStream,
  takeSseEvents,
  toPersistableMessages,
  conversationBody,
  modelChange,
  conversationModel,
  streamError,
  projectRef,
  repoFilePath,
  repoFilesPath,
  repoJson,
  trimBaseUrl,
  withAuth,
  titleSource,
  titleFrom,
  matchesSearch,
  TITLE_SOURCE_CHARS,
  FAILED_REPLY_MARK,
} from '../src/chatApi.js';

const conv = {
  messages: [
    { role: 'user', content: 'hi', images: [] },
    { role: 'assistant', content: 'hello', duration: 1 },
    { role: 'user', content: 'look', images: ['data:a', 'data:b'] },
    { role: 'assistant', content: '', pending: true },
  ],
};

describe('request building', () => {
  it('trims trailing slashes', () => {
    expect(trimBaseUrl('http://x/v1///')).toBe('http://x/v1');
  });

  it('adds a bearer header only with a key', () => {
    expect(withAuth('', { a: '1' })).toEqual({ a: '1' });
    expect(withAuth('k')).toEqual({ Authorization: 'Bearer k' });
  });

  it('builds messages with the system prompt and image parts, dropping the placeholder', () => {
    expect(buildMessages(conv, '  be brief  ')).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image_url', image_url: { url: 'data:a' } },
          { type: 'image_url', image_url: { url: 'data:b' } },
        ],
      },
    ]);
  });

  it('builds messages without a system prompt', () => {
    expect(buildMessages(conv, undefined)[0]).toEqual({ role: 'user', content: 'hi' });
    expect(buildMessages(conv, '   ')[0].role).toBe('user');
  });

  it('builds the streaming chat request', () => {
    const signal = new AbortController().signal;
    const [url, init] = chatRequest({
      settings: { baseUrl: 'http://x/v1/', apiKey: 'k', model: 'm' },
      conv,
      systemPrompt: '',
      temperature: 0.2,
      signal,
    });
    expect(url).toBe('http://x/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.signal).toBe(signal);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer k' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      model: 'm',
      temperature: 0.2,
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(body.messages).toHaveLength(3);
  });

  it('defaults the temperature', () => {
    const [, init] = chatRequest({ settings: { baseUrl: 'u', model: 'm' }, conv });
    expect(JSON.parse(init.body).temperature).toBe(0.7);
    expect(JSON.parse(init.body)).not.toHaveProperty('reasoning_effort');
    const [, high] = chatRequest({
      settings: { baseUrl: 'u', model: 'm', reasoningEffort: 'high' },
      conv,
    });
    expect(JSON.parse(high.body).reasoning_effort).toBe('high');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('builds the models request', () => {
    expect(modelsRequest({ baseUrl: 'http://x/v1/', apiKey: '' })).toEqual([
      'http://x/v1/models',
      { headers: {} },
    ]);
  });
});

describe('response parsing', () => {
  it('parses OpenAI and Ollama model lists', () => {
    expect(parseModelList({ data: [{ id: 'b' }, { id: 'a' }, {}] })).toEqual(['a', 'b']);
    expect(parseModelList({ models: [{ name: 'z' }, { name: 'y' }] })).toEqual(['y', 'z']);
    expect(parseModelList({})).toEqual([]);
  });

  it('formats HTTP errors, falling back to the status text and truncating', () => {
    expect(httpErrorMessage(500, 'Server Error', '')).toBe('HTTP 500 — Server Error');
    expect(httpErrorMessage(400, 'Bad', 'x'.repeat(300))).toBe(`HTTP 400 — ${'x'.repeat(280)}`);
  });

  it('extracts deltas and completion text', () => {
    expect(chunkDelta({ choices: [{ delta: { content: 'a' } }] })).toBe('a');
    expect(chunkDelta({})).toBeUndefined();
    expect(chunkDelta({ choices: [] })).toBeUndefined();
    expect(chunkDelta({ choices: [{}] })).toBeUndefined();
    expect(completionText({ choices: [{ message: { content: 'full' } }] })).toBe('full');
    expect(completionText({})).toBe('');
    expect(completionText({ choices: [{}] })).toBe('');
  });
});

describe('takeSseEvents', () => {
  it('parses data lines and keeps the unfinished remainder', () => {
    const { events, rest } = takeSseEvents(
      ': keep-alive\n\nevent: x\ndata: {"a":1}\ndata:[DONE]\ndata: not json\ndata: {"b"',
    );
    expect(events).toEqual([{ a: 1 }]);
    expect(rest).toBe('data: {"b"');
  });
});

describe('readSseStream', () => {
  const bodyOf = (chunks) => {
    const enc = new TextEncoder();
    let i = 0;
    return {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true },
      }),
    };
  };

  it('delivers events split across reads', async () => {
    const onEvent = vi.fn();
    await readSseStream(bodyOf(['data: {"a"', ':1}\n\ndata: {"b":2}\n', 'data: [DONE]\n']), onEvent);
    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('delivers a final event that has no trailing newline', async () => {
    const onEvent = vi.fn();
    await readSseStream(bodyOf(['data: {"a":1}\n', 'data: {"last":true}']), onEvent);
    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([{ a: 1 }, { last: true }]);
  });

  it('ignores an unfinished final line that is not a complete event', async () => {
    const onEvent = vi.fn();
    await readSseStream(bodyOf(['data: {"a":1}\n', 'data: {"cut']), onEvent);
    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([{ a: 1 }]);
  });
});

describe('project helpers', () => {
  const settings = (provider) => ({ provider, baseUrl: 'http://r/v1', model: 'auto' });
  const conv = { messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: '' }] };

  it('sends metadata.project only to the cluster router, and only with a project', () => {
    const body = (provider, c) => JSON.parse(chatRequest({ settings: settings(provider), conv: c })[1].body);
    const withProject = { ...conv, project: { repo: 'spock', branch: 'main' } };
    expect(body('ollama', withProject).metadata).toEqual({ project: 'spock' });
    expect(body('custom', withProject).metadata).toEqual({ project: 'spock' });
    expect(body('openai', withProject).metadata).toBeUndefined();
    expect(body('ollama', conv).metadata).toBeUndefined();
  });

  it('sends metadata.request_id only to the cluster router', () => {
    const body = (provider, c, requestId) =>
      JSON.parse(chatRequest({ settings: settings(provider), conv: c, requestId })[1].body);
    const withProject = { ...conv, project: { repo: 'spock', branch: 'main' } };
    expect(body('ollama', conv, 'r1').metadata).toEqual({ request_id: 'r1' });
    expect(body('ollama', withProject, 'r1').metadata).toEqual({ project: 'spock', request_id: 'r1' });
    expect(body('openai', conv, 'r1').metadata).toBeUndefined();
  });

  it('builds the feedback request, with a note only when there is one', () => {
    const [url, init] = feedbackRequest({ baseUrl: 'http://r/v1/', apiKey: 'k' }, 'r1', 'up');
    expect(url).toBe('http://r/v1/feedback');
    expect(init.headers.Authorization).toBe('Bearer k');
    expect(JSON.parse(init.body)).toEqual({ request_id: 'r1', rating: 'up' });
    expect(JSON.parse(feedbackRequest({ baseUrl: 'x' }, 'r1', 'down', 'n')[1].body).note).toBe('n');
  });

  it('makes request ids, with or without crypto.randomUUID', () => {
    expect(newRequestId()).toMatch(/^[0-9a-f-]{36}$/);
    vi.stubGlobal('crypto', {});
    expect(newRequestId()).toMatch(/^r-/);
    vi.unstubAllGlobals();
  });

  it('keeps the request id and feedback when saving', () => {
    expect(
      toPersistableMessages([
        { role: 'assistant', content: 'a', requestId: 'r', feedback: 'down', feedbackNote: 'n' },
      ])[0],
    ).toMatchObject({ requestId: 'r', feedback: 'down', feedbackNote: 'n' });
  });

  it('builds refs and repo URLs', () => {
    const project = { repo: 'Ai-router', branch: 'feature/x' };
    expect(projectRef(project)).toBe('Ai-router:feature/x');
    expect(projectRef(project, 'src/A.java')).toBe('Ai-router:feature/x:src/A.java');
    expect(repoFilesPath(project)).toBe('/api/repo/files?ref=Ai-router%3Afeature%2Fx');
    expect(repoFilePath(project, 'a b.txt')).toBe('/api/repo/file?ref=Ai-router%3Afeature%2Fx%3Aa%20b.txt');
  });

  it('saves a conversation with its project when it has one', () => {
    const c = { title: 'T', messages: [{ role: 'user', content: 'x' }] };
    expect(conversationBody(c)).toEqual({
      title: 'T',
      messages: [{ role: 'user', content: 'x', images: [], files: [] }],
    });
    expect(conversationBody({ ...c, project: { repo: 'r', branch: 'b' } }).project).toEqual({
      repo: 'r',
      branch: 'b',
    });
    expect(fromRemoteConversations([{ id: 'a', project: { repo: 'r', branch: 'b' } }])[0].project)
      .toEqual({ repo: 'r', branch: 'b' });
    expect('project' in fromRemoteConversations([{ id: 'a' }])[0]).toBe(false);
  });

  it('turns repo errors into Errors with the server message or the status', async () => {
    const res = (ok, status, body) => ({ ok, status, statusText: 'Bad Gateway', json: async () => body });
    await expect(repoJson(res(true, 200, { files: [] }))).resolves.toEqual({ files: [] });
    await expect(repoJson(res(false, 400, { error: 'No file x' }))).rejects.toThrow('No file x');
    await expect(repoJson(res(false, 502, {}))).rejects.toThrow('502 Bad Gateway');
    await expect(
      repoJson({ ok: false, status: 500, statusText: 'Oops', json: async () => { throw new Error(); } }),
    ).rejects.toThrow('500 Oops');
  });
});

describe('streamError', () => {
  it('reads an error object, a bare string, or nothing', () => {
    expect(streamError({ error: { message: 'no key' } })).toBe('no key');
    expect(streamError({ error: 'plain' })).toBe('plain');
    expect(streamError({ error: { code: 7 } })).toBe('{"code":7}');
    expect(streamError({ choices: [] })).toBeNull();
    expect(streamError(null)).toBeNull();
  });
});

describe('conversationModel', () => {
  it('prefers the chosen model, then the last reply that recorded one', () => {
    const msgs = [
      { role: 'assistant', content: 'a', model: 'auto', provider: 'ollama' },
      { role: 'assistant', content: 'b' },
    ];
    expect(conversationModel({ messages: msgs })).toEqual({ model: 'auto', provider: 'ollama' });
    expect(conversationModel({ messages: msgs, modelChoice: { model: 'coder', provider: 'ollama' } }))
      .toEqual({ model: 'coder', provider: 'ollama' });
    expect(conversationModel({ messages: [{ role: 'user', content: 'q' }] })).toBeNull();
    expect(conversationModel(null)).toBeNull();
    expect(conversationBody({ title: 't', messages: [], modelChoice: { model: 'x' } }).modelChoice)
      .toEqual({ model: 'x' });
    expect(fromRemoteConversations([{ id: 'a', modelChoice: { model: 'x' } }])[0].modelChoice)
      .toEqual({ model: 'x' });
  });
});

describe('modelChange', () => {
  it('compares a reply with the previous reply that recorded a model', () => {
    const msgs = [
      { role: 'assistant', content: 'x', model: 'auto', provider: 'custom-x' },
      { role: 'user', content: 'u' },
      { role: 'assistant', content: 'y', model: 'auto', provider: 'custom-x' },
      { role: 'assistant', content: 'z', model: 'auto', provider: 'mystery' },
      { role: 'assistant', content: 'w', model: 'm2' },
    ];
    expect(modelChange(msgs, 0)).toBeNull(); // nothing before it
    expect(modelChange(msgs, 1)).toBeNull(); // not a reply
    expect(modelChange(msgs, 2)).toBeNull(); // same model and provider
    expect(modelChange(msgs, 3)).toEqual({ from: 'auto (custom-x)', to: 'auto (mystery)' });
    expect(modelChange(msgs, 4)).toEqual({ from: 'auto (mystery)', to: 'm2' });
    expect(modelChange([{ role: 'assistant', content: 'old' }], 0)).toBeNull();
    expect(modelChange([], 0)).toBeNull();
  });
});

describe('conversation API helpers', () => {
  it('drops client-only state from messages', () => {
    expect(
      toPersistableMessages([
        { role: 'user', content: 'a', images: ['i'], pending: true },
        { role: 'assistant', content: 'b', duration: 2 },
      ]),
    ).toEqual([
      { role: 'user', content: 'a', images: ['i'], files: [] },
      { role: 'assistant', content: 'b', images: [], files: [] },
    ]);
  });

  it('maps the remote list and rejects a non-list', () => {
    expect(
      fromRemoteConversations([
        { id: 'c1', title: 'T', messages: [{ role: 'user' }], updatedAt: 5 },
        { id: 'c2', title: 'U' },
      ]),
    ).toEqual([
      { id: 'c1', title: 'T', messages: [{ role: 'user' }], updatedAt: 5 },
      { id: 'c2', title: 'U', messages: [], updatedAt: 0 },
    ]);
    expect(fromRemoteConversations({})).toBeNull();
  });

  it('merges local and server lists, keeping the newer copy, newest first', () => {
    const local = [
      { id: 'l', updatedAt: 9 },
      { id: 'tie', title: 'local', updatedAt: 3 },
      { id: 'untimed', title: 'local' },
      { id: 'newer-local', title: 'local', updatedAt: 8 },
      { id: 'legacy' },
    ];
    const remote = [
      { id: 'tie', title: 'server', updatedAt: 3 },
      { id: 'untimed', title: 'server', updatedAt: 1 },
      { id: 'newer-local', title: 'server', updatedAt: 2 },
      { id: 'r', updatedAt: 0 },
    ];
    expect(mergeConversations(local, remote)).toEqual([
      { id: 'l', updatedAt: 9 },
      { id: 'newer-local', title: 'local', updatedAt: 8 },
      { id: 'tie', title: 'server', updatedAt: 3 },
      { id: 'untimed', title: 'server', updatedAt: 1 },
      // Equal timestamps keep their order: local entries first, then server-only ones.
      { id: 'legacy' },
      { id: 'r', updatedAt: 0 },
    ]);
  });

  it('encodes the conversation id in the path', () => {
    expect(conversationPath('a b/c')).toBe('/api/conversations/a%20b%2Fc');
  });
});

describe('titles and search', () => {
  const conv = (messages, title = 'Hi') => ({ id: 'c1', title, messages });
  const user = { role: 'user', content: 'How do I bake bread?' };

  it('titleSource: the first exchange, only after a successful first reply', () => {
    expect(titleSource(conv([user, { role: 'assistant', content: 'Knead it.' }]))).toBe(
      'User: How do I bake bread?\n\nAssistant: Knead it.',
    );
    expect(
      titleSource(conv([{ role: 'user', content: '' }, { role: 'assistant', content: 'A.' }], 'pic.png')),
    ).toBe('User: pic.png\n\nAssistant: A.');
    expect(titleSource(conv([{ role: 'user' }, { role: 'assistant', content: 'A.' }], ''))).toBe(
      'User: \n\nAssistant: A.',
    );
    expect(
      titleSource(conv([user, { role: 'assistant', content: 'x'.repeat(5000) }])),
    ).toHaveLength(TITLE_SOURCE_CHARS);
    expect(titleSource(undefined)).toBeNull();
    expect(titleSource(conv([user]))).toBeNull();
    expect(titleSource(conv([user, { role: 'assistant', content: '' }]))).toBeNull();
    expect(titleSource(conv([user, { role: 'user', content: 'again' }]))).toBeNull();
    expect(
      titleSource(conv([user, { role: 'assistant', content: `\n\n**${FAILED_REPLY_MARK}** 500` }])),
    ).toBeNull();
  });

  it('titleFrom: a trimmed title or null', () => {
    expect(titleFrom({ title: '  Baking Bread ' })).toBe('Baking Bread');
    expect(titleFrom({ title: 'y'.repeat(100) })).toHaveLength(80);
    expect(titleFrom({ title: '  ' })).toBeNull();
    expect(titleFrom({ title: 3 })).toBeNull();
    expect(titleFrom(null)).toBeNull();
  });

  it('matchesSearch: every word in the title or summary, any case', () => {
    const c = { title: 'Sourdough', summary: 'Starter feeding and Hydration' };
    expect(matchesSearch(c, '')).toBe(true);
    expect(matchesSearch(c, undefined)).toBe(true);
    expect(matchesSearch(c, 'sourdough  HYDRATION')).toBe(true);
    expect(matchesSearch(c, 'starter rye')).toBe(false);
    expect(matchesSearch({}, 'x')).toBe(false);
  });

  it('fromRemoteConversations keeps the server\'s summary', () => {
    expect(
      fromRemoteConversations([{ id: 'a', title: 't', updatedAt: 1, summary: 'About t' }])[0],
    ).toEqual({ id: 'a', title: 't', messages: [], updatedAt: 1, summary: 'About t' });
  });
});
