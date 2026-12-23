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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import net.blantz.spock.conversations.ConversationMessage;
import net.blantz.spock.conversations.ConversationRecord;
import net.blantz.spock.conversations.ConversationStore;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class ConversationSummarizerTest {

  private final ConversationStore store = mock(ConversationStore.class);
  private final AppleAssistant assistant = mock(AppleAssistant.class);
  private final ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);

  private static ConversationMessage msg(String role, String content) {
    return new ConversationMessage(role, content, null);
  }

  private static ConversationRecord conv(String summary, Integer covered, String... contents) {
    List<ConversationMessage> messages = new ArrayList<>();
    for (int i = 0; i < contents.length; i++) {
      messages.add(msg(i % 2 == 0 ? "user" : "assistant", contents[i]));
    }
    return new ConversationRecord("c1", "Bread", messages, 1L, null, null, summary, covered);
  }

  @Test
  void saved_schedulesAfterIdle_andAnotherSaveRestartsTheWait() {
    ScheduledFuture<?> first = mock(ScheduledFuture.class);
    ScheduledFuture<?> second = mock(ScheduledFuture.class);
    when(scheduler.schedule(any(Runnable.class), eq(120L), eq(TimeUnit.SECONDS)))
        .thenAnswer(i -> first)
        .thenAnswer(i -> second);
    ConversationSummarizer summarizer =
        new ConversationSummarizer(store, assistant, scheduler, 120, true);

    summarizer.saved("c1");
    summarizer.saved("c1");

    verify(first).cancel(false);
    verify(scheduler, times(2)).schedule(any(Runnable.class), eq(120L), eq(TimeUnit.SECONDS));
    // The scheduled job summarizes that conversation.
    ArgumentCaptor<Runnable> job = ArgumentCaptor.forClass(Runnable.class);
    verify(scheduler, times(2)).schedule(job.capture(), anyLong(), any());
    when(store.find("c1")).thenReturn(Optional.empty());
    job.getValue().run();
    verify(store).find("c1");
  }

  @Test
  void disabled_nothingScheduled() {
    new ConversationSummarizer(store, assistant, scheduler, 120, false).saved("c1");
    verifyNoInteractions(scheduler);
  }

  @Test
  void summarize_storesTheSummaryWithTheMessageCount() {
    when(store.find("c1")).thenReturn(Optional.of(conv(null, null, "How?", "Like this.")));
    when(assistant.line(eq(ConversationSummarizer.INSTRUCTIONS), anyString(), eq(80)))
        .thenReturn(Optional.of("Baking sourdough bread at home"));

    new ConversationSummarizer(store, assistant, scheduler, 1, true).summarize("c1");

    verify(store).saveSummary("c1", "Baking sourdough bread at home", 2);
  }

  @Test
  void summarize_skipsWhatNeedsNoSummary_andSurvivesFailures() {
    ConversationSummarizer summarizer =
        new ConversationSummarizer(store, assistant, scheduler, 1, true);
    when(store.find("c1")).thenReturn(Optional.of(conv("Old", 2, "How?", "Like this.")));
    summarizer.summarize("c1");
    when(store.find("c1")).thenReturn(Optional.of(conv(null, null, "Only a question")));
    summarizer.summarize("c1");
    verifyNoInteractions(assistant);

    when(store.find("c1")).thenReturn(Optional.of(conv(null, null, "a", "b")));
    when(assistant.line(anyString(), anyString(), anyInt())).thenReturn(Optional.empty());
    summarizer.summarize("c1");
    when(store.find("c1")).thenThrow(new IllegalArgumentException("bad id"));
    summarizer.summarize("c1");
    verify(store, never()).saveSummary(anyString(), anyString(), anyInt());
  }

  @Test
  void needsSummary_newMessagesSinceTheLastOne() {
    assertThat(ConversationSummarizer.needsSummary(conv(null, null, "a", "b"))).isTrue();
    assertThat(ConversationSummarizer.needsSummary(conv("s", 2, "a", "b", "c", "d"))).isTrue();
    assertThat(ConversationSummarizer.needsSummary(conv("s", 4, "a", "b", "c", "d"))).isFalse();
    assertThat(ConversationSummarizer.needsSummary(conv(null, null, "a"))).isFalse();
  }

  @Test
  void input_titlePreviousSummaryAndTheLatestMessagesThatFit() {
    String big = "z".repeat(ConversationSummarizer.MAX_MESSAGE + 100);
    String[] contents = new String[12];
    for (int i = 0; i < contents.length; i++) {
      contents[i] = i == 11 ? "last answer" : (i == 10 ? "  " : big);
    }
    String input = ConversationSummarizer.input(conv("Earlier: flour types", 4, contents));

    assertThat(input)
        .startsWith("Title: Bread\nPrevious summary: Earlier: flour types\n\nChat (latest last):\n")
        .endsWith("Assistant: last answer\n")
        .contains(" …\n");
    assertThat(input.length()).isLessThanOrEqualTo(ConversationSummarizer.MAX_INPUT);
    // Older messages that don't fit are left out (each long one is cut at MAX_MESSAGE).
    assertThat(input.split("User: |Assistant: ").length - 1).isLessThan(11);

    ConversationRecord untitled =
        new ConversationRecord(
            "c2", " ", List.of(msg("user", "q"), msg("assistant", null)), 1L, null, null);
    assertThat(ConversationSummarizer.input(untitled))
        .isEqualTo("\nChat (latest last):\nUser: q\n");
  }

  @Test
  void input_keepsAMessageThatFitsExactly_andAFullLengthOneUncut() {
    // Without a title: a 21-character head, then turns of "User: " + content + "\n".
    List<ConversationMessage> messages = new ArrayList<>();
    messages.add(msg("user", "o".repeat(1437)));
    for (int i = 0; i < 5; i++) {
      messages.add(msg("user", "m".repeat(ConversationSummarizer.MAX_MESSAGE)));
    }
    String input =
        ConversationSummarizer.input(new ConversationRecord("c3", null, messages, 1L, null, null));

    assertThat(input).hasSize(ConversationSummarizer.MAX_INPUT);
    assertThat(input).startsWith("\nChat (latest last):\nUser: ooo").doesNotContain("…");
  }

  @Test
  void summarize_aMissingConversationAsksNothing() {
    when(store.find("gone")).thenReturn(Optional.empty());
    new ConversationSummarizer(store, assistant, scheduler, 1, true).summarize("gone");
    verifyNoInteractions(assistant);
    verify(store, never()).saveSummary(anyString(), anyString(), anyInt());
  }

  @Test
  void springConstructor_summarizesOnADaemonThread() {
    AtomicReference<Thread> worker = new AtomicReference<>();
    when(store.find("c1"))
        .thenAnswer(
            i -> {
              worker.set(Thread.currentThread());
              return Optional.empty();
            });
    new ConversationSummarizer(store, assistant, 0, true).saved("c1");
    verify(store, timeout(5_000)).find("c1");
    assertThat(worker.get().getName()).isEqualTo("conversation-summarizer");
    assertThat(worker.get().isDaemon()).isTrue();
  }

  @Test
  void springConstructor_runsOnItsOwnThread() {
    ConversationSummarizer summarizer = new ConversationSummarizer(store, assistant, 3600, true);
    summarizer.saved("c1");
    verify(store, never()).find(anyString());
  }
}
