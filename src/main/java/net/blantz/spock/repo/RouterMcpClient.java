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
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Calls tools on the router's MCP endpoint ({@code <router>/mcp}, Streamable HTTP): git-agent's
 * read tools reach Spock this way. One MCP session is opened lazily and reused; when the router
 * forgets it (a restart), the call opens a new one and retries once.
 *
 * <p>Why not {@code net.blantz:mcpclient} (spock#16, decided 2026-12-01): LangChain4j's MCP client
 * under it has one timeout for every call, fixed when it is built, and an apply needs 15 minutes
 * where a read should give up after one (two clients, two sessions); it connects eagerly, so a
 * router that is down when Spock starts leaves it unavailable until a scheduled reconnect; and a
 * call made after a router restart fails until that reconnect, where this client reopens the
 * session within the call. Its LangChain4j fixes (multi-line SSE data, 4xx JSON-RPC errors, the 20
 * MiB limit) don't arise with the router's one-line answers. It would also bring LangChain4j and
 * mcpclient's auto-configuration into an app that has neither, to replace this one class.
 */
@Component
public class RouterMcpClient {

  private static final ObjectMapper JSON = new ObjectMapper();
  private static final String PROTOCOL = "2025-11-25";

  private final URI endpoint;
  private final HttpClient http;
  private final Duration timeout;
  private final AtomicLong ids = new AtomicLong();
  private final Object sessionLock = new Object();
  private volatile boolean opened;
  private volatile @Nullable String sessionId;

  /**
   * Creates the client.
   *
   * @param routerUrl the router's base URL ({@code cluster.router.url})
   * @param timeoutSeconds how long one call may take ({@code spock.mcp.timeout-seconds})
   */
  public RouterMcpClient(
      @Value("${cluster.router.url}") final String routerUrl,
      @Value("${spock.mcp.timeout-seconds:60}") final long timeoutSeconds) {
    this.endpoint = URI.create(routerUrl.replaceAll("/+$", "") + "/mcp");
    this.timeout = Duration.ofSeconds(timeoutSeconds);
    this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
  }

  /**
   * Calls a tool and returns its first text block parsed as JSON.
   *
   * @param tool the tool name
   * @param arguments the tool arguments
   * @return the tool's JSON answer
   * @throws RouterMcpException if the router can't be reached or the call fails
   */
  public JsonNode callJson(final String tool, final ObjectNode arguments) {
    return callJson(tool, arguments, timeout);
  }

  /**
   * Calls a tool that may run longer than the default timeout (an apply runs the build).
   *
   * @param tool the tool name
   * @param arguments the tool arguments
   * @param callTimeout how long this call may take
   * @return the tool's JSON answer
   * @throws RouterMcpException if the router can't be reached or the call fails
   */
  public JsonNode callJson(
      final String tool, final ObjectNode arguments, final Duration callTimeout) {
    final String text = callText(tool, arguments, callTimeout);
    try {
      return JSON.readTree(text);
    } catch (IOException e) {
      throw new RouterMcpException(tool + " returned no JSON: " + abbreviate(text), e);
    }
  }

  /**
   * Calls a tool that answers in prose (git-agent's {@code revise_pr}) and returns its text.
   *
   * @param tool the tool name
   * @param arguments the tool arguments
   * @return the tool's text
   * @throws RouterMcpException if the router can't be reached or the call fails
   */
  public String callText(final String tool, final ObjectNode arguments) {
    return callText(tool, arguments, timeout);
  }

  private String callText(
      final String tool, final ObjectNode arguments, final Duration callTimeout) {
    final ObjectNode params = JSON.createObjectNode().put("name", tool);
    params.set("arguments", arguments);
    JsonNode result;
    try {
      result = request("tools/call", params, callTimeout);
    } catch (StaleSessionException e) {
      opened = false;
      result = request("tools/call", params, callTimeout);
    }
    final String text = result.path("content").path(0).path("text").asText("");
    if (result.path("isError").asBoolean(false)) {
      throw new RouterMcpException(tool + " failed: " + text);
    }
    return text;
  }

  private JsonNode request(
      final String method, final ObjectNode params, final Duration callTimeout) {
    final String session = session();
    final ObjectNode body =
        JSON.createObjectNode()
            .put("jsonrpc", "2.0")
            .put("id", ids.incrementAndGet())
            .put("method", method);
    body.set("params", params);
    final HttpResponse<String> response = post(body, session, callTimeout);
    if (session != null && (response.statusCode() == 404 || response.statusCode() == 400)) {
      throw new StaleSessionException();
    }
    return result(response);
  }

  /** Opens the MCP session on first use (initialize + initialized). */
  private @Nullable String session() {
    synchronized (sessionLock) {
      if (!opened) {
        final ObjectNode params = JSON.createObjectNode().put("protocolVersion", PROTOCOL);
        params.putObject("capabilities");
        params.putObject("clientInfo").put("name", "spock").put("version", "1.0.0");
        final ObjectNode init =
            JSON.createObjectNode()
                .put("jsonrpc", "2.0")
                .put("id", ids.incrementAndGet())
                .put("method", "initialize");
        init.set("params", params);
        final HttpResponse<String> response = post(init, null, timeout);
        result(response);
        final String id = response.headers().firstValue("Mcp-Session-Id").orElse(null);
        post(
            JSON.createObjectNode()
                .put("jsonrpc", "2.0")
                .put("method", "notifications/initialized"),
            id,
            timeout);
        sessionId = id;
        opened = true;
      }
      return sessionId;
    }
  }

  private HttpResponse<String> post(
      final ObjectNode body, final @Nullable String session, final Duration callTimeout) {
    final HttpRequest.Builder request =
        HttpRequest.newBuilder(endpoint)
            .timeout(callTimeout)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .POST(HttpRequest.BodyPublishers.ofString(body.toString()));
    if (session != null) request.header("Mcp-Session-Id", session);
    try {
      return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    } catch (IOException e) {
      throw new RouterMcpException(
          "The router's MCP endpoint is unreachable: " + e.getMessage(), e);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new RouterMcpException("Interrupted calling the router", e);
    }
  }

  /** The JSON-RPC result of a response: plain JSON, or the last {@code data:} line of SSE. */
  private static JsonNode result(final HttpResponse<String> response) {
    if (response.statusCode() / 100 != 2) {
      throw new RouterMcpException(
          "The router answered " + response.statusCode() + ": " + abbreviate(response.body()));
    }
    String body = response.body();
    final String type = response.headers().firstValue("Content-Type").orElse("");
    if (type.startsWith("text/event-stream")) {
      body =
          body.lines()
              .filter(l -> l.startsWith("data:"))
              .reduce((a, b) -> b)
              .map(l -> l.substring(5).strip())
              .orElse("");
    }
    final JsonNode json;
    try {
      json = JSON.readTree(body);
    } catch (IOException e) {
      throw new RouterMcpException("The router sent no JSON: " + abbreviate(body), e);
    }
    if (json.has("error")) {
      throw new RouterMcpException(json.path("error").path("message").asText("MCP error"));
    }
    return json.path("result");
  }

  private static String abbreviate(final String text) {
    return text.length() <= 200 ? text : text.substring(0, 200) + "…";
  }

  /** The router no longer knows the session (it restarted). */
  private static final class StaleSessionException extends RuntimeException {
    private static final long serialVersionUID = 1L;
  }

  /** A failed call to the router's MCP endpoint. */
  public static final class RouterMcpException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    RouterMcpException(final String message) {
      super(message);
    }

    RouterMcpException(final String message, final Throwable cause) {
      super(message, cause);
    }
  }
}
