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
import java.util.function.LongSupplier;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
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
 *
 * <p>Since spock#19 a socket is limited ({@link Limits}): each person has one dictation at a time
 * (a new one ends the one before), only so many run at once, and one that has sent nothing for a
 * while, or has run too long, is closed ({@link #sweep}).
 */
@Component
public class DictationRelay extends AbstractWebSocketHandler {

  /** How long to wait for stt-serve to accept a socket. */
  static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);

  /** What the browser is told when the recognizer can't be reached. */
  static final String UNAVAILABLE =
      "{\"type\":\"error\",\"message\":\"Dictation isn't available: the speech service is down.\"}";

  /** What the browser is told when as many dictations as allowed are already running. */
  static final String BUSY =
      "{\"type\":\"error\",\"message\":\"Dictation is busy: too many are running. Try again"
          + " shortly.\"}";

  private static final Logger LOG = LoggerFactory.getLogger(DictationRelay.class);

  /**
   * What a dictation may use.
   *
   * @param maxSessions dictations at once, everyone's together
   * @param idle how long one may send nothing before it is closed
   * @param maxLength how long one may run
   */
  record Limits(int maxSessions, Duration idle, Duration maxLength) {
    static final Limits DEFAULT = new Limits(4, Duration.ofSeconds(30), Duration.ofMinutes(10));
  }

  /** One dictation: the browser's socket, stt-serve's, whose it is, and when it last sent. */
  private static final class Running {
    final WebSocketSession session;
    final WebSocket upstream;
    final String user;
    final long started;
    volatile long heard;

    Running(
        final WebSocketSession session,
        final WebSocket upstream,
        final String user,
        final long now) {
      this.session = session;
      this.upstream = upstream;
      this.user = user;
      this.started = now;
      this.heard = now;
    }
  }

  /** Opens the upstream socket; a seam for tests. */
  @FunctionalInterface
  interface Connector {
    CompletableFuture<WebSocket> connect(URI uri, WebSocket.Listener listener);
  }

  private final String url;
  private final Connector connector;
  private final Limits limits;
  private final LongSupplier clock;
  private final Map<String, Running> live = new ConcurrentHashMap<>();

  /**
   * Creates the relay.
   *
   * @param url stt-serve's WebSocket URL ({@code spock.stt.url}); blank turns dictation off
   * @param maxSessions dictations at once ({@code spock.stt.max-sessions})
   * @param idle how long one may send nothing ({@code spock.stt.idle-timeout})
   * @param maxLength how long one may run ({@code spock.stt.max-length})
   */
  @Autowired
  public DictationRelay(
      @Value("${spock.stt.url:}") final String url,
      @Value("${spock.stt.max-sessions:4}") final int maxSessions,
      @Value("${spock.stt.idle-timeout:PT30S}") final Duration idle,
      @Value("${spock.stt.max-length:PT10M}") final Duration maxLength) {
    this(url, httpConnector(), new Limits(maxSessions, idle, maxLength), System::currentTimeMillis);
  }

  DictationRelay(final @Nullable String url) {
    this(url, httpConnector());
  }

  DictationRelay(final @Nullable String url, final Connector connector) {
    this(url, connector, Limits.DEFAULT, System::currentTimeMillis);
  }

  DictationRelay(
      final @Nullable String url,
      final Connector connector,
      final Limits limits,
      final LongSupplier clock) {
    super();
    this.url = url == null ? "" : url.trim();
    this.connector = connector;
    this.limits = limits;
    this.clock = clock;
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
    final Object named = raw.getAttributes().get(DictationConfig.USER);
    final String user = named instanceof String name ? name : DictationConfig.LOCAL;
    for (final Running other : live.values()) {
      if (other.user.equals(user)) end(other, CloseStatus.POLICY_VIOLATION);
    }
    if (live.size() >= limits.maxSessions()) {
      LOG.warn("Dictation: refused, {} already running", live.size());
      session.sendMessage(new TextMessage(BUSY));
      session.close(CloseStatus.SERVICE_OVERLOAD);
      return;
    }
    try {
      final WebSocket ws =
          connector
              .connect(URI.create(url), new Downstream(session))
              .get(CONNECT_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
      live.put(raw.getId(), new Running(raw, ws, user, clock.getAsLong()));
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
    final Running one = heard(session);
    if (one != null) one.upstream.sendBinary(message.getPayload(), true).join();
  }

  @Override
  protected void handleTextMessage(final WebSocketSession session, final TextMessage message) {
    final Running one = heard(session);
    if (one != null) one.upstream.sendText(message.getPayload(), true).join();
  }

  /** The session's dictation, noted as having just sent something. */
  private @Nullable Running heard(final WebSocketSession session) {
    final Running one = live.get(session.getId());
    if (one != null) one.heard = clock.getAsLong();
    return one;
  }

  /**
   * Closes every dictation that has sent nothing for {@link Limits#idle} or has run for {@link
   * Limits#maxLength}: both sockets, so stt-serve's session ends too.
   */
  @Scheduled(fixedDelay = 5_000)
  public void sweep() {
    final long now = clock.getAsLong();
    for (final Running one : live.values()) {
      if (now - one.heard > limits.idle().toMillis()
          || now - one.started > limits.maxLength().toMillis()) {
        LOG.info("Dictation: closing {}'s, idle or too long", one.user);
        end(one, CloseStatus.GOING_AWAY);
      }
    }
  }

  /** How many dictations are running. */
  int running() {
    return live.size();
  }

  private void end(final Running one, final CloseStatus status) {
    closeUpstream(one.session.getId());
    try {
      if (one.session.isOpen()) one.session.close(status);
    } catch (IOException e) {
      LOG.debug("Dictation: closing the browser socket: {}", e.toString());
    }
  }

  private void closeUpstream(final String id) {
    final Running one = live.remove(id);
    if (one != null && !one.upstream.isOutputClosed()) {
      // Fire and forget: a failed close leaves nothing to do (the future is not looked at).
      var _ = one.upstream.sendClose(WebSocket.NORMAL_CLOSURE, "");
    }
  }

  @Override
  public void afterConnectionClosed(final WebSocketSession session, final CloseStatus status) {
    closeUpstream(session.getId());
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
