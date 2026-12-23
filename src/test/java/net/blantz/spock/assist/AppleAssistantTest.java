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
package net.blantz.spock.assist;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import net.blantz.cloudchat.CloudChatProvider;
import net.blantz.cloudchat.CloudChatRequest;
import net.blantz.cloudchat.CloudChatResponse;
import org.junit.jupiter.api.Test;

class AppleAssistantTest {

  /** A provider that records requests and answers with fixed text, or throws. */
  private static final class Fake implements CloudChatProvider {
    final List<CloudChatRequest> requests = new ArrayList<>();
    final String answer;

    Fake(String answer) {
      this.answer = answer;
    }

    @Override
    public String name() {
      return "fake";
    }

    @Override
    public CloudChatResponse send(CloudChatRequest request) {
      requests.add(request);
      if (answer == null) {
        throw new IllegalStateException("router down");
      }
      return new CloudChatResponse(answer, "stop", null, null);
    }
  }

  @Test
  void line_asksTheAliasUnstreamed_andCleansTheAnswer() {
    Fake fake = new Fake("**Migrating Spring Boot from Maven**\n");
    AppleAssistant assistant = new AppleAssistant(fake, "apple", true);

    assertThat(assistant.line("Title it", "How do I move to Gradle?", 24))
        .contains("Migrating Spring Boot from Maven");
    CloudChatRequest sent = fake.requests.get(0);
    assertThat(sent.model()).isEqualTo("apple");
    assertThat(sent.system()).isEqualTo("Title it");
    assertThat(sent.userPrompt()).isEqualTo("How do I move to Gradle?");
    assertThat(sent.maxTokens()).isEqualTo(24);
    assertThat(sent.extraFields()).containsEntry("stream", false);
  }

  @Test
  void line_emptyWhenDisabledFailedOrBlank() {
    Fake ok = new Fake("A title");
    assertThat(new AppleAssistant(ok, "apple", false).line("s", "t", 10)).isEmpty();
    assertThat(ok.requests).isEmpty();
    assertThat(new AppleAssistant(new Fake(null), "apple", true).line("s", "t", 10)).isEmpty();
    assertThat(new AppleAssistant(new Fake("  \n** **"), "apple", true).line("s", "t", 10))
        .isEmpty();
  }

  @Test
  void oneLine_cleansWhatTheModelWraps() {
    assertThat(AppleAssistant.oneLine(null)).isEmpty();
    assertThat(AppleAssistant.oneLine("\n  Title: \"Baking Sourdough Bread\".\nmore"))
        .isEqualTo("Baking Sourdough Bread");
    assertThat(AppleAssistant.oneLine("Summary:   a   chat about `jq`, filters etc."))
        .isEqualTo("a chat about jq, filters etc.");
    assertThat(AppleAssistant.oneLine("# “Quoted”")).isEqualTo("Quoted");
    assertThat(AppleAssistant.oneLine("x".repeat(300))).hasSize(AppleAssistant.MAX_LINE);
  }

  @Test
  void springConstructor_buildsTheRouterClient() {
    AppleAssistant assistant = new AppleAssistant("http://127.0.0.1:1/", "apple", 1, false);
    assertThat(assistant.line("s", "t", 5)).isEmpty();
  }
}
