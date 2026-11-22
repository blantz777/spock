package com.lantz.spock.conversations;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("Conversation records")
class ConversationRecordTest {

  @Test
  @DisplayName("ConversationRecord defaults null messages to an empty list")
  void recordDefaultsNullMessages() {
    assertTrue(new ConversationRecord("c1", "t", null, 1L).messages().isEmpty());
  }

  @Test
  @DisplayName("ConversationRecord copies messages into an unmodifiable list")
  void recordCopiesMessages() {
    final List<ConversationMessage> messages = new ArrayList<>();
    messages.add(new ConversationMessage("user", "hi", List.of()));
    final ConversationRecord record = new ConversationRecord("c1", "t", messages, 1L);
    messages.clear();

    assertEquals(1, record.messages().size());
    assertThrows(UnsupportedOperationException.class, () -> record.messages().clear());
  }

  @Test
  @DisplayName("ConversationMessage defaults null images to an empty list")
  void messageDefaultsNullImages() {
    assertTrue(new ConversationMessage("user", "hi", null).images().isEmpty());
  }

  @Test
  @DisplayName("ConversationMessage defaults null files to an empty, unmodifiable list")
  void messageDefaultsNullFiles() {
    final ConversationMessage m = new ConversationMessage("user", "hi", null);
    final ConversationMessage withFile =
        new ConversationMessage(
            "user", "hi", null, List.of(new AttachedFile("A.java", "class A {}")));
    assertAll(
        () -> assertTrue(m.files().isEmpty()),
        () -> assertEquals("A.java", withFile.files().get(0).path()),
        () -> assertThrows(UnsupportedOperationException.class, () -> withFile.files().clear()));
  }

  @Test
  @DisplayName("ConversationMessage keeps a reply's request id and feedback")
  void messageFeedback() {
    final ConversationMessage rated =
        new ConversationMessage(
            "assistant", "a", null, null, "auto", "ollama", "r1", "down", "too vague");
    final ConversationMessage plain =
        new ConversationMessage("assistant", "a", null, null, "auto", "ollama");
    assertAll(
        () -> assertEquals("r1", rated.requestId()),
        () -> assertEquals("down", rated.feedback()),
        () -> assertEquals("too vague", rated.feedbackNote()),
        () -> assertEquals(null, plain.requestId()));
  }
}
