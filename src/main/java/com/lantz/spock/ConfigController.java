package com.lantz.spock;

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
 * won't let an HTTPS page call an HTTP one.
 */
@RestController
public class ConfigController {

  private final String routerUrl;
  private final String routerPublicUrl;

  /**
   * Creates the controller.
   *
   * @param routerUrl base URL of the router ({@code cluster.router.url})
   * @param routerPublicUrl the router's HTTPS URL through the reverse proxy ({@code
   *     cluster.router.public-url}); blank for none
   */
  @Autowired
  public ConfigController(
      @Value("${cluster.router.url}") final String routerUrl,
      @Value("${cluster.router.public-url:}") final String routerPublicUrl) {
    this.routerUrl = trim(routerUrl);
    this.routerPublicUrl = trim(routerPublicUrl);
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
    final String url = secure(request) && !routerPublicUrl.isEmpty() ? routerPublicUrl : routerUrl;
    return Map.of("routerUrl", url, "chatBaseUrl", url + "/v1");
  }

  private static boolean secure(final HttpServletRequest request) {
    return request.isSecure() || "https".equalsIgnoreCase(request.getHeader("X-Forwarded-Proto"));
  }
}
