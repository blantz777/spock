# Spock

An AI chat app for any OpenAI-compatible provider — OpenAI, Groq, Ollama, or a custom
endpoint. Warm editorial styling, streaming responses, markdown + syntax highlighting,
image attachments, and per-response timing.

Plain React 18 + Vite. Chat requests go from the browser straight to the configured provider.
The Spock Spring Boot service (`~/git/ai/spock`, port `cluster.spock.port`, 8083) serves the built
page and two small APIs: `GET /api/config` (the cluster router's `chatBaseUrl`, from
`cluster.properties`, used as the default provider with model `auto`) and `/api/conversations`
(saved conversations, one JSON file each under `conversations.dir`).

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173; proxies /api to the Spock service on localhost:8083
npm test             # Vitest, 95% line + branch gate (Gradle's npmTest, part of ./gradlew check)
```

`npm run build` writes the bundle to `../build/frontend/static`, which the Spring Boot jar serves
at `/`. Build and check the whole service through the composite build:
`cd ~/git/ai/cluster-build && ./check-all.sh spock`. On defiant it runs as the launchd system daemon
`deploy/com.lantz.spock.plist`; `~/git/ai/spock/deploy.sh` builds and installs it and `restart.sh`
restarts it.

## Configuring a provider

Open **Settings** in the sidebar and pick a provider:

| Provider | Base URL | API key |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | required |
| Groq | `https://api.groq.com/openai/v1` | required |
| Ollama | `http://localhost:11434/v1` | not required |
| Custom | anything OpenAI-compatible | usually required |

**Fetch list** pulls live models from the provider's `/models` endpoint. Settings persist in
`localStorage` (`spock.settings`). Conversations render from `localStorage`
(`spock.conversations`) at once and are then reconciled with the Spock service's
`/api/conversations`, the durable copy; every call to it is best-effort, so the chat keeps working
when the service is unreachable.

## Prompt history

In the message box, **↑** recalls the previous prompt you sent and **↓** steps forward again,
back to whatever you were typing; **Esc** returns to it directly. A recalled prompt can be
edited before you send it. ↑ only acts with the cursor on the first line and ↓ on the last, so
the arrows still move around a multi-line prompt. ↑ starts with the open conversation's own
prompts, then continues into earlier ones from other conversations; picking a conversation or
starting a new chat puts the cursor back in the message box. The last 100 sent prompts persist
in `localStorage` (`spock.promptHistory`).

### CORS

Requests go straight from the browser to the provider, so the provider must allow
browser origins. OpenAI and Groq do. For Ollama, start it with:

```bash
OLLAMA_ORIGINS=* ollama serve
```

A locked-down custom endpoint may need a small reverse proxy that adds CORS headers.

Your API key never leaves the browser except in the `Authorization` header sent to the
provider you configured.

## Project layout

```
index.html            entry document + Google Fonts
public/spock-logo.png  logo (sidebar, empty state, favicon)
src/main.jsx          React root
src/App.jsx           the app — state, streaming, all UI
src/chatApi.js        request building / response parsing (chat API + conversation API)
src/markdown.js       marked + DOMPurify rendering
src/promptHistory.js  arrow-key prompt history
src/storage.js        best-effort localStorage helpers
src/providers.js      provider presets, defaults, formatters
src/styles.css        markdown/code theme, scrollbars, animations, hover states
test/                 Vitest tests
```

`App.jsx` is one class component. Its regions are commented: lifecycle, helpers,
navigation, composer, streaming, settings & model, renders.

## Behavior options

Defaults live in `App.defaultProps` (`src/App.jsx`) — pass them to `<App />` in
`main.jsx` to override:

| Prop | Default | Effect |
| --- | --- | --- |
| `systemPrompt` | `''` | Prepended as a `system` message on every request |
| `temperature` | `0.7` | Sampling temperature |
| `enterToSend` | `true` | `true`: Enter sends, Shift+Enter newline. `false`: Enter newline, Cmd/Ctrl+Enter sends |

```jsx
<App systemPrompt="You are Spock. Answer with logic." temperature={0.4} />
```

## How streaming works

`stream()` POSTs to `/chat/completions` with `stream: true`, reads the response body
with a `ReadableStream` reader, and parses SSE `data:` lines, appending each
`choices[0].delta.content` to the trailing assistant message. `stream_options.include_usage`
supplies the token counts shown in the header. An `AbortController` backs the stop
button. Providers that ignore `stream: true` fall back to a single JSON completion.

Elapsed time ticks every 100ms during a response and is stored on the message as
`duration` when it finishes.

## Notes

- Images are sent as base64 data URLs in the OpenAI `image_url` content-part format,
  so the configured model needs vision support.
- Editing a user message truncates the conversation at that point and re-requests.
- `marked` output is sanitized with DOMPurify before rendering.
