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
import org.jspecify.annotations.Nullable;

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
 * @param requestId the id the router traced the reply's request under (spock#12), or {@code null}
 * @param feedback {@code up} or {@code down} when the reply was rated, else {@code null}
 * @param feedbackNote the note sent with the rating, or {@code null}
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ConversationMessage(
    String role,
    String content,
    List<String> images,
    List<AttachedFile> files,
    @Nullable String model,
    @Nullable String provider,
    @Nullable String requestId,
    @Nullable String feedback,
    @Nullable String feedbackNote) {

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
    this(role, content, images, List.of());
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

  /**
   * A message with the model and provider that answered, and no feedback.
   *
   * @param role {@code user} or {@code assistant}
   * @param content the text
   * @param images image data URLs
   * @param files attached files
   * @param model the model that answered (assistant messages)
   * @param provider the provider it was asked of
   */
  public ConversationMessage(
      final String role,
      final String content,
      final List<String> images,
      final List<AttachedFile> files,
      final @Nullable String model,
      final @Nullable String provider) {
    this(role, content, images, files, model, provider, null, null, null);
  }
}
