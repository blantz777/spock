package com.lantz.spock;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Spock: the cluster's chat web app. Serves the React app at {@code /}, the saved-conversation API
 * at {@code /api/conversations}, and the client config at {@code /api/config}. Chat requests go
 * from the browser straight to the router's OpenAI-compatible API.
 */
@SpringBootApplication
// Not a utility class: Spring instantiates (and CGLIB-proxies) it as a @Configuration, so it needs
// a non-private constructor. Same targeted suppression as the other apps in this workspace.
@SuppressWarnings("PMD.UseUtilityClass")
public class SpockApplication {

  /**
   * Starts the application.
   *
   * @param args command-line arguments
   */
  public static void main(final String[] args) {
    SpringApplication.run(SpockApplication.class, args);
  }
}
