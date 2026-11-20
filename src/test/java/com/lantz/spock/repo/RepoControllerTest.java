package com.lantz.spock.repo;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

@DisplayName("RepoController")
class RepoControllerTest {

  private static final ObjectMapper JSON = new ObjectMapper();
  private final RouterMcpClient mcp = mock(RouterMcpClient.class);
  private final RepoController controller = new RepoController(mcp, 900);

  @Test
  @DisplayName("passes git-agent's answers through; an error object is a 400")
  void answers() throws Exception {
    when(mcp.callJson("git_ls_tree", JSON.createObjectNode()))
        .thenReturn(JSON.readTree("{\"repos\":[\"spock\"]}"));
    when(mcp.callJson("git_ls_tree", JSON.createObjectNode().put("ref", "spock:master")))
        .thenReturn(JSON.readTree("{\"files\":[\"a\"]}"));
    when(mcp.callJson(eq("git_cat_file"), eq(JSON.createObjectNode().put("ref", "spock:master:x"))))
        .thenReturn(JSON.readTree("{\"error\":\"No file x\"}"));
    assertAll(
        () -> assertEquals("spock", controller.repos().getBody().path("repos").get(0).asText()),
        () -> assertEquals(HttpStatus.OK, controller.files("spock:master").getStatusCode()),
        () ->
            assertEquals(
                HttpStatus.BAD_REQUEST, controller.file("spock:master:x").getStatusCode()));
  }

  @Test
  @DisplayName("a router failure is a 502 with its message")
  void routerDown() {
    when(mcp.callJson(eq("git_cat_file"), eq(JSON.createObjectNode().put("ref", "a:b:c"))))
        .thenThrow(new RouterMcpClient.RouterMcpException("unreachable"));
    var response = controller.file("a:b:c");
    assertEquals(HttpStatus.BAD_GATEWAY, response.getStatusCode());
    assertEquals("unreachable", response.getBody().path("error").asText());
  }

  @Test
  @DisplayName("apply forwards ref, files (as a JSON string) and message with the long timeout")
  void apply() throws Exception {
    final var args =
        JSON.createObjectNode()
            .put("ref", "spock:master")
            .put("files", "[{\"path\":\"a\",\"content\":\"x\",\"base\":\"b\"}]")
            .put("message", "m");
    when(mcp.callJson(eq("git_apply_files"), eq(args), eq(java.time.Duration.ofSeconds(900))))
        .thenReturn(JSON.readTree("{\"branch\":\"git-agent/apply/master/1\"}"));
    final var body =
        JSON.readTree(
            "{\"ref\":\"spock:master\",\"files\":[{\"path\":\"a\",\"content\":\"x\",\"base\":\"b\"}],\"message\":\"m\"}");
    final var ok = controller.apply(body);
    assertEquals(HttpStatus.OK, ok.getStatusCode());
    assertEquals("git-agent/apply/master/1", ok.getBody().path("branch").asText());
  }

  @Test
  @DisplayName("an apply conflict is a 409; other errors stay 400")
  void applyConflict() throws Exception {
    when(mcp.callJson(
            eq("git_apply_files"),
            org.mockito.ArgumentMatchers.any(),
            org.mockito.ArgumentMatchers.any()))
        .thenReturn(JSON.readTree("{\"error\":\"Changed\",\"conflicts\":[\"a\"]}"))
        .thenReturn(JSON.readTree("{\"error\":\"No changes\"}"));
    assertEquals(
        HttpStatus.CONFLICT, controller.apply(JSON.readTree("{\"ref\":\"a:b\"}")).getStatusCode());
    assertEquals(HttpStatus.BAD_REQUEST, controller.apply(JSON.readTree("{}")).getStatusCode());
  }

  @Test
  @DisplayName("git-agent's pull requests: list, close, and revise (whose answer is prose)")
  void pulls() throws Exception {
    final var timeout = java.time.Duration.ofSeconds(900);
    when(mcp.callJson(eq("git_list_pulls"), eq(JSON.createObjectNode()), eq(timeout)))
        .thenReturn(JSON.readTree("{\"pulls\":[{\"repo\":\"spock\",\"number\":8}]}"));
    when(mcp.callJson(
            eq("git_list_pulls"), eq(JSON.createObjectNode().put("repo", "spock")), eq(timeout)))
        .thenReturn(JSON.readTree("{\"pulls\":[]}"));
    when(mcp.callJson("git_close_pull", JSON.createObjectNode().put("repo", "spock").put("pr", 8)))
        .thenReturn(JSON.readTree("{\"closed\":true}"));
    when(mcp.callText(
            "revise_pr",
            JSON.createObjectNode().put("repo", "spock").put("pr", 8).put("instructions", "x")))
        .thenReturn("Asked for a revision of pull request #8");
    when(mcp.callText(
            "revise_pr",
            JSON.createObjectNode().put("repo", "spock").put("pr", 9).put("instructions", "x")))
        .thenThrow(new RouterMcpClient.RouterMcpException("revise_pr failed: no PR #9"));
    final var revise =
        controller.revise(
            JSON.readTree("{\"repo\":\"spock\",\"number\":8,\"instructions\":\"x\"}"));
    final var failed =
        controller.revise(
            JSON.readTree("{\"repo\":\"spock\",\"number\":9,\"instructions\":\"x\"}"));
    assertAll(
        () ->
            assertEquals(
                8, controller.pulls(null).getBody().path("pulls").get(0).path("number").asInt()),
        () -> assertEquals(0, controller.pulls("spock").getBody().path("pulls").size()),
        () ->
            assertTrue(
                controller
                    .closePull(JSON.readTree("{\"repo\":\"spock\",\"number\":8}"))
                    .getBody()
                    .path("closed")
                    .asBoolean()),
        () -> assertEquals(HttpStatus.OK, revise.getStatusCode()),
        () -> assertTrue(revise.getBody().path("message").asText().contains("#8")),
        () -> assertEquals(HttpStatus.BAD_GATEWAY, failed.getStatusCode()),
        () -> assertTrue(failed.getBody().path("error").asText().contains("no PR #9")));
  }

  @Test
  @DisplayName("discard forwards the ref to git_push_delete")
  void discard() throws Exception {
    when(mcp.callJson(
            "git_push_delete", JSON.createObjectNode().put("ref", "spock:git-agent/a/m/1")))
        .thenReturn(JSON.readTree("{\"deleted\":true}"));
    final var out = controller.discard(JSON.readTree("{\"ref\":\"spock:git-agent/a/m/1\"}"));
    assertEquals(HttpStatus.OK, out.getStatusCode());
    assertTrue(out.getBody().path("deleted").asBoolean());
  }

  @Test
  @DisplayName("branches asks git_for_each_ref for every repo, or one, with the long timeout")
  void branches() throws Exception {
    final var timeout = java.time.Duration.ofSeconds(900);
    when(mcp.callJson(eq("git_for_each_ref"), eq(JSON.createObjectNode()), eq(timeout)))
        .thenReturn(JSON.readTree("{\"repos\":[{\"repo\":\"a\",\"branches\":[]}]}"));
    when(mcp.callJson(
            eq("git_for_each_ref"), eq(JSON.createObjectNode().put("repo", "b")), eq(timeout)))
        .thenReturn(JSON.readTree("{\"repos\":[{\"repo\":\"b\",\"branches\":[]}]}"));
    assertAll(
        () ->
            assertEquals(
                "a",
                controller.branches(null).getBody().path("repos").get(0).path("repo").asText()),
        () ->
            assertEquals(
                "a", controller.branches(" ").getBody().path("repos").get(0).path("repo").asText()),
        () ->
            assertEquals(
                "b",
                controller.branches("b").getBody().path("repos").get(0).path("repo").asText()));
  }
}
