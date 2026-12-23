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

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("RouterMcpClient")
class RouterMcpClientTest {

  private static final ObjectMapper JSON = new ObjectMapper();

  /** A response: status, content type, body, and an optional session header. */
  record Reply(int status, String type, String body, String session) {
    static Reply json(String body) {
      return new Reply(200, "application/json", body, null);
    }
  }

  private HttpServer server;
  private final List<String> methods = new ArrayList<>();
  private final List<String> sessions = new ArrayList<>();

  private RouterMcpClient start(Function<JsonNode, Reply> handler) throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/mcp",
        (HttpExchange ex) -> {
          JsonNode req = JSON.readTree(ex.getRequestBody());
          methods.add(req.path("method").asText());
          sessions.add(ex.getRequestHeaders().getFirst("Mcp-Session-Id"));
          Reply reply = handler.apply(req);
          byte[] bytes = reply.body().getBytes(StandardCharsets.UTF_8);
          ex.getResponseHeaders().add("Content-Type", reply.type());
          if (reply.session() != null)
            ex.getResponseHeaders().add("Mcp-Session-Id", reply.session());
          ex.sendResponseHeaders(reply.status(), bytes.length == 0 ? -1 : bytes.length);
          if (bytes.length > 0) ex.getResponseBody().write(bytes);
          ex.close();
        });
    server.start();
    return new RouterMcpClient("http://127.0.0.1:" + server.getAddress().getPort() + "/", 5);
  }

  @AfterEach
  void stop() {
    if (server != null) server.stop(0);
  }

  private static String toolText(String text, boolean error) {
    return JSON.createObjectNode()
        .put("jsonrpc", "2.0")
        .put("id", 1)
        .set(
            "result",
            JSON.createObjectNode()
                .put("isError", error)
                .set(
                    "content",
                    JSON.createArrayNode()
                        .add(JSON.createObjectNode().put("type", "text").put("text", text))))
        .toString();
  }

  private static Reply init(String session) {
    return new Reply(
        200, "application/json", "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}", session);
  }

  @Test
  @DisplayName("opens one session, then calls tools with it and parses their JSON text")
  void callsTools() throws Exception {
    RouterMcpClient client =
        start(
            req ->
                switch (req.path("method").asText()) {
                  case "initialize" -> init("S1");
                  case "notifications/initialized" -> new Reply(202, "application/json", "", null);
                  default -> Reply.json(toolText("{\"repos\":[\"a\"]}", false));
                });
    assertEquals(
        "a", client.callJson("git_ls_tree", JSON.createObjectNode()).path("repos").get(0).asText());
    client.callJson("git_ls_tree", JSON.createObjectNode());
    assertEquals(
        List.of("initialize", "notifications/initialized", "tools/call", "tools/call"), methods);
    assertEquals(java.util.Arrays.asList(null, "S1", "S1", "S1"), sessions);
    // A tool that answers in prose (revise_pr) is read as text.
    assertEquals("{\"repos\":[\"a\"]}", client.callText("revise_pr", JSON.createObjectNode()));
  }

  @Test
  @DisplayName("a forgotten session (404) is reopened and the call retried once")
  void reopensStaleSession() throws Exception {
    int[] calls = {0};
    RouterMcpClient client =
        start(
            req ->
                switch (req.path("method").asText()) {
                  case "initialize" -> init("S" + (++calls[0]));
                  case "notifications/initialized" -> new Reply(202, "application/json", "", null);
                  default ->
                      sessions.get(sessions.size() - 1).equals("S1")
                          ? new Reply(404, "application/json", "{}", null)
                          : Reply.json(toolText("{\"ok\":true}", false));
                });
    assertTrue(client.callJson("t", JSON.createObjectNode()).path("ok").asBoolean());
    assertEquals(2, calls[0]);
  }

  @Test
  @DisplayName("reads an SSE answer's last data line")
  void readsSse() throws Exception {
    RouterMcpClient client =
        start(
            req ->
                switch (req.path("method").asText()) {
                  case "initialize" -> init("S1");
                  case "notifications/initialized" -> new Reply(202, "application/json", "", null);
                  default ->
                      new Reply(
                          200,
                          "text/event-stream",
                          "event: message\ndata: " + toolText("{\"n\":2}", false) + "\n\n",
                          null);
                });
    assertEquals(2, client.callJson("t", JSON.createObjectNode()).path("n").asInt());
  }

  @Test
  @DisplayName("tool errors, JSON-RPC errors, HTTP errors and non-JSON become RouterMcpException")
  void failures() throws Exception {
    String[] mode = {"isError"};
    RouterMcpClient client =
        start(
            req -> {
              String method = req.path("method").asText();
              if (method.equals("initialize")) return init("S1");
              if (method.startsWith("notifications"))
                return new Reply(202, "application/json", "", null);
              return switch (mode[0]) {
                case "isError" -> Reply.json(toolText("boom", true));
                case "rpc" ->
                    Reply.json(
                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"message\":\"no such tool\"}}");
                case "http" -> new Reply(500, "text/plain", "x".repeat(300), null);
                case "notJson" -> Reply.json(toolText("plain text", false));
                default -> Reply.json("not json");
              };
            });
    for (String[] c :
        new String[][] {
          {"isError", "t failed: boom"},
          {"rpc", "no such tool"},
          {"http", "The router answered 500"},
          {"notJson", "t returned no JSON: plain text"},
          {"garbage", "The router sent no JSON"}
        }) {
      mode[0] = c[0];
      RouterMcpClient.RouterMcpException e =
          assertThrows(
              RouterMcpClient.RouterMcpException.class,
              () -> client.callJson("t", JSON.createObjectNode()));
      assertTrue(e.getMessage().contains(c[1]), e.getMessage());
    }
  }

  @Test
  @DisplayName("an unreachable router is reported")
  void unreachable() {
    RouterMcpClient client = new RouterMcpClient("http://127.0.0.1:1", 2);
    RouterMcpClient.RouterMcpException e =
        assertThrows(
            RouterMcpClient.RouterMcpException.class,
            () -> client.callJson("t", JSON.createObjectNode()));
    assertTrue(e.getMessage().contains("unreachable"));
  }

  @Test
  @DisplayName("a 400 on a session also reopens it; without a session id a 404 is just an error")
  void sessionEdgeCases() throws Exception {
    int[] inits = {0};
    RouterMcpClient client =
        start(
            req ->
                switch (req.path("method").asText()) {
                  case "initialize" -> init(++inits[0] == 1 ? "S1" : null);
                  case "notifications/initialized" -> new Reply(202, "application/json", "", null);
                  default ->
                      "S1".equals(sessions.get(sessions.size() - 1))
                          ? new Reply(400, "application/json", "{}", null)
                          : new Reply(404, "application/json", "{\"gone\":1}", null);
                });
    RouterMcpClient.RouterMcpException e =
        assertThrows(
            RouterMcpClient.RouterMcpException.class,
            () -> client.callJson("t", JSON.createObjectNode()));
    assertTrue(e.getMessage().contains("The router answered 404"), e.getMessage());
    assertEquals(2, inits[0]);
  }

  @Test
  @DisplayName("an SSE answer with several data lines is read from the last one")
  void readsTheLastSseDataLine() throws Exception {
    RouterMcpClient client =
        start(
            req ->
                switch (req.path("method").asText()) {
                  case "initialize" -> init("S1");
                  case "notifications/initialized" -> new Reply(202, "application/json", "", null);
                  default ->
                      new Reply(
                          200,
                          "text/event-stream",
                          "data: "
                              + toolText("{\"n\":1}", false)
                              + "\n\nevent: message\ndata: "
                              + toolText("{\"n\":2}", false)
                              + "\n\n",
                          null);
                });
    assertEquals(2, client.callJson("t", JSON.createObjectNode()).path("n").asInt());
  }

  @Test
  @DisplayName("an error body is quoted whole up to 200 characters, then cut")
  void abbreviatesLongBodies() throws Exception {
    String[] body = {"x".repeat(200)};
    RouterMcpClient client =
        start(
            req ->
                req.path("method").asText().equals("initialize")
                    ? new Reply(500, "text/plain", body[0], null)
                    : new Reply(202, "application/json", "", null));
    RouterMcpClient.RouterMcpException whole =
        assertThrows(
            RouterMcpClient.RouterMcpException.class,
            () -> client.callJson("t", JSON.createObjectNode()));
    assertEquals("The router answered 500: " + "x".repeat(200), whole.getMessage());
    body[0] = "y".repeat(201);
    RouterMcpClient.RouterMcpException cut =
        assertThrows(
            RouterMcpClient.RouterMcpException.class,
            () -> client.callJson("t", JSON.createObjectNode()));
    assertEquals("The router answered 500: " + "y".repeat(200) + "…", cut.getMessage());
  }

  @Test
  @DisplayName("an interrupted call fails and keeps the thread's interrupt flag")
  void interrupted() throws Exception {
    RouterMcpClient client =
        start(
            req -> {
              try {
                Thread.sleep(500);
              } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
              }
              return init("S1");
            });
    Thread.currentThread().interrupt();
    RouterMcpClient.RouterMcpException e =
        assertThrows(
            RouterMcpClient.RouterMcpException.class,
            () -> client.callJson("t", JSON.createObjectNode()));
    assertTrue(Thread.interrupted(), "the interrupt flag is restored");
    assertTrue(e.getMessage().contains("Interrupted"), e.getMessage());
  }
}
