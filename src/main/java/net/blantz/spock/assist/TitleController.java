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

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST /api/titles}: a short title for a new conversation from its first exchange. The page
 * asks after the first reply and uses the title only if the user hasn't renamed the conversation
 * meanwhile (spock#2). {@code 204} when no title came back (the model off or down): the page keeps
 * the first 44 characters of the first message.
 */
@RestController
@RequestMapping("/api/titles")
public class TitleController {

  /** The exchange's characters sent to the model at most. */
  static final int MAX_INPUT = 2000;

  static final String INSTRUCTIONS =
      "Write a title of 3 to 6 words for the chat that starts with the exchange below. Answer with"
          + " the title only: no quotes, no markdown, no period at the end.";

  private final AppleAssistant assistant;

  /**
   * Creates the controller.
   *
   * @param assistant the router's apple model
   */
  public TitleController(final AppleAssistant assistant) {
    this.assistant = assistant;
  }

  /**
   * Titles a conversation.
   *
   * @param body {@code text}: the first message and the start of the reply
   * @return {@code {"title": …}}, {@code 204} when none came back, {@code 400} for no text
   */
  @PostMapping
  public ResponseEntity<Map<String, String>> title(@RequestBody final TitleRequest body) {
    final String text = body == null || body.text() == null ? "" : body.text().strip();
    if (text.isEmpty()) {
      return ResponseEntity.badRequest().build();
    }
    final String input = text.substring(0, Math.min(text.length(), MAX_INPUT));
    return assistant
        .line(INSTRUCTIONS, input, 24)
        .map(title -> ResponseEntity.ok(Map.of("title", title)))
        .orElseGet(() -> ResponseEntity.noContent().build());
  }

  /**
   * The request.
   *
   * @param text the first message and the start of the reply
   */
  public record TitleRequest(String text) {}
}
