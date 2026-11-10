// Request building and response parsing for the OpenAI-compatible chat API and the Spock
// conversation API. No fetching here: App owns the requests and their lifecycle.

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
      if (m.role === 'user' && m.images?.length) {
        return {
          role: 'user',
          content: [
            { type: 'text', text: m.content },
            ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        };
      }
      return { role: m.role, content: m.content };
    }),
  );
}

/** The streaming chat-completions request: [url, fetch init]. */
export function chatRequest({ settings, conv, systemPrompt, temperature, signal }) {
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
      }),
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
  return messages.map(({ role, content, images }) => ({ role, content, images: images || [] }));
}

/** The client's conversation list from {@code GET /api/conversations}, or null if not a list. */
export function fromRemoteConversations(remote) {
  if (!Array.isArray(remote)) return null;
  return remote.map((r) => ({
    id: r.id,
    title: r.title,
    messages: r.messages || [],
    updatedAt: r.updatedAt || 0,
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

/** The path of one conversation in the conversation API. */
export function conversationPath(id) {
  return `/api/conversations/${encodeURIComponent(id)}`;
}
