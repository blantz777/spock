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
package net.blantz.spock.speech;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.net.http.WebSocketHandshakeException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** The dictation socket takes Spock's own addresses, the HTTPS proxy's among them, and no other. */
// cluster.config is set here, not among the dynamic properties below: those arrive after
// application.properties has imported the installed cluster.properties, whose cluster.web.hosts
// then has the Host check refuse this test's made-up addresses (421).
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = "cluster.config=/nonexistent/cluster.properties")
class DictationOriginTest {

  @TempDir static java.nio.file.Path conversations;

  @DynamicPropertySource
  static void props(final DynamicPropertyRegistry registry) {
    registry.add("conversations.dir", conversations::toString);
    registry.add("cluster.spock.url", () -> "http://spock:8083");
    registry.add("cluster.spock.public-url", () -> "https://nas:8443/");
    registry.add("spock.stt.url", () -> "");
  }

  @LocalServerPort private int port;
  @Autowired private DictationConfig config;
  @Autowired private DictationTickets tickets;

  private WebSocket open(final String origin) throws Exception {
    return HttpClient.newHttpClient()
        .newWebSocketBuilder()
        .header("Origin", origin)
        .buildAsync(
            URI.create("ws://localhost:" + port + "/api/stt?ticket=" + tickets.issue("someone")),
            new WebSocket.Listener() {})
        .get(5, TimeUnit.SECONDS);
  }

  private HttpResponse<String> askForTicket(final String... headers) throws Exception {
    final HttpRequest.Builder request =
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/dictation/ticket"))
            .POST(HttpRequest.BodyPublishers.noBody());
    if (headers.length > 0) request.headers(headers);
    return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
  }

  private static String ticketIn(final HttpResponse<String> response) {
    assertThat(response.statusCode()).isEqualTo(200);
    assertThat(response.body()).startsWith("{\"ticket\":\"").endsWith("\"}");
    return response.body().substring(11, response.body().length() - 2);
  }

  @Test
  void aSocketNeedsATicket_andATicketWorksOnce() throws Exception {
    final String ticket = ticketIn(askForTicket());
    final URI socket = URI.create("ws://localhost:" + port + "/api/stt?ticket=" + ticket);
    HttpClient.newHttpClient()
        .newWebSocketBuilder()
        .buildAsync(socket, new WebSocket.Listener() {})
        .get(5, TimeUnit.SECONDS)
        .abort();
    for (final URI refused :
        new URI[] {
          socket,
          URI.create("ws://localhost:" + port + "/api/stt"),
          URI.create("ws://localhost:" + port + "/api/stt?ticket=made-up")
        }) {
      assertThatThrownBy(
              () ->
                  HttpClient.newHttpClient()
                      .newWebSocketBuilder()
                      .buildAsync(refused, new WebSocket.Listener() {})
                      .get(5, TimeUnit.SECONDS))
          .isInstanceOf(ExecutionException.class)
          .cause()
          .isInstanceOf(WebSocketHandshakeException.class)
          .satisfies(
              e ->
                  assertThat(((WebSocketHandshakeException) e).getResponse().statusCode())
                      .isEqualTo(403));
    }
  }

  @Test
  void aTicketIsForTheSignedInName_orTheHomeNetwork() throws Exception {
    assertThat(tickets.redeem(ticketIn(askForTicket("X-Remote-User", " brian "))))
        .contains("brian");
    assertThat(tickets.redeem(ticketIn(askForTicket("X-Remote-User", " "))))
        .contains(DictationConfig.LOCAL);
    final HttpResponse<String> plain = askForTicket();
    assertThat(tickets.redeem(ticketIn(plain))).contains(DictationConfig.LOCAL);
    assertThat(plain.headers().firstValue("Content-Security-Policy").orElse(""))
        .startsWith("img-src 'self' data: blob:");
  }

  @Test
  void theTicketCheckDoesNothingOnceTheSocketIsOpen() {
    new DictationConfig.TicketCheck(tickets).afterHandshake(null, null, null, null);
  }

  @Test
  void spocksAddressesAreAllowed() throws Exception {
    assertThat(config.origins()).containsExactly("http://spock:8083", "https://nas:8443");
    open("https://nas:8443").abort();
    open("http://spock:8083").abort();
    open("http://localhost:" + port).abort();
  }

  @Test
  void anotherPageIsRefused() {
    assertThatThrownBy(() -> open("https://evil.example"))
        .isInstanceOf(ExecutionException.class)
        .cause()
        .isInstanceOf(WebSocketHandshakeException.class);
  }
}
