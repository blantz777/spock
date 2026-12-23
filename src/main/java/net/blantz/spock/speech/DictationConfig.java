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

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Dictation (spock#13): the browser's socket at {@code /api/stt}, relayed to stt-serve, and its
 * health at {@code /api/stt/health}. The socket takes Spock's own pages only: the same origin
 * (Spring's default) or one of Spock's addresses ({@code cluster.spock.url}, and {@code
 * cluster.spock.public-url} behind the NAS's HTTPS reverse proxy, where the request reaches Spock
 * as plain HTTP and so never looks same-origin; {@code spock.stt.allowed-origins} for any other
 * site that serves Spock).
 *
 * <p>The socket also needs a ticket (spock#19): the page asks {@code POST /api/dictation/ticket}
 * for one first. A reverse proxy lets the socket through without its sign-in, since browsers send
 * none on a WebSocket, but not the ticket request, so only a signed-in page can open the socket.
 */
@Configuration
@EnableWebSocket
@EnableScheduling
@RestController
public class DictationConfig implements WebSocketConfigurer {

  /** The session attribute naming whose dictation a socket is. */
  static final String USER = "user";

  /** Whose dictation it is when no reverse proxy names anyone: a page on the home network. */
  static final String LOCAL = "local";

  private final DictationRelay relay;
  private final DictationTickets tickets;
  private final String[] origins;

  /**
   * Creates the configuration.
   *
   * @param relay the relay to stt-serve
   * @param tickets the tickets a socket must carry
   * @param spockUrl Spock's own URL ({@code cluster.spock.url}); blank for none
   * @param spockPublicUrl Spock's HTTPS URL through the reverse proxy ({@code
   *     cluster.spock.public-url}); blank for none
   * @param moreOrigins other sites that serve Spock ({@code spock.stt.allowed-origins}, separated
   *     by commas); blank for none
   */
  public DictationConfig(
      final DictationRelay relay,
      final DictationTickets tickets,
      @Value("${cluster.spock.url:}") final String spockUrl,
      @Value("${cluster.spock.public-url:}") final String spockPublicUrl,
      @Value("${spock.stt.allowed-origins:}") final String moreOrigins) {
    this.relay = relay;
    this.tickets = tickets;
    this.origins =
        Stream.concat(Stream.of(spockUrl, spockPublicUrl), Stream.of(moreOrigins.split(",")))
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
    registry
        .addHandler(relay, "/api/stt")
        .addInterceptors(new TicketCheck(tickets))
        .setAllowedOrigins(origins);
  }

  /**
   * A ticket for one dictation socket, for the signed-in name the reverse proxy passes on ({@code
   * X-Remote-User}) or the owner's page on this machine.
   *
   * @param request the page's request
   * @return {@code {"ticket"}}
   */
  @PostMapping("/api/dictation/ticket")
  public Map<String, String> ticket(final HttpServletRequest request) {
    final String name = request.getHeader("X-Remote-User");
    return Map.of("ticket", tickets.issue(name == null || name.isBlank() ? LOCAL : name.strip()));
  }

  /** Refuses a socket whose request carries no good ticket; notes whose socket a good one is. */
  static final class TicketCheck implements HandshakeInterceptor {
    private final DictationTickets tickets;

    TicketCheck(final DictationTickets tickets) {
      this.tickets = tickets;
    }

    @Override
    public boolean beforeHandshake(
        final ServerHttpRequest request,
        final ServerHttpResponse response,
        final WebSocketHandler handler,
        final Map<String, Object> attributes) {
      final String ticket =
          UriComponentsBuilder.fromUri(request.getURI())
              .build()
              .getQueryParams()
              .getFirst("ticket");
      final Optional<String> user = tickets.redeem(ticket);
      if (user.isEmpty()) {
        response.setStatusCode(HttpStatus.FORBIDDEN);
        return false;
      }
      attributes.put(USER, user.get());
      return true;
    }

    @Override
    public void afterHandshake(
        final ServerHttpRequest request,
        final ServerHttpResponse response,
        final WebSocketHandler handler,
        final @Nullable Exception failure) {
      // Nothing to do once the socket is open.
    }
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
