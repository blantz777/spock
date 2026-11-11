package com.lantz.spock.conversations;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * One persisted chat turn — mirrors the shape the spock chat client sends to the LLM provider
 * (role/content/images/files), deliberately excluding client-only UI state such as {@code pending}
 * or {@code duration}.
 *
 * @param role {@code "user"}, {@code "assistant"}, or {@code "system"}
 * @param content the message text
 * @param images data-URL strings for any attached images; empty (never {@code null}) when there are
 *     none
 * @param files text files attached to a user message; empty (never {@code null}) when there are
 *     none
 * @param model the model a reply was asked of, or {@code null} (user messages, older replies);
 *     shown as a "model changed" note, never sent to a model
 * @param provider the provider preset of that model (e.g. {@code ollama} for the cluster), or
 *     {@code null}
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ConversationMessage(
    String role,
    String content,
    List<String> images,
    List<AttachedFile> files,
    String model,
    String provider) {

  /** Defaults {@code null} lists to empty and makes them unmodifiable. */
  public ConversationMessage {
    // NOPMD - UnusedAssignment: these reassignments are what populate the record components in a
    // compact constructor; PMD 7.3.0 doesn't recognize that idiom.
    images = images == null ? List.of() : List.copyOf(images); // NOPMD
    files = files == null ? List.of() : List.copyOf(files); // NOPMD
  }

  /**
   * A turn without attached files.
   *
   * @param role {@code "user"}, {@code "assistant"}, or {@code "system"}
   * @param content the message text
   * @param images data-URL strings for any attached images, or {@code null}
   */
  public ConversationMessage(final String role, final String content, final List<String> images) {
    this(role, content, images, null);
  }

  /**
   * A turn without a recorded model.
   *
   * @param role {@code "user"}, {@code "assistant"}, or {@code "system"}
   * @param content the message text
   * @param images data-URL strings for any attached images, or {@code null}
   * @param files attached text files, or {@code null}
   */
  public ConversationMessage(
      final String role,
      final String content,
      final List<String> images,
      final List<AttachedFile> files) {
    this(role, content, images, files, null, null);
  }
}
