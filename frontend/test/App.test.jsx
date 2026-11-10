import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
        { role: 'user', content: 'qa', images: [] },
        { role: 'assistant', content: 'aa', images: [] },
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

    fireEvent.click(screen.getByTitle('Stop'));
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
        { role: 'user', content: 'Hi Spock', images: [] },
        { role: 'assistant', content: 'Hello **there**', images: [] },
      ],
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

      fireEvent.click(screen.getByTitle('Stop'));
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
    expect(screen.getByTitle('Stop')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Stop'));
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

    fireEvent.click(screen.getByTitle('Attach image'));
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
    fireEvent.click(screen.getByTitle('Stop'));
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
