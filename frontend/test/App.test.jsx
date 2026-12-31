// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import hljs from 'highlight.js';
import App from '../src/App.jsx';
import { PRESETS } from '../src/providers.js';
import {
  callsTo,
  controlledSse,
  delta,
  flush,
  hangUntilAborted,
  installFetch,
  jsonRes,
  sseRes,
} from './helpers.js';

const CHAT_URL = 'http://router/v1/chat/completions';
const MODELS_URL = 'http://router/v1/models';
const ORIGINAL_PRESETS = structuredClone(PRESETS);
const ORIGINAL_PRESET_URLS = Object.fromEntries(
  Object.entries(PRESETS).map(([k, p]) => [k, p.baseUrl]),
);

const composer = () => screen.getByPlaceholderText(/Ask Spock…|Configure a provider/);

async function renderApp(props = {}) {
  const utils = render(<App {...props} />);
  await flush();
  return utils;
}

function type(text) {
  fireEvent.change(composer(), { target: { value: text } });
}

async function sendText(text) {
  type(text);
  fireEvent.keyDown(composer(), { key: 'Enter' });
  await flush();
}

const saveConversations = (conversations) =>
  localStorage.setItem('spock.conversations', JSON.stringify(conversations));

const storedConversations = () => JSON.parse(localStorage.getItem('spock.conversations'));

const conv = (id, title, messages = []) => ({ id, title, messages });

const exchange = (q, a, extra = {}) => [
  { role: 'user', content: q, images: [] },
  { role: 'assistant', content: a, ...extra },
];

beforeEach(() => {
  window.innerWidth = 1024;
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.entries(ORIGINAL_PRESET_URLS).forEach(([k, url]) => {
    PRESETS[k].baseUrl = url;
  });
});

describe('startup', () => {
  it('starts on the cluster router from /api/config when nothing is saved', async () => {
    installFetch();
    await renderApp();

    // The shared presets module is not modified; the cluster URL lives in component state.
    expect(PRESETS).toEqual(ORIGINAL_PRESETS);
    expect(screen.getByText('Cluster · auto')).toBeInTheDocument();
    expect(composer()).toHaveAttribute('placeholder', 'Ask Spock…');
    expect(screen.getByText('Good to see you.')).toBeInTheDocument();
    expect(screen.getByText('No conversations yet.')).toBeInTheDocument();
  });

  it('keeps saved settings over the cluster default', async () => {
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider: 'groq', baseUrl: 'https://g/v1', model: 'llama', apiKey: '' }),
    );
    installFetch();
    await renderApp();

    expect(screen.getByText('Groq · llama')).toBeInTheDocument();
    expect(composer()).toHaveAttribute('placeholder', 'Configure a provider in Settings to begin…');
    expect(PRESETS).toEqual(ORIGINAL_PRESETS);
  });

  it('ignores saved settings without a base URL and malformed storage', async () => {
    localStorage.setItem('spock.settings', JSON.stringify({ model: 'x' }));
    localStorage.setItem('spock.promptHistory', '{bad');
    installFetch();
    await renderApp();

    expect(screen.getByText('Cluster · auto')).toBeInTheDocument();
  });

  it('keeps the built-in presets when config is unavailable', async () => {
    installFetch({ '/api/config': jsonRes(null, { ok: false, status: 404 }) });
    await renderApp();
    expect(screen.getByText('OpenAI · gpt-4o-mini')).toBeInTheDocument();
    expect(PRESETS.ollama.baseUrl).toBe(ORIGINAL_PRESET_URLS.ollama);
  });

  it('keeps the built-in presets when config has no chat URL or the fetch fails', async () => {
    installFetch({ '/api/config': jsonRes({}) });
    await renderApp();
    expect(screen.getByText('OpenAI · gpt-4o-mini')).toBeInTheDocument();
  });

  it('survives an unreachable Spock service', async () => {
    installFetch({
      '/api/config': () => Promise.reject(new Error('down')),
      '/api/conversations': () => Promise.reject(new Error('down')),
    });
    saveConversations([conv('c1', 'Cached', exchange('q', 'a'))]);
    await renderApp();
    expect(screen.getByText('OpenAI · gpt-4o-mini')).toBeInTheDocument();
    expect(screen.getByText('Cached')).toBeInTheDocument();
  });

  it('merges the server list with cached conversations, keeping the newer copy', async () => {
    saveConversations([
      { ...conv('local', 'Local only'), updatedAt: 50 },
      { ...conv('both-local-newer', 'Local edit'), updatedAt: 40 },
      { ...conv('both-server-newer', 'Stale local'), updatedAt: 10 },
      conv('both-untimed', 'Untimed local'),
    ]);
    installFetch({
      '/api/conversations': jsonRes([
        { id: 'both-local-newer', title: 'Server old', updatedAt: 30 },
        { id: 'both-server-newer', title: 'Server edit', messages: exchange('q', 'a'), updatedAt: 20 },
        { id: 'both-untimed', title: 'Server copy', updatedAt: 5 },
        { id: 'server-only', title: '' },
      ]),
    });
    await renderApp();

    const titles = [...document.querySelectorAll('aside .sp-conv span')].map((e) => e.textContent);
    expect(titles).toEqual(['Local only', 'Local edit', 'Server edit', 'Server copy', 'New chat']);
    expect(storedConversations().map((c) => [c.id, c.updatedAt])).toEqual([
      ['local', 50],
      ['both-local-newer', 40],
      ['both-server-newer', 20],
      ['both-untimed', 5],
      ['server-only', 0],
    ]);
    expect(storedConversations()[2].messages).toEqual(exchange('q', 'a'));
  });

  it('uploads local-only conversations with messages after merging, best-effort', async () => {
    saveConversations([
      { ...conv('local-a', 'Local A', exchange('qa', 'aa')), updatedAt: 9 },
      { ...conv('local-b', 'Local B', exchange('qb', 'ab')), updatedAt: 8 },
      { ...conv('local-empty', 'Empty'), updatedAt: 7 },
      { ...conv('shared', 'Shared', exchange('q', 'a')), updatedAt: 1 },
    ]);
    const fetchMock = installFetch({
      '/api/conversations': jsonRes([{ id: 'shared', title: 'Shared', updatedAt: 2 }]),
      'PUT /api/conversations/local-b': () => Promise.reject(new Error('down')),
    });
    await renderApp();

    const puts = fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT').map(([u]) => u);
    expect(puts.sort()).toEqual(['/api/conversations/local-a', '/api/conversations/local-b']);
    const [[, init]] = callsTo(fetchMock, 'PUT', '/api/conversations/local-a');
    expect(JSON.parse(init.body)).toEqual({
      title: 'Local A',
      messages: [
        { role: 'user', content: 'qa', images: [], files: [] },
        { role: 'assistant', content: 'aa', images: [], files: [] },
      ],
    });
    // The failed upload stays local.
    expect(storedConversations().map((c) => c.id)).toContain('local-b');
  });

  it('does not upload the conversation a reply is still streaming into', async () => {
    let resolveList;
    const fetchMock = installFetch({
      '/api/conversations': () => new Promise((r) => (resolveList = r)),
      [`POST ${CHAT_URL}`]: hangUntilAborted,
    });
    await renderApp();
    await sendText('in progress');

    resolveList(jsonRes([]));
    await flush();
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(false);

    fireEvent.click(screen.getByTitle('Stop (Esc or Ctrl+C)'));
    await flush();
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')).toHaveLength(1);
  });

  it('keeps a conversation started while the server list was loading', async () => {
    let resolveList;
    installFetch({
      '/api/conversations': () => new Promise((r) => (resolveList = r)),
      [`POST ${CHAT_URL}`]: sseRes([delta('fresh reply')]),
    });
    await renderApp();
    await sendText('started early');

    resolveList(jsonRes([{ id: 'old', title: 'From server', updatedAt: 1 }]));
    await flush();

    const titles = [...document.querySelectorAll('aside .sp-conv span')].map((e) => e.textContent);
    expect(titles).toEqual(['started early', 'From server']);
    expect(screen.getByText('fresh reply')).toBeInTheDocument();
  });

  it('keeps the cache when the server list fails or is not a list', async () => {
    saveConversations([conv('local', 'Local only')]);
    installFetch({ '/api/conversations': jsonRes(null, { ok: false, status: 500 }) });
    const { unmount } = await renderApp();
    expect(screen.getByText('Local only')).toBeInTheDocument();
    unmount();

    installFetch({ '/api/conversations': jsonRes({ not: 'a list' }) });
    await renderApp();
    expect(screen.getByText('Local only')).toBeInTheDocument();
  });

  it('ignores an empty cached conversation list', async () => {
    saveConversations([]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    expect(screen.getByText('No conversations yet.')).toBeInTheDocument();
  });
});

describe('sidebar', () => {
  it('collapses and expands on desktop, remembering the choice', async () => {
    installFetch();
    await renderApp();

    fireEvent.click(screen.getByTitle('Hide sidebar'));
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
    expect(localStorage.getItem('spock.sidebarCollapsed')).toBe('true');

    fireEvent.click(screen.getByTitle('Show sidebar'));
    expect(screen.getByText('Conversations')).toBeInTheDocument();
    expect(localStorage.getItem('spock.sidebarCollapsed')).toBe('false');
  });

  it('starts collapsed when saved that way', async () => {
    localStorage.setItem('spock.sidebarCollapsed', 'true');
    installFetch();
    await renderApp();
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
  });

  it('opens as an overlay on phones and closes from the scrim or on selection', async () => {
    window.innerWidth = 500;
    saveConversations([conv('c1', 'First', exchange('q', 'answer one'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const { container } = await renderApp();

    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Show sidebar'));
    expect(screen.getByText('Conversations')).toBeInTheDocument();

    // The scrim is the fixed overlay right before the sidebar.
    fireEvent.click(container.querySelector('aside').previousSibling);
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Show sidebar'));
    fireEvent.click(screen.getByText('First'));
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
    expect(screen.getByText('answer one')).toBeInTheDocument();
    // Selecting doesn't focus the composer on a phone.
    expect(composer()).not.toHaveFocus();

    fireEvent.click(screen.getByTitle('Show sidebar'));
    fireEvent.click(screen.getByTitle('Hide sidebar'));
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();
  });

  it('follows window resizes across the breakpoint', async () => {
    installFetch();
    await renderApp();
    expect(screen.getByText('Conversations')).toBeInTheDocument();

    window.innerWidth = 500;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.queryByText('Conversations')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    window.innerWidth = 1200;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByText('Conversations')).toBeInTheDocument();
  });

  it('selects a conversation, focuses the composer, and starts a new chat', async () => {
    saveConversations([
      conv('c1', 'First', exchange('q1', 'answer one')),
      conv('c2', 'Second', exchange('q2', 'answer two')),
    ]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();

    fireEvent.click(screen.getByText('Second'));
    expect(screen.getByText('answer two')).toBeInTheDocument();
    expect(composer()).toHaveFocus();

    fireEvent.click(screen.getByText('New chat'));
    expect(screen.getByText('Good to see you.')).toBeInTheDocument();
  });

  describe('rename', () => {
    beforeEach(() => {
      saveConversations([conv('c1', 'First', exchange('q', 'a')), conv('c2', undefined)]);
    });

    it('renames with Enter, saving locally and on the server', async () => {
      const fetchMock = installFetch({
        '/api/conversations': () => Promise.reject(new Error('down')),
        'PATCH /api/conversations/c1': () => Promise.reject(new Error('down')),
      });
      await renderApp();

      fireEvent.click(screen.getAllByTitle('Rename')[0]);
      const input = screen.getByDisplayValue('First');
      fireEvent.click(input); // clicks inside the field don't select the conversation
      fireEvent.change(input, { target: { value: '  Renamed  ' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await flush();

      expect(screen.getByText('Renamed')).toBeInTheDocument();
      expect(storedConversations()[0].title).toBe('Renamed');
      const [[, init]] = callsTo(fetchMock, 'PATCH', '/api/conversations/c1');
      expect(JSON.parse(init.body)).toEqual({ title: 'Renamed' });
    });

    it('starts on double-click and commits on blur', async () => {
      installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
      await renderApp();

      fireEvent.doubleClick(screen.getByText('First'));
      const input = screen.getByDisplayValue('First');
      fireEvent.change(input, { target: { value: 'Blurred' } });
      fireEvent.blur(input);
      expect(screen.getByText('Blurred')).toBeInTheDocument();
    });

    it('cancels on Escape, blank or unchanged titles', async () => {
      const fetchMock = installFetch({
        '/api/conversations': () => Promise.reject(new Error('down')),
      });
      await renderApp();

      fireEvent.click(screen.getAllByTitle('Rename')[0]);
      let input = screen.getByDisplayValue('First');
      fireEvent.keyDown(input, { key: 'a' });
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.getByText('First')).toBeInTheDocument();

      fireEvent.click(screen.getAllByTitle('Rename')[0]);
      input = screen.getByDisplayValue('First');
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText('First')).toBeInTheDocument();

      fireEvent.click(screen.getAllByTitle('Rename')[0]);
      fireEvent.keyDown(screen.getByDisplayValue('First'), { key: 'Enter' });
      expect(screen.getByText('First')).toBeInTheDocument();

      // An untitled conversation starts with an empty field.
      fireEvent.click(screen.getAllByTitle('Rename')[1]);
      expect(document.querySelector('aside input')).toHaveValue('');

      expect(callsTo(fetchMock, 'PATCH', '/api/conversations/c1')).toHaveLength(0);
    });
  });

  describe('delete', () => {
    beforeEach(() => {
      saveConversations([conv('c1', 'First', exchange('q', 'one')), conv('c2', '')]);
    });

    it('asks first and can be cancelled from the button or the scrim', async () => {
      installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
      await renderApp();

      fireEvent.click(screen.getAllByTitle('Delete')[0]);
      expect(screen.getByText('Delete conversation?')).toBeInTheDocument();
      expect(screen.getByText(/“First” will be permanently deleted/)).toBeInTheDocument();
      fireEvent.click(screen.getByText('Delete conversation?')); // inside the dialog: stays open
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText('Delete conversation?')).not.toBeInTheDocument();

      fireEvent.click(screen.getAllByTitle('Delete')[1]);
      expect(screen.getByText(/“New chat” will be permanently deleted/)).toBeInTheDocument();
      const dialog = screen.getByText('Delete conversation?').closest('div').parentElement;
      fireEvent.click(dialog.parentElement);
      expect(screen.queryByText('Delete conversation?')).not.toBeInTheDocument();
      expect(screen.getByText('First')).toBeInTheDocument();
    });

    it('deletes the open conversation and returns to the empty state', async () => {
      const fetchMock = installFetch({
        '/api/conversations': () => Promise.reject(new Error('down')),
        'DELETE /api/conversations/c1': () => Promise.reject(new Error('down')),
      });
      await renderApp();

      fireEvent.click(screen.getByText('First'));
      expect(screen.getByText('one')).toBeInTheDocument();
      fireEvent.click(screen.getAllByTitle('Delete')[0]);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await flush();

      expect(screen.queryByText('First')).not.toBeInTheDocument();
      expect(screen.getByText('Good to see you.')).toBeInTheDocument();
      expect(storedConversations().map((c) => c.id)).toEqual(['c2']);
      expect(callsTo(fetchMock, 'DELETE', '/api/conversations/c1')).toHaveLength(1);
    });

    it('deletes another conversation without leaving the open one', async () => {
      installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
      await renderApp();

      fireEvent.click(screen.getByText('First'));
      fireEvent.click(screen.getAllByTitle('Delete')[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(screen.getByText('one')).toBeInTheDocument();
    });
  });
});

describe('sending and streaming', () => {
  it('streams a reply into a new conversation and saves it', async () => {
    const fetchMock = installFetch({
      [`POST ${CHAT_URL}`]: sseRes([
        ': ping\n',
        delta('Hello'),
        delta(' **there**'),
        'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n',
        'data: [DONE]\n',
      ]),
    });
    await renderApp({ systemPrompt: 'Be logical.' });

    await sendText('  Hi Spock  ');

    expect(screen.getAllByText('Hi Spock')).toHaveLength(2); // bubble and sidebar
    expect(screen.getByText('there').tagName).toBe('STRONG');
    expect(screen.getByText('5 in · 2 out · 7 tok')).toBeInTheDocument();
    // The conversation is titled from the prompt and listed in the sidebar.
    expect(within(document.querySelector('aside')).getByText('Hi Spock')).toBeInTheDocument();

    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    const body = JSON.parse(init.body);
    expect(body.model).toBe('auto');
    expect(body.temperature).toBe(0.7);
    expect(body.messages).toEqual([
      { role: 'system', content: 'Be logical.' },
      { role: 'user', content: 'Hi Spock' },
    ]);
    expect(init.headers.Authorization).toBeUndefined();

    const [saved] = storedConversations();
    expect(saved.title).toBe('Hi Spock');
    expect(saved.messages[1]).toMatchObject({ content: 'Hello **there**', pending: false });
    expect(typeof saved.messages[1].duration).toBe('number');

    const puts = fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(JSON.parse(puts[0][1].body)).toEqual({
      title: 'Hi Spock',
      messages: [
        { role: 'user', content: 'Hi Spock', images: [], files: [] },
        {
          role: 'assistant',
          content: 'Hello **there**',
          images: [],
          files: [],
          model: 'auto',
          provider: 'ollama',
          // The router's request id, for feedback on the answer (spock#12).
          requestId: expect.any(String),
        },
      ],
      modelChoice: { model: 'auto', provider: 'ollama' },
    });
    expect(JSON.parse(localStorage.getItem('spock.promptHistory'))).toEqual(['Hi Spock']);
  });

  it('shows the live timer and stops on request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      installFetch({ [`POST ${CHAT_URL}`]: hangUntilAborted });
      await renderApp();
      await sendText('Think hard');

      expect(screen.getByText('Reasoning…')).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      expect(document.querySelector('.sp-pulse').textContent).toMatch(/^\d\.\ds$/);

      fireEvent.click(screen.getByTitle('Stop (Esc or Ctrl+C)'));
      await flush();
      expect(screen.getByTitle('Send')).toBeInTheDocument();
      expect(screen.queryByText('Reasoning…')).not.toBeInTheDocument();
      // An empty aborted reply has no duration and no actions.
      expect(storedConversations()[0].messages[1]).toMatchObject({ content: '', duration: null });
      expect(screen.queryByText('↻ Regenerate')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Escape or Ctrl+C stops a streaming reply; not while a dialog is open or text is selected', async () => {
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: hangUntilAborted });
    await renderApp();
    const aborted = () => callsTo(fetchMock, 'POST', CHAT_URL).at(-1)[1].signal.aborted;

    // Keys do nothing when nothing is streaming.
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });

    await sendText('one');
    fireEvent.keyDown(window, { key: 'x' });
    fireEvent.keyDown(window, { key: 'c', metaKey: true, ctrlKey: true }); // not plain Ctrl+C
    expect(aborted()).toBe(false);
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    expect(aborted()).toBe(true);
    expect(screen.getByTitle('Send')).toBeInTheDocument();

    await sendText('two');
    // Escape with a dialog or menu open leaves the reply running.
    fireEvent.click(document.querySelector('.sp-model-btn'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(aborted()).toBe(false);
    fireEvent.click(document.querySelector('.sp-model-btn'));
    // Ctrl+C with text selected is a copy, not a stop.
    const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'picked' });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    expect(aborted()).toBe(false);
    selection.mockReturnValue({ toString: () => '' });
    fireEvent.keyDown(window, { key: 'C', ctrlKey: true });
    await flush();
    expect(aborted()).toBe(true);
    selection.mockRestore();
  });

  it('deleting the conversation mid-reply aborts its request and does not save it', async () => {
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: hangUntilAborted });
    await renderApp();
    await sendText('doomed');
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await flush();

    expect(init.signal.aborted).toBe(true);
    expect(screen.queryByTitle('Stop')).not.toBeInTheDocument();
    expect(screen.getByTitle('Send')).toBeInTheDocument();
    expect(storedConversations()).toEqual([]);
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(false);
  });

  it('deleting another conversation mid-reply leaves the request running', async () => {
    saveConversations([conv('other', 'Other')]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: hangUntilAborted,
    });
    await renderApp();
    await sendText('keep going');
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);

    fireEvent.click(screen.getAllByTitle('Delete')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await flush();

    expect(init.signal.aborted).toBe(false);
    expect(screen.getByTitle('Stop (Esc or Ctrl+C)')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Stop (Esc or Ctrl+C)'));
    await flush();
  });

  it('deleting a conversation when nothing is streaming needs no abort', async () => {
    saveConversations([conv('c1', 'Idle', exchange('q', 'a'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('Idle')).not.toBeInTheDocument();
  });

  it('keeps a final event that arrives without a trailing newline', async () => {
    installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('Almost'), 'data: {"choices":[{"delta":{"content":" done"}}]}']),
    });
    await renderApp();
    await sendText('hi');
    expect(screen.getByText('Almost done')).toBeInTheDocument();
  });

  it('keeps a reply in its own conversation when another chat is opened mid-reply', async () => {
    saveConversations([{ ...conv('other', 'Other', exchange('other q', 'other answer')) }]);
    const sse = controlledSse();
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sse.response,
    });
    await renderApp();
    await sendText('my question');

    sse.push(delta('part one'));
    await flush();
    fireEvent.click(screen.getByText('Other'));
    sse.push(delta(', part two'));
    sse.end();
    await flush();

    // The open chat is untouched…
    expect(screen.getByText('other answer')).toBeInTheDocument();
    expect(screen.queryByText(/part two/)).not.toBeInTheDocument();
    // …and the reply finished, and was saved, in its own conversation.
    const [mine, other] = storedConversations();
    expect(mine.title).toBe('my question');
    expect(mine.messages[1]).toMatchObject({ content: 'part one, part two', pending: false });
    expect(other.messages).toEqual(exchange('other q', 'other answer'));
    const puts = fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT').map(([u]) => u);
    expect(puts).toEqual([`/api/conversations/${mine.id}`]);

    fireEvent.click(screen.getByText('my question', { selector: 'aside span' }));
    expect(screen.getByText('part one, part two')).toBeInTheDocument();
  });

  it('ignores Enter while a reply is streaming', async () => {
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: hangUntilAborted });
    const { unmount } = await renderApp();
    await sendText('first');
    await sendText('second');
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(1);
    unmount(); // aborts the in-flight request
    await flush();
  });

  it('shows an HTTP error with the response body or status text', async () => {
    installFetch({
      [`POST ${CHAT_URL}`]: jsonRes('model not found', {
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    });
    await renderApp();
    await sendText('hi');
    expect(screen.getByText(/Request failed\./).tagName).toBe('STRONG');
    expect(screen.getByText(/HTTP 404 — model not found/)).toBeInTheDocument();
  });

  it('falls back to the status text when the error body cannot be read', async () => {
    installFetch({
      [`POST ${CHAT_URL}`]: {
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        text: () => Promise.reject(new Error('boom')),
      },
    });
    await renderApp();
    await sendText('hi');
    expect(screen.getByText(/HTTP 502 — Bad Gateway/)).toBeInTheDocument();
  });

  it('shows a network error', async () => {
    installFetch({ [`POST ${CHAT_URL}`]: () => Promise.reject(new Error('Failed to fetch')) });
    await renderApp();
    await sendText('hi');
    expect(screen.getByText(/Failed to fetch/)).toBeInTheDocument();
  });

  it('accepts a non-streamed completion', async () => {
    installFetch({
      [`POST ${CHAT_URL}`]: jsonRes({ choices: [{ message: { content: 'Whole answer' } }] }),
    });
    await renderApp();
    await sendText('hi');
    expect(screen.getByText('Whole answer')).toBeInTheDocument();
  });

  it('accepts a non-streamed completion without content', async () => {
    installFetch({ [`POST ${CHAT_URL}`]: jsonRes({}) });
    await renderApp();
    await sendText('hi');
    expect(screen.getByTitle('Send')).toBeInTheDocument();
    expect(screen.queryByText('↻ Regenerate')).not.toBeInTheDocument();
  });

  it('sends with the API key and temperature when configured', async () => {
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider: 'openai', baseUrl: 'https://api/v1/', apiKey: 'sk', model: 'g' }),
    );
    const fetchMock = installFetch({
      'POST https://api/v1/chat/completions': sseRes([delta('ok')]),
    });
    await renderApp({ temperature: 0.1 });
    await sendText('hi');
    const [[, init]] = callsTo(fetchMock, 'POST', 'https://api/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk');
    expect(JSON.parse(init.body).temperature).toBe(0.1);
  });

  it('continues an existing conversation, keeping its title and moving it to the top', async () => {
    saveConversations([conv('c1', 'Older'), conv('c2', 'Ongoing', exchange('q', 'a'))]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('more')]),
    });
    await renderApp();

    fireEvent.click(screen.getByText('Ongoing'));
    await sendText('follow-up');

    const titles = [...document.querySelectorAll('aside .sp-conv')].map((e) => e.textContent);
    expect(titles[0]).toMatch(/^Ongoing/);
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages).toHaveLength(3);
  });

  it('does nothing for an empty prompt', async () => {
    const fetchMock = installFetch();
    await renderApp();
    await sendText('   ');
    fireEvent.click(screen.getByTitle('Send'));
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(0);
  });

  it('uses a suggestion as the prompt', async () => {
    installFetch();
    await renderApp();
    fireEvent.click(screen.getByText('Write a haiku about pure logic'));
    expect(composer()).toHaveValue('Write a haiku about pure logic');
    expect(composer()).toHaveFocus();
  });

  it('asks for provider details first, then sends after saving', async () => {
    installFetch({
      '/api/config': jsonRes(null, { ok: false, status: 404 }),
      'POST https://api.openai.com/v1/chat/completions': sseRes([delta('resumed')]),
    });
    await renderApp();

    await sendText('needs a key');
    expect(screen.getByText(/Let's get you connected first/)).toBeInTheDocument();
    expect(screen.getByText('Provider not configured')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'sk-1' } });
    expect(screen.getByText('Ready to chat')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await flush();

    expect(screen.getByText('resumed')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('spock.settings')).apiKey).toBe('sk-1');
  });

  it('does not send after saving settings that are still incomplete', async () => {
    const fetchMock = installFetch({ '/api/config': jsonRes(null, { ok: false, status: 404 }) });
    await renderApp();
    await sendText('needs a key');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await flush();
    expect(screen.queryByText('Settings')).toBeInTheDocument(); // the sidebar button only
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(false);
  });
});

describe('composer keys', () => {
  it('Shift+Enter does not send', async () => {
    const fetchMock = installFetch();
    await renderApp();
    type('line');
    fireEvent.keyDown(composer(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(composer(), { key: 'a' });
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(0);
  });

  it('with enterToSend off, sends only on Cmd/Ctrl+Enter', async () => {
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta('a')]) });
    await renderApp({ enterToSend: false });
    type('one');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(0);
    fireEvent.keyDown(composer(), { key: 'Enter', metaKey: true });
    await flush();
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(1);

    type('two');
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    await flush();
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(2);
  });

  it('recalls earlier prompts with Up/Down and restores the draft', async () => {
    localStorage.setItem('spock.promptHistory', JSON.stringify(['old one', 42]));
    installFetch({ [`POST ${CHAT_URL}`]: () => sseRes([delta('ok')]) });
    await renderApp();
    await sendText('newer');
    await sendText('newer'); // an immediate repeat isn't recorded twice
    expect(JSON.parse(localStorage.getItem('spock.promptHistory'))).toEqual(['old one', 'newer']);

    fireEvent.click(screen.getByRole('button', { name: /New chat/ }));
    type('draft');
    const t = composer();
    fireEvent.keyDown(t, { key: 'ArrowUp' });
    expect(t).toHaveValue('newer');
    fireEvent.keyDown(t, { key: 'ArrowUp' });
    expect(t).toHaveValue('old one');
    fireEvent.keyDown(t, { key: 'ArrowUp' });
    expect(t).toHaveValue('old one');
    fireEvent.keyDown(t, { key: 'ArrowDown' });
    expect(t).toHaveValue('newer');
    fireEvent.keyDown(t, { key: 'ArrowDown' });
    expect(t).toHaveValue('draft');

    fireEvent.keyDown(t, { key: 'ArrowUp' });
    fireEvent.keyDown(t, { key: 'Escape' });
    expect(t).toHaveValue('draft');
    fireEvent.keyDown(t, { key: 'Escape' });
    expect(t).toHaveValue('draft');

    // Modifiers and IME composition leave the keys alone.
    fireEvent.keyDown(t, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(t, { key: 'ArrowUp', altKey: true });
    fireEvent.keyDown(t, { key: 'ArrowUp', metaKey: true });
    fireEvent.keyDown(t, { key: 'ArrowUp', ctrlKey: true });
    fireEvent.keyDown(t, { key: 'ArrowUp', isComposing: true });
    expect(t).toHaveValue('draft');
  });

  it('editing a recalled prompt ends browsing; switching chats restores the draft', async () => {
    localStorage.setItem('spock.promptHistory', JSON.stringify(['remembered']));
    saveConversations([conv('c1', 'Chat', exchange('q', 'a'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();

    type('my draft');
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    expect(composer()).toHaveValue('remembered');
    fireEvent.click(screen.getByText('Chat'));
    expect(composer()).toHaveValue('my draft');

    // In this chat ↑ starts with its own prompt.
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    expect(composer()).toHaveValue('q');
    type('q edited');
    fireEvent.keyDown(composer(), { key: 'ArrowDown' });
    expect(composer()).toHaveValue('q edited');
  });

  it('does nothing on Up with no history', async () => {
    installFetch();
    await renderApp();
    type('x');
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    expect(composer()).toHaveValue('x');
  });
});

describe('images', () => {
  class InstantReader {
    readAsDataURL(file) {
      this.result = `data:${file.type};base64,${file.name}`;
      this.onload();
    }
  }

  it('attaches, removes and sends images', async () => {
    vi.stubGlobal('FileReader', InstantReader);
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta('I see it')]) });
    const { container } = await renderApp();

    fireEvent.click(screen.getByTitle('Attach image or file'));
    const fileInput = container.querySelector('input[type=file]');
    const files = [
      new File(['a'], 'a.png', { type: 'image/png' }),
      new File(['b'], 'b.png', { type: 'image/png' }),
    ];
    fireEvent.change(fileInput, { target: { files } });
    expect(container.querySelectorAll('img[src^="data:image/png"]')).toHaveLength(2);

    // Remove the first draft image.
    fireEvent.click(container.querySelector('img[src$="a.png"]').nextSibling);
    expect(container.querySelectorAll('img[src^="data:image/png"]')).toHaveLength(1);

    // An image alone can be sent; the chat gets the default title.
    fireEvent.click(screen.getByTitle('Send'));
    await flush();

    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,b.png' } },
        ],
      },
    ]);
    expect(container.querySelector('.sp-fade img[src$="b.png"]')).toBeInTheDocument();
    // An image-only first message titles the chat "Image".
    expect(storedConversations()[0].title).toBe('Image');
    expect(within(document.querySelector('aside')).getByText('Image')).toBeInTheDocument();
  });
});

describe('file attachments', () => {
  /** Reads images as data URLs and anything else as the File's text, synchronously. */
  class TextReader {
    readAsDataURL(file) {
      this.result = `data:${file.type};base64,${file.name}`;
      this.onload();
    }
    readAsText(file) {
      this.result = file.text;
      this.onload();
    }
  }
  const textFile = (name, text, size = text.length) => {
    const f = new File([text], name, { type: '' });
    Object.defineProperty(f, 'text', { value: text });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('attaches text files as chips and sends them as fenced blocks labeled with the path', async () => {
    vi.stubGlobal('FileReader', TextReader);
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta('Looks fine')]) });
    const { container } = await renderApp();
    const fileInput = container.querySelector('input[type=file]');

    fireEvent.change(fileInput, {
      target: { files: [textFile('A.java', 'class A {}'), textFile('b.py', 'x = 1\n')] },
    });
    expect(screen.getByText('A.java')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove b.py'));
    expect(screen.queryByText('b.py')).not.toBeInTheDocument();
    // Re-attaching a file with the same name replaces it.
    fireEvent.change(fileInput, { target: { files: [textFile('A.java', 'class A { int x; }')] } });

    type('review this');
    fireEvent.click(screen.getByTitle('Send'));
    await flush();

    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages).toEqual([
      { role: 'user', content: 'review this\n\n```java A.java\nclass A { int x; }\n```\n\nIf you change any of these files, give the whole updated file once, in a fenced block whose info string is the language and path, opened and closed with the same fence as above.' },
    ]);
    expect(storedConversations()[0].messages[0].files).toEqual([
      { path: 'A.java', content: 'class A { int x; }' },
    ]);
    // The sent message shows the file as a chip; the composer is empty again.
    expect(container.querySelector('.sp-fade').textContent).toContain('A.java');
    expect(screen.queryByLabelText('Remove A.java')).not.toBeInTheDocument();
  });

  it('views an attached file read-only, from the composer and from a sent message', async () => {
    vi.stubGlobal('FileReader', TextReader);
    installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta('ok')]) });
    const { container } = await renderApp();
    fireEvent.change(container.querySelector('input[type=file]'), {
      target: { files: [textFile('A.java', 'class A {\n\n  int x;\n}\n'), textFile('notes.xyz', 'plain')] },
    });

    fireEvent.click(screen.getByLabelText('View A.java'));
    let viewer = screen.getByRole('dialog', { name: 'View A.java' });
    expect(viewer).toHaveTextContent('read-only');
    expect(viewer).toHaveTextContent('4 lines');
    expect(viewer.querySelectorAll('tr')).toHaveLength(4);
    expect(viewer.querySelector('.hljs-keyword')).not.toBeNull(); // highlighted as Java
    fireEvent.keyDown(viewer, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('View notes.xyz')); // unknown extension: plain text
    viewer = screen.getByRole('dialog', { name: 'View notes.xyz' });
    expect(viewer).toHaveTextContent('1 line');
    fireEvent.keyDown(viewer, { key: 'a' }); // other keys leave it open
    fireEvent.click(within(viewer).getByText('Close'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Send'));
    await flush();
    fireEvent.click(within(container.querySelector('.sp-fade')).getByLabelText('View A.java'));
    viewer = screen.getByRole('dialog', { name: 'View A.java' });
    fireEvent.click(viewer.parentElement); // the backdrop closes it
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a file alone can be sent and titles the chat', async () => {
    vi.stubGlobal('FileReader', TextReader);
    const fetchMock = installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta('ok')]) });
    const { container } = await renderApp();
    fireEvent.change(container.querySelector('input[type=file]'), {
      target: { files: [textFile('notes.md', '# Notes')] },
    });
    fireEvent.click(screen.getByTitle('Send'));
    await flush();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages[0].content).toBe('```markdown notes.md\n# Notes\n```\n\nIf you change any of these files, give the whole updated file once, in a fenced block whose info string is the language and path, opened and closed with the same fence as above.');
    expect(storedConversations()[0].title).toBe('notes.md');
  });

  it('refuses binary and oversized files with a notice, and warns past the context size', async () => {
    vi.stubGlobal('FileReader', TextReader);
    installFetch();
    const { container } = await renderApp();
    const fileInput = container.querySelector('input[type=file]');

    fireEvent.change(fileInput, { target: { files: [textFile('lib.jar', 'PK\u0000\u0001')] } });
    expect(screen.getByRole('status')).toHaveTextContent("lib.jar looks like a binary file");

    fireEvent.change(fileInput, { target: { files: [textFile('big.log', 'x', 300_000)] } });
    expect(screen.getByRole('status')).toHaveTextContent('big.log is too large to attach (300.0 KB');

    fireEvent.change(fileInput, {
      target: { files: [textFile('one.txt', 'a'.repeat(50_000)), textFile('two.txt', 'b'.repeat(40_000))] },
    });
    expect(screen.getByText(/Attached files total 90.0 KB/)).toBeInTheDocument();
  });

  it('shows a changed attached file with counts and a side-by-side diff', async () => {
    saveConversations([
      conv('c1', 'Chat', [
        {
          role: 'user',
          content: 'add a field',
          images: [],
          files: [{ path: 'src/A.java', content: 'class A {\n}\n' }],
        },
        {
          role: 'assistant',
          content: 'Here:\n```java src/A.java\nclass A {\n  int x;\n}\n```',
          images: [],
        },
      ]),
    ]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const { container } = await renderApp();
    fireEvent.click(screen.getByText('Chat'));

    expect(screen.getByText('Changed files')).toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.getByText('−0')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeNull();

    fireEvent.click(screen.getByText('Diff'));
    const added = container.querySelector('tr[data-kind="add"]');
    expect(added.textContent).toContain('int x;');
    expect(container.querySelectorAll('tr[data-kind="same"]')).toHaveLength(2);

    fireEvent.click(screen.getByText('Hide diff'));
    expect(container.querySelector('table')).toBeNull();
  });

  it('folds long unchanged stretches in the diff', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const after = [...lines.slice(0, 10), 'changed', ...lines.slice(11)];
    saveConversations([
      conv('c1', 'Long', [
        { role: 'user', content: 'x', images: [], files: [{ path: 'f.txt', content: lines.join('\n') }] },
        { role: 'assistant', content: '```text f.txt\n' + after.join('\n') + '\n```', images: [] },
      ]),
    ]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    fireEvent.click(screen.getByText('Long'));
    fireEvent.click(screen.getByText('Diff'));
    expect(screen.getByText('⋯ 7 unchanged lines')).toBeInTheDocument();
    expect(screen.getByText('⋯ 6 unchanged lines')).toBeInTheDocument();
  });

  it('editing a message keeps its files', async () => {
    saveConversations([
      conv('c1', 'Chat', [
        { role: 'user', content: 'check', images: [], files: [{ path: 'A.java', content: 'x' }] },
        { role: 'assistant', content: 'done', images: [] },
      ]),
    ]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('again')]),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByText('Save & submit'));
    await flush();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages[0].content).toBe('check\n\n```java A.java\nx\n```\n\nIf you change any of these files, give the whole updated file once, in a fenced block whose info string is the language and path, opened and closed with the same fence as above.');
  });
});

describe('project workspaces', () => {
  const FILES = '/api/repo/files?ref=' + encodeURIComponent('spock:main');
  const FILE = '/api/repo/file?ref=' + encodeURIComponent('spock:main:src/A.java');

  it('chooses a project, attaches a repo file and sends metadata.project', async () => {
    const fetchMock = installFetch({
      '/api/repos': jsonRes({ repos: ['Ai-router', 'spock'] }),
      [FILES]: jsonRes({ files: ['README.md', 'src/A.java', 'src/B.java'], truncated: false }),
      [FILE]: jsonRes({ path: 'src/A.java', blob: 'b10b', content: 'class A {}\n' }),
      [`POST ${CHAT_URL}`]: sseRes([delta('ok')]),
    });
    await renderApp();
    expect(screen.queryByTitle('Add file from repo')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('No project'));
    await flush();
    const dialog = screen.getByRole('dialog', { name: 'Project' });
    fireEvent.change(within(dialog).getByLabelText('Repository'), { target: { value: 'spock' } });
    fireEvent.change(within(dialog).getByLabelText('Branch'), { target: { value: ' main ' } });
    fireEvent.click(within(dialog).getByText('Use project'));
    expect(screen.getByText('spock:main')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Add file from repo'));
    await flush();
    const picker = screen.getByRole('dialog', { name: 'Add file from repo' });
    fireEvent.change(within(picker).getByPlaceholderText('Filter by path…'), {
      target: { value: 'a.java' },
    });
    expect(within(picker).queryByText('src/B.java')).not.toBeInTheDocument();
    fireEvent.click(within(picker).getByText('src/A.java'));
    await flush();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('A.java')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('View src/A.java'));
    expect(screen.getByRole('dialog', { name: 'View src/A.java' })).toHaveTextContent('b10b');
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Close'));

    type('explain');
    fireEvent.click(screen.getByTitle('Send'));
    await flush();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    const body = JSON.parse(init.body);
    expect(body.metadata).toEqual({ project: 'spock', request_id: expect.any(String) });
    expect(body.messages[0].content).toContain('```java src/A.java\nclass A {}\n```');
    const saved = storedConversations()[0];
    expect(saved.project).toEqual({ repo: 'spock', branch: 'main' });
    expect(saved.messages[0].files).toEqual([
      { path: 'src/A.java', content: 'class A {}\n', blob: 'b10b' },
    ]);
    const [put] = fetchMock.mock.calls.filter(([, i = {}]) => i.method === 'PUT');
    expect(JSON.parse(put[1].body).project).toEqual({ repo: 'spock', branch: 'main' });
  });

  it('sets and clears the project of an existing chat', async () => {
    saveConversations([conv('c1', 'Chat', exchange('q', 'a'))]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      '/api/repos': jsonRes({ repos: ['spock'] }),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));
    fireEvent.click(screen.getByText('No project'));
    await flush();
    let dialog = screen.getByRole('dialog', { name: 'Project' });
    fireEvent.change(within(dialog).getByLabelText('Repository'), { target: { value: 'spock' } });
    fireEvent.change(within(dialog).getByLabelText('Branch'), { target: { value: ' ' } });
    fireEvent.click(within(dialog).getByText('Use project'));
    expect(storedConversations()[0].project).toEqual({ repo: 'spock', branch: 'master' });
    expect(fetchMock.mock.calls.some(([u, i = {}]) => u === '/api/conversations/c1' && i.method === 'PUT')).toBe(true);

    fireEvent.click(screen.getByText('spock:master'));
    await flush();
    dialog = screen.getByRole('dialog', { name: 'Project' });
    expect(within(dialog).getByLabelText('Branch')).toHaveValue('master');
    fireEvent.click(within(dialog).getByText('No project'));
    expect(storedConversations()[0].project).toBeNull();

    // Cancel and the scrim close the menu without changes.
    fireEvent.click(screen.getByText('No project'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Project' })).getByText('Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows repo errors, long and truncated listings, and empty matches', async () => {
    const many = Array.from({ length: 250 }, (_, i) => `f${i}.txt`);
    let reposFail = true;
    installFetch({
      '/api/repos': () =>
        reposFail
          ? jsonRes({ error: 'The router answered 502' }, { ok: false, status: 502 })
          : jsonRes({ repos: ['spock'] }),
      [FILES]: jsonRes({ files: many, truncated: true }),
      ['/api/repo/file?ref=' + encodeURIComponent('spock:main:f1.txt')]: jsonRes(
        { error: 'f1.txt is a binary file' },
        { ok: false, status: 400 },
      ),
    });
    const { container } = await renderApp();

    fireEvent.click(screen.getByText('No project'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('The router answered 502');
    fireEvent.click(container.querySelector('[role=dialog]').parentElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    reposFail = false;
    fireEvent.click(screen.getByText('No project'));
    await flush();
    const dialog = screen.getByRole('dialog', { name: 'Project' });
    fireEvent.change(within(dialog).getByLabelText('Repository'), { target: { value: 'spock' } });
    fireEvent.change(within(dialog).getByLabelText('Branch'), { target: { value: 'main' } });
    fireEvent.click(within(dialog).getByText('Use project'));

    fireEvent.click(screen.getByTitle('Add file from repo'));
    await flush();
    const picker = screen.getByRole('dialog', { name: 'Add file from repo' });
    expect(within(picker).getAllByRole('button')).toHaveLength(200);
    expect(picker).toHaveTextContent('Showing 200 of 250.');
    expect(picker).toHaveTextContent('The branch has more files than were listed.');
    fireEvent.click(within(picker).getByText('f1.txt'));
    await flush();
    expect(within(picker).getByRole('alert')).toHaveTextContent('f1.txt is a binary file');
    fireEvent.change(within(picker).getByPlaceholderText('Filter by path…'), {
      target: { value: 'nothing-like-this' },
    });
    expect(picker).toHaveTextContent('No matching files.');
    fireEvent.click(picker.parentElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a failed file listing shows its error', async () => {
    installFetch({
      '/api/repos': jsonRes({ repos: ['spock'] }),
      [FILES]: () => Promise.reject(new Error('network down')),
    });
    await renderApp();
    fireEvent.click(screen.getByText('No project'));
    await flush();
    const dialog = screen.getByRole('dialog', { name: 'Project' });
    fireEvent.change(within(dialog).getByLabelText('Repository'), { target: { value: 'spock' } });
    fireEvent.change(within(dialog).getByLabelText('Branch'), { target: { value: 'main' } });
    fireEvent.click(within(dialog).getByText('Use project'));
    fireEvent.click(screen.getByTitle('Add file from repo'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('network down');
  });
});

describe('apply to branch', () => {
  const projectConv = (files, project = { repo: 'spock', branch: 'main' }) => ({
    ...conv('c1', 'Fix it', [
      { role: 'user', content: 'fix', images: [], files },
      { role: 'assistant', content: '```java src/A.java\nclass A { int x; }\n```', images: [] },
    ]),
    project,
  });
  const A = { path: 'src/A.java', content: 'class A {}\n', blob: 'b10b' };

  it('commits the changed files to a proposal branch and shows the build result', async () => {
    saveConversations([projectConv([A])]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      'POST /api/repo/apply': jsonRes({
        branch: 'git-agent/apply/main/20261110-1',
        commit: 'abc',
        build: 'failed',
        buildOutput: 'A.java:1: error',
        files: ['src/A.java'],
      }),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    fireEvent.click(screen.getByText('Apply to branch'));
    expect(screen.getByText('Applying…')).toBeDisabled();
    await flush();

    const [[, init]] = callsTo(fetchMock, 'POST', '/api/repo/apply');
    expect(JSON.parse(init.body)).toEqual({
      ref: 'spock:main',
      files: [{ path: 'src/A.java', content: 'class A { int x; }\n', base: 'b10b' }],
      message: 'Apply change from Spock: Fix it',
    });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Pushed git-agent/apply/main/20261110-1 · build FAILED');
    expect(status).toHaveTextContent('A.java:1: error');

    // Without a pull request there's nothing to close here: the branch is git-agent's.
    expect(screen.queryByText('Close pull request')).not.toBeInTheDocument();
  });

  it('shows a conflict, and names an unknown build state as given', async () => {
    saveConversations([projectConv([A])]);
    let first = true;
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      'POST /api/repo/apply': () => {
        const res = first
          ? jsonRes(
              { error: 'Changed on main since you read it: src/A.java.', conflicts: ['src/A.java'] },
              { ok: false, status: 409 },
            )
          : jsonRes({ branch: 'git-agent/apply/main/2', build: 'weird', files: [] });
        first = false;
        return res;
      },
    });
    await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    fireEvent.click(screen.getByText('Apply to branch'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Changed on main since you read it');
    fireEvent.click(screen.getByText('Apply to branch'));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('Pushed git-agent/apply/main/2 · weird');
  });

  it('with the pull-request flow, links the pull request an apply opened and can close it', async () => {
    saveConversations([projectConv([A])]);
    let fail = true;
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      'POST /api/repo/apply': jsonRes({
        branch: 'git-agent/apply/main/3',
        commit: 'abc',
        build: 'passed',
        buildOutput: 'all good',
        pr: 12,
        url: 'https://forgejo/ai/spock/pulls/12',
        files: ['src/A.java'],
      }),
      'POST /api/repo/pulls/close': () =>
        fail
          ? jsonRes({ error: 'Forgejo down' }, { ok: false, status: 502 })
          : jsonRes({ closed: true }),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    fireEvent.click(screen.getByText('Apply to branch'));
    await flush();

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Opened pull request #12 · build passed');
    expect(within(status).getByRole('link')).toHaveAttribute('href', 'https://forgejo/ai/spock/pulls/12');
    expect(status).toHaveTextContent('all good');

    fireEvent.click(screen.getByText('Close pull request'));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Forgejo down');

    fail = false;
    fireEvent.click(screen.getByText('Close pull request'));
    expect(screen.getByText('Closing…')).toBeDisabled();
    await flush();
    const [, [, init]] = callsTo(fetchMock, 'POST', '/api/repo/pulls/close');
    expect(JSON.parse(init.body)).toEqual({ repo: 'spock', number: 12 });
    expect(screen.getByRole('status')).toHaveTextContent('Closed pull request #12');
    expect(screen.queryByText('Close pull request')).not.toBeInTheDocument();
  });

  it('says when an apply pushed its branch but got no pull request', async () => {
    saveConversations([projectConv([A])]);
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      'POST /api/repo/apply': jsonRes({
        branch: 'git-agent/apply/main/4',
        build: 'passed',
        prError: '409 exists',
        files: [],
      }),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    fireEvent.click(screen.getByText('Apply to branch'));
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('Pushed git-agent/apply/main/4');
    expect(screen.getByRole('alert')).toHaveTextContent('No pull request: 409 exists');
  });

  it('is disabled for files not read from the repo, and absent without a project', async () => {
    saveConversations([projectConv([{ path: 'src/A.java', content: 'class A {}\n' }])]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const { unmount } = await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    expect(screen.getByText('Apply to branch')).toBeDisabled();
    unmount();

    saveConversations([projectConv([A], null)]);
    await renderApp();
    fireEvent.click(screen.getByText('Fix it'));
    expect(screen.getByText('Changed files')).toBeInTheDocument();
    expect(screen.queryByText('Apply to branch')).not.toBeInTheDocument();
  });
});

describe('errors inside the stream', () => {
  const errorEvent = (message) => `data: ${JSON.stringify({ error: { message } })}\n\n`;
  const GEMINI = "The 'gemini' model requires GEMINI_API_KEY to be configured on the router.";

  it("shows the provider's error message sent in the stream", async () => {
    installFetch({ [`POST ${CHAT_URL}`]: sseRes([delta(''), errorEvent(GEMINI), 'data: [DONE]\n\n']) });
    await renderApp();
    await sendText('hi');
    await flush();
    expect(storedConversations()[0].messages[1].content).toBe(`\n\n**⚠ Request failed.** ${GEMINI}`);
  });

  it("prefers that message over the browser's when the connection then drops", async () => {
    const enc = new TextEncoder();
    let n = 0;
    const body = {
      getReader: () => ({
        read: async () => {
          if (n++ === 0) return { done: false, value: enc.encode(errorEvent(GEMINI)) };
          throw new TypeError('Load failed');
        },
      }),
    };
    installFetch({ [`POST ${CHAT_URL}`]: { ok: true, status: 200, body } });
    await renderApp();
    await sendText('hi');
    await flush();
    const content = storedConversations()[0].messages[1].content;
    expect(content).toContain(GEMINI);
    expect(content).not.toContain('Load failed');
  });
});

describe('per-chat model', () => {
  const reply = (content, model, provider = 'ollama') => ({ role: 'assistant', content, images: [], model, provider });
  const ask = (content) => ({ role: 'user', content, images: [] });
  const modelButton = () => document.querySelector('.sp-model-btn');

  it('opening a chat restores its model on the same provider, and remembers a new choice', async () => {
    saveConversations([
      conv('c1', 'Gemini chat', [ask('q'), reply('a', 'gemini')]),
      conv('c2', 'Old chat', [ask('q'), { role: 'assistant', content: 'a', images: [] }]),
    ]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      'http://router/v1/models': jsonRes({ data: [{ id: 'auto' }, { id: 'coder' }] }),
    });
    await renderApp();
    expect(modelButton()).toHaveTextContent('auto');

    fireEvent.click(screen.getByText('Gemini chat'));
    expect(modelButton()).toHaveTextContent('gemini');
    expect(JSON.parse(localStorage.getItem('spock.settings')).model).toBe('gemini');

    // An older chat with no recorded model leaves the current one alone.
    fireEvent.click(screen.getByText('Old chat'));
    expect(modelButton()).toHaveTextContent('gemini');

    // Picking a model in a chat is remembered on that chat, even before sending.
    fireEvent.click(screen.getByText('Gemini chat'));
    fireEvent.click(modelButton());
    await flush();
    fireEvent.click(screen.getByText('coder'));
    expect(storedConversations().find((c) => c.id === 'c1').modelChoice).toEqual({
      model: 'coder',
      provider: 'ollama',
    });
    expect(
      fetchMock.mock.calls.some(([u, i = {}]) => u === '/api/conversations/c1' && i.method === 'PUT'),
    ).toBe(true);
    fireEvent.click(screen.getByText('Old chat'));
    fireEvent.click(screen.getByText('Gemini chat'));
    expect(modelButton()).toHaveTextContent('coder');

    // A new chat keeps the last choice.
    fireEvent.click(screen.getByText('New chat'));
    expect(modelButton()).toHaveTextContent('coder');
  });

  it('a chat on another provider gets a notice; Switch applies a keyless provider directly', async () => {
    saveConversations([
      {
        ...conv('c1', 'Cluster chat', [ask('q'), reply('a', 'coder', 'ollama')]),
        modelChoice: { model: 'coder', provider: 'ollama' },
      },
    ]);
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-x', model: 'gpt-4o-mini' }),
    );
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    fireEvent.click(screen.getByText('Cluster chat'));
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent("This chat used coder on Cluster; you're on OpenAI.");
    expect(modelButton()).toHaveTextContent('gpt-4o-mini');

    fireEvent.click(within(notice).getByText('Switch'));
    expect(modelButton()).toHaveTextContent('coder');
    const settings = JSON.parse(localStorage.getItem('spock.settings'));
    expect(settings).toMatchObject({ provider: 'ollama', baseUrl: 'http://router/v1', model: 'coder' });
    expect(screen.queryByText(/This chat used/)).not.toBeInTheDocument();
  });

  it('Switch to a provider that needs a key opens Settings; Keep current dismisses', async () => {
    saveConversations([
      conv('c1', 'OpenAI chat', [ask('q'), reply('a', 'gpt-4o-mini', 'openai')]),
      conv('c2', 'Custom chat', [ask('q'), reply('a', 'm', 'some-gateway')]),
    ]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();

    fireEvent.click(screen.getByText('OpenAI chat'));
    fireEvent.click(within(screen.getByRole('status')).getByText('Keep current'));
    expect(screen.queryByText(/This chat used/)).not.toBeInTheDocument();
    expect(modelButton()).toHaveTextContent('auto');

    fireEvent.click(screen.getByText('Custom chat'));
    expect(screen.getByRole('status')).toHaveTextContent('This chat used m on some-gateway');
    fireEvent.click(screen.getByText('OpenAI chat'));
    fireEvent.click(within(screen.getByRole('status')).getByText('Switch'));
    expect(screen.getByDisplayValue('https://api.openai.com/v1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('gpt-4o-mini')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save'));
    expect(JSON.parse(localStorage.getItem('spock.settings'))).toMatchObject({
      provider: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(storedConversations().find((c) => c.id === 'c1').modelChoice).toEqual({
      model: 'gpt-4o-mini',
      provider: 'openai',
    });

    // Switch for an unknown provider only opens Settings with the model filled in.
    fireEvent.click(screen.getByText('Custom chat'));
    fireEvent.click(within(screen.getByRole('status')).getByText('Switch'));
    expect(screen.getByDisplayValue('m')).toBeInTheDocument();
  });
});

describe('model changes', () => {
  const reply = (content, model, provider = 'ollama') => ({ role: 'assistant', content, images: [], model, provider });
  const ask = (content) => ({ role: 'user', content, images: [] });

  it('notes where the model or provider changes between replies, display only', async () => {
    saveConversations([
      conv('c1', 'Kessel', [
        ask('q0'),
        { role: 'assistant', content: 'from before models were saved', images: [] },
        ask('q1'),
        reply('a1', 'auto'),
        ask('q2'),
        reply('a2', 'auto'),
        ask('q3'),
        reply('Request failed', 'anthropic'),
        ask('q4'),
        reply('a4', 'gpt-4o-mini', 'openai'),
      ]),
    ]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('a5')]),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Kessel'));

    const notes = screen.getAllByRole('note').map((n) => n.textContent);
    expect(notes).toEqual([
      'Model changed: auto → anthropic',
      'Model changed: anthropic (Cluster) → gpt-4o-mini (OpenAI)',
    ]);

    // A new reply records the current model; the notes are never sent to the model.
    type('next');
    fireEvent.click(screen.getByTitle('Send'));
    await flush();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(init.body).not.toContain('Model changed');
    const last = storedConversations()[0].messages.at(-1);
    expect(last).toMatchObject({ model: 'auto', provider: 'ollama' });
    expect(screen.getAllByRole('note').at(-1)).toHaveTextContent(
      'Model changed: gpt-4o-mini (OpenAI) → auto (Cluster)',
    );
  });
});

describe('feedback on answers (spock#12)', () => {
  const FEEDBACK_URL = 'http://router/v1/feedback';
  const cluster = () =>
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider: 'ollama', baseUrl: 'http://router/v1', model: 'auto' }),
    );

  it('sends a request id to the router and rates the answer, with a note', async () => {
    cluster();
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('an answer')]),
      [`POST ${FEEDBACK_URL}`]: jsonRes({ logged: true }),
    });
    await renderApp();
    await sendText('hi');
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    const requestId = JSON.parse(init.body).metadata.request_id;
    expect(requestId).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Bad answer'));
    await flush();
    let votes = callsTo(fetchMock, 'POST', FEEDBACK_URL);
    expect(JSON.parse(votes[0][1].body)).toEqual({ request_id: requestId, rating: 'down' });
    expect(screen.getByLabelText('Bad answer')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByLabelText('Feedback note'), { target: { value: ' too vague ' } });
    fireEvent.click(screen.getByText('Send'));
    await flush();
    votes = callsTo(fetchMock, 'POST', FEEDBACK_URL);
    expect(JSON.parse(votes[1][1].body)).toEqual({
      request_id: requestId,
      rating: 'down',
      note: 'too vague',
    });
    const saved = storedConversations()[0].messages[1];
    expect(saved).toMatchObject({ requestId, feedback: 'down', feedbackNote: 'too vague' });

    // Changing the vote sends it without the note; the note can be edited.
    fireEvent.click(screen.getByLabelText('Good answer'));
    await flush();
    votes = callsTo(fetchMock, 'POST', FEEDBACK_URL);
    expect(JSON.parse(votes[2][1].body)).toEqual({ request_id: requestId, rating: 'up' });
    // A changed vote drops the note; one can be added again.
    fireEvent.click(screen.getByText('Add a note'));
    expect(screen.getByLabelText('Feedback note')).toBeInTheDocument();
  });

  it('rates an earlier answer, keeps a failed send to itself, and skips answers without an id', async () => {
    cluster();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    saveConversations([
      conv('c1', 'Chat', [
        ...exchange('q1', 'first', { requestId: 'r1' }),
        ...exchange('q2', 'second'),
      ]),
    ]);
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${FEEDBACK_URL}`]: () => Promise.reject(new Error('offline')),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));
    // Only the first answer has an id; the last (with the actions) has none.
    expect(screen.getAllByLabelText('Good answer')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Good answer'));
    await flush();
    expect(warn).toHaveBeenCalledWith('Feedback not sent:', 'offline');
    fireEvent.click(screen.getByText('Add a note'));
    fireEvent.click(screen.getByText('Send'));
    await flush();
    expect(storedConversations()[0].messages[1]).toMatchObject({ feedback: 'up' });
    warn.mockRestore();
  });
});

describe('reading answers aloud (cluster-build#19)', () => {
  const cluster = (provider = 'ollama') =>
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider, baseUrl: 'http://router/v1', model: 'auto' }),
    );
  const fakeSpeaker = () => {
    const pending = [];
    return {
      pending,
      speak: vi.fn(
        () =>
          new Promise((resolve, reject) => {
            pending.push({ resolve, reject });
          }),
      ),
      stop: vi.fn(),
      unlock: vi.fn(),
    };
  };

  it('reads an answer, stops it, and switches to another', async () => {
    cluster();
    saveConversations([conv('c1', 'Chat', [...exchange('q1', 'first'), ...exchange('q2', 'second')])]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const speaker = fakeSpeaker();
    await renderApp({ speaker });
    fireEvent.click(screen.getByText('Chat'));
    const [first, second] = screen.getAllByLabelText('Read aloud');

    fireEvent.click(first);
    // The tap unlocks audio for the pieces played after it (iOS).
    expect(speaker.unlock).toHaveBeenCalled();
    expect(speaker.speak).toHaveBeenCalledWith(expect.objectContaining({ provider: 'ollama' }), 'first');
    expect(screen.getByLabelText('Stop reading')).toHaveTextContent('Stop');

    fireEvent.click(screen.getByLabelText('Stop reading'));
    expect(speaker.stop).toHaveBeenCalled();
    expect(screen.getAllByLabelText('Read aloud')).toHaveLength(2);

    fireEvent.click(second);
    expect(speaker.speak).toHaveBeenLastCalledWith(expect.any(Object), 'second');
    // The first run ending late doesn't clear the second.
    await act(async () => speaker.pending[0].resolve());
    expect(screen.getByLabelText('Stop reading')).toBeInTheDocument();
    await act(async () => speaker.pending[1].resolve());
    expect(screen.queryByLabelText('Stop reading')).toBeNull();
  });

  it('logs a failure, ignores an empty answer, and is hidden off the cluster', async () => {
    cluster();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    saveConversations([conv('c1', 'Chat', exchange('q', 'answer'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const speaker = fakeSpeaker();
    const { unmount } = await renderApp({ speaker });
    fireEvent.click(screen.getByText('Chat'));
    fireEvent.click(screen.getByLabelText('Read aloud'));
    await act(async () => speaker.pending[0].reject(new Error('HTTP 503')));
    expect(warn).toHaveBeenCalledWith('Not spoken:', 'HTTP 503');
    // Said under the prompt too: a phone shows no console.
    expect(screen.getByText('Reading aloud stopped: HTTP 503')).toBeInTheDocument();
    expect(screen.getByLabelText('Read aloud')).toBeInTheDocument();
    // Reading again clears it.
    fireEvent.click(screen.getByLabelText('Read aloud'));
    expect(screen.queryByText('Reading aloud stopped: HTTP 503')).toBeNull();
    unmount();
    expect(speaker.stop).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('has no button for another provider', async () => {
    cluster('openai');
    saveConversations([conv('c1', 'Chat', exchange('q', 'answer'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp({ speaker: fakeSpeaker() });
    fireEvent.click(screen.getByText('Chat'));
    expect(screen.queryByLabelText('Read aloud')).toBeNull();
  });
});

describe('speaking an answer the prompt asks for (spock#14)', () => {
  const cluster = (provider = 'ollama') =>
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider, baseUrl: 'http://router/v1', model: 'auto' }),
    );
  const liveSpeaker = () => {
    let settle;
    const done = new Promise((resolve, reject) => (settle = { resolve, reject }));
    const live = { push: vi.fn(), end: vi.fn(() => done), done };
    return {
      settle: () => settle,
      unlock: vi.fn(),
      live: vi.fn(() => live),
      handle: live,
      speak: vi.fn(() => new Promise(() => {})),
      stop: vi.fn(),
    };
  };
  // A stream whose chunks the test releases one at a time.
  const heldStream = () => {
    const enc = new TextEncoder();
    const waiting = [];
    const queued = [];
    const res = {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: () =>
            queued.length
              ? Promise.resolve(queued.shift())
              : new Promise((resolve) => waiting.push(resolve)),
        }),
      },
    };
    const give = (item) => (waiting.length ? waiting.shift()(item) : queued.push(item));
    return {
      res,
      send: (text) => give({ done: false, value: enc.encode(text) }),
      close: () => give({ done: true }),
    };
  };

  it('speaks the answer as it streams, shows Stop meanwhile, and Stop ends it', async () => {
    cluster();
    const stream = heldStream();
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: () => stream.res,
    });
    const speaker = liveSpeaker();
    await renderApp({ speaker });
    await sendText('Why is the sky blue? Read it to me.');
    expect(speaker.unlock).toHaveBeenCalled();
    expect(speaker.live).toHaveBeenCalledWith(expect.objectContaining({ provider: 'ollama' }));

    await act(async () => stream.send(delta('Light scatters. ')));
    await flush();
    expect(speaker.handle.push).toHaveBeenLastCalledWith('Light scatters. ');
    await act(async () => stream.send(delta('Blue most.')));
    await flush();
    expect(speaker.handle.push).toHaveBeenLastCalledWith('Light scatters. Blue most.');
    expect(screen.getByLabelText('Stop reading')).toBeInTheDocument();

    await act(async () => stream.close());
    await flush();
    expect(speaker.handle.end).toHaveBeenCalledWith('Light scatters. Blue most.');
    fireEvent.click(screen.getByLabelText('Stop reading'));
    expect(speaker.stop).toHaveBeenCalled();
    expect(screen.getByLabelText('Read aloud')).toBeInTheDocument();
    await act(async () => speaker.settle().resolve());
  });

  it('clears Stop when the speech ends or fails, and a new prompt stops it', async () => {
    cluster();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: () => sseRes([delta('Done.')]),
    });
    const speaker = liveSpeaker();
    await renderApp({ speaker });
    await sendText('say it out loud: hello');
    expect(screen.getByLabelText('Stop reading')).toBeInTheDocument();
    await act(async () => speaker.settle().reject(new Error('HTTP 503')));
    await flush();
    expect(warn).toHaveBeenCalledWith('Not spoken:', 'HTTP 503');
    expect(screen.queryByLabelText('Stop reading')).toBeNull();

    speaker.stop.mockClear();
    await sendText('and another question');
    expect(speaker.stop).toHaveBeenCalled();
    expect(speaker.live).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('the 🔊 send button sends and speaks without asking in words; plain Send does not', async () => {
    cluster();
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: () => sseRes([delta('JPA maps objects.')]),
    });
    const speaker = liveSpeaker();
    await renderApp({ speaker });
    type('What is JPA?');
    fireEvent.click(screen.getByTitle('Send'));
    await flush();
    expect(speaker.live).not.toHaveBeenCalled();

    type('What is JDBC?');
    fireEvent.click(screen.getByLabelText('Send and read aloud'));
    await flush();
    expect(speaker.unlock).toHaveBeenCalled();
    expect(speaker.live).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('What is JDBC?').length).toBeGreaterThan(0);
    await act(async () => speaker.settle().resolve());
  });

  it('does not speak off the cluster or when the prompt does not ask', async () => {
    cluster('openai');
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: () => sseRes([delta('Hi.')]),
    });
    const speaker = liveSpeaker();
    await renderApp({ speaker });
    await sendText('read it to me');
    expect(speaker.live).not.toHaveBeenCalled();
    // No 🔊 send button off the cluster either: speech goes through the router.
    expect(screen.queryByLabelText('Send and read aloud')).toBeNull();
  });
});

describe('dictation (spock#13)', () => {
  const fakeDictation = () => {
    const d = { h: null };
    d.start = vi.fn((h) => {
      d.h = h;
    });
    d.stop = vi.fn(() => d.h.onEnd());
    d.cancel = vi.fn();
    return d;
  };
  const allowMic = () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn() } });
    vi.stubGlobal('AudioWorkletNode', function AudioWorkletNode() {});
  };
  afterEach(() => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
  });

  it('hides the microphone when the server says dictation is off', async () => {
    allowMic();
    installFetch({
      '/api/stt/health': jsonRes({ enabled: false, up: false }, { ok: false, status: 503 }),
      '/api/conversations': () => Promise.reject(new Error('down')),
    });
    await renderApp({ dictation: fakeDictation() });
    expect(screen.queryByLabelText('Dictate')).toBeNull();
  });

  it('keeps the microphone when the server says dictation is on, or does not answer', async () => {
    allowMic();
    installFetch({
      '/api/stt/health': jsonRes({ enabled: true, up: true }),
      '/api/conversations': () => Promise.reject(new Error('down')),
    });
    await renderApp({ dictation: fakeDictation() });
    expect(screen.getByLabelText('Dictate')).toBeInTheDocument();
    installFetch({
      '/api/stt/health': () => Promise.reject(new Error('down')),
      '/api/conversations': () => Promise.reject(new Error('down')),
    });
    cleanup();
    await renderApp({ dictation: fakeDictation() });
    expect(screen.getByLabelText('Dictate')).toBeInTheDocument();
  });

  it('puts finished phrases into the prompt at the caret and shows the one being heard', async () => {
    allowMic();
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const dictation = fakeDictation();
    await renderApp({ dictation });
    type('Hello  there');
    composer().setSelectionRange(5, 5);
    fireEvent.click(screen.getByLabelText('Dictate'));
    expect(dictation.start).toHaveBeenCalled();
    expect(screen.getByText(/Listening…/)).toBeInTheDocument();
    expect(screen.getByLabelText('Stop dictation')).toHaveAttribute('aria-pressed', 'true');

    act(() => dictation.h.onPartial(' big '));
    expect(screen.getByText('🎤 big')).toBeInTheDocument();
    act(() => dictation.h.onFinal('big wide'));
    expect(composer().value).toBe('Hello big wide  there');
    act(() => dictation.h.onFinal('world'));
    expect(composer().value).toBe('Hello big wide world  there');

    fireEvent.click(screen.getByLabelText('Stop dictation'));
    expect(dictation.stop).toHaveBeenCalled();
    expect(screen.queryByText(/Listening…/)).toBeNull();
    expect(screen.getByLabelText('Dictate')).toBeInTheDocument();
  });

  it('Esc stops it, an error is shown, and sending drops words still to come', async () => {
    allowMic();
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: () => sseRes([delta('ok')]),
    });
    const dictation = fakeDictation();
    await renderApp({ dictation });
    fireEvent.click(screen.getByLabelText('Dictate'));
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(dictation.stop).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Dictate'));
    act(() => dictation.h.onError('The microphone was not allowed.'));
    expect(screen.getByText('The microphone was not allowed.')).toBeInTheDocument();
    act(() => dictation.h.onFinal('send this'));
    await sendText(composer().value);
    expect(dictation.cancel).toHaveBeenCalled();
  });

  it('explains why it cannot start on an insecure page', async () => {
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    const dictation = fakeDictation();
    await renderApp({ dictation });
    fireEvent.click(screen.getByLabelText('Dictate'));
    expect(dictation.start).not.toHaveBeenCalled();
    expect(screen.getByText(/HTTPS/)).toBeInTheDocument();
  });
});

describe('message actions', () => {
  it('regenerates the last reply and copies it', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    saveConversations([
      conv('c1', 'Chat', exchange('q', 'first answer', { duration: 12.4 })),
      conv('c0', 'Other', exchange('x', 'untouched')),
    ]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('second answer')]),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));

    expect(screen.getByText('12s')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Copy'));
    expect(writeText).toHaveBeenCalledWith('first answer');

    fireEvent.click(screen.getByText('↻ Regenerate'));
    await flush();
    expect(screen.getByText('second answer')).toBeInTheDocument();
    expect(screen.queryByText('first answer')).not.toBeInTheDocument();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages).toEqual([{ role: 'user', content: 'q' }]);
  });

  it('copy without clipboard support is a no-op', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    saveConversations([conv('c1', 'Chat', exchange('q', 'answer'))]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));
    expect(() => fireEvent.click(screen.getByText('Copy'))).not.toThrow();
  });

  it('edits a user message and resubmits from there, keeping its images', async () => {
    saveConversations([
      conv('c1', 'Chat', [
        { role: 'user', content: 'first', images: ['data:x'] },
        { role: 'assistant', content: 'reply one' },
        ...exchange('second', 'reply two'),
      ]),
      conv('c0', 'Other', exchange('x', 'untouched')),
    ]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('new reply')]),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));

    // Cancel an edit first.
    fireEvent.click(screen.getAllByText('Edit')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByDisplayValue('first')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByText('Edit')[0]);
    const editor = screen.getByDisplayValue('first');
    fireEvent.change(editor, { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Save & submit'));
    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(0);

    fireEvent.change(editor, { target: { value: 'first, revised' } });
    fireEvent.click(screen.getByText('Save & submit'));
    await flush();

    expect(screen.getByText('first, revised')).toBeInTheDocument();
    expect(screen.getByText('new reply')).toBeInTheDocument();
    expect(screen.queryByText('second')).not.toBeInTheDocument();
    const [[, init]] = callsTo(fetchMock, 'POST', CHAT_URL);
    expect(JSON.parse(init.body).messages[0].content[1].image_url.url).toBe('data:x');
  });

  it('does not resubmit an edit while another reply is streaming', async () => {
    saveConversations([conv('c1', 'Chat', exchange('original', 'reply'))]);
    const fetchMock = installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: hangUntilAborted,
    });
    await renderApp();
    await sendText('streaming elsewhere');

    fireEvent.click(screen.getByText('Chat'));
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByDisplayValue('original'), { target: { value: 'changed' } });
    fireEvent.click(screen.getByText('Save & submit'));
    await flush();

    expect(callsTo(fetchMock, 'POST', CHAT_URL)).toHaveLength(1);
    expect(screen.getByDisplayValue('changed')).toBeInTheDocument(); // the edit stays open
    expect(screen.getByText('reply')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Stop (Esc or Ctrl+C)'));
    await flush();
  });

    it('editing a message stored without images resubmits with none', async () => {
    saveConversations([
      conv('c1', 'Chat', [
        { role: 'user', content: 'plain' },
        { role: 'assistant', content: 'r' },
      ]),
    ]);
    installFetch({
      '/api/conversations': () => Promise.reject(new Error('down')),
      [`POST ${CHAT_URL}`]: sseRes([delta('r2')]),
    });
    await renderApp();
    fireEvent.click(screen.getByText('Chat'));
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByText('Save & submit'));
    await flush();
    expect(storedConversations()[0].messages[0]).toEqual({
      role: 'user',
      content: 'plain',
      images: [],
      files: [],
    });
  });

  it('highlights code blocks once and tolerates highlighter errors', async () => {
    const spy = vi.spyOn(hljs, 'highlightElement').mockImplementationOnce(() => {
      throw new Error('unknown language');
    });
    saveConversations([
      conv('c1', 'Code', exchange('q', '```js\nconst a = 1;\n```\n\n```\nplain\n```')),
    ]);
    installFetch({ '/api/conversations': () => Promise.reject(new Error('down')) });
    await renderApp();
    fireEvent.click(screen.getByText('Code'));

    const blocks = document.querySelectorAll('pre code');
    expect(blocks).toHaveLength(2);
    blocks.forEach((b) => expect(b).toHaveAttribute('data-hl', '1'));
    const calls = spy.mock.calls.length;
    type('re-render');
    expect(spy.mock.calls.length).toBe(calls);
  });
});

describe('settings', () => {
  async function openSettings() {
    fireEvent.click(screen.getByRole('button', { name: /Settings/ }));
    await flush(1);
  }

  it('switches providers, edits fields and saves', async () => {
    installFetch();
    await renderApp();
    await openSettings();

    expect(screen.getByText('Connect Spock to any OpenAI-compatible provider.')).toBeInTheDocument();
    expect(screen.getByText('not required')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Groq'));
    expect(screen.getByPlaceholderText('https://api.openai.com/v1')).toHaveValue(
      'https://api.groq.com/openai/v1',
    );
    expect(screen.getByText('required')).toBeInTheDocument();

    // Custom has no model of its own, so the current one is kept.
    fireEvent.click(screen.getByText('Custom'));
    expect(screen.getByPlaceholderText('gpt-4o-mini')).toHaveValue('llama-3.3-70b-versatile');
    expect(screen.getByPlaceholderText('https://api.openai.com/v1')).toHaveValue(
      'http://router/v1',
    );

    fireEvent.change(screen.getByPlaceholderText('https://api.openai.com/v1'), {
      target: { value: 'http://other/v1' },
    });
    fireEvent.change(screen.getByPlaceholderText('gpt-4o-mini'), { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByText('Base URL')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('spock.settings'))).toMatchObject({
      provider: 'custom',
      baseUrl: 'http://other/v1',
      model: 'm1',
    });
    expect(screen.getByText('Custom · m1')).toBeInTheDocument();
  });

  it('uses the built-in Cluster URL when /api/config is unavailable', async () => {
    installFetch({ '/api/config': jsonRes(null, { ok: false, status: 404 }) });
    await renderApp();
    await openSettings();
    fireEvent.click(screen.getByText('Cluster'));
    expect(screen.getByPlaceholderText('https://api.openai.com/v1')).toHaveValue(
      ORIGINAL_PRESET_URLS.ollama,
    );
  });

  it('keeps the base URL for a preset without one', async () => {
    installFetch({ '/api/config': jsonRes(null, { ok: false, status: 404 }) });
    await renderApp();
    PRESETS.custom.baseUrl = '';
    await openSettings();
    fireEvent.click(screen.getByText('Custom'));
    expect(screen.getByPlaceholderText('https://api.openai.com/v1')).toHaveValue(
      'https://api.openai.com/v1',
    );
  });

  it('closes from the × button and the scrim without saving', async () => {
    installFetch();
    const { container } = await renderApp();
    await openSettings();
    fireEvent.click(screen.getByText('Base URL')); // inside the dialog: stays open
    fireEvent.click(container.querySelector('.sp-close'));
    expect(screen.queryByText('Base URL')).not.toBeInTheDocument();

    await openSettings();
    fireEvent.click(container.querySelector('.sp-close').closest('.spock-scroll').parentElement);
    expect(screen.queryByText('Base URL')).not.toBeInTheDocument();
    expect(localStorage.getItem('spock.settings')).toBeNull();
  });

  it('picks a reasoning effort and saves it with the settings', async () => {
    installFetch({});
    await renderApp();
    await openSettings();

    const pressed = () =>
      ['Default', 'Low', 'Medium', 'High'].filter(
        (l) => screen.getByRole('button', { name: l }).getAttribute('aria-pressed') === 'true',
      );
    expect(pressed()).toEqual(['Default']);
    fireEvent.click(screen.getByRole('button', { name: 'High' }));
    expect(pressed()).toEqual(['High']);
    fireEvent.click(screen.getByText('Save'));
    expect(JSON.parse(localStorage.getItem('spock.settings')).reasoningEffort).toBe('high');
  });

  it('fetches the model list and picks one', async () => {
    const fetchMock = installFetch({
      [MODELS_URL]: jsonRes({ data: [{ id: 'zeta' }, { id: 'auto' }, { id: 'alpha' }] }),
    });
    await renderApp();
    await openSettings();

    fireEvent.click(screen.getByText('Fetch list'));
    expect(screen.getByText('Fetching models…')).toBeInTheDocument();
    await flush();
    const chips = screen.getAllByRole('button', { name: /^(alpha|auto|zeta)$/ });
    expect(chips.map((c) => c.textContent)).toEqual(['alpha', 'auto', 'zeta']);

    fireEvent.click(screen.getByRole('button', { name: 'zeta' }));
    expect(screen.getByPlaceholderText('gpt-4o-mini')).toHaveValue('zeta');
    expect(callsTo(fetchMock, 'GET', MODELS_URL)[0][1].headers).toEqual({});
  });

  it('reports an empty model list and an unreachable provider', async () => {
    let modelsResponse = jsonRes({ data: [] });
    installFetch({ [MODELS_URL]: () => modelsResponse });
    await renderApp();
    await openSettings();

    fireEvent.click(screen.getByText('Fetch list'));
    await flush();
    expect(screen.getByText('No models returned.')).toBeInTheDocument();

    modelsResponse = jsonRes(null, { ok: false, status: 401 });
    fireEvent.click(screen.getByText('Fetch list'));
    await flush();
    expect(screen.getByText('Could not reach provider.')).toBeInTheDocument();
  });

  it('does not fetch models without a base URL', async () => {
    const fetchMock = installFetch();
    await renderApp();
    await openSettings();
    fireEvent.change(screen.getByPlaceholderText('https://api.openai.com/v1'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText('Fetch list'));
    await flush();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/models'))).toBe(false);
    expect(screen.getByText('Provider not configured')).toBeInTheDocument();
  });
});

describe('model menu', () => {
  it('loads models on first open, chooses one and persists it', async () => {
    const fetchMock = installFetch({
      [MODELS_URL]: jsonRes({ models: [{ name: 'qwen' }, { name: 'auto' }] }),
    });
    const { container } = await renderApp();

    fireEvent.click(container.querySelector('.sp-model-btn'));
    expect(screen.getByText('Choose a model')).toBeInTheDocument();
    await flush();
    expect(screen.getByText('✓')).toBeInTheDocument();
    expect(within(container.querySelector('.sp-modelopt').parentElement).getByText('qwen'));

    fireEvent.click(screen.getByText('qwen'));
    expect(screen.queryByText('Choose a model')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('spock.settings')).model).toBe('qwen');

    // Reopening reuses the loaded list; clicks inside the menu keep it open.
    fireEvent.click(container.querySelector('.sp-model-btn'));
    fireEvent.click(screen.getByText('Choose a model'));
    expect(callsTo(fetchMock, 'GET', MODELS_URL)).toHaveLength(1);

    fireEvent.click(screen.getByText('Refresh'));
    await flush();
    expect(callsTo(fetchMock, 'GET', MODELS_URL)).toHaveLength(2);

    // Clicking the backdrop closes it.
    fireEvent.click(screen.getByText('Choose a model').closest('div').parentElement.parentElement);
    expect(screen.queryByText('Choose a model')).not.toBeInTheDocument();
  });

  it('shows an error and the empty current model', async () => {
    installFetch({
      '/api/config': jsonRes(null, { ok: false }),
      'https://api.openai.com/v1/models': () => Promise.reject(new Error('down')),
    });
    localStorage.setItem(
      'spock.settings',
      JSON.stringify({ provider: 'nonexistent', baseUrl: 'https://api.openai.com/v1', model: '' }),
    );
    const { container } = await renderApp();
    // An unknown provider falls back to the Custom preset.
    expect(screen.getByText('Custom · no model')).toBeInTheDocument();
    expect(screen.getByText('Select model')).toBeInTheDocument();

    fireEvent.click(container.querySelector('.sp-model-btn'));
    await flush();
    expect(
      screen.getByText('Could not reach provider. You can still type a model name in Settings.'),
    ).toBeInTheDocument();
    expect(screen.getByText('none')).toBeInTheDocument();
  });
});

describe('git-agent pull requests', () => {
  const listing = () =>
    jsonRes({
      pulls: [
        {
          repo: 'spock',
          number: 8,
          title: 'fix_issue: null check',
          base: 'master',
          branch: 'git-agent/fix-issue/master/1',
          checks: 'success',
          labels: ['git-agent', 'needs-you'],
          url: 'https://forgejo/ai/spock/pulls/8',
        },
        {
          repo: 'spock',
          number: 9,
          title: 'document_file: A',
          base: 'master',
          branch: 'git-agent/document-file/master/2',
          checks: 'pending',
          labels: ['git-agent'],
          url: 'https://forgejo/ai/spock/pulls/9',
        },
      ],
      errors: [{ repo: 'broken', error: 'Forgejo down' }],
    });

  async function openPulls(handlers) {
    const fetchMock = installFetch({ '/api/repo/pulls': listing(), ...handlers });
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /git-agent pull requests/ }));
    await flush();
    return { fetchMock, dialog: screen.getByRole('dialog', { name: 'git-agent pull requests' }) };
  }

  it('lists open pull requests per repo with their checks and who they wait on', async () => {
    const { dialog } = await openPulls();
    const eight = within(dialog).getByRole('listitem', { name: 'spock#8' });
    expect(eight).toHaveTextContent('#8 fix_issue: null check');
    expect(eight).toHaveTextContent('into master · checks passed · waits on you');
    expect(within(eight).getByRole('link')).toHaveAttribute('href', 'https://forgejo/ai/spock/pulls/8');
    expect(within(dialog).getByRole('listitem', { name: 'spock#9' })).toHaveTextContent(
      'into master · checks running',
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent('broken: Forgejo down');
  });

  it('closes a pull request after confirming, keeps it on Keep, and shows a failure', async () => {
    let fail = true;
    const { fetchMock, dialog } = await openPulls({
      'POST /api/repo/pulls/close': () =>
        fail
          ? jsonRes({ error: 'not git-agent\'s' }, { ok: false, status: 400 })
          : jsonRes({ repo: 'spock', number: 8, closed: true, branchDeleted: true }),
    });
    const row = () => within(dialog).queryByRole('listitem', { name: 'spock#8' });

    fireEvent.click(within(row()).getByText('Close'));
    fireEvent.click(within(row()).getByText('Keep'));
    expect(callsTo(fetchMock, 'POST', '/api/repo/pulls/close')).toHaveLength(0);

    fireEvent.click(within(row()).getByText('Close'));
    fireEvent.click(within(row()).getByText('Close pull request'));
    await flush();
    expect(within(row()).getByRole('alert')).toHaveTextContent("not git-agent's");

    fail = false;
    fireEvent.click(within(row()).getByText('Close'));
    fireEvent.click(within(row()).getByText('Close pull request'));
    await flush();
    expect(row()).not.toBeInTheDocument();
    const [, [, init]] = callsTo(fetchMock, 'POST', '/api/repo/pulls/close');
    expect(JSON.parse(init.body)).toEqual({ repo: 'spock', number: 8 });
  });

  it('asks git-agent for a revision and shows its answer or why it failed', async () => {
    let fail = true;
    const { fetchMock, dialog } = await openPulls({
      'POST /api/repo/pulls/revise': () =>
        fail
          ? jsonRes({ error: 'router down' }, { ok: false, status: 502 })
          : jsonRes({ message: 'Asked for a revision of pull request #9' }),
    });
    const row = () => within(dialog).getByRole('listitem', { name: 'spock#9' });

    fireEvent.click(within(row()).getByText('Revise'));
    const box = within(row()).getByLabelText('What to change in spock#9');
    expect(within(row()).getByText('Ask git-agent')).toBeDisabled();
    fireEvent.change(box, { target: { value: '  Shorter Javadoc  ' } });
    fireEvent.click(within(row()).getByText('Ask git-agent'));
    await flush();
    expect(within(row()).getByRole('alert')).toHaveTextContent('router down');

    fail = false;
    fireEvent.click(within(row()).getByText('Ask git-agent'));
    await flush();
    expect(within(row()).getByRole('status')).toHaveTextContent('Asked for a revision of pull request #9');
    expect(within(row()).queryByLabelText('What to change in spock#9')).not.toBeInTheDocument();
    const [, [, init]] = callsTo(fetchMock, 'POST', '/api/repo/pulls/revise');
    expect(JSON.parse(init.body)).toEqual({ repo: 'spock', number: 9, instructions: 'Shorter Javadoc' });

    // Revise toggles the box closed again.
    fireEvent.click(within(row()).getByText('Revise'));
    fireEvent.click(within(row()).getByText('Revise'));
    expect(within(row()).queryByLabelText('What to change in spock#9')).not.toBeInTheDocument();
  });

  it('says when there are none, shows a load error, and closes', async () => {
    const { dialog } = await openPulls({ '/api/repo/pulls': jsonRes({}) });
    expect(dialog).toHaveTextContent('No open git-agent pull requests.');
    fireEvent.click(within(dialog).getAllByText('Close').at(-1));
    expect(screen.queryByRole('dialog', { name: 'git-agent pull requests' })).not.toBeInTheDocument();

    installFetch({ '/api/repo/pulls': jsonRes({ error: 'router down' }, { ok: false, status: 502 }) });
    fireEvent.click(screen.getByRole('button', { name: /git-agent pull requests/ }));
    expect(screen.getByRole('dialog', { name: 'git-agent pull requests' })).toHaveTextContent('Loading…');
    await flush();
    const again = screen.getByRole('dialog', { name: 'git-agent pull requests' });
    expect(within(again).getByRole('alert')).toHaveTextContent('router down');
    fireEvent.click(again.parentElement); // the scrim
    expect(screen.queryByRole('dialog', { name: 'git-agent pull requests' })).not.toBeInTheDocument();
  });

  it('ignores an answer that arrives after the dialog closed', async () => {
    let answer;
    installFetch({ '/api/repo/pulls': () => new Promise((r) => (answer = r)) });
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /git-agent pull requests/ }));
    fireEvent.click(screen.getByText('Close'));
    await act(async () => answer(listing()));
    expect(screen.queryByRole('dialog', { name: 'git-agent pull requests' })).not.toBeInTheDocument();
  });
});

describe('generated titles and search', () => {
  const TITLE = 'POST /api/titles';
  const patches = (fetchMock) => fetchMock.mock.calls.filter(([, i]) => i?.method === 'PATCH');

  it('titles a new chat from its first exchange, saving locally and on the server', async () => {
    const fetchMock = installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('Knead it.'), 'data: [DONE]\n']),
      [TITLE]: jsonRes({ title: 'Baking Bread' }),
    });
    await renderApp();

    await sendText('How do I bake bread?');
    await flush();

    const [[, init]] = callsTo(fetchMock, 'POST', '/api/titles');
    expect(JSON.parse(init.body)).toEqual({
      text: 'User: How do I bake bread?\n\nAssistant: Knead it.',
    });
    expect(within(document.querySelector('aside')).getByText('Baking Bread')).toBeInTheDocument();
    expect(storedConversations()[0].title).toBe('Baking Bread');
    const [[url, patch]] = patches(fetchMock);
    expect(url).toMatch(/^\/api\/conversations\//);
    expect(JSON.parse(patch.body)).toEqual({ title: 'Baking Bread' });
  });

  it('keeps the first message as the title when no title comes back or it fails', async () => {
    const fetchMock = installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('Knead it.'), 'data: [DONE]\n']),
      [TITLE]: { ok: true, status: 204, json: async () => null },
    });
    await renderApp();
    await sendText('How do I bake bread?');
    await flush();
    expect(storedConversations()[0].title).toBe('How do I bake bread?');
    expect(patches(fetchMock)).toHaveLength(0);

    installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('Sure.'), 'data: [DONE]\n']),
      [TITLE]: () => Promise.reject(new Error('down')),
    });
    fireEvent.click(screen.getByText('New chat'));
    await sendText('Another question');
    await flush();
    expect(storedConversations()[0].title).toBe('Another question');
  });

  it('does not ask after a failed reply', async () => {
    const fetchMock = installFetch({
      [`POST ${CHAT_URL}`]: { ok: false, status: 500, statusText: 'Boom', text: async () => '' },
    });
    await renderApp();
    await sendText('Hello');
    await flush();
    expect(callsTo(fetchMock, 'POST', '/api/titles')).toHaveLength(0);
  });

  it('does not ask after a later turn', async () => {
    saveConversations([conv('c1', 'Old chat', exchange('q', 'a'))]);
    const later = installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('More.'), 'data: [DONE]\n']),
    });
    await renderApp();
    fireEvent.click(within(document.querySelector('aside')).getByText('Old chat'));
    await sendText('And then?');
    await flush();
    expect(callsTo(later, 'POST', '/api/titles')).toHaveLength(0);
  });

  it('a rename while the title is on its way wins', async () => {
    let answer;
    installFetch({
      [`POST ${CHAT_URL}`]: sseRes([delta('Knead it.'), 'data: [DONE]\n']),
      [TITLE]: () => new Promise((resolve) => (answer = resolve)),
    });
    await renderApp();
    await sendText('How do I bake bread?');
    await flush();

    const aside = document.querySelector('aside');
    fireEvent.click(within(aside).getByTitle('Rename'));
    fireEvent.change(within(aside).getByDisplayValue('How do I bake bread?'), {
      target: { value: 'My bread' },
    });
    fireEvent.keyDown(within(aside).getByDisplayValue('My bread'), { key: 'Enter' });
    await act(async () => answer(jsonRes({ title: 'Baking Bread' })));
    await flush();

    expect(storedConversations()[0].title).toBe('My bread');
  });

  it('searches titles and summaries; Escape clears', async () => {
    installFetch({
      '/api/conversations': jsonRes([
        { id: 'a', title: 'Sourdough', updatedAt: 3, messages: exchange('q', 'a'), summary: 'Starter and hydration' },
        { id: 'b', title: 'Gradle', updatedAt: 2, messages: exchange('q', 'a') },
      ]),
    });
    await renderApp();
    const aside = document.querySelector('aside');
    const search = within(aside).getByLabelText('Search conversations');

    fireEvent.change(search, { target: { value: 'hydration' } });
    expect(within(aside).getByText('Sourdough')).toBeInTheDocument();
    expect(within(aside).queryByText('Gradle')).toBeNull();
    expect(within(aside).getByText('Sourdough').closest('.sp-conv').title).toBe(
      'Starter and hydration',
    );

    fireEvent.change(search, { target: { value: 'kotlin' } });
    expect(within(aside).getByText('No conversation matches.')).toBeInTheDocument();

    fireEvent.keyDown(search, { key: 'Escape' });
    fireEvent.keyDown(search, { key: 'a' });
    expect(within(aside).getByText('Gradle')).toBeInTheDocument();
  });
});
