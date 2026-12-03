package com.lantz.spock.speech;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

class DictationRelayTest {

  private static final String URL = "ws://127.0.0.1:1977/";

  private final WebSocket upstream = mock(WebSocket.class);
  private final WebSocketSession browser = mock(WebSocketSession.class);
  private final AtomicReference<WebSocket.Listener> listener = new AtomicReference<>();
  private final AtomicReference<URI> connected = new AtomicReference<>();

  @BeforeEach
  void setUp() {
    when(browser.getId()).thenReturn("s1");
    when(browser.isOpen()).thenReturn(true);
    when(upstream.sendBinary(any(), anyBoolean()))
        .thenReturn(CompletableFuture.completedFuture(upstream));
    when(upstream.sendText(any(), anyBoolean()))
        .thenReturn(CompletableFuture.completedFuture(upstream));
    when(upstream.sendClose(anyInt(), anyString()))
        .thenReturn(CompletableFuture.completedFuture(upstream));
  }

  private DictationRelay relay() {
    return new DictationRelay(
        URL,
        (uri, l) -> {
          connected.set(uri);
          listener.set(l);
          return CompletableFuture.completedFuture(upstream);
        });
  }

  @Test
  void relaysAudioAndEndUp_andWordsDown() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    assertThat(connected.get()).isEqualTo(URI.create(URL));

    final ByteBuffer pcm = ByteBuffer.wrap(new byte[] {1, 2});
    relay.handleBinaryMessage(browser, new BinaryMessage(pcm));
    verify(upstream).sendBinary(pcm, true);
    relay.handleTextMessage(browser, new TextMessage("end"));
    verify(upstream).sendText("end", true);

    listener.get().onText(upstream, "{\"type\":\"par", false);
    listener.get().onText(upstream, "tial\",\"text\":\"Hi\"}", true);
    verify(browser).sendMessage(new TextMessage("{\"type\":\"partial\",\"text\":\"Hi\"}"));
    listener.get().onBinary(upstream, ByteBuffer.allocate(1), true);

    listener.get().onClose(upstream, WebSocket.NORMAL_CLOSURE, "");
    verify(browser).close(CloseStatus.NORMAL);
  }

  @Test
  void browserClosing_closesUpstream_once() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    relay.afterConnectionClosed(browser, CloseStatus.NORMAL);
    verify(upstream).sendClose(WebSocket.NORMAL_CLOSURE, "");
    relay.handleBinaryMessage(browser, new BinaryMessage(new byte[] {1}));
    relay.handleTextMessage(browser, new TextMessage("end"));
    verify(upstream, never()).sendBinary(any(), anyBoolean());
    verify(upstream, never()).sendText(any(), anyBoolean());
    relay.handleTransportError(browser, new IOException("gone"));
  }

  @Test
  void upstreamAlreadyClosed_isNotClosedAgain() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    when(upstream.isOutputClosed()).thenReturn(true);
    relay.afterConnectionClosed(browser, CloseStatus.NORMAL);
    verify(upstream, never()).sendClose(anyInt(), anyString());
  }

  @Test
  void upstreamError_closesTheBrowser_andAClosedBrowserGetsNothing() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    listener.get().onError(upstream, new IOException("reset"));
    verify(browser).close(CloseStatus.SERVER_ERROR);

    when(browser.isOpen()).thenReturn(false);
    listener.get().onText(upstream, "{}", true);
    listener.get().onClose(upstream, 1000, "");
    verify(browser, never()).sendMessage(new TextMessage("{}"));
  }

  @Test
  void failingBrowserSends_closeIt() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    doThrow(new IOException("broken pipe")).when(browser).sendMessage(any());
    doThrow(new IOException("already gone")).when(browser).close(any());
    listener.get().onText(upstream, "{}", true);
    verify(browser).close(CloseStatus.SERVER_ERROR);
  }

  @Test
  void unreachableOrOff_tellsTheBrowser() throws Exception {
    final DictationRelay down =
        new DictationRelay(
            URL, (uri, l) -> CompletableFuture.failedFuture(new IOException("refused")));
    down.afterConnectionEstablished(browser);
    verify(browser).sendMessage(new TextMessage(DictationRelay.UNAVAILABLE));
    verify(browser).close(CloseStatus.SERVICE_RESTARTED);
    assertThat(down.reachable()).isFalse();

    final WebSocketSession other = mock(WebSocketSession.class);
    final DictationRelay off = new DictationRelay(" ", (uri, l) -> null);
    assertThat(off.enabled()).isFalse();
    assertThat(off.reachable()).isFalse();
    off.afterConnectionEstablished(other);
    verify(other).sendMessage(new TextMessage(DictationRelay.UNAVAILABLE));
    assertThat(new DictationRelay(null).enabled()).isFalse();
  }

  @Test
  void interrupted_givesUp() throws Exception {
    final DictationRelay relay = new DictationRelay(URL, (uri, l) -> new CompletableFuture<>());
    Thread.currentThread().interrupt();
    assertThat(relay.reachable()).isFalse();
    assertThat(Thread.interrupted()).isTrue();
    Thread.currentThread().interrupt();
    relay.afterConnectionEstablished(browser);
    assertThat(Thread.interrupted()).isTrue();
    verify(browser).sendMessage(new TextMessage(DictationRelay.UNAVAILABLE));
  }

  @Test
  void health_reachableOrNot() {
    final DictationRelay relay = relay();
    assertThat(relay.reachable()).isTrue();
    verify(upstream).abort();
    final var up = new DictationConfig(relay, "", null).health();
    assertThat(up.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(up.getBody()).containsEntry("up", true).containsEntry("enabled", true);
    final var down = new DictationConfig(new DictationRelay("", (uri, l) -> null), "", "").health();
    assertThat(down.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
  }

  @Test
  void theRealConnector_isBuilt() {
    assertThat(new DictationRelay("ws://127.0.0.1:1/").reachable()).isFalse();
  }

  @Test
  void theRealConnector_opensASocket() throws Exception {
    try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
      final Thread accepter = new Thread(() -> acceptOneHandshake(server));
      accepter.setDaemon(true);
      accepter.start();
      assertThat(new DictationRelay("ws://127.0.0.1:" + server.getLocalPort() + "/").reachable())
          .isTrue();
      accepter.join(5_000);
    }
  }

  // Answers one WebSocket handshake (RFC 6455) and holds the socket until the client drops it.
  private static void acceptOneHandshake(final ServerSocket server) {
    try (Socket socket = server.accept()) {
      final BufferedReader in =
          new BufferedReader(
              new InputStreamReader(socket.getInputStream(), StandardCharsets.ISO_8859_1));
      String key = "";
      for (String line = in.readLine(); line != null && !line.isEmpty(); line = in.readLine()) {
        if (line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-key:")) {
          key = line.substring(line.indexOf(':') + 1).strip();
        }
      }
      final String accept =
          Base64.getEncoder()
              .encodeToString(
                  MessageDigest.getInstance("SHA-1")
                      .digest(
                          (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
                              .getBytes(StandardCharsets.ISO_8859_1)));
      final OutputStream out = socket.getOutputStream();
      out.write(
          ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  + "Sec-WebSocket-Accept: "
                  + accept
                  + "\r\n\r\n")
              .getBytes(StandardCharsets.ISO_8859_1));
      out.flush();
      while (socket.getInputStream().read() >= 0) {
        // until the client closes
      }
    } catch (IOException | java.security.NoSuchAlgorithmException e) {
      // the test's assertion reports a failed handshake
    }
  }

  @Test
  void off_neverConnects() throws Exception {
    final AtomicReference<URI> tried = new AtomicReference<>();
    final DictationRelay off =
        new DictationRelay(
            "",
            (uri, l) -> {
              tried.set(uri);
              return CompletableFuture.completedFuture(upstream);
            });
    assertThat(off.reachable()).isFalse();
    off.afterConnectionEstablished(browser);
    assertThat(tried.get()).isNull();
    verify(browser).sendMessage(new TextMessage(DictationRelay.UNAVAILABLE));
  }

  @Test
  void eachUpstreamMessage_asksForTheNext() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    listener.get().onText(upstream, "{}", true);
    verify(upstream).request(1);
    listener.get().onBinary(upstream, ByteBuffer.allocate(1), true);
    verify(upstream, times(2)).request(1);
  }

  @Test
  void aClosedBrowser_isNeitherSentToNorClosed() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    when(browser.isOpen()).thenReturn(false);
    listener.get().onText(upstream, "{}", true);
    listener.get().onClose(upstream, 1000, "");
    listener.get().onError(upstream, new IOException("reset"));
    verify(browser, never()).sendMessage(any());
    verify(browser, never()).close(any());
  }

  @Test
  void transportError_closesUpstream() throws Exception {
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    relay.handleTransportError(browser, new IOException("gone"));
    verify(upstream).sendClose(WebSocket.NORMAL_CLOSURE, "");
  }

  @Test
  void aFailedUpstreamClose_isIgnored() throws Exception {
    when(upstream.sendClose(anyInt(), anyString()))
        .thenReturn(CompletableFuture.failedFuture(new IOException("reset")));
    final DictationRelay relay = relay();
    relay.afterConnectionEstablished(browser);
    relay.afterConnectionClosed(browser, CloseStatus.NORMAL);
    verify(upstream).sendClose(WebSocket.NORMAL_CLOSURE, "");
  }

  @Test
  void origins_areSpocksAddressesWithoutTrailingSlashes() {
    final DictationRelay relay = relay();
    assertThat(new DictationConfig(relay, " http://spock:8083// ", "https://nas:8443/").origins())
        .containsExactly("http://spock:8083", "https://nas:8443");
    assertThat(new DictationConfig(relay, null, "  ").origins()).isEmpty();
    assertThat(new DictationConfig(relay, "", "https://nas:8443").origins())
        .containsExactly("https://nas:8443");
  }
}
