package com.lantz.spock.repo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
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
 *       {branch, commit, build, files[]}}: commits reviewed files to a proposal branch
 *   <li>{@code POST /api/repo/discard} {@code {ref: repo:git-agent/…}} → {@code {branch, deleted}}:
 *       deletes such a branch ("Discard branch")
 *   <li>{@code GET /api/repo/branches[?repo=]} → {@code {repos:[{repo, branches[]} | {repo,
 *       error}]}}: git-agent's proposal branches, oldest first (the "git-agent branches" dialog)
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
    return answer.getBody().has("conflicts")
        ? ResponseEntity.status(HttpStatus.CONFLICT).body(answer.getBody())
        : answer;
  }

  /**
   * Deletes one of git-agent's proposal branches (git-agent's {@code git_push_delete}).
   *
   * @param body {@code {ref: "repo:git-agent/…"}}
   * @return {@code {branch, deleted}}
   */
  @PostMapping("/api/repo/discard")
  public ResponseEntity<JsonNode> discard(@RequestBody final JsonNode body) {
    return call("git_push_delete", JSON.createObjectNode().put("ref", body.path("ref").asText()));
  }

  /**
   * git-agent's proposal branches ({@code git_for_each_ref}): every repo, or one. It fetches each
   * repo from the git server, so it gets the apply timeout rather than the read one.
   *
   * @param repo one repo, or none for all
   * @return {@code {repos:[{repo, branches[{branch, source, sourceExists, merged, ahead, commit,
   *     date, subject}]} | {repo, error}]}}
   */
  @GetMapping("/api/repo/branches")
  public ResponseEntity<JsonNode> branches(@RequestParam(required = false) final String repo) {
    final ObjectNode args = JSON.createObjectNode();
    if (repo != null && !repo.isBlank()) {
      args.put("repo", repo);
    }
    return call("git_for_each_ref", args, applyTimeout);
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
      final String tool, final ObjectNode args, final Duration callTimeout) {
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
