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

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import net.blantz.spock.conversations.ConversationMessage;
import net.blantz.spock.conversations.ConversationRecord;
import net.blantz.spock.conversations.ConversationStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * A one-line summary of each saved conversation, for searching old chats by what was discussed
 * (spock#3). When a conversation has been idle for {@code spock.summary.idle-seconds} after a save,
 * and has messages the summary doesn't cover yet, the router's {@code apple} model writes a new one
 * from the title, the previous summary and the latest messages (a rolling summary: long chats don't
 * fit the on-device model's 4K or 8K context). No summary is fine: search falls back to titles.
 */
@Component
public class ConversationSummarizer {

  private static final Logger log = LoggerFactory.getLogger(ConversationSummarizer.class);

  /** The summary input's characters at most: about 3K tokens, so it fits defiant's 4K window. */
  static final int MAX_INPUT = 9000;

  /** One message's characters at most in the input. */
  static final int MAX_MESSAGE = 1500;

  static final String INSTRUCTIONS =
      "Summarize what this chat is about in one sentence of at most 20 words, naming its main"
          + " topics, so it can be found by searching later. If a previous summary is given, keep"
          + " what still matters from it. Answer with the sentence only.";

  private final ConversationStore store;
  private final AppleAssistant assistant;
  private final ScheduledExecutorService scheduler;
  private final long idleSeconds;
  private final boolean enabled;
  private final Map<String, ScheduledFuture<?>> pending = new ConcurrentHashMap<>();

  /**
   * Creates the summarizer.
   *
   * @param store the saved conversations
   * @param assistant the router's apple model
   * @param idleSeconds how long a conversation rests after a save before it's summarized
   * @param enabled whether to summarize at all ({@code spock.summary.enabled})
   */
  @Autowired
  public ConversationSummarizer(
      final ConversationStore store,
      final AppleAssistant assistant,
      @Value("${spock.summary.idle-seconds:120}") final long idleSeconds,
      @Value("${spock.summary.enabled:true}") final boolean enabled) {
    this(
        store,
        assistant,
        Executors.newSingleThreadScheduledExecutor(
            r -> {
              final Thread t = new Thread(r, "conversation-summarizer");
              t.setDaemon(true);
              return t;
            }),
        idleSeconds,
        enabled);
  }

  /**
   * Creates the summarizer on a given scheduler (tests).
   *
   * @param store the saved conversations
   * @param assistant the router's apple model
   * @param scheduler runs the summaries
   * @param idleSeconds how long a conversation rests after a save
   * @param enabled whether to summarize at all
   */
  ConversationSummarizer(
      final ConversationStore store,
      final AppleAssistant assistant,
      final ScheduledExecutorService scheduler,
      final long idleSeconds,
      final boolean enabled) {
    this.store = store;
    this.assistant = assistant;
    this.scheduler = scheduler;
    this.idleSeconds = idleSeconds;
    this.enabled = enabled;
  }

  /**
   * Notes a save: the conversation is summarized once it has rested {@code idleSeconds}; another
   * save before then starts the wait again.
   *
   * @param id the saved conversation's id, or its key in the store when it is a signed-in user's
   */
  public void saved(final String id) {
    if (!enabled) {
      return;
    }
    pending.compute(
        id,
        (key, previous) -> {
          if (previous != null) {
            previous.cancel(false);
          }
          return scheduler.schedule(() -> summarize(key), idleSeconds, TimeUnit.SECONDS);
        });
  }

  /**
   * Summarizes a conversation now, if it has messages its summary doesn't cover.
   *
   * @param id the conversation id, or its key in the store
   */
  void summarize(final String id) {
    pending.remove(id);
    try {
      store
          .find(id)
          .filter(ConversationSummarizer::needsSummary)
          .ifPresent(
              record ->
                  assistant
                      .line(INSTRUCTIONS, input(record), 80)
                      .ifPresent(
                          summary -> {
                            store.saveSummary(id, summary, record.messages().size());
                            log.info("ConversationSummarizer: {} → {}", id, summary);
                          }));
    } catch (RuntimeException e) {
      log.warn("ConversationSummarizer: {} failed: {}", id, e.getMessage());
    }
  }

  // At least one exchange, and messages since the last summary.
  static boolean needsSummary(final ConversationRecord record) {
    final int count = record.messages().size();
    final Integer covered = record.summaryMessages();
    return count >= 2 && (covered == null || count > covered);
  }

  /**
   * The model's input: the title, the previous summary, and as many of the latest messages as fit
   * {@link #MAX_INPUT} characters, oldest first, each cut at {@link #MAX_MESSAGE}.
   *
   * @param record the conversation
   * @return the input
   */
  static String input(final ConversationRecord record) {
    final StringBuilder head = new StringBuilder();
    if (record.title() != null && !record.title().isBlank()) {
      head.append("Title: ").append(record.title().strip()).append('\n');
    }
    if (record.summary() != null) {
      head.append("Previous summary: ").append(record.summary()).append('\n');
    }
    head.append("\nChat (latest last):\n");
    final Deque<String> turns = new ArrayDeque<>();
    int size = head.length();
    final List<ConversationMessage> messages = record.messages();
    for (int i = messages.size() - 1; i >= 0; i--) {
      // An empty turn (a blank message) adds nothing and never overflows.
      final String turn = turn(messages.get(i));
      if (size + turn.length() > MAX_INPUT) {
        break;
      }
      turns.addFirst(turn);
      size += turn.length();
    }
    return head + String.join("", turns);
  }

  private static String turn(final ConversationMessage message) {
    final String content = message.content() == null ? "" : message.content().strip();
    if (content.isEmpty()) {
      return "";
    }
    final String text =
        content.length() <= MAX_MESSAGE ? content : content.substring(0, MAX_MESSAGE) + " …";
    return ("assistant".equals(message.role()) ? "Assistant: " : "User: ") + text + "\n";
  }
}
