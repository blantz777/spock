package com.lantz.spock.speech;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;

/**
 * Relays a browser's dictation socket ({@code /api/stt}) to stt-serve, Apple's on-device speech
 * recognizer on this host's loopback ({@code cluster.stt.url}; spock#13, cluster-build ops/stt):
 * the browser's PCM and its "end" go up as they come, the recognizer's JSON words come back. One
 * browser socket is one upstream socket; either closing closes the other.
 */
@Component
public class DictationRelay extends AbstractWebSocketHandler {

  /** How long to wait for stt-serve to accept a socket. */
  static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);

  /** What the browser is told when the recognizer can't be reached. */
  static final String UNAVAILABLE =
      "{\"type\":\"error\",\"message\":\"Dictation isn't available: the speech service is down.\"}";

  private static final Logger LOG = LoggerFactory.getLogger(DictationRelay.class);

  /** Opens the upstream socket; a seam for tests. */
  @FunctionalInterface
  interface Connector {
    CompletableFuture<WebSocket> connect(URI uri, WebSocket.Listener listener);
  }

  private final String url;
  private final Connector connector;
  private final Map<String, WebSocket> upstreams = new ConcurrentHashMap<>();

  /**
   * Creates the relay.
   *
   * @param url stt-serve's WebSocket URL ({@code spock.stt.url}); blank turns dictation off
   */
  @Autowired
  public DictationRelay(@Value("${spock.stt.url:}") final String url) {
    this(url, httpConnector());
  }

  DictationRelay(final String url, final Connector connector) {
    super();
    this.url = url == null ? "" : url.trim();
    this.connector = connector;
  }

  private static Connector httpConnector() {
    final HttpClient client = HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build();
    return (uri, listener) ->
        client.newWebSocketBuilder().connectTimeout(CONNECT_TIMEOUT).buildAsync(uri, listener);
  }

  /** Whether dictation is configured. */
  public boolean enabled() {
    return !url.isEmpty();
  }

  /**
   * Whether stt-serve accepts a socket now (the health check); the socket is closed at once.
   *
   * @return true when it answered within {@link #CONNECT_TIMEOUT}
   */
  public boolean reachable() {
    if (!enabled()) return false;
    try {
      final WebSocket ws =
          connector
              .connect(URI.create(url), new WebSocket.Listener() {})
              .get(CONNECT_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
      ws.abort();
      return true;
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return false;
    } catch (Exception e) {
      return false;
    }
  }

  @Override
  public void afterConnectionEstablished(final WebSocketSession raw) throws IOException {
    final WebSocketSession session = new ConcurrentWebSocketSessionDecorator(raw, 5_000, 1 << 20);
    if (!enabled()) {
      unavailable(session);
      return;
    }
    try {
      final WebSocket ws =
          connector
              .connect(URI.create(url), new Downstream(session))
              .get(CONNECT_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
      upstreams.put(raw.getId(), ws);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      unavailable(session);
    } catch (Exception e) {
      LOG.warn("Dictation: stt-serve at {} unreachable: {}", url, e.toString());
      unavailable(session);
    }
  }

  private static void unavailable(final WebSocketSession session) throws IOException {
    session.sendMessage(new TextMessage(UNAVAILABLE));
    session.close(CloseStatus.SERVICE_RESTARTED);
  }

  @Override
  protected void handleBinaryMessage(final WebSocketSession session, final BinaryMessage message) {
    final WebSocket ws = upstreams.get(session.getId());
    if (ws != null) ws.sendBinary(message.getPayload(), true).join();
  }

  @Override
  protected void handleTextMessage(final WebSocketSession session, final TextMessage message) {
    final WebSocket ws = upstreams.get(session.getId());
    if (ws != null) ws.sendText(message.getPayload(), true).join();
  }

  @Override
  public void afterConnectionClosed(final WebSocketSession session, final CloseStatus status) {
    final WebSocket ws = upstreams.remove(session.getId());
    if (ws != null && !ws.isOutputClosed()) {
      // Fire and forget: a failed close leaves nothing to do (the future is not looked at).
      var _ = ws.sendClose(WebSocket.NORMAL_CLOSURE, "");
    }
  }

  @Override
  public void handleTransportError(final WebSocketSession session, final Throwable error) {
    afterConnectionClosed(session, CloseStatus.SERVER_ERROR);
  }

  /** stt-serve's messages, passed on to the browser. */
  static final class Downstream implements WebSocket.Listener {
    private final WebSocketSession session;
    // A message split over frames, joined until its last; stt-serve's messages are small.
    private String pending = "";

    Downstream(final WebSocketSession session) {
      this.session = session;
    }

    @Override
    public @Nullable CompletionStage<?> onText(
        final WebSocket ws, final CharSequence data, final boolean last) {
      pending = pending.concat(data.toString());
      if (last) {
        final String message = pending;
        pending = "";
        send(new TextMessage(message));
      }
      ws.request(1);
      return null;
    }

    @Override
    public @Nullable CompletionStage<?> onBinary(
        final WebSocket ws, final ByteBuffer data, final boolean last) {
      ws.request(1);
      return null;
    }

    @Override
    public @Nullable CompletionStage<?> onClose(
        final WebSocket ws, final int code, final String reason) {
      closeSession(CloseStatus.NORMAL);
      return null;
    }

    @Override
    public void onError(final WebSocket ws, final Throwable error) {
      LOG.warn("Dictation: stt-serve socket failed: {}", error.toString());
      closeSession(CloseStatus.SERVER_ERROR);
    }

    private void send(final TextMessage message) {
      try {
        if (session.isOpen()) session.sendMessage(message);
      } catch (IOException e) {
        closeSession(CloseStatus.SERVER_ERROR);
      }
    }

    private void closeSession(final CloseStatus status) {
      try {
        if (session.isOpen()) session.close(status);
      } catch (IOException e) {
        LOG.debug("Dictation: closing the browser socket: {}", e.toString());
      }
    }
  }
}
