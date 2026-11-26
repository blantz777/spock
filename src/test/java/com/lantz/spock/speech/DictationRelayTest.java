package com.lantz.spock.speech;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.net.URI;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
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
}
