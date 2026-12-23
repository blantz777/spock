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
import org.springframework.mock.web.MockHttpServletRequest;

class ConfigControllerTest {

  private static MockHttpServletRequest https() {
    final MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader("X-Forwarded-Proto", "https");
    return request;
  }

  @Test
  void configGivesTheRouterAndItsOpenAiBaseUrl() {
    assertThat(
            new ConfigController("http://router:8080/", "https://nas:8444", "/router")
                .config(new MockHttpServletRequest()))
        .containsEntry("routerUrl", "http://router:8080")
        .containsEntry("chatBaseUrl", "http://router:8080/v1");
  }

  @Test
  void anHttpsPageGetsTheRoutersHttpsAddress() {
    assertThat(
            new ConfigController("http://router:8080", "https://nas:8444/", "/router")
                .config(https()))
        .containsEntry("routerUrl", "https://nas:8444")
        .containsEntry("chatBaseUrl", "https://nas:8444/v1");
    final MockHttpServletRequest direct = new MockHttpServletRequest();
    direct.setSecure(true);
    assertThat(
            new ConfigController("http://router:8080", "https://nas:8444", "/router")
                .config(direct))
        .containsEntry("routerUrl", "https://nas:8444");
  }

  @Test
  void aPageServedUnderAPathOfAnotherSiteGetsTheRouterOnThatSite() {
    final MockHttpServletRequest proxied = https();
    proxied.addHeader("X-Forwarded-Prefix", "/spock");
    assertThat(
            new ConfigController("http://router:8080", "https://nas:8444", "/router/")
                .config(proxied))
        .containsEntry("routerUrl", "/router")
        .containsEntry("chatBaseUrl", "/router/v1");
    // No such path set, or no prefix to speak of: the router's own addresses.
    assertThat(new ConfigController("http://router:8080", "https://nas:8444", "").config(proxied))
        .containsEntry("routerUrl", "https://nas:8444");
    final MockHttpServletRequest blank = new MockHttpServletRequest();
    blank.addHeader("X-Forwarded-Prefix", " ");
    assertThat(new ConfigController("http://router:8080", "", null).config(blank))
        .containsEntry("routerUrl", "http://router:8080");
    // A blank prefix is no prefix, even where a proxied path is set.
    assertThat(new ConfigController("http://router:8080", "", "/router").config(blank))
        .containsEntry("routerUrl", "http://router:8080");
  }

  @Test
  void withoutAnHttpsAddressAnHttpsPageStillGetsTheRouter() {
    assertThat(new ConfigController("http://router:8080", null, "/router").config(https()))
        .containsEntry("routerUrl", "http://router:8080");
  }
}
