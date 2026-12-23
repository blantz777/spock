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
