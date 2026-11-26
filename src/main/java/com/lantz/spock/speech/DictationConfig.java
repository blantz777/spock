package com.lantz.spock.speech;

import java.util.Map;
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
 * health at {@code /api/stt/health}. The socket takes the page's own origin only (Spring's
 * default).
 */
@Configuration
@EnableWebSocket
@RestController
public class DictationConfig implements WebSocketConfigurer {

  private final DictationRelay relay;

  /**
   * Creates the configuration.
   *
   * @param relay the relay to stt-serve
   */
  public DictationConfig(final DictationRelay relay) {
    this.relay = relay;
  }

  @Override
  public void registerWebSocketHandlers(final WebSocketHandlerRegistry registry) {
    registry.addHandler(relay, "/api/stt");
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
