// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Request building and response parsing for the OpenAI-compatible chat API and the Spock
// conversation API. No fetching here: App owns the requests and their lifecycle.

import { withFiles } from './attachments.js';
import { api } from './paths.js';
import { PRESETS, isClusterProvider } from './providers.js';

/** The base URL without trailing slashes. */
export function trimBaseUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, '');
}

/** {@code headers} plus a bearer Authorization header when there is an API key. */
export function withAuth(apiKey, headers = {}) {
  return apiKey ? { ...headers, Authorization: `Bearer ${apiKey}` } : { ...headers };
}

/**
 * The chat-completions messages for a conversation: the system prompt (if any), then every turn
 * except the trailing placeholder assistant message. User turns with images become multi-part
 * content.
 */
export function buildMessages(conv, systemPrompt) {
  const system = (systemPrompt || '').trim();
  const head = system ? [{ role: 'system', content: system }] : [];
  return head.concat(
    conv.messages.slice(0, -1).map((m) => {
      const text = m.role === 'user' ? withFiles(m.content, m.files) : m.content;
      if (m.role === 'user' && m.images?.length) {
        return {
          role: 'user',
          content: [
            { type: 'text', text },
            ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        };
      }
      return { role: m.role, content: text };
    }),
  );
}

/** A new id for one request, which feedback on its answer names (spock#12). */
export function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The cluster router's {@code metadata}: the project (code context limited to its repo) and the
 * request id (feedback). Other providers don't get the field.
 */
function routerMetadata(settings, conv, requestId) {
  if (!isClusterProvider(settings.provider)) return {};
  const metadata = {};
  if (conv.project) metadata.project = conv.project.repo;
  if (requestId) metadata.request_id = requestId;
  return Object.keys(metadata).length ? { metadata } : {};
}

/** The streaming chat-completions request: [url, fetch init]. */
export function chatRequest({ settings, conv, systemPrompt, temperature, signal, requestId }) {
  const metadata = routerMetadata(settings, conv, requestId);
  return [
    `${trimBaseUrl(settings.baseUrl)}/chat/completions`,
    {
      method: 'POST',
      headers: withAuth(settings.apiKey, { 'Content-Type': 'application/json' }),
      signal,
      body: JSON.stringify({
        model: settings.model,
        messages: buildMessages(conv, systemPrompt),
        temperature: temperature ?? 0.7,
        stream: true,
        stream_options: { include_usage: true },
        // Only when chosen: models without reasoning refuse the field.
        ...(settings.reasoningEffort ? { reasoning_effort: settings.reasoningEffort } : {}),
        ...metadata,
      }),
    },
  ];
}

/**
 * A thumbs up or down on one answer, with an optional note, for the router's feedback log
 * (spock#12): [url, fetch init].
 */
export function feedbackRequest(settings, requestId, rating, note = '') {
  return [
    `${trimBaseUrl(settings.baseUrl)}/feedback`,
    {
      method: 'POST',
      headers: withAuth(settings.apiKey, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ request_id: requestId, rating, ...(note ? { note } : {}) }),
    },
  ];
}

/** The model-list request: [url, fetch init]. */
export function modelsRequest(settings) {
  return [`${trimBaseUrl(settings.baseUrl)}/models`, { headers: withAuth(settings.apiKey) }];
}

/** Model ids from an OpenAI ({@code data}) or Ollama ({@code models}) model list, sorted. */
export function parseModelList(json) {
  return (json.data || json.models || [])
    .map((m) => m.id || m.name)
    .filter(Boolean)
    .sort();
}

/** The error text for a failed completion request. */
export function httpErrorMessage(status, statusText, body) {
  return `HTTP ${status} — ${(body || statusText).slice(0, 280)}`;
}

/** The text delta of a streamed chunk, if any. */
export function chunkDelta(json) {
  return json.choices?.[0]?.delta?.content;
}

/**
 * The message of an error a provider sends inside the stream (`data: {"error": {...}}`, as the
 * cluster router does for a model it can't run), or null for an ordinary chunk.
 */
export function streamError(json) {
  const error = json?.error;
  if (!error) return null;
  if (typeof error === 'string') return error;
  return error.message || JSON.stringify(error);
}

/** The full text of a non-streamed completion ('' when absent). */
export function completionText(json) {
  return json.choices?.[0]?.message?.content || '';
}

/**
 * Takes the complete lines off an SSE buffer and returns the parsed JSON of each {@code data:}
 * line (skipping comments, other fields, {@code [DONE]} and unparseable payloads), plus the
 * unfinished remainder to prepend to the next read.
 */
export function takeSseEvents(buffer) {
  const events = [];
  let rest = buffer;
  let nl;
  while ((nl = rest.indexOf('\n')) >= 0) {
    const line = rest.slice(0, nl).trim();
    rest = rest.slice(nl + 1);
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      /* not JSON — skip the line */
    }
  }
  return { events, rest };
}

/** Reads an SSE response body to the end, calling {@code onEvent} with each parsed event. */
export async function readSseStream(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      // A last event without its trailing newline still counts.
      takeSseEvents(`${buffer}${decoder.decode()}\n`).events.forEach(onEvent);
      return;
    }
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = takeSseEvents(buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
}

/**
 * The messages as the conversation API stores them: role/content/images only, dropping
 * client-only UI state such as {@code pending} or {@code duration}.
 */
export function toPersistableMessages(messages) {
  return messages.map(
    ({ role, content, images, files, model, provider, requestId, feedback, feedbackNote }) => ({
      role,
      content,
      images: images || [],
      files: files || [],
      ...(model ? { model } : {}),
      ...(provider ? { provider } : {}),
      // Feedback on the reply (spock#12): the router's request id, the vote and its note.
      ...(requestId ? { requestId } : {}),
      ...(feedback ? { feedback } : {}),
      ...(feedbackNote ? { feedbackNote } : {}),
    }),
  );
}

/**
 * The model a conversation was last using, {model, provider}: the one chosen in it (recorded on
 * every send and model change), else its last reply's, else null (chats from before models were
 * recorded).
 */
export function conversationModel(conv) {
  if (conv?.modelChoice?.model) return conv.modelChoice;
  const messages = conv?.messages || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.model) return { model: m.model, provider: m.provider };
  }
  return null;
}

/** A reply's model for display: the model, plus the provider's name when that differs. */
function modelLabel(m, withProvider) {
  const name = m.model || 'unknown model';
  return withProvider && m.provider ? `${name} (${PRESETS[m.provider]?.label || m.provider})` : name;
}

/**
 * Whether the reply at {@code index} was asked of a different model (or provider) than the
 * previous reply that recorded one: {from, to} labels, or null. Display only — never sent to a
 * model. Replies saved before models were recorded have none, and start no comparison.
 */
export function modelChange(messages, index) {
  const m = messages[index];
  if (m?.role !== 'assistant' || !m.model) return null;
  for (let i = index - 1; i >= 0; i--) {
    const prev = messages[i];
    if (prev.role === 'assistant' && prev.model) {
      const providerChanged = (prev.provider || '') !== (m.provider || '');
      if (prev.model === m.model && !providerChanged) return null;
      return { from: modelLabel(prev, providerChanged), to: modelLabel(m, providerChanged) };
    }
  }
  return null;
}

/** The PUT body that saves a conversation: title, messages, and its project and model when set. */
export function conversationBody(conv) {
  return {
    title: conv.title,
    messages: toPersistableMessages(conv.messages),
    ...(conv.project ? { project: conv.project } : {}),
    ...(conv.modelChoice ? { modelChoice: conv.modelChoice } : {}),
  };
}

/** The client's conversation list from {@code GET /api/conversations}, or null if not a list. */
export function fromRemoteConversations(remote) {
  if (!Array.isArray(remote)) return null;
  return remote.map((r) => ({
    id: r.id,
    title: r.title,
    messages: r.messages || [],
    updatedAt: r.updatedAt || 0,
    ...(r.project ? { project: r.project } : {}),
    ...(r.modelChoice ? { modelChoice: r.modelChoice } : {}),
    ...(r.summary ? { summary: r.summary } : {}),
  }));
}

/**
 * Merges the server's conversations into the local ones: a conversation only one side has is
 * kept, and one both have keeps the copy with the newer {@code updatedAt} (the server's on a tie,
 * or when the local copy has no timestamp). Newest first.
 */
export function mergeConversations(local, remote) {
  const byId = new Map(local.map((c) => [c.id, c]));
  remote.forEach((r) => {
    const l = byId.get(r.id);
    if (!l || (l.updatedAt || 0) <= r.updatedAt) byId.set(r.id, r);
  });
  return [...byId.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** Spock's title endpoint: a short title from the router's on-device Apple model. */
export const TITLES_PATH = api('api/titles');

/** Characters of the first exchange a title is written from. */
export const TITLE_SOURCE_CHARS = 2000;

/** A failed reply's marker (stream()): such a reply is not worth titling from. */
export const FAILED_REPLY_MARK = '⚠ Request failed.';

/**
 * The text a new conversation's title is written from: its first message and the start of the
 * reply, or null when there is no successful reply to title from.
 */
export function titleSource(conv) {
  if (!conv || conv.messages.length !== 2) return null;
  const [first, reply] = conv.messages;
  if (reply.role !== 'assistant' || !reply.content || reply.content.includes(FAILED_REPLY_MARK)) {
    return null;
  }
  const question = first.content || conv.title || '';
  return `User: ${question}\n\nAssistant: ${reply.content}`.slice(0, TITLE_SOURCE_CHARS);
}

/** The title in a {@code POST /api/titles} answer, or null. */
export function titleFrom(json) {
  const title = json && typeof json.title === 'string' ? json.title.trim() : '';
  return title ? title.slice(0, 80) : null;
}

/**
 * Whether a conversation matches a sidebar search: every word of the query appears in its title
 * or its summary (written by the server when the chat goes idle), ignoring case.
 */
export function matchesSearch(conv, query) {
  const words = (query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = `${conv.title || ''} ${conv.summary || ''}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** The path of one conversation in the conversation API. */
export function conversationPath(id) {
  return api(`api/conversations/${encodeURIComponent(id)}`);
}

// Project workspaces: git-agent's read tools, through Spock's server and the router's MCP endpoint.

/** {@code repo:branch[:path]} for a project and an optional path. */
export function projectRef(project, path = '') {
  return `${project.repo}:${project.branch}${path ? `:${path}` : ''}`;
}

/** The URL listing the repos git-agent knows. */
export const REPOS_PATH = api('api/repos');

/** The URL listing a project's files. */
export function repoFilesPath(project) {
  return api(`api/repo/files?ref=${encodeURIComponent(projectRef(project))}`);
}

/** The URL reading one file of a project. */
export function repoFilePath(project, path) {
  return api(`api/repo/file?ref=${encodeURIComponent(projectRef(project, path))}`);
}

/** The JSON body of a repo response, or an Error carrying its {error} message. */
export async function repoJson(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) {
    throw new Error(body.error || `${response.status} ${response.statusText}`);
  }
  return body;
}

/**
 * The request that commits reviewed files to a new proposal branch (git-agent's git_apply_files):
 * each changed file's whole new content and the blob id it was read at.
 */
export function applyRequest(project, files, message) {
  return [
    api('api/repo/apply'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: projectRef(project),
        files: files.map((f) => ({ path: f.path, content: f.after, base: f.blob })),
        message,
      }),
    },
  ];
}
