package com.lantz.spock;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ConfigControllerTest {

  @Test
  void configGivesTheRouterAndItsOpenAiBaseUrl() {
    assertThat(new ConfigController("http://router:8080/").config())
        .containsEntry("routerUrl", "http://router:8080")
        .containsEntry("chatBaseUrl", "http://router:8080/v1");
  }
}
