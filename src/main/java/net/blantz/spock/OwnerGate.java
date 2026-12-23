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
package net.blantz.spock;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import net.blantz.appcommons.HomeNetwork;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Lets only the owner and signed-in people use the API ({@code /api/**}).
 *
 * <p>Spock has no sign-in of its own: a reverse proxy signs people in and passes the name on
 * ({@value #USER_HEADER}), and a request without a name gets the owner's conversations. So who may
 * send which is settled here (cluster-build#44):
 *
 * <ul>
 *   <li>a request from the machine Spock runs on is let through, with a name or without: the
 *       owner's browser there, a tunnel to it, or a proxy on it;
 *   <li>a request from one of the reverse proxies ({@code cluster.web.proxies}) is let through if
 *       it carries a name;
 *   <li>anything else gets 403: another machine on the home network is neither the owner nor anyone
 *       the proxy signed in, whatever name it sends.
 * </ul>
 *
 * <p>The dictation socket and its health ({@code /api/stt}) are not held here: the proxy passes
 * them without a sign-in, and the socket has a guard of its own (a ticket, spock#19). The page
 * itself and {@code /actuator} are open as before.
 */
@Component
public class OwnerGate extends OncePerRequestFilter {

  /** The header a reverse proxy gives the signed-in name in. */
  public static final String USER_HEADER = "X-Remote-User";

  private final Set<String> proxies;

  /**
   * Creates the gate.
   *
   * @param proxies {@code cluster.web.proxies}: the addresses of the reverse proxies whose word
   *     about who is signed in is believed, with commas between
   */
  public OwnerGate(@Value("${cluster.web.proxies:}") final String proxies) {
    super();
    this.proxies =
        Arrays.stream(proxies.split(","))
            .map(String::strip) // an empty entry matches no sender: an address is never empty
            .collect(Collectors.toUnmodifiableSet());
  }

  /**
   * Whether a request may use the API.
   *
   * @param request the request
   * @return true from this machine, and from a reverse proxy with a signed-in name
   */
  boolean allowed(final HttpServletRequest request) {
    final String from = request.getRemoteAddr();
    if (HomeNetwork.local(from)) return true;
    final String name = request.getHeader(USER_HEADER);
    return proxies.contains(from) && name != null && !name.isBlank();
  }

  @Override
  protected boolean shouldNotFilter(final HttpServletRequest request) {
    final String path = request.getRequestURI().substring(request.getContextPath().length());
    return !path.startsWith("/api/") || "/api/stt".equals(path) || path.startsWith("/api/stt/");
  }

  @Override
  protected void doFilterInternal(
      final HttpServletRequest request, final HttpServletResponse response, final FilterChain chain)
      throws ServletException, IOException {
    if (allowed(request)) {
      chain.doFilter(request, response);
      return;
    }
    response.setStatus(HttpServletResponse.SC_FORBIDDEN);
    response.setContentType("text/plain;charset=UTF-8");
    response.getWriter().write("Spock answers the machine it runs on and its sign-in page only.");
  }
}
