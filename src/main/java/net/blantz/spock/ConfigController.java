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

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Tells the React app where the cluster router is, so its "Cluster" provider preset follows {@code
 * cluster.router.url} in {@code cluster.properties} instead of a URL baked into the bundle. A page
 * served over HTTPS (through the NAS's reverse proxy, which sends {@code X-Forwarded-Proto: https})
 * gets the router's HTTPS address ({@code cluster.router.public-url}) instead, since a browser
 * won't let an HTTPS page call an HTTP one. A page served under a path of another site ("/spock/",
 * by a reverse proxy that says so with {@code X-Forwarded-Prefix}) can't reach either address from
 * outside the LAN: that proxy serves the router's {@code /v1} beside Spock, and the page gets that
 * path on its own site ({@code spock.router.proxied-path}, "/router").
 */
@RestController
public class ConfigController {

  private final String routerUrl;
  private final String routerPublicUrl;
  private final String routerProxiedPath;

  /**
   * Creates the controller.
   *
   * @param routerUrl base URL of the router ({@code cluster.router.url})
   * @param routerPublicUrl the router's HTTPS URL through the reverse proxy ({@code
   *     cluster.router.public-url}); blank for none
   * @param routerProxiedPath the path a reverse proxy that serves Spock under a path serves the
   *     router at ({@code spock.router.proxied-path}); blank for none
   */
  @Autowired
  public ConfigController(
      @Value("${cluster.router.url}") final String routerUrl,
      @Value("${cluster.router.public-url:}") final String routerPublicUrl,
      @Value("${spock.router.proxied-path:/router}") final String routerProxiedPath) {
    this.routerUrl = trim(routerUrl);
    this.routerPublicUrl = trim(routerPublicUrl);
    this.routerProxiedPath = trim(routerProxiedPath);
  }

  private static String trim(final String url) {
    return url == null ? "" : url.strip().replaceAll("/+$", "");
  }

  /**
   * Client configuration for the React app.
   *
   * @param request the page's request, to tell whether it came over HTTPS
   * @return {@code {"routerUrl": ..., "chatBaseUrl": routerUrl + "/v1"}}
   */
  @GetMapping("/api/config")
  public Map<String, String> config(final HttpServletRequest request) {
    final String url;
    if (proxied(request) && !routerProxiedPath.isEmpty()) {
      url = routerProxiedPath;
    } else {
      url = secure(request) && !routerPublicUrl.isEmpty() ? routerPublicUrl : routerUrl;
    }
    return Map.of("routerUrl", url, "chatBaseUrl", url + "/v1");
  }

  /** Whether a reverse proxy serves Spock under a path of its own site ("/spock/"). */
  private static boolean proxied(final HttpServletRequest request) {
    final String prefix = request.getHeader("X-Forwarded-Prefix");
    return prefix != null && !prefix.isBlank();
  }

  private static boolean secure(final HttpServletRequest request) {
    return request.isSecure() || "https".equalsIgnoreCase(request.getHeader("X-Forwarded-Proto"));
  }
}
