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
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class OwnerGateTest {

  private static final String PROXY = "192.0.2.10";
  private final OwnerGate gate = new OwnerGate(" " + PROXY + " , ,192.0.2.11");

  private static MockHttpServletRequest request(
      final String path, final String from, final String name) {
    final MockHttpServletRequest request = new MockHttpServletRequest("GET", path);
    request.setRemoteAddr(from);
    if (name != null) request.addHeader(OwnerGate.USER_HEADER, name);
    return request;
  }

  /** The status the gate leaves, and whether the request went on: "200 true", "403 false". */
  private String ask(final MockHttpServletRequest request) throws Exception {
    final MockHttpServletResponse response = new MockHttpServletResponse();
    final MockFilterChain chain = new MockFilterChain();
    gate.doFilter(request, response, chain);
    return response.getStatus() + " " + (chain.getRequest() != null);
  }

  @Test
  void theMachineItselfIsTheOwnerWithANameOrWithout() throws Exception {
    assertThat(ask(request("/api/conversations", "127.0.0.1", null))).isEqualTo("200 true");
    assertThat(ask(request("/api/conversations", "::1", "someone"))).isEqualTo("200 true");
  }

  @Test
  void aReverseProxyIsBelievedOnlyWithASignedInName() throws Exception {
    assertThat(ask(request("/api/conversations", PROXY, "brian"))).isEqualTo("200 true");
    assertThat(ask(request("/api/repos", "192.0.2.11", "guest"))).isEqualTo("200 true");
    assertThat(ask(request("/api/conversations", PROXY, null))).isEqualTo("403 false");
    assertThat(ask(request("/api/conversations", PROXY, "  "))).isEqualTo("403 false");
  }

  @Test
  void anotherMachineOnTheHomeNetworkIsRefusedWhateverNameItSends() throws Exception {
    final MockHttpServletRequest neighbour = request("/api/conversations", "192.0.2.77", "brian");
    final MockHttpServletResponse response = new MockHttpServletResponse();
    final MockFilterChain chain = new MockFilterChain();
    gate.doFilter(neighbour, response, chain);
    assertThat(response.getStatus()).isEqualTo(403);
    assertThat(chain.getRequest()).isNull();
    assertThat(response.getContentType()).isEqualTo("text/plain;charset=UTF-8");
    assertThat(response.getContentAsString())
        .isEqualTo("Spock answers the machine it runs on and its sign-in page only.");
    assertThat(ask(request("/api/conversations/abc", "192.0.2.77", null))).isEqualTo("403 false");
    assertThat(ask(request("/api/dictation/ticket", "192.0.2.77", null))).isEqualTo("403 false");
    assertThat(ask(request("/api/sttx", "192.0.2.77", null))).isEqualTo("403 false");
  }

  @Test
  void thePageTheHealthCheckAndTheDictationSocketAreNotHeld() throws Exception {
    for (final String path :
        new String[] {
          "/", "/assets/app.js", "/actuator/health", "/api", "/api/stt", "/api/stt/health"
        }) {
      assertThat(ask(request(path, "192.0.2.77", null))).as(path).isEqualTo("200 true");
    }
  }

  @Test
  void thePathIsReadBehindTheContextPath() throws Exception {
    final MockHttpServletRequest inside = request("/spock/api/conversations", "192.0.2.77", null);
    inside.setContextPath("/spock");
    assertThat(ask(inside)).isEqualTo("403 false");
    final MockHttpServletRequest socket = request("/spock/api/stt", "192.0.2.77", null);
    socket.setContextPath("/spock");
    assertThat(ask(socket)).isEqualTo("200 true");
  }

  @Test
  void withNoProxiesOnlyTheMachineItselfGetsIn() throws Exception {
    final OwnerGate alone = new OwnerGate("");
    assertThat(alone.allowed(request("/api/repos", PROXY, "brian"))).isFalse();
    assertThat(alone.allowed(request("/api/repos", "127.0.0.1", null))).isTrue();
    assertThat(gate.allowed(request("/api/repos", PROXY, "brian"))).isTrue();
  }
}
