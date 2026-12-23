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
package net.blantz.spock.conversations;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;

/**
 * One persisted chat conversation, as stored by {@link ConversationStore} — one JSON file per
 * conversation, named {@code {id}.json}.
 *
 * @param id the client-generated conversation id (e.g. {@code "c1735142400000"})
 * @param title the conversation's display title, editable independently of its messages
 * @param messages the full message history; empty (never {@code null})
 * @param updatedAt epoch-millis timestamp, stamped by the server on every save or rename — never
 *     trusted from the client
 * @param project the repo and branch the conversation works in, or {@code null}
 * @param modelChoice the model the conversation was last using, or {@code null}
 * @param summary a one-line summary for search, written by the server when the conversation goes
 *     idle ({@code ConversationSummarizer}), or {@code null}
 * @param summaryMessages how many messages the conversation had when {@code summary} was written,
 *     or {@code null}
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ConversationRecord(
    String id,
    String title,
    List<ConversationMessage> messages,
    long updatedAt,
    @Nullable Project project,
    @Nullable ModelChoice modelChoice,
    @Nullable String summary,
    @Nullable Integer summaryMessages) {

  /** Defaults a {@code null} {@code messages} list to empty and makes it unmodifiable. */
  public ConversationRecord {
    // NOPMD - UnusedAssignment: this reassignment is what populates the record component in a
    // compact constructor; PMD 7.3.0 doesn't recognize that idiom.
    messages = messages == null ? List.of() : List.copyOf(messages); // NOPMD
  }

  /**
   * A conversation without a summary.
   *
   * @param id the conversation id
   * @param title the title
   * @param messages the messages
   * @param updatedAt epoch-millis timestamp
   * @param project the repo and branch it works in, or {@code null}
   * @param modelChoice the model it was last using, or {@code null}
   */
  public ConversationRecord(
      final String id,
      final String title,
      final List<ConversationMessage> messages,
      final long updatedAt,
      final @Nullable Project project,
      final @Nullable ModelChoice modelChoice) {
    this(id, title, messages, updatedAt, project, modelChoice, null, null);
  }

  /**
   * This conversation with a new summary, its timestamp unchanged (a summary is not an edit, so the
   * conversation keeps its place in the list).
   *
   * @param newSummary the summary
   * @param messageCount how many messages it covers
   * @return the copy
   */
  public ConversationRecord withSummary(final String newSummary, final int messageCount) {
    return new ConversationRecord(
        id, title, messages, updatedAt, project, modelChoice, newSummary, messageCount);
  }

  /**
   * This conversation with another's summary: the server owns the summary, so a save from the page
   * (which doesn't send one) keeps it.
   *
   * @param previous the stored conversation, or {@code null}
   * @return the copy, or this record when {@code previous} has no summary
   */
  public ConversationRecord keepingSummaryOf(final @Nullable ConversationRecord previous) {
    return previous == null || previous.summary() == null
        ? this
        : withSummary(
            previous.summary(), Objects.requireNonNullElse(previous.summaryMessages(), 0));
  }

  /**
   * A conversation without a project.
   *
   * @param id the conversation id
   * @param title the title
   * @param messages the messages
   * @param updatedAt epoch-millis timestamp
   */
  public ConversationRecord(
      final String id,
      final String title,
      final List<ConversationMessage> messages,
      final long updatedAt) {
    this(id, title, messages, updatedAt, null, null);
  }

  /**
   * A conversation without a recorded model.
   *
   * @param id the conversation id
   * @param title the title
   * @param messages the messages
   * @param updatedAt epoch-millis timestamp
   * @param project the repo and branch it works in, or {@code null}
   */
  public ConversationRecord(
      final String id,
      final String title,
      final List<ConversationMessage> messages,
      final long updatedAt,
      final @Nullable Project project) {
    this(id, title, messages, updatedAt, project, null);
  }
}
