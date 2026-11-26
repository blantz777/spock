package com.lantz.spock.speech;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.net.http.HttpClient;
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
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DictationOriginTest {

  @TempDir static java.nio.file.Path conversations;

  @DynamicPropertySource
  static void props(final DynamicPropertyRegistry registry) {
    registry.add("conversations.dir", conversations::toString);
    registry.add("cluster.config", () -> "/nonexistent/cluster.properties");
    registry.add("cluster.spock.url", () -> "http://spock:8083");
    registry.add("cluster.spock.public-url", () -> "https://nas:8443/");
    registry.add("spock.stt.url", () -> "");
  }

  @LocalServerPort private int port;
  @Autowired private DictationConfig config;

  private WebSocket open(final String origin) throws Exception {
    return HttpClient.newHttpClient()
        .newWebSocketBuilder()
        .header("Origin", origin)
        .buildAsync(URI.create("ws://localhost:" + port + "/api/stt"), new WebSocket.Listener() {})
        .get(5, TimeUnit.SECONDS);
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
