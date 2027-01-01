# Spock — chat web app for the private AI cluster

![Spock: chat, attachments, side-by-side diffs, projects, apply to branch, dictation](docs/banner.svg)

![Spock: a conversation with a code answer, and the list of conversations](docs/screenshot.jpg)

Spock is a React chat app plus a small Spring Boot service (port `cluster.spock.port`, 8083). It
talks to the cluster router's OpenAI API by default, and to any other OpenAI-compatible provider
you configure. It used to live inside Ai-router (served at `/chat`). It moved out into its own repo
in 2026-11, and the router now only redirects `/chat` here and allows Spock's origin on `/v1/**`
(CORS).

```
Browser ── GET  /                    → the chat page (frontend/, built into the jar)
        ── GET  /api/config          → ConfigController   {routerUrl, chatBaseUrl} from cluster.properties
        ── GET/PUT/PATCH/DELETE /api/conversations[/{id}]
                                     → ConversationController → ConversationStore (one JSON file each,
                                       a folder per signed-in name: X-Remote-User)
        ── WS   /api/stt, GET /api/stt/health
                                     → DictationRelay → stt-serve (speech to text for the 🎤)
        ── GET  /api/repos, /api/repo/files, /api/repo/file, /api/repo/pulls;
           POST /api/repo/apply, /api/repo/pulls/close, /api/repo/pulls/revise
                                     → RepoController → RouterMcpClient → <router>/mcp
                                       → git-agent's git_ls_tree / git_cat_file / git_apply_files /
                                         git_list_pulls / git_close_pull / revise_pr
        ── POST /api/titles                  → TitleController → AppleAssistant → <router>/v1/chat/completions
                                       (model "apple": Apple's on-device model, fm serve)
        ── POST {chatBaseUrl}/chat/completions  (streaming, straight from the browser)
                                     → the router (model "auto"), or OpenAI / Groq / Ollama / custom
```

Chat requests go from the browser straight to the provider. The service only serves the page, the
default provider settings, and the durable copy of saved conversations.

## Behind a reverse proxy, under a path

Spock also runs under a path of another site: Apache on `www.blantz.net` serves it at `/spock/`,
signed in with Basic auth. Nothing is set per site; what makes it work:

- **Relative paths.** The page's own requests and built files are relative to the folder the page
  is served in (`frontend/src/paths.js`, Vite `base: './'`), and the dictation socket is opened in
  that folder too.
- **The router on the same site.** When a request carries `X-Forwarded-Prefix`, `/api/config`
  answers with `spock.router.proxied-path` (`/router`) + `/v1` for the router, so the browser
  reaches it through the same proxy, which passes `/router/v1/` on to the router's `/v1/`.
- **A name per person.** The proxy passes the signed-in name on as `X-Remote-User`, and each name
  has conversations of its own (`conversations.owner`, below). Names are taken as typed: Apache
  treats `brian` and `Brian` as two people.
- **Who may ask at all (cluster-build#44).** `/api/**` answers a request from defiant itself (the
  owner: a browser there, or `ssh -L 8083:localhost:8083 defiant`), and a request from a reverse
  proxy named in `cluster.web.proxies` (cluster.properties) that carries a signed-in name.
  Everything else gets 403, so another machine on the home network can neither read the owner's
  conversations nor pass itself off as a name. At home, use the signed-in address, or name the
  device's reserved address in `cluster.web.trusted` (cluster.properties, cluster-build#69): a
  request from there counts as one from defiant itself. A request whose
  `Host` is not one of `cluster.web.hosts`, or whose `Origin` is another site, gets 421.

What the proxy has to do (Apache directives in brackets):

| For | The proxy must |
|---|---|
| `/spock/` | pass it on to `http://<mini2>:8083/` (`10.0.1.253`) with WebSocket upgrade (`ProxyPass … upgrade=websocket`), set `X-Forwarded-Prefix: /spock` and `X-Forwarded-Proto: https`, and set `X-Remote-User` from the signed-in name (`RequestHeader set X-Remote-User expr=%{REMOTE_USER}`) |
| `/spock/api/stt` | let exactly this path through without the sign-in (`<Location /spock/api/stt>` with `Require all granted`): browsers don't send Basic auth on a WebSocket. Spock guards it itself (below). Don't drop `Origin` on it; name the site in `spock.stt.allowed-origins` instead |
| `/router/v1/` | drop `Origin` (`RequestHeader unset Origin`): the router answers 403 to an origin it doesn't know |
| `/router/v1/` | pass it on to the router's `/v1/`, behind the same sign-in |

The microphone needs HTTPS, which the proxy provides. On the LAN Spock is used directly, as before.

**Dictation off.** With `spock.stt.url` blank (the container on `mini2` runs that way, since stt-serve
listens on defiant's loopback only: ai/spock#21 has what turning it on takes), `/api/stt/health`
answers `enabled: false` and the page hides the 🎤 button.

**The dictation socket's own guard (spock#19).** The socket is the one path the proxy's sign-in
doesn't cover, so Spock checks it:

- **A ticket.** The page asks `POST /api/dictation/ticket` first, an ordinary request the sign-in
  does cover, and opens the socket with `?ticket=…`. A ticket works once, within 60 seconds; a
  socket without a good one gets 403. So only a signed-in page (or the owner's on defiant) can start a
  dictation. The ticket path must stay behind the sign-in: keep it out of the socket's `Location`
  (`/api/dictation/…`, not under `/api/stt`).
- **Limits.** One dictation per person at a time (a new one ends the one before; the person is the
  signed-in name, or `local` for the owner on defiant), at most `spock.stt.max-sessions` (4) at once, and one that
  sends nothing for `spock.stt.idle-timeout` (30 s) or runs longer than `spock.stt.max-length`
  (10 min) is closed, with stt-serve's session.
- **Origin.** The socket takes Spock's own addresses (`cluster.spock.url`,
  `cluster.spock.public-url`) and the sites in `spock.stt.allowed-origins` (for the proxy above:
  `https://www.blantz.net`). A proxy that strips `Origin` makes this check pass for any page, so
  set the property and stop stripping it.

`/api/stt/health` sits under the open path too; it answers up or down and nothing else.

**Pictures in answers.** Every response carries `Content-Security-Policy: img-src 'self' data:
blob:` plus the router's addresses (which serve generated pictures). An answer is Markdown from a
model, and a web page it read can plant an image whose address carries the chat's text to another
site; the browser now refuses to load it (`ImagePolicyFilter`).

## Features

The UI behaviour is described in [`frontend/README.md`](frontend/README.md). In short:

- streaming answers with per-response timing;
- Markdown with syntax highlighting (marked, DOMPurify, highlight.js);
- image and text-file attachments, side-by-side diffs of changed files, project workspaces (a
  repo + branch read through git-agent), "Apply to branch" (with git-agent's pull-request flow on, it
  opens a pull request, which the result links, with Close) and a list of git-agent's open pull
  requests with Revise (a `/git-agent` comment git-agent answers on the pull request) and Close (see `frontend/README.md`; how to test them on the live cluster:
  [`docs/TESTING.md`](docs/TESTING.md));
- provider presets with a live model list;
- a reasoning effort choice (Default / Low / Medium / High), sent as `reasoning_effort` when set;
  on the cluster it reaches gpt-oss (brainiac, and `auto` when it routes there; Ai-router#5);
- ↑/↓ prompt history;
- 🔊 on an answer from the cluster reads it aloud in Spock's voice (cluster-build#19): the
  page turns the Markdown into sentences (`speech.js`; code blocks are skipped) and posts them a
  few at a time to the router's `POST /v1/audio/speech`, playing each WAV while the next is made;
  ■ Stop, or another answer's 🔊, stops it;
- a prompt that asks for a spoken answer ("read it to me", "say it out loud", "answer aloud"…)
  has it read as it streams in, a sentence at a time, with ■ Stop showing meanwhile (spock#14;
  `wantsSpeech`, `Speaker.live` in `speech.js`). The send unlocks audio (a short silence on the
  element later pieces reuse), so Safari and iOS play it; a new prompt stops it;
- 🎤 dictation (spock#13): one press starts, a second press or Esc stops; the phrase being heard
  shows in grey above the prompt box and each finished phrase goes into the prompt at the caret.
  Nothing is sent until you send. The page records the microphone at 16 kHz (`dictation.js`, an
  AudioWorklet) and streams it over the `/api/stt` WebSocket; Spock's server relays it
  (`speech/DictationRelay`, `spock.stt.url` = `cluster.stt.url`) to stt-serve, Apple's on-device
  recognizer on defiant's loopback (cluster-build `ops/stt`), so audio and words stay on the LAN.
  Words appear about a second after they're spoken. `GET /api/stt/health` says whether it's up.
  **Browsers allow the microphone only on HTTPS pages (or localhost)**, so from another device
  Spock must be served over HTTPS; on plain HTTP the 🎤 says so;
- 👍/👎 on answers from the cluster's router, with an optional note (spock#12): each request
  sends `metadata.request_id`, the router traces what it did (route, models, retrieval, tool), and
  the vote goes to the router's `POST /v1/feedback`, which logs both; the vote and the request id
  are saved with the chat (`ConversationMessage.requestId`, `feedback`, `feedbackNote`);
- generated titles and searchable one-line summaries from Apple's on-device model, through the
  router's `apple` alias (`assist/`): after a chat's first reply the page asks `POST /api/titles`
  and uses the answer unless the chat was renamed meanwhile (spock#2); a conversation that rests
  `spock.summary.idle-seconds` after a save gets a rolling one-line summary
  (`ConversationSummarizer`, stored as `summary` and owned by the server, so the page's saves keep
  it), which the sidebar's search box matches along with titles (spock#3). Both are best-effort.

## Build, run, deploy

```bash
cd ~/git/ai/cluster-build && ./check-all.sh spock   # Spotless, PMD, tests, 95% JaCoCo + Vitest gates
cd ~/git/ai/cluster-build && ./gradlew :spock:bootJar  # jar with the page in it (Gradle downloads a pinned Node)
~/git/ai/spock/run.sh                                # foreground; logs in ./logs/spock.log
```

Spock is a container on `mini2` since 2026-12-31 (cluster-build#56, phase 9):
`cluster-build/ops/container-deploy.sh spock` checks, builds the image if it isn't in the registry
(CI pushes `synology.blantz.net:3443/ai/spock:<commit>` after a green push), starts it on `mini2`
and runs the smoke test (health, the page, `/api/repos` through the router and git-agent);
`--rollback` and `--list` go back and show the tags. The stack is
`cluster-build/ops/containers/mini2/spock/compose.yml`; the conversations are in
`/srv/ai/spock/conversations` on `mini2` (pulled to defiant nightly). It reaches the router at
`cluster.router.url` over the LAN. Dictation is off there (ai/spock#21); `deploy.sh`, `restart.sh`
and the launchd plist are gone.

For frontend development, run `cd frontend && npm run dev`. That starts Vite on port 5173 and
proxies `/api` to `localhost:8083`. `npm test` runs Vitest with a 95% line and branch gate; Gradle
runs it as `npmTest`, part of `check`.

Mutation testing: `./gradlew pitest -PskipFrontend` (not part of `check`; build/reports/pitest).
Score 98.1% (267 mutants, 262 detected, 5 survivors) on 2026-12-03. The survivors left are
equivalent mutants in `ConversationStore` (a `return List.of()`, `Optional.empty()` or `false` that
PIT replaces with the same value).

## Configuration (`src/main/resources/application.properties`)

Hosts come from `~/ai-env/cluster/cluster.properties`, which is imported over the built-in defaults. Its
canonical copy is `~/git/ai/cluster-build/config/cluster.properties`.

| Key | Use |
|---|---|
| `cluster.spock.port` | HTTP port (8083) |
| `cluster.router.url` | The router; `/api/config` returns it, plus `chatBaseUrl` = `<router>/v1` |
| `spock.router.proxied-path` | Behind a reverse proxy that serves Spock under a path of another site (`/spock/`, with `X-Forwarded-Prefix` set), `/api/config` returns this path (`/router`) for the router, on the page's own site: the proxy serves the router's `/v1` there. The page's own requests are relative (`paths.js`), so Spock works at the top of a site and under such a path alike |
| `spock.mcp.timeout-seconds` | One read through the router's MCP endpoint (default 60) |
| `spock.apply.timeout-seconds` | One apply, build check included (default 900) |
| `conversations.dir` | Saved conversations, one JSON file per conversation (default `~/ai-env/spock/conversations`; until 2026-11 they lived in the router's `~/.ai-router/conversations`) |
| `conversations.owner` | Behind a reverse proxy that signs people in and passes the name on (`RequestHeader set X-Remote-User expr=%{REMOTE_USER}`), each name has conversations of its own, in `users/<name>` inside `conversations.dir`. This name's are the ones in `conversations.dir` itself, which the page on defiant itself (no name) gets too. Set to `brian`, so that page counts as brian. Blank: every signed-in name has its own. The header is believed only from the reverse proxies in `cluster.web.proxies` and from defiant itself (`OwnerGate`) |
| `management.endpoints.web.exposure.include` | `health`, `info` (build commit for the router's dashboard) and `prometheus` (metrics) |

## Source layout

```
src/main/java/net/blantz/spock/
├── SpockApplication.java                 Spring Boot entry
├── ConfigController.java                 GET /api/config (the router's address; its path on the
│                                         page's own site behind a reverse proxy)
├── repo/
│   ├── RepoController.java               /api/repos, /api/repo/files, /api/repo/file,
│   │                                     /api/repo/apply, /api/repo/pulls, /api/repo/pulls/close,
│   │                                     /api/repo/pulls/revise
│   └── RouterMcpClient.java              calls tools on the router's /mcp (one reused MCP session)
├── conversations/
│   ├── ConversationController.java       list / put / rename / delete, for the request's
│   │                                     X-Remote-User
│   ├── ConversationStore.java            JSON files under conversations.dir; forUser(name) is the
│   │                                     store of users/<name>
│   ├── ConversationRecord.java           id, title, messages, updatedAt, project, summary
│   ├── Project.java                      repo, branch
│   ├── ModelChoice.java                  the provider and model a conversation uses
│   ├── AttachedFile.java                 path, content, blob
│   └── ConversationMessage.java          role, content, images, files, requestId, feedback
├── assist/
│   ├── AppleAssistant.java               asks Apple's on-device model through the router ("apple")
│   ├── TitleController.java              POST /api/titles
│   └── ConversationSummarizer.java       one-line summaries of conversations at rest
└── speech/
    ├── DictationConfig.java              the /api/stt WebSocket and its health check
    └── DictationRelay.java               relays the microphone's audio to stt-serve
frontend/                                 React 18 + Vite app (see frontend/README.md)
run.sh                                    foreground run (deploys use cluster-build/ops/container-deploy.sh)
```

It uses the `net.blantz.app-conventions` plugin from `../build-logic`: Java 27, Spotless, PMD, and the
JaCoCo LINE and BRANCH gate at 95%.

## Licence

This project is licensed under the GNU General Public License, version 3 or later (GPL-3.0-or-later). See [LICENSE](LICENSE).
