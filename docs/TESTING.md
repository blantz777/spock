# Testing Spock's coding features

How to check, by hand, the coding features added in November 2026:

- file attachments;
- side-by-side diffs;
- projects (a repo and branch read through git-agent);
- Apply to branch and Discard branch;
- git-agent's nightly cleanup of merged branches;
- the router picking up git-agent's tools when git-agent connects after the router started.

These are the same checks used when the features were first deployed. The automated tests run
with `cd ~/git/ai/cluster-build && ./check-all.sh spock git-agent ai-router`; this page covers what
only a live cluster can show.

How the pieces connect:

```
Browser ──► Spock :8083 ──► router :8080 /mcp ──► git-agent :8082 ──► git server (Synology)
            /api/repos, /api/repo/files, /api/repo/file, /api/repo/branches,
            /api/repo/apply, /api/repo/discard, /api/repo/pulls, /api/repo/pulls/close,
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
| `/api/repo/branches` | `git_for_each_ref` | no button since 2026-11-20 (old `git-agent/…` branches on `ai/`: enhancement #4 phase E) |
| `/api/repo/discard` | `git_push_delete` | **Discard branch** after an Apply with git-agent's PR flow off |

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

**Test branches:** the apply tests push real branches named `git-agent/apply/<branch>/<run>` to the
repo you pick. Use Spock's own repo, discard what you create, and check at the end that nothing is
left (see [Cleaning up](#cleaning-up)).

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
   `src/main/java/com/lantz/spock/ConfigController.java`. It attaches as a chip.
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

## 3. Apply to branch and Discard branch (in the browser)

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
   Pushed git-agent/apply/master/20261111-134638-4c81 · build passed
   ```

   If the build check fails, the line says `build FAILED`, and **Build output** below it shows the
   end of the output. The branch is still pushed, with `[does-not-compile]` in its commit message.
4. Press **Discard branch**. The line changes to `Discarded git-agent/apply/…`.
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

**Apply and discard:** save this script as `apply-test.py` and run it with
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

# 2. The real base blob: a branch is pushed and the build check runs.
code, out = apply(f["blob"])
print("apply:   ", code, out.get("branch"), out.get("build"))

# 3. Discard it; a second discard finds it gone; master is refused.
branch = out["branch"]
print("discard: ", post("/api/repo/discard", {"ref": "spock:" + branch}))
print("again:   ", post("/api/repo/discard", {"ref": "spock:" + branch}))
print("master:  ", post("/api/repo/discard", {"ref": "spock:master"}))
```

Expected output (the branch name and timing differ):

```
conflict: (409, {'error': 'Changed on master since you read it: README.md. Reload the file(s) and review the change again.', 'conflicts': ['README.md']})
apply:    200 git-agent/apply/master/20261111-134638-4c81 passed
discard:  (200, {'branch': 'git-agent/apply/master/20261111-134638-4c81', 'deleted': True})
again:    (200, {'branch': 'git-agent/apply/master/20261111-134638-4c81', 'deleted': False})
master:   (400, {'error': "Only git-agent's own branches (git-agent/…) can be deleted: master"})
```

If `build` is `failed`, read `buildOutput` in the answer. Two failures are already fixed and should
not come back:

- **`Included build '…/build-logic' does not exist`:** git-agent now links a shared clone of
  `build-logic` next to each working clone.
- **`env: node: No such file or directory` (npmInstall):** the build check now passes
  `-PskipFrontend`.

## 5. Nightly cleanup of merged branches

Every night at 03:30 (`git-agent.prune.cron`), git-agent deletes `git-agent/<tool>/<source>/<run>`
branches already merged into `<source>`. It never deletes unmerged ones. To see it work without
waiting for the night:

1. **Create a merged branch.** Point a test branch at Spock's current `master`. Its commit is
   already in `master`, so it counts as merged.

   ```bash
   cd ~/git/ai/spock && git push --no-verify origin "$(git ls-remote origin refs/heads/master | cut -f1):refs/heads/git-agent/apply/master/prune-test"
   ```

2. **Run a temporary second git-agent.** It uses its own port and workspace and runs the cleanup
   every 20 seconds. It doesn't disturb the real one.

   ```bash
   mkdir -p /tmp/ga-prune-ws && java -jar ~/git/ai/git-agent/build/libs/git-agent-0.0.1-SNAPSHOT.jar --server.port=18082 --git-agent.workspace=/tmp/ga-prune-ws "--git-agent.prune.cron=*/20 * * * * *" > /tmp/ga-prune.log 2>&1 &
   ```

3. **Look for the deletion.** Within about a minute the log shows it, and the branch is gone:

   ```bash
   grep ProposalBranchPruner /tmp/ga-prune.log
   ```

   ```
   ProposalBranchPruner: spock — deleted merged [git-agent/apply/master/prune-test]
   ```

   ```bash
   git -C ~/git/ai/spock ls-remote origin 'refs/heads/git-agent/*'
   ```

   A repo the run couldn't reach would show `ProposalBranchPruner: <repo> skipped — …` instead.

4. **Stop the temporary instance** and remove its workspace:

   ```bash
   pkill -f 'git-agent-0.0.1-SNAPSHOT.jar --server.port=18082'; rm -rf /tmp/ga-prune-ws /tmp/ga-prune.log
   ```

## 5a. The git-agent branches list (in the browser)

Needs git-agent with `git_for_each_ref` (2026-11-13) and a router restarted after it: the router
lists a server's tools only when it first connects, so until then the dialog shows "Unknown tool"
or the router's error.

1. **Make two branches to look at.** In a chat with project `spock:master`, run section 3's steps
   1–3 twice (Apply to branch, but don't press Discard). Each apply pushes a
   `git-agent/apply/master/<run>` branch.
2. In the sidebar, press **git-agent branches**. After a few seconds (it fetches every repo from the
   git server) the dialog lists repos that have git-agent branches, oldest first. Under `spock`,
   each of your branches reads like:

   ```
   git-agent/apply/master/20261113-…
   5 minutes old · 1 commit ahead of master · Apply …
   ```

   Repos with no git-agent branches aren't listed; a repo git-agent can't read shows its error in
   red and the rest still list.
3. **Age filter:** choose **Older than 7 days**. Today's branches disappear (older ones from
   earlier tests stay). Choose **Any age** again.
4. **Delete:** press **Delete** on one branch. It changes to **Keep** and **Delete branch**. Press
   **Keep**: nothing happens. Press **Delete** and then **Delete branch**: the button shows
   **Deleting…**, and the row disappears. Check from the shell that it's gone:

   ```bash
   git -C ~/git/ai/spock ls-remote origin 'refs/heads/git-agent/*'
   ```

5. **Merged:** merge the other branch into `master` yourself (or pick an older branch that was
   merged) and reopen the dialog. It reads `merged into master` until the 03:30 cleanup deletes it.
6. **Errors:** a delete git-agent refuses shows its message in red under the row, and the row
   stays. With the router stopped, opening the dialog shows the router's error instead of the list.
7. Close with **Close** or by clicking outside the dialog.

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
gapid() { launchctl print system/com.lantz.git-agent | awk '/^\tpid =/{print $3}'; }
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
McpService: tools refreshed [+review_file, +document_file, …, +git_push_delete]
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

List any `git-agent/*` branches left on a repo's server:

```bash
git -C ~/git/ai/spock ls-remote origin 'refs/heads/git-agent/*'
```

Delete one, either with **Discard branch** or **git-agent branches** in Spock, or from the shell:

```bash
cd ~/git/ai/spock && git push --no-verify origin --delete git-agent/apply/master/<run>
```

git-agent pushes only to `origin` (the Synology), never to GitHub. `--no-verify` skips any local
pre-push hook (there is none since 2026-11-15; CI checks pushes), which a pure branch deletion doesn't need.
