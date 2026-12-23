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

import static org.junit.jupiter.api.Assertions.*;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.LoggerFactory;

@DisplayName("ConversationStore")
class ConversationStoreTest {

  /** Per-test isolated directory — mirrors ImageControllerTest's approach to filesystem tests. */
  @TempDir Path dir;

  private ConversationStore store;

  @BeforeEach
  void setUp() {
    store = new ConversationStore(dir.toString(), new ObjectMapper());
  }

  private ConversationMessage msg(final String role, final String content) {
    return new ConversationMessage(role, content, null);
  }

  @Nested
  @DisplayName("list")
  class ListTest {

    @Test
    @DisplayName("returns empty list when the directory doesn't exist yet")
    void emptyWhenDirMissing() {
      final ConversationStore missing =
          new ConversationStore(dir.resolve("not-created").toString(), new ObjectMapper());

      assertTrue(missing.list().isEmpty());
    }

    @Test
    @DisplayName("returns empty list for an existing but empty directory")
    void emptyWhenDirEmpty() {
      assertTrue(store.list().isEmpty());
    }

    @Test
    @DisplayName("returns empty list when the directory can't be scanned")
    void emptyWhenScanFails() throws Exception {
      store.save("c1", "One", List.of());
      final Set<PosixFilePermission> original = Files.getPosixFilePermissions(dir);
      Files.setPosixFilePermissions(dir, Set.of());
      try {
        assertTrue(store.list().isEmpty());
      } finally {
        Files.setPosixFilePermissions(dir, original);
      }
    }

    @Test
    @DisplayName("returns saved conversations, most recently updated first")
    void returnsNewestFirst() throws Exception {
      store.save("c1", "First", List.of(msg("user", "hi")));
      Thread.sleep(5);
      store.save("c2", "Second", List.of(msg("user", "hello")));

      final List<ConversationRecord> result = store.list();

      assertEquals(List.of("c2", "c1"), result.stream().map(ConversationRecord::id).toList());
    }

    @Test
    @DisplayName("skips unreadable files instead of failing the whole listing")
    void skipsUnreadableFiles() throws Exception {
      store.save("good", "Good", List.of(msg("user", "hi")));
      Files.writeString(dir.resolve("bad.json"), "{ not valid json");

      final List<ConversationRecord> result = store.list();

      assertEquals(1, result.size());
      assertEquals("good", result.get(0).id());
    }

    @Test
    @DisplayName("ignores non-.json files in the directory")
    void ignoresNonJsonFiles() throws Exception {
      store.save("good", "Good", List.of(msg("user", "hi")));
      Files.writeString(dir.resolve("notes.txt"), "irrelevant");
      // A valid conversation under another extension is left out too.
      Files.copy(dir.resolve("good.json"), dir.resolve("copy.json.bak"));

      assertEquals(1, store.list().size());
    }

    @Test
    @DisplayName("orders by updatedAt, not by file name or listing order")
    void ordersByUpdatedAt() throws Exception {
      final ObjectMapper mapper = new ObjectMapper();
      for (final String[] c : new String[][] {{"a", "1"}, {"b", "3"}, {"c", "2"}, {"d", "4"}}) {
        mapper.writeValue(
            dir.resolve(c[0] + ".json").toFile(),
            new ConversationRecord(c[0], c[0], List.of(), Long.parseLong(c[1])));
      }

      assertEquals(
          List.of("d", "b", "c", "a"), store.list().stream().map(ConversationRecord::id).toList());
    }
  }

  @Nested
  @DisplayName("a conversation that isn't there")
  class MissingTest {

    private final Logger logger = (Logger) LoggerFactory.getLogger(ConversationStore.class);
    private final ListAppender<ILoggingEvent> logged = new ListAppender<>();

    @BeforeEach
    void capture() {
      logged.start();
      logger.addAppender(logged);
    }

    @AfterEach
    void release() {
      logger.detachAppender(logged);
    }

    @Test
    @DisplayName("is empty without a warning: no directory yet, no file, or a rename of neither")
    void isNotAWarning() {
      final ConversationStore missing =
          new ConversationStore(dir.resolve("not-created").toString(), new ObjectMapper());
      assertAll(
          () -> assertTrue(missing.list().isEmpty()),
          () -> assertTrue(store.find("nope").isEmpty()),
          () -> assertTrue(store.rename("nope", "x").isEmpty()),
          () -> assertTrue(store.saveSummary("nope", "s", 2).isEmpty()));
      assertEquals(
          List.of(), logged.list.stream().map(ILoggingEvent::getFormattedMessage).toList());
    }

    @Test
    @DisplayName("an unreadable one is a warning")
    void unreadableIsAWarning() throws Exception {
      Files.writeString(dir.resolve("bad.json"), "{not json");
      assertTrue(store.rename("bad", "x").isEmpty());
      assertTrue(
          logged.list.stream()
              .anyMatch(e -> e.getFormattedMessage().contains("rename failed to read bad")));
    }
  }

  @Nested
  @DisplayName("save")
  class SaveTest {

    @Test
    @DisplayName("creates a new conversation and stamps updatedAt")
    void createsNew() {
      final long before = System.currentTimeMillis();
      final ConversationRecord saved = store.save("c1", "Hello", List.of(msg("user", "hi")));

      assertAll(
          () -> assertEquals("c1", saved.id()),
          () -> assertEquals("Hello", saved.title()),
          () -> assertEquals(1, saved.messages().size()),
          () -> assertTrue(saved.updatedAt() >= before));
    }

    @Test
    @DisplayName("overwrites an existing conversation with the same id")
    void overwritesExisting() {
      store.save("c1", "First title", List.of(msg("user", "one")));
      final ConversationRecord updated =
          store.save("c1", "New title", List.of(msg("user", "one"), msg("assistant", "two")));

      final List<ConversationRecord> all = store.list();
      assertEquals(1, all.size());
      assertEquals("New title", updated.title());
      assertEquals(2, updated.messages().size());
    }

    @Test
    @DisplayName("preserves image data URLs on messages")
    void preservesImages() {
      final ConversationMessage withImage =
          new ConversationMessage("user", "look", List.of("data:image/png;base64,AAA"));
      final ConversationRecord saved = store.save("c1", "Img", List.of(withImage));

      assertEquals(List.of("data:image/png;base64,AAA"), saved.messages().get(0).images());
    }

    @Test
    @DisplayName("preserves attached files on messages, through the file on disk")
    void preservesFiles() {
      final ConversationMessage withFile =
          new ConversationMessage(
              "user", "fix it", null, List.of(new AttachedFile("src/A.java", "class A {}\n")));
      store.save("c2", "Files", List.of(withFile));

      final ConversationMessage read = store.list().get(0).messages().get(0);
      assertEquals(List.of(new AttachedFile("src/A.java", "class A {}\n")), read.files());
    }

    @Test
    @DisplayName("keeps a conversation's project through save, reload and rename; blob ids too")
    void preservesProject() {
      final ConversationMessage withFile =
          new ConversationMessage(
              "user", "x", null, List.of(new AttachedFile("src/A.java", "a", "b10b")));
      store.save("p1", "Proj", List.of(withFile), new Project("spock", "master"));
      store.rename("p1", "Renamed");

      final ConversationRecord read = store.list().get(0);
      assertEquals(new Project("spock", "master"), read.project());
      assertEquals("Renamed", read.title());
      assertEquals("b10b", read.messages().get(0).files().get(0).blob());
      assertEquals(null, new AttachedFile("a", "b").blob());
    }

    @Test
    @DisplayName("keeps a reply's model and provider, and leaves them out when absent")
    void preservesModel() throws Exception {
      final ConversationMessage reply =
          new ConversationMessage("assistant", "hi", null, null, "gemini", "ollama");
      store.save("m1", "Models", List.of(new ConversationMessage("user", "q", null), reply));

      final List<ConversationMessage> read = store.list().get(0).messages();
      assertEquals("gemini", read.get(1).model());
      assertEquals("ollama", read.get(1).provider());
      assertEquals(null, read.get(0).model());
      final String json = java.nio.file.Files.readString(dir.resolve("m1.json"));
      assertEquals(1, json.split("\"model\"", -1).length - 1);
    }

    @Test
    @DisplayName("keeps a conversation's model choice through save, reload and rename")
    void preservesModelChoice() {
      store.save("mc1", "Chat", List.of(), null, new ModelChoice("coder", "ollama"));
      store.rename("mc1", "Renamed");
      assertEquals(new ModelChoice("coder", "ollama"), store.list().get(0).modelChoice());
      assertEquals(null, new ConversationRecord("x", "t", List.of(), 1L, null).modelChoice());
    }

    @Test
    @DisplayName("rejects a path-traversal id")
    void rejectsPathTraversalId() {
      assertThrows(IllegalArgumentException.class, () -> store.save("../evil", "x", List.of()));
    }

    @Test
    @DisplayName("rejects a blank id")
    void rejectsBlankId() {
      assertThrows(IllegalArgumentException.class, () -> store.save("  ", "x", List.of()));
    }

    @Test
    @DisplayName("rejects a null id")
    void rejectsNullId() {
      assertThrows(IllegalArgumentException.class, () -> store.save(null, "x", List.of()));
    }

    @Test
    @DisplayName("rejects an id containing a forward slash")
    void rejectsSlashId() {
      assertThrows(IllegalArgumentException.class, () -> store.save("a/b", "x", List.of()));
    }

    @Test
    @DisplayName("rejects an id containing a backslash")
    void rejectsBackslashId() {
      assertThrows(IllegalArgumentException.class, () -> store.save("a\\b", "x", List.of()));
    }

    @Test
    @DisplayName("rejects a bare parent-directory id")
    void rejectsDotDotId() {
      assertThrows(IllegalArgumentException.class, () -> store.save("..", "x", List.of()));
    }

    @Test
    @DisplayName("wraps a write failure in UncheckedIOException")
    void wrapsWriteFailure() throws Exception {
      final Path notADir = dir.resolve("file");
      Files.writeString(notADir, "x");
      final ConversationStore broken =
          new ConversationStore(notADir.toString(), new ObjectMapper());

      assertThrows(UncheckedIOException.class, () -> broken.save("c1", "x", List.of()));
    }
  }

  @Nested
  @DisplayName("rename")
  class RenameTest {

    @Test
    @DisplayName("changes the title without touching stored messages")
    void renamesWithoutTouchingMessages() {
      store.save("c1", "Old title", List.of(msg("user", "keep me")));

      final Optional<ConversationRecord> renamed = store.rename("c1", "New title");

      assertTrue(renamed.isPresent());
      assertEquals("New title", renamed.get().title());
      assertEquals(1, renamed.get().messages().size());
      assertEquals("keep me", renamed.get().messages().get(0).content());
    }

    @Test
    @DisplayName("bumps updatedAt on rename")
    void bumpsUpdatedAt() throws Exception {
      final ConversationRecord original = store.save("c1", "Old", List.of());
      Thread.sleep(5);
      final ConversationRecord renamed = store.rename("c1", "New").orElseThrow();

      assertTrue(renamed.updatedAt() > original.updatedAt());
    }

    @Test
    @DisplayName("returns empty for an unknown id")
    void emptyForUnknownId() {
      assertTrue(store.rename("nonexistent", "New").isEmpty());
    }

    @Test
    @DisplayName("returns empty when the stored file can't be parsed")
    void emptyForUnreadableFile() throws Exception {
      Files.writeString(dir.resolve("bad.json"), "{ not valid json");

      assertTrue(store.rename("bad", "New").isEmpty());
    }

    @Test
    @DisplayName("rejects a path-traversal id")
    void rejectsPathTraversalId() {
      assertThrows(IllegalArgumentException.class, () -> store.rename("../evil", "x"));
    }
  }

  @Nested
  @DisplayName("delete")
  class DeleteTest {

    @Test
    @DisplayName("deletes an existing conversation and returns true")
    void deletesExisting() {
      store.save("c1", "Bye", List.of());
      assertTrue(store.delete("c1"));
      assertTrue(store.list().isEmpty());
    }

    @Test
    @DisplayName("returns false for an unknown id")
    void falseForUnknownId() {
      assertFalse(store.delete("nonexistent"));
    }

    @Test
    @DisplayName("returns false when the file can't be deleted")
    void falseWhenDeleteFails() throws Exception {
      final Path nonEmptyDir = Files.createDirectories(dir.resolve("stuck.json"));
      Files.writeString(nonEmptyDir.resolve("child"), "x");

      assertFalse(store.delete("stuck"));
    }

    @Test
    @DisplayName("rejects a path-traversal id")
    void rejectsPathTraversalId() {
      assertThrows(IllegalArgumentException.class, () -> store.delete("../evil"));
    }
  }

  @Nested
  @DisplayName("summaries")
  class SummaryTest {

    @Test
    @DisplayName("saveSummary stores it without changing the timestamp; find reads it back")
    void saveSummaryKeepsTimestamp() {
      final ConversationRecord saved = store.save("c1", "Bread", List.of(msg("user", "hi")));

      final Optional<ConversationRecord> updated = store.saveSummary("c1", "About bread", 1);

      assertAll(
          () -> assertEquals("About bread", updated.orElseThrow().summary()),
          () -> assertEquals(1, updated.orElseThrow().summaryMessages()),
          () -> assertEquals(saved.updatedAt(), updated.orElseThrow().updatedAt()),
          () -> assertEquals("About bread", store.find("c1").orElseThrow().summary()),
          () -> assertTrue(store.saveSummary("gone", "x", 1).isEmpty()),
          () -> assertTrue(store.find("gone").isEmpty()));
    }

    @Test
    @DisplayName("a save from the page or a rename keeps the server's summary")
    void saveAndRenameKeepSummary() {
      store.save("c1", "Bread", List.of(msg("user", "hi")));
      store.saveSummary("c1", "About bread", 1);

      final ConversationRecord resaved =
          store.save("c1", "Bread", List.of(msg("user", "hi"), msg("assistant", "yo")));
      final ConversationRecord renamed = store.rename("c1", "Sourdough").orElseThrow();

      assertAll(
          () -> assertEquals("About bread", resaved.summary()),
          () -> assertEquals(1, resaved.summaryMessages()),
          () -> assertEquals("About bread", renamed.summary()),
          () -> assertEquals("Sourdough", renamed.title()));
    }

    @Test
    @DisplayName("an unreadable file reads as missing")
    void unreadableFile() throws Exception {
      Files.createDirectories(dir);
      Files.writeString(dir.resolve("bad.json"), "{not json");
      assertAll(
          () -> assertTrue(store.find("bad").isEmpty()),
          () -> assertTrue(store.rename("bad", "x").isEmpty()));
    }
  }

  @Nested
  @DisplayName("users")
  class UsersTest {

    @Test
    @DisplayName("nobody, and the owner, have the store itself")
    void nobodyAndTheOwner() {
      final ConversationStore owned =
          new ConversationStore(dir.toString(), new ObjectMapper(), " brian ");
      assertAll(
          () -> assertSame(store, store.forUser(null)),
          () -> assertSame(store, store.forUser("  ")),
          () -> assertSame(owned, owned.forUser("")),
          () -> assertSame(owned, owned.forUser("  ")),
          () -> assertSame(owned, owned.forUser(null)),
          () -> assertSame(owned, owned.forUser("brian")),
          () -> assertSame(owned, owned.forUser(" brian ")),
          () -> assertNotSame(owned, owned.forUser("Brian")),
          () -> assertNotSame(store, store.forUser("brian")),
          () -> assertEquals("c1", store.key("c1")));
    }

    @Test
    @DisplayName("a signed-in user's conversations are in a folder of their own")
    void aFolderEach() {
      final ConversationStore ann = store.forUser(" ann ");
      final ConversationStore bob = store.forUser("bob");
      store.save("c1", "Shared", List.of(msg("user", "hi")));
      ann.save("c1", "Ann's", List.of(msg("user", "hi")));
      ann.save("c2", "Ann's second", List.of(msg("user", "hi")));

      assertAll(
          () -> assertSame(ann, store.forUser("ann")),
          () -> assertTrue(Files.isRegularFile(dir.resolve("users/ann/c1.json"))),
          () -> assertEquals(List.of("Shared"), store.list().stream().map(r -> r.title()).toList()),
          () -> assertEquals(2, ann.list().size()),
          () -> assertTrue(bob.list().isEmpty()),
          () -> assertEquals("Ann's", ann.find("c1").orElseThrow().title()),
          () -> assertTrue(bob.find("c1").isEmpty()),
          () -> assertTrue(ann.delete("c2")),
          () -> assertEquals("Renamed", ann.rename("c1", "Renamed").orElseThrow().title()),
          () -> assertEquals("Shared", store.find("c1").orElseThrow().title()));
    }

    @Test
    @DisplayName("a name becomes a folder that can't leave the store")
    void namesAsFolders() {
      assertAll(
          () -> assertEquals("ann", ConversationStore.folder("ann")),
          () -> assertEquals("Ann+Lee", ConversationStore.folder("Ann Lee")),
          () -> assertEquals("a%2Fb", ConversationStore.folder("a/b")),
          () -> assertEquals("%2E%2E", ConversationStore.folder("..")),
          () -> assertEquals("al%2A%2Ecom", ConversationStore.folder("al*.com")));
      store.forUser("../up").save("c1", "T", List.of(msg("user", "hi")));
      assertTrue(Files.isRegularFile(dir.resolve("users/%2E%2E%2Fup/c1.json")));
    }

    @Test
    @DisplayName("the whole store finds and summarizes a user's conversation by its key")
    void byKey() {
      final ConversationStore ann = store.forUser("ann");
      ann.save("c1", "Ann's", List.of(msg("user", "hi"), msg("assistant", "yo")));
      final String key = ann.key("c1");

      assertEquals("users/ann/c1", key);
      assertEquals("Ann's", store.find(key).orElseThrow().title());
      assertEquals("About hi", store.saveSummary(key, "About hi", 2).orElseThrow().summary());
      assertEquals("About hi", ann.find("c1").orElseThrow().summary());
      assertTrue(store.find("users/bob/c1").isEmpty());
    }

    @Test
    @DisplayName("a key that isn't one is refused")
    void badKeys() {
      for (final String key :
          new String[] {
            "users/../c1", "users/ann/..", "users/ann/b/c1", "other/ann/c1", "users/ann"
          }) {
        assertThrows(IllegalArgumentException.class, () -> store.find(key), key);
      }
      assertThrows(IllegalArgumentException.class, () -> store.find(null));
      assertThrows(
          IllegalArgumentException.class, () -> store.forUser("ann").find("users/bob/c1x/"));
      // Only finding and summarizing take a key.
      assertThrows(
          IllegalArgumentException.class,
          () -> store.save("users/ann/c1", "T", List.of(msg("user", "hi"))));
      assertThrows(IllegalArgumentException.class, () -> store.delete("users/ann/c1"));
      assertThrows(IllegalArgumentException.class, () -> store.rename("users/ann/c1", "T"));
    }
  }
}
