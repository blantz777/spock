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

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * JSON-file-backed store for chat conversations — one file per conversation under {@code
 * conversations.dir} (default {@code ~/ai-env/spock/conversations}), named {@code {id}.json}.
 *
 * <p>Chosen over a single combined file so a title-only {@link #rename} never has to read or
 * rewrite any conversation other than the one being renamed, and so a {@link #save} of one active
 * conversation (which may carry large inline base64 images) never touches the others.
 *
 * <p>A signed-in user has conversations of their own ({@link #forUser}): the same store over the
 * folder {@code users/<name>} inside this one. Whoever isn't signed in, and the owner ({@code
 * conversations.owner}), have the ones in the folder itself.
 *
 * <p>All operations are {@code synchronized} on the one lock every user's store shares — traffic
 * from a chat client is far below where finer-grained per-id locking would matter.
 */
@Component
public class ConversationStore {

  private static final Logger log = LoggerFactory.getLogger(ConversationStore.class);

  /** The folder, inside the store, that holds a folder per signed-in user. */
  static final String USERS = "users";

  private final Path dir;
  private final ObjectMapper mapper;
  private final String owner;
  private final String prefix;
  private final Object lock;
  private final Map<String, ConversationStore> users = new ConcurrentHashMap<>();

  /**
   * Creates a {@code ConversationStore} rooted at the given directory. The directory is created
   * lazily on first {@link #save}, not at construction time.
   *
   * @param dir directory conversations are stored in (default {@code ~/ai-env/spock/conversations},
   *     configurable via {@code conversations.dir})
   * @param mapper shared Jackson mapper
   */
  public ConversationStore(final String dir, final ObjectMapper mapper) {
    this(dir, mapper, "");
  }

  /**
   * Creates the store Spring uses.
   *
   * @param dir directory conversations are stored in ({@code conversations.dir})
   * @param mapper shared Jackson mapper
   * @param owner the signed-in name whose conversations are the ones in {@code dir} itself, shared
   *     with whoever isn't signed in ({@code conversations.owner}); blank for nobody
   */
  @Autowired
  public ConversationStore(
      @Value("${conversations.dir:${user.home}/ai-env/spock/conversations}") final String dir,
      final ObjectMapper mapper,
      @Value("${conversations.owner:}") final String owner) {
    this.dir = Path.of(dir);
    this.mapper = mapper;
    this.owner = owner.strip();
    this.prefix = "";
    this.lock = this;
  }

  // One user's store, inside another.
  private ConversationStore(final ConversationStore root, final String folder) {
    this.dir = root.dir.resolve(USERS).resolve(folder);
    this.mapper = root.mapper;
    this.owner = "";
    this.prefix = USERS + "/" + folder + "/";
    this.lock = root.lock;
  }

  /**
   * The conversations of whoever is signed in.
   *
   * @param user the signed-in name (from the reverse proxy), or {@code null} or blank for none
   * @return this store for nobody and for the owner, else that user's own
   */
  public ConversationStore forUser(final @Nullable String user) {
    if (user == null || user.isBlank() || user.strip().equals(owner)) return this;
    return users.computeIfAbsent(folder(user.strip()), name -> new ConversationStore(this, name));
  }

  // A name as a folder: nothing that means anything in a path, and no two names alike.
  static String folder(final String user) {
    return URLEncoder.encode(user, StandardCharsets.UTF_8).replace(".", "%2E").replace("*", "%2A");
  }

  /**
   * A conversation's key in the whole store, for {@link #find} and {@link #saveSummary} there: its
   * id, behind its user's folder when it is a signed-in user's.
   *
   * @param id the conversation id
   * @return the key
   */
  public String key(final String id) {
    return prefix + id;
  }

  /**
   * Returns every stored conversation, most recently updated first. Files that fail to parse are
   * skipped and logged rather than failing the whole listing.
   *
   * @return the conversation list; empty if the store directory doesn't exist yet
   */
  public List<ConversationRecord> list() {
    synchronized (lock) {
      if (!Files.isDirectory(dir)) return List.of();
      final List<ConversationRecord> result = new ArrayList<>();
      try (Stream<Path> stream = Files.list(dir)) {
        for (final Path file : stream.filter(p -> p.toString().endsWith(".json")).toList()) {
          try {
            result.add(mapper.readValue(file.toFile(), ConversationRecord.class));
          } catch (IOException e) {
            log.warn(
                "ConversationStore: skipping unreadable file {}: {}",
                file.getFileName(),
                e.getMessage());
          }
        }
      } catch (IOException e) {
        log.warn("ConversationStore: list scan failed: {}", e.getMessage());
        return List.of();
      }
      result.sort(Comparator.comparingLong(ConversationRecord::updatedAt).reversed());
      return result;
    }
  }

  /**
   * Creates or fully replaces a conversation's title and messages. {@code updatedAt} is always
   * server-stamped to the current time, regardless of what the client sends.
   *
   * @param id the conversation id; must not contain path separators
   * @param title the conversation title
   * @param messages the full message history
   * @return the saved record, including the server-stamped timestamp
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public ConversationRecord save(
      final String id, final String title, final List<ConversationMessage> messages) {
    return save(id, title, messages, null);
  }

  /**
   * Creates or overwrites a conversation with its project, as {@link #save(String, String, List)}.
   *
   * @param id the conversation id; must not contain path separators
   * @param title the conversation title
   * @param messages the full message history
   * @param project the repo and branch it works in, or {@code null}
   * @return the saved record, including the server-stamped timestamp
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public ConversationRecord save(
      final String id,
      final String title,
      final List<ConversationMessage> messages,
      final @Nullable Project project) {
    return save(id, title, messages, project, null);
  }

  /**
   * Creates or overwrites a conversation with its project and model, as {@link #save(String,
   * String, List)}.
   *
   * @param id the conversation id; must not contain path separators
   * @param title the conversation title
   * @param messages the full message history
   * @param project the repo and branch it works in, or {@code null}
   * @param modelChoice the model it was last using, or {@code null}
   * @return the saved record, including the server-stamped timestamp
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public ConversationRecord save(
      final String id,
      final String title,
      final List<ConversationMessage> messages,
      final @Nullable Project project,
      final @Nullable ModelChoice modelChoice) {
    synchronized (lock) {
      final Path file = fileFor(id);
      final ConversationRecord record =
          new ConversationRecord(
                  id, title, messages, Instant.now().toEpochMilli(), project, modelChoice)
              .keepingSummaryOf(read(file).orElse(null));
      writeRecord(file, record);
      return record;
    }
  }

  /**
   * Renames a conversation without touching its stored messages — reads the existing file, swaps
   * only the title, and re-stamps {@code updatedAt}.
   *
   * @param id the conversation id
   * @param title the new title
   * @return the renamed record, or {@link Optional#empty()} if no conversation with that id exists
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public Optional<ConversationRecord> rename(final String id, final String title) {
    synchronized (lock) {
      final Path file = fileFor(id);
      if (!Files.isRegularFile(file)) return Optional.empty();
      final Optional<ConversationRecord> existing = read(file);
      if (existing.isEmpty()) {
        log.warn("ConversationStore: rename failed to read {}", id);
        return Optional.empty();
      }
      final ConversationRecord old = existing.get();
      final ConversationRecord renamed =
          new ConversationRecord(
                  id,
                  title,
                  old.messages(),
                  Instant.now().toEpochMilli(),
                  old.project(),
                  old.modelChoice())
              .keepingSummaryOf(old);
      writeRecord(file, renamed);
      return Optional.of(renamed);
    }
  }

  /**
   * Reads one conversation.
   *
   * @param id the conversation id, or its {@link #key}
   * @return the conversation, or {@link Optional#empty()} if there is none (or it can't be read)
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public Optional<ConversationRecord> find(final String id) {
    synchronized (lock) {
      return read(keyed(id));
    }
  }

  /**
   * Stores a conversation's summary without touching anything else, its timestamp included. A no-op
   * when the conversation is gone.
   *
   * @param id the conversation id, or its {@link #key}
   * @param summary the one-line summary
   * @param messageCount how many messages it covers
   * @return the updated conversation, or {@link Optional#empty()} if there is none
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public Optional<ConversationRecord> saveSummary(
      final String id, final String summary, final int messageCount) {
    synchronized (lock) {
      final Path file = keyed(id);
      final Optional<ConversationRecord> updated =
          read(file).map(r -> r.withSummary(summary, messageCount));
      updated.ifPresent(r -> writeRecord(file, r));
      return updated;
    }
  }

  // The stored conversation in a file, or empty when there's none or it can't be parsed.
  private Optional<ConversationRecord> read(final Path file) {
    if (!Files.isRegularFile(file)) return Optional.empty();
    try {
      return Optional.of(mapper.readValue(file.toFile(), ConversationRecord.class));
    } catch (IOException e) {
      log.warn("ConversationStore: can't read {}: {}", file.getFileName(), e.getMessage());
      return Optional.empty();
    }
  }

  /**
   * Deletes a conversation. A no-op (returning {@code false}) if it doesn't exist.
   *
   * @param id the conversation id
   * @return {@code true} if a file was deleted
   * @throws IllegalArgumentException if {@code id} is blank or looks like a path-traversal attempt
   */
  public boolean delete(final String id) {
    synchronized (lock) {
      try {
        return Files.deleteIfExists(fileFor(id));
      } catch (IOException e) {
        log.warn("ConversationStore: delete failed for {}: {}", id, e.getMessage());
        return false;
      }
    }
  }

  private Path fileFor(final String id) {
    return dir.resolve(plain(id) + ".json");
  }

  // The file of an id, or of a key: "users/<folder>/<id>".
  private Path keyed(final String key) {
    final String[] parts = key == null ? new String[0] : key.split("/", -1);
    if (parts.length == 3 && USERS.equals(parts[0])) {
      return dir.resolve(USERS).resolve(plain(parts[1])).resolve(plain(parts[2]) + ".json");
    }
    return fileFor(key);
  }

  private static String plain(final String id) {
    if (id == null || id.isBlank() || id.contains("/") || id.contains("\\") || id.contains("..")) {
      throw new IllegalArgumentException("Invalid conversation id: " + id);
    }
    return id;
  }

  private void writeRecord(final Path file, final ConversationRecord record) {
    try {
      Files.createDirectories(file.getParent());
      mapper.writerWithDefaultPrettyPrinter().writeValue(file.toFile(), record);
    } catch (IOException e) {
      throw new UncheckedIOException("ConversationStore: failed to write " + file.getFileName(), e);
    }
  }
}
