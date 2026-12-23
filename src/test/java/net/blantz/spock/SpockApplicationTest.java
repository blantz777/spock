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

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.client.RestTestClient;

@AutoConfigureRestTestClient
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SpockApplicationTest {

  @TempDir static java.nio.file.Path conversations;

  @DynamicPropertySource
  static void props(final DynamicPropertyRegistry registry) {
    registry.add("conversations.dir", conversations::toString);
    registry.add("cluster.config", () -> "/nonexistent/cluster.properties");
  }

  @Autowired private RestTestClient http;

  @Test
  void servesConfigConversationsAndHealth() {
    assertThat(get("/api/config"))
        .contains("\"chatBaseUrl\":\"http://defiant.blantz.net:8080/v1\"");
    assertThat(get("/api/conversations")).isEqualTo("[]");
    assertThat(get("/actuator/health")).contains("UP");
  }

  private String get(final String uri) {
    return http.get().uri(uri).exchange().expectBody(String.class).returnResult().getResponseBody();
  }
}
