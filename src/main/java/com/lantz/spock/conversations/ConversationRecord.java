package com.lantz.spock.conversations;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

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
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ConversationRecord(
    String id,
    String title,
    List<ConversationMessage> messages,
    long updatedAt,
    Project project,
    ModelChoice modelChoice) {

  /** Defaults a {@code null} {@code messages} list to empty and makes it unmodifiable. */
  public ConversationRecord {
    // NOPMD - UnusedAssignment: this reassignment is what populates the record component in a
    // compact constructor; PMD 7.3.0 doesn't recognize that idiom.
    messages = messages == null ? List.of() : List.copyOf(messages); // NOPMD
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
      final Project project) {
    this(id, title, messages, updatedAt, project, null);
  }
}
