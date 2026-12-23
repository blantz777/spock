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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ImagePolicyFilterTest {

  @Test
  void picturesComeFromThePageTheRouterAndNowhereElse() {
    assertThat(
            new ImagePolicyFilter("http://defiant.blantz.net:8080/", "https://nas:8443/v1")
                .policy())
        .isEqualTo("img-src 'self' data: blob: http://defiant.blantz.net:8080 https://nas:8443");
    assertThat(new ImagePolicyFilter("", " ").policy()).isEqualTo("img-src 'self' data: blob:");
    assertThat(new ImagePolicyFilter("http://r:8080", "http://r:8080/").policy())
        .isEqualTo("img-src 'self' data: blob: http://r:8080");
  }

  @Test
  void anOriginIsSchemeHostAndPort() {
    assertThat(ImagePolicyFilter.origin(" https://www.example.net/router/v1 "))
        .isEqualTo("https://www.example.net");
    assertThat(ImagePolicyFilter.origin("http://h:81")).isEqualTo("http://h:81");
    assertThat(ImagePolicyFilter.origin("/router")).isEmpty();
    assertThat(ImagePolicyFilter.origin("mailto:someone")).isEmpty();
    assertThat(ImagePolicyFilter.origin("http://bad host/")).isEmpty();
    // A host without a scheme is no origin; port 0 is still a port; blank is nothing.
    assertThat(ImagePolicyFilter.origin("//host/path")).isEmpty();
    assertThat(ImagePolicyFilter.origin("http://h:0")).isEqualTo("http://h:0");
    assertThat(ImagePolicyFilter.origin("   ")).isEmpty();
  }

  @Test
  void everyAnswerCarriesThePolicy() throws Exception {
    final ImagePolicyFilter filter = new ImagePolicyFilter("http://r:8080", "");
    final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
    final MockHttpServletResponse response = new MockHttpServletResponse();
    final FilterChain chain = mock(FilterChain.class);
    filter.doFilter(request, response, chain);
    assertThat(response.getHeader("Content-Security-Policy"))
        .isEqualTo("img-src 'self' data: blob: http://r:8080");
    verify(chain).doFilter(request, response);
  }
}
