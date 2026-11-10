package com.lantz.spock;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SpockApplicationTest {

  @TempDir static java.nio.file.Path conversations;

  @DynamicPropertySource
  static void props(final DynamicPropertyRegistry registry) {
    registry.add("conversations.dir", conversations::toString);
    registry.add("cluster.config", () -> "/nonexistent/cluster.properties");
  }

  @Autowired private TestRestTemplate http;

  @Test
  void servesConfigConversationsAndHealth() {
    assertThat(http.getForObject("/api/config", String.class))
        .contains("\"chatBaseUrl\":\"http://defiant.blantz.net:8080/v1\"");
    assertThat(http.getForObject("/api/conversations", String.class)).isEqualTo("[]");
    assertThat(http.getForObject("/actuator/health", String.class)).contains("UP");
  }
}
