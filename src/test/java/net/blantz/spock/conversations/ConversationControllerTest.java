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
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.Optional;
import net.blantz.spock.assist.ConversationSummarizer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

@ExtendWith(MockitoExtension.class)
@DisplayName("ConversationController")
class ConversationControllerTest {

  @Mock private ConversationStore store;
  @Mock private ConversationSummarizer summarizer;

  private ConversationController controller;

  @BeforeEach
  void setUp() {
    controller = new ConversationController(store, summarizer);
    lenient().when(store.forUser(any())).thenReturn(store);
    lenient().when(store.key(anyString())).thenAnswer(call -> call.getArgument(0));
  }

  @AfterEach
  void tearDown() {
    RequestContextHolder.resetRequestAttributes();
  }

  @Nested
  @DisplayName("users")
  class UsersTest {

    @Mock private ConversationStore anns;

    @Test
    @DisplayName("whoever the proxy signed in has conversations of their own")
    void aSignedInUser() {
      final MockHttpServletRequest request = new MockHttpServletRequest();
      request.addHeader("X-Remote-User", "ann");
      RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
      when(store.forUser("ann")).thenReturn(anns);
      final List<ConversationRecord> hers = List.of(record("c9", "Hers"));
      when(anns.list()).thenReturn(hers);
      when(anns.key("c1")).thenReturn("users/ann/c1");
      when(anns.save("c1", "Hello", List.of(), null, null)).thenReturn(record("c1", "Hello"));
      when(anns.rename("c1", "New")).thenReturn(Optional.of(record("c1", "New")));
      when(anns.delete("c1")).thenReturn(true);

      assertAll(
          () -> assertEquals(hers, controller.list()),
          () ->
              assertEquals(
                  HttpStatus.OK,
                  controller
                      .save("c1", new ConversationController.UpsertRequest("Hello", List.of()))
                      .getStatusCode()),
          () ->
              assertEquals(
                  HttpStatus.OK,
                  controller
                      .rename("c1", new ConversationController.RenameRequest("New"))
                      .getStatusCode()),
          () -> assertEquals(HttpStatus.NO_CONTENT, controller.delete("c1").getStatusCode()));
      verify(summarizer).saved("users/ann/c1");
      verify(store, never()).list();
    }

    @Test
    @DisplayName("without a request, or without the header, they are the shared ones")
    void nobody() {
      controller.list();
      RequestContextHolder.setRequestAttributes(
          new ServletRequestAttributes(new MockHttpServletRequest()));
      controller.list();
      verify(store, times(2)).forUser(null);
    }
  }

  private ConversationRecord record(final String id, final String title) {
    return new ConversationRecord(id, title, List.of(), 123L);
  }

  @Nested
  @DisplayName("list")
  class ListTest {

    @Test
    @DisplayName("delegates to the store")
    void delegates() {
      final List<ConversationRecord> conversations = List.of(record("c1", "One"));
      when(store.list()).thenReturn(conversations);

      assertEquals(conversations, controller.list());
    }
  }

  @Nested
  @DisplayName("save")
  class SaveTest {

    @Test
    @DisplayName("returns 200 with the saved record")
    void returnsSavedRecord() {
      final List<ConversationMessage> messages =
          List.of(new ConversationMessage("user", "hi", null));
      final ConversationRecord saved = record("c1", "Hello");
      when(store.save("c1", "Hello", messages, null, null)).thenReturn(saved);

      final ResponseEntity<ConversationRecord> result =
          controller.save("c1", new ConversationController.UpsertRequest("Hello", messages));

      assertAll(
          () -> assertEquals(HttpStatus.OK, result.getStatusCode()),
          () -> assertEquals(saved, result.getBody()));
      verify(summarizer).saved("c1");
    }

    @Test
    @DisplayName("returns 400 for an invalid id")
    void returns400ForInvalidId() {
      when(store.save(eq("../evil"), any(), any(), any(), any()))
          .thenThrow(new IllegalArgumentException("bad id"));

      final ResponseEntity<ConversationRecord> result =
          controller.save("../evil", new ConversationController.UpsertRequest("x", List.of()));

      assertEquals(HttpStatus.BAD_REQUEST, result.getStatusCode());
    }
  }

  @Nested
  @DisplayName("rename")
  class RenameTest {

    @Test
    @DisplayName("returns 200 with the renamed record")
    void returnsRenamedRecord() {
      final ConversationRecord renamed = record("c1", "New title");
      when(store.rename("c1", "New title")).thenReturn(Optional.of(renamed));

      final ResponseEntity<ConversationRecord> result =
          controller.rename("c1", new ConversationController.RenameRequest("New title"));

      assertAll(
          () -> assertEquals(HttpStatus.OK, result.getStatusCode()),
          () -> assertEquals(renamed, result.getBody()));
    }

    @Test
    @DisplayName("returns 404 for an unknown id")
    void returns404ForUnknownId() {
      when(store.rename("nonexistent", "New")).thenReturn(Optional.empty());

      final ResponseEntity<ConversationRecord> result =
          controller.rename("nonexistent", new ConversationController.RenameRequest("New"));

      assertEquals(HttpStatus.NOT_FOUND, result.getStatusCode());
    }

    @Test
    @DisplayName("returns 400 for an invalid id")
    void returns400ForInvalidId() {
      when(store.rename(eq("../evil"), any())).thenThrow(new IllegalArgumentException("bad id"));

      final ResponseEntity<ConversationRecord> result =
          controller.rename("../evil", new ConversationController.RenameRequest("x"));

      assertEquals(HttpStatus.BAD_REQUEST, result.getStatusCode());
    }
  }

  @Nested
  @DisplayName("delete")
  class DeleteTest {

    @Test
    @DisplayName("returns 204 when deleted")
    void returns204WhenDeleted() {
      when(store.delete("c1")).thenReturn(true);

      assertEquals(HttpStatus.NO_CONTENT, controller.delete("c1").getStatusCode());
    }

    @Test
    @DisplayName("returns 404 when the conversation doesn't exist")
    void returns404WhenMissing() {
      when(store.delete("nonexistent")).thenReturn(false);

      assertEquals(HttpStatus.NOT_FOUND, controller.delete("nonexistent").getStatusCode());
    }

    @Test
    @DisplayName("returns 400 for an invalid id")
    void returns400ForInvalidId() {
      when(store.delete("../evil")).thenThrow(new IllegalArgumentException("bad id"));

      assertEquals(HttpStatus.BAD_REQUEST, controller.delete("../evil").getStatusCode());
    }
  }
}
