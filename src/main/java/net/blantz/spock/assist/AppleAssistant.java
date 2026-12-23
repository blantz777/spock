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

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;
import net.blantz.cloudchat.CloudChatProvider;
import net.blantz.cloudchat.CloudChatRequest;
import net.blantz.cloudchat.CloudHttp;
import net.blantz.cloudchat.OpenAiCompatibleChatProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * One-line answers from the router's {@code apple} alias: Apple's on-device model, which the router
 * runs on defiant or shuttle ({@code fm serve}), for short jobs that would otherwise take an Ollama
 * slot. Spock uses it for conversation titles and summaries. Best-effort: a failure, a blank answer
 * or {@code spock.assist.enabled=false} gives an empty result, and the caller keeps what it had.
 */
@Component
public class AppleAssistant {

  private static final Logger log = LoggerFactory.getLogger(AppleAssistant.class);

  /** The longest line kept. */
  static final int MAX_LINE = 240;

  // Markdown emphasis and code marks, and a leading label the model sometimes adds ("Title: …").
  private static final Pattern MARKS = Pattern.compile("[*_`#]+");
  private static final Pattern LABEL =
      Pattern.compile("^(?:title|summary|answer)\\s*:\\s*", Pattern.CASE_INSENSITIVE);
  private static final Pattern QUOTES = Pattern.compile("^[\"'“”‘’]+|[\"'“”‘’]+$");

  private final CloudChatProvider model;
  private final String modelName;
  private final boolean enabled;

  /**
   * Creates the assistant.
   *
   * @param routerUrl the router's base URL ({@code cluster.router.url})
   * @param modelName the alias to ask ({@code spock.assist.model}, {@code apple})
   * @param timeoutSeconds how long one answer may take ({@code spock.assist.timeout-seconds})
   * @param enabled whether to ask at all ({@code spock.assist.enabled})
   */
  @Autowired
  public AppleAssistant(
      @Value("${cluster.router.url}") final String routerUrl,
      @Value("${spock.assist.model:apple}") final String modelName,
      @Value("${spock.assist.timeout-seconds:30}") final long timeoutSeconds,
      @Value("${spock.assist.enabled:true}") final boolean enabled) {
    this(
        new OpenAiCompatibleChatProvider(
            "Router " + modelName,
            routerUrl.replaceAll("/+$", "") + "/v1/chat/completions",
            null,
            Duration.ofSeconds(timeoutSeconds),
            new CloudHttp(new ObjectMapper())),
        modelName,
        enabled);
  }

  /**
   * Creates the assistant on a given provider (tests).
   *
   * @param model the chat provider
   * @param modelName the model to name
   * @param enabled whether to ask at all
   */
  AppleAssistant(final CloudChatProvider model, final String modelName, final boolean enabled) {
    this.model = model;
    this.modelName = modelName;
    this.enabled = enabled;
  }

  /**
   * Asks for a one-line answer.
   *
   * @param instructions the system prompt
   * @param text the user text
   * @param maxTokens the reply's token cap
   * @return the answer as one clean line, or empty when disabled, failed or blank
   */
  public Optional<String> line(final String instructions, final String text, final int maxTokens) {
    if (!enabled) {
      return Optional.empty();
    }
    try {
      final String answer =
          model.answer(
              CloudChatRequest.of(modelName, instructions, java.util.List.of(), text)
                  .withMaxTokens(maxTokens)
                  .withExtra("stream", false));
      final String line = oneLine(answer);
      return line.isEmpty() ? Optional.empty() : Optional.of(line);
    } catch (RuntimeException e) {
      log.warn("AppleAssistant: {} failed: {}", modelName, e.getMessage());
      return Optional.empty();
    }
  }

  /**
   * An answer as one clean line: its first non-blank line, without markdown marks, a leading
   * "Title:" label, surrounding quotes or a final period, spaces collapsed, at most {@link
   * #MAX_LINE} characters. The on-device model wraps short answers in {@code **bold**}.
   *
   * @param answer the model's answer (may be {@code null})
   * @return the line, or empty
   */
  static String oneLine(final String answer) {
    if (answer == null) {
      return "";
    }
    final String first =
        answer.lines().map(String::strip).filter(l -> !l.isEmpty()).findFirst().orElse("");
    String line = MARKS.matcher(first).replaceAll("");
    line = LABEL.matcher(line.strip()).replaceFirst("");
    line = withoutFinalPeriod(line.strip());
    line = withoutFinalPeriod(QUOTES.matcher(line).replaceAll("").strip());
    line = line.replaceAll("\\s+", " ").strip();
    return line.substring(0, Math.min(line.length(), MAX_LINE)).strip();
  }

  private static String withoutFinalPeriod(final String line) {
    return line.endsWith(".") && !line.toLowerCase(Locale.ROOT).endsWith("etc.")
        ? line.substring(0, line.length() - 1)
        : line;
  }
}
