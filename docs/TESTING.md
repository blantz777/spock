# Testing Spock's coding features

How to check, by hand, the coding features added in November 2026:

- file attachments;
- side-by-side diffs;
- projects (a repo and branch read through git-agent);
- Apply to branch, which opens a pull request, and Close pull request;
- the git-agent pull requests list (Revise, Close);
- the router picking up git-agent's tools when git-agent connects after the router started.

These are the same checks used when the features were first deployed. The automated tests run
with `cd ~/git/ai/cluster-build && ./check-all.sh spock git-agent ai-router`; this page covers what
only a live cluster can show.

How the pieces connect:

```
Browser ──► Spock :8083 ──► router :8080 /mcp ──► git-agent :8082 ──► git server (Synology)
            /api/repos, /api/repo/files, /api/repo/file,
            /api/repo/apply, /api/repo/pulls, /api/repo/pulls/close,
            /api/repo/pulls/revise
```

Each endpoint calls one of git-agent's git tools through the router's `/mcp`:

| Spock endpoint | git-agent tool | Used by |
|---|---|---|
| `/api/repos`, `/api/repo/files` | `git_ls_tree` | the project menu, the **Repo file** picker |
| `/api/repo/file` | `git_cat_file` | attaching a repo file; reading the base blob before Apply |
| `/api/repo/apply` | `git_apply_files` | **Apply to branch** (opens a pull request with git-agent's PR flow on) |
| `/api/repo/pulls` | `git_list_pulls` | **git-agent pull requests** (sidebar) |
| `/api/repo/pulls/close` | `git_close_pull` | **Close** in git-agent pull requests; **Close pull request** after an Apply |
| `/api/repo/pulls/revise` | `revise_pr` | **Revise** in git-agent pull requests |

To call these tools directly, without Spock, see "The git tools" in
`~/git/ai/git-agent/docs/TESTING.md`.

## Before you start

- **Running services:** the router, git-agent and Spock, all on defiant.
- **curl:** on defiant, use `/usr/bin/curl` for LAN hosts. The MacPorts `curl` on the `PATH` is
  blocked by macOS Local Network privacy.
- **Health checks:** each command should print `200`.

```bash
for u in http://defiant.blantz.net:8080/api/status http://defiant.blantz.net:8082/actuator/health http://defiant.blantz.net:8083/actuator/health; do /usr/bin/curl -s -o /dev/null -w "%{http_code} $u\n" -m 5 "$u"; done
```

- **git-agent's tools:** the router must list git-agent's tools on `/mcp`. The quickest check is
  Spock's repo list. If it answers `{"error":"Unknown tool: …"}` instead of `{"repos":[…]}`, see
  [Tools from a git-agent that connects late](#6-tools-from-a-git-agent-that-connects-late).

```bash
/usr/bin/curl -s http://defiant.blantz.net:8083/api/repos
```

**Test pull requests:** with git-agent's pull-request flow on (since 2026-11-20), each apply pushes
a `git-agent/apply/<branch>/<run>` branch to git-agent's fork and opens a real pull request on the
repo you pick, with you as reviewer. Use Spock's own repo, close what you create, and check at the
end that nothing is left (see [Cleaning up](#cleaning-up)).

## 1. File attachments and diffs (in the browser)

1. Open `http://defiant.blantz.net:8083`.
2. Save this file somewhere as `Greeting.java`:

   ```java
   public class Greeting {
     public String hello() {
       return "hello";
     }
   }
   ```

3. Press **+** in the composer and pick the file. A chip with `Greeting.java` and its size (about
   `75 B`) appears above the input.
4. Type `Make hello() take a name and greet it.` and send.
5. Check the answer:
   - **The changed file:** it includes the whole updated file in a block labeled
     ```` ```java Greeting.java ````. The message carries a note asking the model for that format.
     If the model ignores it, regenerate.
   - **The panel:** a **Changed files** panel lists `Greeting.java` with `+n −n` counts.
   - **Diff:** **Diff** shows old and new side by side. Unchanged stretches more than three lines
     from a change fold into `⋯ n unchanged lines`. **Hide diff** closes it.
6. Check the refusals and warnings:
   - **Binary:** attach any binary file (a `.jar` or `.zip`). The composer says it "looks like a
     binary file, so it wasn't attached".
   - **Too large:** a text file over 200 KB is refused as "too large to attach".
   - **Too much in total:** attaching more than 80 KB of text in total shows "Attached files total
     … more than the model can likely read at once".
7. Reload the page. The conversation, its file chip and the Changed files panel all come back,
   because files are saved with the conversation.

## 2. Projects (in the browser)

1. Click **No project** in the header. The menu lists the repos git-agent knows.
2. Pick `spock`, branch `master`, then **Use project**. The header now shows `spock:master`.
3. Click **Repo file** in the composer, filter by `ConfigController`, and pick
   `src/main/java/net/blantz/spock/ConfigController.java`. It attaches as a chip.
4. Click the eye icon on the file's chip. A read-only viewer opens, showing:
   - the file's full path;
   - its size, line count and short blob id (for example `25234c6c`), then `read-only`;
   - the text with line numbers, highlighted as Java on a dark background.

   Close it with **Close**, the Escape key, or a click outside it. Sent messages have the same eye
   on their file chips, and files attached from your computer have it too (without a blob id).
5. Ask something about the file and send.
   - **Request:** in the browser's developer tools (Network tab), the request to
     `/v1/chat/completions` carries `"metadata": {"project": "spock"}`. The router uses it to limit
     its code-search context to that repo. Only the cluster router gets this field, not OpenAI or
     Groq.
   - **Router log:** if the question went to the planner or coder route, the router log
     (`~/ai-env/router/router.log`) shows `Code context: …` lines naming only `spock/…` paths.
6. Reopen the menu and choose **No project**. The header goes back to `No project`.
7. Errors to try:
   - **Unknown branch:** set the branch to `no-such-branch` and open **Repo file**. The picker says
     "Unknown branch 'no-such-branch' in repo spock".
   - **Binary file:** a binary file from the repo is refused inside the picker.

## 3. Apply to branch and Close pull request (in the browser)

1. In a chat with project `spock:master`, attach `README.md` with **Repo file**. **Apply to
   branch** works only for files attached from the project's repo, because it needs the version
   you read.
2. Choose the **`coder`** model in the header, then send `Add a line "Test line" at the very end
   of this file. Reply with the whole file.`
   - **Why coder:** it's the code model (`qwen3.8:27b-mlx`), and its answers can run to 4,096
     tokens, enough for a whole file.
   - **Why not auto:** `auto` picks a route per message, and an editing request can land on the
     small fast model (`fast` or `rag`). That model is unreliable at returning a whole file, and
     once answered just `Test line`.
   - **Check the diff before applying.** The answer shows the README as one code block, even
     though the README has code blocks of its own. Open **Diff**: it should show only the added
     line. A model copying a whole file sometimes changes other lines too (one model changed the
     spacing of 22 aligned lines); an apply would commit those, so regenerate or edit instead.
3. In the Changed files panel, press **Apply to branch**. The button shows **Applying…** while it
   runs, then:

   ```
   Opened pull request #11 · build passed
   ```

   `#11` links the pull request in Forgejo. If the build check fails, the line says `build
   FAILED`, and **Build output** below it shows the end of the output; the pull request is still
   opened, with `[does-not-compile]` in its commit message. (With git-agent's flow off, or if
   Forgejo refused the pull request, the line reads `Pushed git-agent/apply/master/… · build
   passed`, the second case with "No pull request: …" below it.)
4. Press **Close pull request**. The button shows **Closing…**, then the line reads `Closed pull
   request #11`. In Forgejo the pull request is closed unmerged and its branch is gone.
5. **Conflict:** attach `README.md` again, change it on `master` some other way (or wait until it
   changes), then apply the old answer. The panel shows "Changed on master since you read it:
   README.md. Reload the file(s) and review the change again." and nothing is pushed.
6. **No project:** with no project chosen, the panel shows no **Apply to branch** button. With a
   project but a file attached from your computer, the button is disabled, and its tooltip says to
   attach the file from the repo.

## 4. The same checks from the command line

Spock's server endpoints can be called directly. These are the exact checks used on deploy day.

**Reads:**

```bash
H=http://defiant.blantz.net:8083
/usr/bin/curl -s $H/api/repos
/usr/bin/curl -s "$H/api/repo/files?ref=spock:master:src/main" | head -c 300; echo
/usr/bin/curl -s "$H/api/repo/file?ref=spock:master:src/main/resources/application.properties" | head -c 300; echo
/usr/bin/curl -s -w ' [%{http_code}]\n' "$H/api/repo/file?ref=spock:master:nope.txt"
/usr/bin/curl -s -w ' [%{http_code}]\n' "$H/api/repo/file?ref=spock:nobranch:a"
```

The last two answer 400:

- `{"error":"No file nope.txt on spock:master"}`
- `{"error":"Unknown branch 'nobranch' in repo spock"}`

**Apply and close:** save this script as `apply-test.py` and run it with
`/usr/bin/python3 apply-test.py`.

```python
import json, urllib.request, urllib.error

H = "http://defiant.blantz.net:8083"

def get(path):
    return json.load(urllib.request.urlopen(H + path, timeout=60))

def post(path, body):
    req = urllib.request.Request(H + path, json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    try:
        r = urllib.request.urlopen(req, timeout=900)
        return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)

f = get("/api/repo/file?ref=spock:master:README.md")
changed = f["content"] + "\n<!-- apply test -->\n"

def apply(base):
    return post("/api/repo/apply", {
        "ref": "spock:master",
        "files": [{"path": "README.md", "content": changed, "base": base}],
        "message": "Spock apply test (safe to delete)",
    })

# 1. A stale base blob: 409, nothing pushed.
print("conflict:", apply("0" * 40))

# 2. The real base blob: a pull request is opened and the build check runs.
code, out = apply(f["blob"])
print("apply:   ", code, out.get("pr"), out.get("build"))

# 3. It's in git-agent's list; close it; closing it again is refused.
print("listed:  ", [p["number"] for p in get("/api/repo/pulls?repo=spock")["pulls"]])
print("close:   ", post("/api/repo/pulls/close", {"repo": "spock", "number": out["pr"]}))
print("again:   ", post("/api/repo/pulls/close", {"repo": "spock", "number": out["pr"]}))
```

Expected output (the branch name and timing differ):

```
conflict: (409, {'error': 'Changed on master since you read it: README.md. Reload the file(s) and review the change again.', 'conflicts': ['README.md']})
apply:    200 11 passed
listed:   [11]
close:    (200, {'repo': 'spock', 'number': 11, 'closed': True, 'branchDeleted': True})
again:    (400, {'error': 'spock has no open git-agent pull request #11'})
```

If `build` is `failed`, read `buildOutput` in the answer. Two failures are already fixed and should
not come back:

- **`Included build '…/build-logic' does not exist`:** git-agent now links a shared clone of
  `build-logic` next to each working clone.
- **`env: node: No such file or directory` (npmInstall):** the build check now passes
  `-PskipFrontend`.

## 5. The git-agent pull requests list (in the browser)

Needs git-agent with `git_list_pulls`, `git_close_pull` and `revise_pr` (2026-11-20) and a router
restarted after it (until Ai-router#7 is fixed, the router learns a connected server's new tools
only when it restarts).

1. **Make a pull request to look at.** In a chat with project `spock:master`, run section 3's steps
   1–3 (Apply to branch, but don't close it).
2. In the sidebar, press **git-agent pull requests**. The dialog lists git-agent's open pull
   requests per repo. Your row reads like:

   ```
   #12 Apply change from Spock: …
   into master · checks running
   ```

   When its check passes and nothing is asked, git-agent labels it `needs-you` and the row adds
   `· waits on you` (reopen the dialog to see it). A repo git-agent can't read shows its error in
   red and the rest still list.
3. **Revise:** press **Revise**, type `Add a second line "Another test line".`, and press **Ask
   git-agent**. The row shows "Asked for a revision of pull request #12 …". Within a few minutes the
   pull request in Forgejo gets a `/git-agent` comment, then git-agent's new commit and a reply
   naming the files it changed.
4. **Close:** press **Close**. It changes to **Keep** and **Close pull request**. Press **Keep**:
   nothing happens. Press **Close** and then **Close pull request**: the row disappears, and in
   Forgejo the pull request is closed unmerged with its branch deleted.
5. **Errors:** a close git-agent refuses shows its message in red under the row, and the row stays.
   With the router stopped, opening the dialog shows the router's error instead of the list.
6. Close the dialog with **Close** or by clicking outside it.

## 6. Tools from a git-agent that connects late

If git-agent is down when the router starts, the router now adds git-agent's tools as soon as it
connects, with no restart. Before, Spock's repo features failed with `Unknown tool` until the
router restarted. To reproduce this you have to stop git-agent and restart the router, so do it
when no one is using the cluster.

**How the window works:** git-agent's launchd plist has `ThrottleInterval 30`. Stopping it twice in
quick succession makes launchd wait until 30 s after the last launch before starting it again, and
that window is long enough to restart the router. Don't pause git-agent with `kill -STOP` instead:
the router waits up to git-agent's one-hour timeout for an answer, on its startup thread.

```bash
gapid() { launchctl print system/net.blantz.git-agent | awk '/^\tpid =/{print $3}'; }
P1=$(gapid); kill -TERM "$P1"
until P2=$(gapid); [ -n "$P2" ] && [ "$P2" != "$P1" ]; do sleep 0.25; done
sleep 1; kill -TERM "$P2"
~/git/ai/Ai-router/restart.sh
```

**Right after the restart**, the router log shows git-agent as unavailable, and Spock's repo list
fails:

```bash
grep 'git-agent' ~/ai-env/router/router.log | tail -2
```

```
ExternalMcpRegistry: [git-agent] unavailable — tools not registered
```

```bash
/usr/bin/curl -s http://defiant.blantz.net:8083/api/repos
```

```
{"error":"Unknown tool: invalid_tool_name"}
```

**About 30 s later**, git-agent is back and the router's health check picks it up. No restart is
needed:

```bash
grep -E 'now available|McpToolRefresher|tools refreshed' ~/ai-env/router/router.log | tail -3
```

```
ExternalMcpRegistry: [git-agent] now available — registered 11 tool(s)
McpToolRefresher: tool lists rebuilt — 16 tool(s)
McpService: tools refreshed [+review_file, +document_file, …, +git_close_pull]
```

```bash
/usr/bin/curl -s http://defiant.blantz.net:8083/api/repos
```

The repo list now answers `{"repos":[…]}`. Spock's own MCP session to the router recovers by itself
from the restart.

## 7. Model change notes (in the browser)

1. In any chat, send a message on `auto`.
2. Choose another model in the header (for example `coder`), then send another message.
3. Above the second reply, a thin divider reads `Model changed: auto → coder`. A failed reply
   ("Request failed …") gets one too, so you can tell which model failed.
4. Switch the provider in **Settings** (for example to OpenAI) and send. The note names both
   providers: `coder (Cluster) → gpt-4o-mini (OpenAI)`.
5. Reload the page: the notes come back (the model is saved with each reply). In the browser's
   developer tools, the request to `/chat/completions` contains no "Model changed" text.
6. **Each chat keeps its model.** Pick `coder` in one chat and `auto` in another (you don't need to
   send). Switching between them in the sidebar switches the header's model each time. **New chat**
   keeps the last one chosen.
7. In a chat whose last reply used the cluster, switch the provider to OpenAI in **Settings**, then
   open another cluster chat. A notice above the composer reads "This chat used … on Cluster;
   you're on OpenAI." **Switch** goes back to the cluster and that model; **Keep current**
   dismisses it.

## Cleaning up

Close any test pull requests left open with **git-agent pull requests** in Spock (closing deletes
their branch in git-agent's fork). With git-agent's flow off, applies push to `origin` instead;
list those branches:

```bash
git -C ~/git/ai/spock ls-remote origin 'refs/heads/git-agent/*'
```

and delete one from the shell:

```bash
cd ~/git/ai/spock && git push --no-verify origin --delete git-agent/apply/master/<run>
```

git-agent pushes only to the Synology (its fork, or `origin` with the flow off), never to GitHub. `--no-verify` skips any local
pre-push hook (there is none since 2026-11-15; CI checks pushes), which a pure branch deletion doesn't need.
