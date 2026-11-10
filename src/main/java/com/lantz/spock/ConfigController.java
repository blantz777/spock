package com.lantz.spock;

import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Tells the React app where the cluster router is, so its "Cluster" provider preset follows {@code
 * cluster.router.url} in {@code cluster.properties} instead of a URL baked into the bundle.
 */
@RestController
public class ConfigController {

  private final String routerUrl;

  /**
   * Creates the controller.
   *
   * @param routerUrl base URL of the router ({@code cluster.router.url})
   */
  public ConfigController(@Value("${cluster.router.url}") final String routerUrl) {
    this.routerUrl = routerUrl.replaceAll("/+$", "");
  }

  /**
   * Client configuration for the React app.
   *
   * @return {@code {"routerUrl": ..., "chatBaseUrl": routerUrl + "/v1"}}
   */
  @GetMapping("/api/config")
  public Map<String, String> config() {
    return Map.of("routerUrl", routerUrl, "chatBaseUrl", routerUrl + "/v1");
  }
}
