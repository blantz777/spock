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

## Model change notes

Each reply records the model and provider it was asked of (`model`, `provider` on the message,
saved with the conversation). Where a reply's model or provider differs from the previous reply
that recorded one, a thin divider above it reads "Model changed: auto → gemini" (with the
providers' names when the provider changed too). The note is display only: it is never sent to a
model and has no actions. Replies saved before November 2026 have no model, so they get no note.

**Each chat keeps its model.** A chat records its model choice (`modelChoice`, saved with it) on
every send and whenever you pick a model or save Settings in it; a chat without one uses its last
reply's model. Opening a chat puts that model back in the header when it's on the current
provider. When it's on another provider (whose URL and key differ), a notice above the composer
says "This chat used … on …" with **Switch** (applied directly for a provider without a key, like
the cluster; otherwise Settings opens on that provider with the model filled in) and **Keep
current**. A new chat keeps the last choice. Chats from before models were recorded don't change
the model.

## Errors

A failed request ends the reply with **⚠ Request failed.** and the reason: the provider's HTTP
error, or an error the provider sends inside the stream (`data: {"error": {"message": …}}`, as
the cluster router does for a model it can't run, e.g. "The 'gemini' model requires
GEMINI_API_KEY…"). The provider's message wins over the browser's own ("Load failed", "Failed to
fetch") when the connection drops right after it.

## Coding: files, diffs, projects, apply

- **File attachments.** The + button takes images and text files. A text file (up to 200 KB, no
  binary) shows as a chip and is sent as a fenced block labeled with its path
  (`` ```java src/A.java ``), followed by a note asking the model to return a changed file the
  same way, whole. Past 80 KB of attached text the composer warns that the model may not read it
  all. Files are saved with the conversation (`files` on a message). The eye on a file chip (in the composer or
  on a sent message) opens a read-only viewer: path, size, line count, blob id for a repo file,
  and the text with line numbers and highlighting (`src/components/FileViewer.jsx`).
- **Side-by-side diffs.** When an answer has a code block labeled with the path of a file attached
  earlier in the chat (or with just its name, when only one attached path has that name), a
  "Changed files" panel lists it with +/− counts and a Diff toggle (`src/diffs.js`, jsdiff; far
  unchanged lines folded). Models often wrap a whole file that has fences of its own (a README) in
  a plain ```` ``` ```` fence; Spock then closes the block only after as many inner fences as the
  attached file has, and re-fences it with a longer fence so it shows as one block.
- **Projects.** The header's project button picks a repo and branch git-agent knows (`/api/repos`).
  The chat then sends `metadata.project` to the cluster router (which limits code context to that
  repo; other providers don't get the field), and the composer's "Repo file" button attaches a
  file read from that branch through git-agent (`/api/repo/files`, `/api/repo/file`), keeping its
  blob id. A chat not started yet keeps the choice until its first message.
- **Apply to branch.** In a project, the Changed files panel commits all of an answer's changed
  files to a new `git-agent/apply/<branch>/<run>` branch (`POST /api/repo/apply` → git-agent's
  `git_apply_files`). It needs every file attached from the repo: git-agent refuses (409, shown
  inline) when a file changed on the branch since it was read. The build check's result, and its
  output when it didn't pass, are shown under the panel. With git-agent's pull-request flow on
  (`git-agent.pulls.enabled`), the branch goes to git-agent's fork and git-agent opens a pull
  request with you as reviewer: the result links it, and **Close pull request** closes it unmerged
  (`POST /api/repo/pulls/close`); if Forgejo refuses the pull request, the branch is still pushed and
  the reason shown. With the flow off, merge the branch yourself; **Discard branch** next to the
  result deletes it (`POST /api/repo/discard` → git-agent's
  `git_push_delete`, which only deletes `git-agent/…` branches). git-agent also deletes, every
  night, the `git-agent/…` branches already merged into the branch they came from.
- **git-agent pull requests.** The sidebar's **git-agent pull requests** button lists git-agent's
  open pull requests in every repo (`GET /api/repo/pulls` → git-agent's `git_list_pulls`;
  `src/components/PullsDialog.jsx`, `src/pulls.js`; it replaced the git-agent branches dialog on
  2026-11-20, enhancement #4 phase D). Each row links the pull request in Forgejo (review and merge
  there) and shows its base, its checks and whether it waits on you (git-agent's `needs-you` label).
  **Revise** opens a box: **Ask git-agent** posts it as a `/git-agent` comment (`POST
  /api/repo/pulls/revise` → `revise_pr`), which git-agent answers on the pull request with a new
  commit and a reply. **Close** asks once more (**Keep** / **Close pull request**) and closes it
  unmerged, deleting its branch (`POST /api/repo/pulls/close` → `git_close_pull`).

How to test all of this by hand on the live cluster: [`../docs/TESTING.md`](../docs/TESTING.md).

## Project layout

```
index.html                 entry document + Google Fonts
public/spock-logo.png      logo (sidebar, empty state, favicon)
src/main.jsx               React root
src/App.jsx                the app — state, handlers, streaming, page layout
src/components/*.jsx       Sidebar, EmptyState, UserMessage, AssistantMessage, Composer, ModelMenu,
                           DeleteConfirm, Settings, FileChips, ChangedFiles (+ SideBySideDiff),
                           ProjectMenu, RepoPicker, FileViewer, PullsDialog
src/styles.js              inline styles shared by App and the components
src/attachments.js         file limits, fence language, files → fenced blocks
src/diffs.js               changed files in an answer, side-by-side rows
src/pulls.js               git-agent pull requests: list URL, close/revise requests, check words
src/chatApi.js             request building / response parsing (chat, conversation and repo APIs)
src/markdown.js            marked + DOMPurify rendering
src/promptHistory.js       arrow-key prompt history
src/storage.js             best-effort localStorage helpers
src/providers.js           provider presets, defaults, formatters
src/styles.css             markdown/code theme, scrollbars, animations, hover states
test/                      Vitest tests
```

`App.jsx` is one class component holding all state and handlers; each component receives the App
instance (`app`) and renders from `app.state`. Its regions are commented: lifecycle, helpers,
navigation, composer, projects, streaming, settings & model.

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
button. Providers that ignore `stream: true` fall back to a single JSON completion. **Escape** or **Ctrl+C** stops a streaming reply too: Ctrl+C only when no text is selected
(so copying works), and Escape only when no dialog or menu is open (Escape closes that first).

Elapsed time ticks every 100ms during a response and is stored on the message as
`duration` when it finishes.

## Notes

- Images are sent as base64 data URLs in the OpenAI `image_url` content-part format,
  so the configured model needs vision support.
- Editing a user message truncates the conversation at that point and re-requests.
- `marked` output is sanitized with DOMPurify before rendering.
