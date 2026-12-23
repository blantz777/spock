/*
 * Copyright (C) 2026 Brian Lantz
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
 * PARTICULAR PURPOSE. See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along with
 * this program. If not, see <https://www.gnu.org/licenses/>.
 */
package net.blantz.spock.repo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Repo reads for project workspaces, through git-agent's read tools on the router's MCP endpoint
 * (the branch on the git server, not a local checkout):
 *
 * <ul>
 *   <li>{@code GET /api/repos} → {@code {repos[]}}
 *   <li>{@code GET /api/repo/files?ref=repo:branch[:dir]} → {@code {files[], truncated}}
 *   <li>{@code GET /api/repo/file?ref=repo:branch:path} → {@code {path, blob, content}}
 *   <li>{@code POST /api/repo/apply} {@code {ref, files[{path, content, base}], message}} → {@code
 *       {branch, commit, build, files[], pr?, url?, prError?}}: commits reviewed files to a
 *       proposal branch, and with git-agent's pull-request flow on opens a pull request from it
 *   <li>{@code GET /api/repo/pulls[?repo=]}, {@code POST /api/repo/pulls/close} {@code {repo,
 *       number}}, {@code POST /api/repo/pulls/revise} {@code {repo, number, instructions}}:
 *       git-agent's pull requests (the "git-agent pull requests" dialog)
 * </ul>
 *
 * A bad ref answers 400 with git-agent's {@code {error}}; an unreachable router answers 502.
 */
@RestController
public class RepoController {

  private static final ObjectMapper JSON = new ObjectMapper();

  private final RouterMcpClient mcp;
  private final Duration applyTimeout;

  /**
   * Creates the controller.
   *
   * @param mcp calls git-agent's tools through the router
   * @param applyTimeoutSeconds how long an apply (with its build check) may take ({@code
   *     spock.apply.timeout-seconds})
   */
  public RepoController(
      final RouterMcpClient mcp,
      @Value("${spock.apply.timeout-seconds:900}") final long applyTimeoutSeconds) {
    this.mcp = mcp;
    this.applyTimeout = Duration.ofSeconds(applyTimeoutSeconds);
  }

  /**
   * The repos git-agent knows.
   *
   * @return {@code {repos[]}}
   */
  @GetMapping("/api/repos")
  public ResponseEntity<JsonNode> repos() {
    return call("git_ls_tree", JSON.createObjectNode());
  }

  /**
   * The files of a branch, optionally under a directory.
   *
   * @param ref {@code repo:branch[:dir]}
   * @return {@code {repo, branch, path, files[], truncated}}
   */
  @GetMapping("/api/repo/files")
  public ResponseEntity<JsonNode> files(@RequestParam final String ref) {
    return call("git_ls_tree", JSON.createObjectNode().put("ref", ref));
  }

  /**
   * One file of a branch.
   *
   * @param ref {@code repo:branch:path}
   * @return {@code {repo, branch, path, blob, content}}
   */
  @GetMapping("/api/repo/file")
  public ResponseEntity<JsonNode> file(@RequestParam final String ref) {
    return call("git_cat_file", JSON.createObjectNode().put("ref", ref));
  }

  /**
   * Commits reviewed whole-file changes to a new proposal branch (git-agent's {@code
   * git_apply_files}). A file changed on the branch since it was read is a 409 with {@code
   * conflicts[]}.
   *
   * @param body {@code {ref, files[{path, content, base}], message}}
   * @return {@code {branch, commit, build, buildOutput?, files[]}}
   */
  @PostMapping("/api/repo/apply")
  public ResponseEntity<JsonNode> apply(@RequestBody final JsonNode body) {
    final ObjectNode args =
        JSON.createObjectNode()
            .put("ref", body.path("ref").asText())
            .put("files", body.path("files").toString())
            .put("message", body.path("message").asText(""));
    final ResponseEntity<JsonNode> answer = call("git_apply_files", args, applyTimeout);
    final JsonNode json = Objects.requireNonNull(answer.getBody(), "call() always sets a body");
    return json.has("conflicts") ? ResponseEntity.status(HttpStatus.CONFLICT).body(json) : answer;
  }

  /**
   * git-agent's open pull requests ({@code git_list_pulls}): every repo, or one. It asks Forgejo
   * for each repo, so it gets the apply timeout rather than the read one.
   *
   * @param repo one repo, or none for all
   * @return {@code {pulls:[{repo, number, title, base, branch, checks, labels[], url}], errors?}}
   */
  @GetMapping("/api/repo/pulls")
  public ResponseEntity<JsonNode> pulls(@RequestParam(required = false) final String repo) {
    final ObjectNode args = JSON.createObjectNode();
    if (repo != null && !repo.isBlank()) {
      args.put("repo", repo);
    }
    return call("git_list_pulls", args, applyTimeout);
  }

  /**
   * Closes one of git-agent's pull requests without merging and deletes its branch ({@code
   * git_close_pull}).
   *
   * @param body {@code {repo, number}}
   * @return {@code {repo, number, closed, branchDeleted}}
   */
  @PostMapping("/api/repo/pulls/close")
  public ResponseEntity<JsonNode> closePull(@RequestBody final JsonNode body) {
    return call(
        "git_close_pull",
        JSON.createObjectNode()
            .put("repo", body.path("repo").asText())
            .put("pr", body.path("number").asInt()));
  }

  /**
   * Asks git-agent to revise one of its pull requests ({@code revise_pr}, which posts a {@code
   * /git-agent} comment git-agent answers on the pull request).
   *
   * @param body {@code {repo, number, instructions}}
   * @return {@code {message}}
   */
  @PostMapping("/api/repo/pulls/revise")
  public ResponseEntity<JsonNode> revise(@RequestBody final JsonNode body) {
    try {
      final String message =
          mcp.callText(
              "revise_pr",
              JSON.createObjectNode()
                  .put("repo", body.path("repo").asText())
                  .put("pr", body.path("number").asInt())
                  .put("instructions", body.path("instructions").asText()));
      return ResponseEntity.ok(JSON.createObjectNode().put("message", message));
    } catch (RouterMcpClient.RouterMcpException e) {
      return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
          .body(JSON.createObjectNode().put("error", e.getMessage()));
    }
  }

  private ResponseEntity<JsonNode> call(final String tool, final ObjectNode args) {
    return call(tool, args, null);
  }

  private ResponseEntity<JsonNode> call(
      final String tool, final ObjectNode args, final @Nullable Duration callTimeout) {
    try {
      final JsonNode answer =
          callTimeout == null ? mcp.callJson(tool, args) : mcp.callJson(tool, args, callTimeout);
      return answer.has("error")
          ? ResponseEntity.badRequest().body(answer)
          : ResponseEntity.ok(answer);
    } catch (RouterMcpClient.RouterMcpException e) {
      return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
          .body(JSON.createObjectNode().put("error", e.getMessage()));
    }
  }
}
