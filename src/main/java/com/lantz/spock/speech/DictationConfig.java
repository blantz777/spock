package com.lantz.spock.speech;

import java.util.Map;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/**
 * Dictation (spock#13): the browser's socket at {@code /api/stt}, relayed to stt-serve, and its
 * health at {@code /api/stt/health}. The socket takes Spock's own pages only: the same origin
 * (Spring's default) or one of Spock's addresses ({@code cluster.spock.url}, and {@code
 * cluster.spock.public-url} behind the NAS's HTTPS reverse proxy, where the request reaches Spock
 * as plain HTTP and so never looks same-origin).
 */
@Configuration
@EnableWebSocket
@RestController
public class DictationConfig implements WebSocketConfigurer {

  private final DictationRelay relay;
  private final String[] origins;

  /**
   * Creates the configuration.
   *
   * @param relay the relay to stt-serve
   * @param spockUrl Spock's own URL ({@code cluster.spock.url}); blank for none
   * @param spockPublicUrl Spock's HTTPS URL through the reverse proxy ({@code
   *     cluster.spock.public-url}); blank for none
   */
  public DictationConfig(
      final DictationRelay relay,
      @Value("${cluster.spock.url:}") final String spockUrl,
      @Value("${cluster.spock.public-url:}") final String spockPublicUrl) {
    this.relay = relay;
    this.origins =
        Stream.of(spockUrl, spockPublicUrl)
            .filter(u -> u != null && !u.isBlank())
            .map(u -> u.strip().replaceAll("/+$", ""))
            .toArray(String[]::new);
  }

  /** The origins allowed besides the same origin. */
  String[] origins() {
    return origins.clone();
  }

  @Override
  public void registerWebSocketHandlers(final WebSocketHandlerRegistry registry) {
    registry.addHandler(relay, "/api/stt").setAllowedOrigins(origins);
  }

  /**
   * Whether dictation works now: 200 when stt-serve accepts a socket, else 503.
   *
   * @return {@code {"enabled", "up"}}
   */
  @GetMapping("/api/stt/health")
  public ResponseEntity<Map<String, Boolean>> health() {
    final boolean up = relay.reachable();
    return ResponseEntity.status(up ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE)
        .body(Map.of("enabled", relay.enabled(), "up", up));
  }
}
