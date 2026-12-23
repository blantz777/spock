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

import java.util.List;
import net.blantz.spock.assist.ConversationSummarizer;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Backend persistence for the spock chat client's conversation list — see {@link
 * ConversationStore}.
 *
 * <p>Same-origin relative paths only (no base URL, no auth) — this is the router's own storage for
 * its own bundled chat client, independent of whichever LLM provider the client is configured to
 * talk to for completions. Behind a reverse proxy that signs people in and passes the name on
 * ({@code X-Remote-User}), each name has conversations of its own; without the header they are the
 * owner's. Who may send a request with or without the header is the {@code OwnerGate}'s to say.
 *
 * <h2>Endpoints</h2>
 *
 * <ul>
 *   <li>{@code GET /api/conversations} — list every stored conversation, newest first.
 *   <li>{@code PUT /api/conversations/{id}} — create or fully replace a conversation's title and
 *       messages.
 *   <li>{@code PATCH /api/conversations/{id}} — rename only; the stored messages are untouched.
 *   <li>{@code DELETE /api/conversations/{id}} — delete a conversation.
 * </ul>
 */
@RestController
@RequestMapping("/api/conversations")
public class ConversationController {

  /** The header a reverse proxy gives the signed-in name in. */
  static final String USER_HEADER = "X-Remote-User";

  private final ConversationStore store;
  private final ConversationSummarizer summarizer;

  /**
   * Creates a {@code ConversationController} backed by the given store.
   *
   * @param store the persistence layer
   * @param summarizer summarizes a conversation once it goes idle after a save
   */
  public ConversationController(
      final ConversationStore store, final ConversationSummarizer summarizer) {
    this.store = store;
    this.summarizer = summarizer;
  }

  /**
   * Lists every stored conversation.
   *
   * @return conversations ordered most recently updated first
   */
  @GetMapping
  public List<ConversationRecord> list() {
    return mine().list();
  }

  // The conversations of whoever the reverse proxy signed in, or the shared ones.
  private ConversationStore mine() {
    final String user =
        RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes web
            ? web.getRequest().getHeader(USER_HEADER)
            : null;
    return store.forUser(user);
  }

  /**
   * Creates or fully replaces a conversation.
   *
   * @param id the conversation id from the URL path
   * @param body the title and full message list to store
   * @return the saved record with its server-stamped {@code updatedAt}, or 400 if {@code id} is
   *     invalid
   */
  @PutMapping("/{id}")
  public ResponseEntity<ConversationRecord> save(
      @PathVariable final String id, @RequestBody final UpsertRequest body) {
    try {
      final ConversationStore mine = mine();
      final ConversationRecord saved =
          mine.save(id, body.title(), body.messages(), body.project(), body.modelChoice());
      summarizer.saved(mine.key(id));
      return ResponseEntity.ok(saved);
    } catch (IllegalArgumentException e) {
      return ResponseEntity.badRequest().build();
    }
  }

  /**
   * Renames a conversation without touching its messages.
   *
   * @param id the conversation id from the URL path
   * @param body the new title
   * @return the renamed record, 404 if no such conversation exists, or 400 if {@code id} is invalid
   */
  @PatchMapping("/{id}")
  public ResponseEntity<ConversationRecord> rename(
      @PathVariable final String id, @RequestBody final RenameRequest body) {
    try {
      return mine()
          .rename(id, body.title())
          .map(ResponseEntity::ok)
          .orElseGet(() -> ResponseEntity.notFound().build());
    } catch (IllegalArgumentException e) {
      return ResponseEntity.badRequest().build();
    }
  }

  /**
   * Deletes a conversation.
   *
   * @param id the conversation id from the URL path
   * @return 204 if deleted, 404 if it didn't exist, or 400 if {@code id} is invalid
   */
  @DeleteMapping("/{id}")
  public ResponseEntity<Void> delete(@PathVariable final String id) {
    try {
      return mine().delete(id)
          ? ResponseEntity.noContent().build()
          : ResponseEntity.notFound().build();
    } catch (IllegalArgumentException e) {
      return ResponseEntity.badRequest().build();
    }
  }

  /**
   * Request body for {@link #save}.
   *
   * @param title the conversation title
   * @param messages the full message history
   * @param project the repo and branch the conversation works in, or {@code null}
   * @param modelChoice the model the conversation was last using, or {@code null}
   */
  public record UpsertRequest(
      String title,
      List<ConversationMessage> messages,
      @Nullable Project project,
      @Nullable ModelChoice modelChoice) {

    /**
     * A request without a project.
     *
     * @param title the conversation title
     * @param messages the full message history
     */
    public UpsertRequest(final String title, final List<ConversationMessage> messages) {
      this(title, messages, null, null);
    }
  }

  /**
   * Request body for {@link #rename}.
   *
   * @param title the new title
   */
  public record RenameRequest(String title) {}
}
